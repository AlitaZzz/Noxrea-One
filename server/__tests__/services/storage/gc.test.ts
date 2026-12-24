/**
 * runStorageGc 直测（mock prisma，契约级）：
 * 锁定候选池 SQL 形态（三类排除 + FIFO + LIMIT）、排除量上报、
 * dry-run 只列不删、事务终检（FOR UPDATE 锁行 / ref_count / updated_at / 账本与 Agent 引用）、
 * 对象删除与行删除同事务且逐项失败隔离（failed 上报）；
 * runGcCycle 四阶段独立成败（引用回收 / staging 清扫 / 派生清扫 / 探测残留清扫互不拖累）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  queryRaw: vi.fn(),
  transaction: vi.fn(),
  fileObjectDelete: vi.fn(),
  stat: vi.fn(),
  del: vi.fn(),
  sweepStaging: vi.fn(),
  sweepDerived: vi.fn(),
  sweepProbe: vi.fn(),
  getConfig: vi.fn().mockReturnValue({ LOG_LEVEL: "silent" }),
}));

vi.mock("@server/services/storage/upload-direct", () => ({
  sweepStagingObjects: mocks.sweepStaging,
}));
vi.mock("@server/services/storage/derived-cleanup", () => ({
  sweepStaleDerivedObjects: mocks.sweepDerived,
}));
vi.mock("@server/services/storage/probe-cleanup", () => ({
  sweepStaleProbeObjects: mocks.sweepProbe,
}));

vi.mock("@server/core/database/client", () => ({
  prisma: {
    $queryRaw: mocks.queryRaw,
    $transaction: mocks.transaction,
    fileObject: {
      delete: mocks.fileObjectDelete,
    },
  },
}));

vi.mock("@server/core/config", () => ({ getConfig: mocks.getConfig }));
vi.mock("@server/core/settings", async () => (await import("../../helpers/settings")).settingsModuleMock());
vi.mock("@server/services/storage/service", async () => ({
  ...(await vi.importActual("@server/services/storage/service")),
  getStorageBackend: () => ({ delete: mocks.del, stat: mocks.stat }),
}));

import type { Prisma } from "@server/core/database/generated/client";
import { metrics } from "@server/core/metrics";
import { runGcCycle, runStorageGc } from "@server/services/storage/gc";
import { resetTestSettings } from "../../helpers/settings";

const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);
/** 明显早于默认宽限期 cutoff */
const OLD_UPDATED_AT = new Date(Date.now() - 48 * 3600_000);

const row = (hash: string, overrides: Record<string, unknown> = {}) => ({
  user_id: "01900000-0000-7000-8000-000000000003",
  hash,
  size: 100n,
  ext: ".png",
  ...overrides,
});

const ZERO_COUNTS = { unlocatable: 0n, ledger_protected: 0n, agent_protected: 0n };

interface TxRawCall {
  fn: (tx: unknown) => Promise<boolean>;
  opts: { timeout?: number } | undefined;
}

/**
 * 事务替身：tx.$queryRaw 第 1 次返回锁行终检结果，第 2 次返回账本/Agent 引用检查结果。
 * 返回句柄供断言 SQL 形态与调用次数。
 */
function makeTx(options: {
  locked?: Array<{ ref_count: number; updated_at: Date }>;
  refs?: Array<{ ledger_ref: boolean; agent_ref: boolean }>;
  deleteError?: Error;
} = {}) {
  const {
    locked = [{ ref_count: 0, updated_at: OLD_UPDATED_AT }],
    refs = [{ ledger_ref: false, agent_ref: false }],
    deleteError,
  } = options;
  let rawCall = 0;
  const txQueryRaw = vi.fn(async () => {
    rawCall += 1;
    return rawCall === 1 ? locked : refs;
  });
  const del = deleteError
    ? vi.fn().mockRejectedValue(deleteError)
    : mocks.fileObjectDelete;
  return {
    tx: { $queryRaw: txQueryRaw, fileObject: { delete: del } },
    txQueryRaw,
    txDelete: del,
  };
}

/** 默认所有候选终检通过、删除成功 */
function passTransactions(): void {
  mocks.transaction.mockImplementation(async (fn: (tx: unknown) => Promise<boolean>) =>
    fn(makeTx().tx),
  );
}

function txCalls(): TxRawCall[] {
  return mocks.transaction.mock.calls.map(([fn, opts]) => ({
    fn: fn as TxRawCall["fn"],
    opts: opts as TxRawCall["opts"],
  }));
}

/** $queryRaw 按调用序分发：第 1 次=候选页，第 2 次=排除量统计 */
function setRawResponses(rows: unknown[], counts: Record<string, bigint> = ZERO_COUNTS): void {
  mocks.queryRaw.mockReset();
  let call = 0;
  mocks.queryRaw.mockImplementation(async () => {
    call += 1;
    return call === 1 ? rows : [counts];
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getConfig.mockReturnValue({ LOG_LEVEL: "silent" });
  resetTestSettings({ "storage.gc_dry_run": true });
  setRawResponses([]);
  mocks.stat.mockResolvedValue(null);
  mocks.del.mockResolvedValue(undefined);
  mocks.fileObjectDelete.mockResolvedValue({});
});

describe("runStorageGc 候选池与上报", () => {
  it("无候选时返回空报告", async () => {
    const report = await runStorageGc();
    expect(report.candidates).toBe(0);
    expect(report.reclaimed).toEqual([]);
    expect(report.failed).toBe(0);
  });

  it("候选池 SQL：三类排除 + FIFO 升序 + 批上限参数化", async () => {
    await runStorageGc();
    expect(mocks.queryRaw).toHaveBeenCalledTimes(2);
    const sql = mocks.queryRaw.mock.calls[0][0] as Prisma.Sql;
    expect(sql.text).toContain("fo.ext LIKE '.%'");
    expect(sql.text).toContain("NOT EXISTS (SELECT 1 FROM file_refs fr");
    expect(sql.text).toContain("NOT EXISTS (SELECT 1 FROM agent_messages am");
    expect(sql.text).toContain("ORDER BY fo.updated_at ASC");
    expect(sql.text).toContain("LIMIT");
    expect(sql.values).toEqual([expect.any(Date), 500]);
  });

  it("排除量统计与候选查询同一 WHERE 前置条件，三类计数照常上报", async () => {
    setRawResponses(
      [row(HASH_A)],
      { unlocatable: 1n, ledger_protected: 2n, agent_protected: 3n },
    );

    const report = await runStorageGc();
    expect(report.candidates).toBe(1);
    expect(report.unlocatable).toBe(1);
    expect(report.ledgerProtected).toBe(2);
    expect(report.agentProtected).toBe(3);
    const countSql = mocks.queryRaw.mock.calls[1][0] as Prisma.Sql;
    expect(countSql.text).toContain("COUNT(*) FILTER");
    expect(countSql.text).toContain("ref_count <= 0");
  });

  it("dry-run 只列出将回收项，不删行不删文件", async () => {
    setRawResponses([row(HASH_A)]);

    const report = await runStorageGc();
    expect(report.dryRun).toBe(true);
    expect(report.reclaimed).toEqual([
      { userId: "01900000-0000-7000-8000-000000000003", hash: HASH_A, key: `01900000-0000-7000-8000-000000000003/${HASH_A.slice(0, 2)}/${HASH_A}.png`, size: 100 },
    ]);
    expect(mocks.fileObjectDelete).not.toHaveBeenCalled();
    expect(mocks.del).not.toHaveBeenCalled();
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
});

describe("runStorageGc 实删", () => {
  beforeEach(() => {
    resetTestSettings({ "storage.gc_dry_run": false });
  });

  it("终检通过：事务内 FOR UPDATE 锁行并检查引用后删对象、删行，计入回收", async () => {
    setRawResponses([row(HASH_A)]);
    let seenQueryRaw: ReturnType<typeof vi.fn> | null = null;
    let seenTxDelete: typeof mocks.fileObjectDelete | null = null;
    mocks.transaction.mockImplementation(async (fn: (tx: unknown) => Promise<boolean>) => {
      const made = makeTx();
      seenQueryRaw = made.txQueryRaw;
      seenTxDelete = made.txDelete;
      return fn(made.tx);
    });

    const report = await runStorageGc();
    expect(mocks.transaction).toHaveBeenCalledTimes(1);
    expect(txCalls()[0].opts).toEqual({ timeout: 60_000 });
    expect(seenTxDelete).toHaveBeenCalledWith({
      where: { userId_hash: { userId: "01900000-0000-7000-8000-000000000003", hash: HASH_A } },
    });
    expect(mocks.del).toHaveBeenCalledWith(`01900000-0000-7000-8000-000000000003/${HASH_A.slice(0, 2)}/${HASH_A}.png`);
    expect(mocks.fileObjectDelete).toHaveBeenCalledTimes(1);
    // 第 1 次查询锁行终检（FOR UPDATE + 用户/hash），第 2 次查账本与 Agent 引用
    const queryRaw = seenQueryRaw as unknown as ReturnType<typeof vi.fn>;
    expect(queryRaw).toHaveBeenCalledTimes(2);
    const [lockSql, refSql] = queryRaw.mock.calls.map((call) => call[0] as Prisma.Sql);
    expect(lockSql.text).toContain("FOR UPDATE");
    expect(lockSql.text).toContain("ref_count");
    expect(lockSql.text).toContain("updated_at");
    expect(refSql.text).toContain("ledger_ref");
    expect(refSql.text).toContain("agent_ref");
    expect(report.skipped).toBe(0);
    expect(report.failed).toBe(0);
    expect(report.reclaimed).toHaveLength(1);
  });

  it("终检发现 ref_count 已回来：放弃回收，保留行", async () => {
    setRawResponses([row(HASH_A)]);
    const made = makeTx({ locked: [{ ref_count: 1, updated_at: OLD_UPDATED_AT }] });
    mocks.transaction.mockImplementation(async (fn: (tx: unknown) => Promise<boolean>) => fn(made.tx));

    const report = await runStorageGc();
    expect(made.txDelete).not.toHaveBeenCalled();
    expect(mocks.del).not.toHaveBeenCalled();
    expect(made.txQueryRaw).toHaveBeenCalledTimes(1);
    expect(report.skipped).toBe(1);
    expect(report.failed).toBe(0);
  });

  it("终检发现上传预留刷新了 updated_at（未超宽限期）：放弃回收，保留行", async () => {
    setRawResponses([row(HASH_A)]);
    const made = makeTx({
      locked: [{ ref_count: 0, updated_at: new Date(Date.now() + 60_000) }],
    });
    mocks.transaction.mockImplementation(async (fn: (tx: unknown) => Promise<boolean>) => fn(made.tx));

    const report = await runStorageGc();
    expect(made.txDelete).not.toHaveBeenCalled();
    expect(mocks.del).not.toHaveBeenCalled();
    expect(made.txQueryRaw).toHaveBeenCalledTimes(1);
    expect(report.skipped).toBe(1);
  });

  it("终检发现行已被删除：放弃回收", async () => {
    setRawResponses([row(HASH_A)]);
    const made = makeTx({ locked: [] });
    mocks.transaction.mockImplementation(async (fn: (tx: unknown) => Promise<boolean>) => fn(made.tx));

    const report = await runStorageGc();
    expect(made.txDelete).not.toHaveBeenCalled();
    expect(mocks.del).not.toHaveBeenCalled();
    expect(report.skipped).toBe(1);
  });

  it("终检发现账本出现新行：放弃回收，保留行", async () => {
    setRawResponses([row(HASH_A)]);
    const made = makeTx({ refs: [{ ledger_ref: true, agent_ref: false }] });
    mocks.transaction.mockImplementation(async (fn: (tx: unknown) => Promise<boolean>) => fn(made.tx));

    const report = await runStorageGc();
    expect(made.txDelete).not.toHaveBeenCalled();
    expect(mocks.del).not.toHaveBeenCalled();
    expect(report.skipped).toBe(1);
  });

  it("终检发现 Agent 消息仍有引用：放弃回收，保留行", async () => {
    setRawResponses([row(HASH_A)]);
    const made = makeTx({ refs: [{ ledger_ref: false, agent_ref: true }] });
    mocks.transaction.mockImplementation(async (fn: (tx: unknown) => Promise<boolean>) => fn(made.tx));

    const report = await runStorageGc();
    expect(made.txDelete).not.toHaveBeenCalled();
    expect(mocks.del).not.toHaveBeenCalled();
    expect(report.skipped).toBe(1);
  });

  it("多个候选逐一处理，互不影响", async () => {
    setRawResponses([row(HASH_A), row(HASH_B)]);
    let call = 0;
    mocks.transaction.mockImplementation(async (fn: (tx: unknown) => Promise<boolean>) => {
      call += 1;
      const refCount = call === 1 ? 0 : 1; // 第二个候选引用已回来
      return fn(makeTx({ locked: [{ ref_count: refCount, updated_at: OLD_UPDATED_AT }] }).tx);
    });

    const report = await runStorageGc();
    expect(mocks.del).toHaveBeenCalledTimes(1);
    expect(report.skipped).toBe(1);
    expect(report.failed).toBe(0);
    // 实删失败的候选不计入 reclaimed（reclaimed 只含真正回收成功的条目）
    expect(report.reclaimed).toHaveLength(1);
  });

  it("对象删除失败回滚保留行并记 failed，不中断后续候选", async () => {
    setRawResponses([row(HASH_A), row(HASH_B)]);
    let call = 0;
    mocks.transaction.mockImplementation(async (fn: (tx: unknown) => Promise<boolean>) => {
      call += 1;
      if (call === 1) {
        return fn(makeTx({ deleteError: new Error("s3 delete failed") }).tx);
      }
      return fn(makeTx().tx);
    });

    const report = await runStorageGc();
    expect(report.failed).toBe(1);
    expect(report.skipped).toBe(0);
    expect(report.reclaimed).toEqual([
      { userId: "01900000-0000-7000-8000-000000000003", hash: HASH_B, key: `01900000-0000-7000-8000-000000000003/${HASH_B.slice(0, 2)}/${HASH_B}.png`, size: 100 },
    ]);
    // 第一个候选中 delete 抛错后未执行 tx.fileObject.delete；第二个候选正常删除
    expect(mocks.fileObjectDelete).toHaveBeenCalledTimes(1);
    expect(mocks.fileObjectDelete).toHaveBeenCalledWith({
      where: { userId_hash: { userId: "01900000-0000-7000-8000-000000000003", hash: HASH_B } },
    });
    // 失败的候选不触发源对象后的产物回收 / 残留 stat 检查之外的副作用
    expect(mocks.del).toHaveBeenCalledTimes(2);
  });

  it("事务本身抛错（如锁超时/连接中断）计入 failed，不影响后续候选", async () => {
    setRawResponses([row(HASH_A), row(HASH_B)]);
    mocks.transaction
      .mockRejectedValueOnce(new Error("transaction timeout"))
      .mockImplementation(async (fn: (tx: unknown) => Promise<boolean>) => fn(makeTx().tx));

    const report = await runStorageGc();
    expect(report.failed).toBe(1);
    expect(report.skipped).toBe(0);
    expect(report.reclaimed).toHaveLength(1);
    expect(report.reclaimed[0].hash).toBe(HASH_B);
  });
});

describe("runGcCycle 四阶段独立成败（specs/storage/derived-deletion-linkage.md 规则 4、storage-provider-portability.md 规则 3.2）", () => {
  let gcMetric: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    mocks.sweepStaging.mockResolvedValue(0);
    mocks.sweepDerived.mockResolvedValue(0);
    mocks.sweepProbe.mockResolvedValue(0);
    gcMetric = vi.spyOn(metrics, "storageGcRun").mockImplementation(() => {});
  });
  afterEach(() => {
    gcMetric.mockRestore();
  });

  it("引用回收失败不拖累三路清扫", async () => {
    mocks.queryRaw.mockReset();
    mocks.queryRaw.mockRejectedValue(new Error("db down"));
    mocks.sweepStaging.mockResolvedValue(2);
    mocks.sweepDerived.mockResolvedValue(5);
    mocks.sweepProbe.mockResolvedValue(1);

    await expect(runGcCycle()).resolves.toEqual({
      gc: null,
      gcError: expect.stringContaining("db down"),
      swept: 2,
      sweepError: null,
      derivedSwept: 5,
      derivedSweepError: null,
      probeSwept: 1,
      probeSweepError: null,
    });
  });

  it("指标终态按阶段成败聚合：全成 ok、部分成 partial、全败 failed", async () => {
    // 四阶段全成
    await runGcCycle();
    expect(gcMetric).toHaveBeenLastCalledWith("ok", 0);

    // 一个阶段失败：partial 必须可告警，不能被 ok 吞掉（日志不聚合，静默失败等于漏报）
    mocks.sweepStaging.mockRejectedValueOnce(new Error("s3 down"));
    await runGcCycle();
    expect(gcMetric).toHaveBeenLastCalledWith("partial", 0);

    // 四个阶段全败
    mocks.queryRaw.mockReset();
    mocks.queryRaw.mockRejectedValue(new Error("db down"));
    mocks.sweepStaging.mockRejectedValue(new Error("s3 down"));
    mocks.sweepDerived.mockRejectedValue(new Error("list failed"));
    mocks.sweepProbe.mockRejectedValue(new Error("probe list failed"));
    await runGcCycle();
    expect(gcMetric).toHaveBeenLastCalledWith("failed", 0);
  });

  it("回收字节只计真正删除的部分：dry-run 列出候选但记 0", async () => {
    setRawResponses([row(HASH_A)]);
    await runGcCycle();
    expect(gcMetric).toHaveBeenLastCalledWith("ok", 0);

    // 同一份候选在实删模式下计入字节：试运行没有真的删除，不能虚报回收量
    resetTestSettings({ "storage.gc_dry_run": false });
    setRawResponses([row(HASH_A)]);
    passTransactions();
    await runGcCycle();
    expect(gcMetric).toHaveBeenLastCalledWith("ok", 100);
  });

  it("staging 清扫失败不拖累引用回收与派生清扫", async () => {
    setRawResponses([]);
    mocks.sweepStaging.mockRejectedValue(new Error("s3 down"));
    mocks.sweepDerived.mockResolvedValue(5);

    const result = await runGcCycle();
    expect(result.gc).not.toBeNull();
    expect(result.swept).toBeNull();
    expect(result.sweepError).toContain("s3 down");
    expect(result.derivedSwept).toBe(5);
    expect(result.derivedSweepError).toBeNull();
  });

  it("派生清扫失败独立记录，不拖累前两阶段", async () => {
    setRawResponses([]);
    mocks.sweepStaging.mockResolvedValue(1);
    mocks.sweepDerived.mockRejectedValue(new Error("list failed"));

    const result = await runGcCycle();
    expect(result.gc).not.toBeNull();
    expect(result.swept).toBe(1);
    expect(result.derivedSwept).toBeNull();
    expect(result.derivedSweepError).toContain("list failed");
    expect(result.probeSwept).toBe(0);
    expect(result.probeSweepError).toBeNull();
  });

  it("探测残留清扫失败独立记录，不拖累前三阶段", async () => {
    setRawResponses([]);
    mocks.sweepStaging.mockResolvedValue(1);
    mocks.sweepDerived.mockResolvedValue(2);
    mocks.sweepProbe.mockRejectedValue(new Error("probe list down"));

    const result = await runGcCycle();
    expect(result.gc).not.toBeNull();
    expect(result.swept).toBe(1);
    expect(result.derivedSwept).toBe(2);
    expect(result.probeSwept).toBeNull();
    expect(result.probeSweepError).toContain("probe list down");
  });
});
