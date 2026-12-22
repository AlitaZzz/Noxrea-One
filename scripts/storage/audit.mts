/**
 * 全 bucket 审计（specs/storage/storage-s3-backend.md 业务规则 9，低频人工触发）：
 * 存储后端与 file_objects / media_renditions / 灵感封面（inspiration_entries.cover_key）
 * 全量对账，兜底 GC「先删 DB 行后删对象」窗口的崩溃残留与异常路径孤儿。
 * 不作为定时任务（大 bucket 全量 List 昂贵）。
 *
 * 只读：不修改 bucket 与数据库，孤儿 / 缺失清单由人工决定处置。
 * 分类与对账口径集中在 server/services/storage/audit.ts（纯计算，可直接单测）。
 *
 * 部分引导（loadConfig → 迁移 → 设置 → 存储后端 + 探测），不复用 bootstrap()：
 * 那会清空 _tmp 并挂载 GC 定时器——审计可与运行中服务并行，不得触碰在途临时文件。
 *
 * 用法：npm run storage:audit；发现异常时退出码 1（可脚本化感知）。
 */
import { prisma } from "@server/core/database/client";
import { hoursToMs } from "@server/core/duration";
import { getSetting } from "@server/core/settings";
import { bootstrapCliStorage } from "./cli-bootstrap.mts";
import { buildStorageKey, getStorageBackend } from "@server/services/storage/service";
import { auditStorageObjects } from "@server/services/storage/audit";

async function main(): Promise<void> {
  await bootstrapCliStorage();
  const backend = getStorageBackend();

  const objects = await backend.list("");
  const rows = await prisma.fileObject.findMany({
    select: { userId: true, hash: true, ext: true },
  });
  const renditionRows = await prisma.mediaRendition.findMany({
    select: { storageKey: true, status: true },
  });
  const coverRows = await prisma.inspirationEntry.findMany({
    where: { coverKey: { not: null } },
    select: { coverKey: true },
    distinct: ["coverKey"],
  });

  const result = auditStorageObjects({
    objects,
    mainKeys: rows.map((r) => buildStorageKey(r.userId, r.hash, r.ext)),
    renditions: renditionRows,
    inspirationCoverKeys: coverRows.flatMap((row) => (row.coverKey ? [row.coverKey] : [])),
    stagingCutoffMs: Date.now() - hoursToMs(getSetting("storage.staging_max_age_hours")),
  });

  const lines: string[] = [
    `backend=${getSetting("storage.backend")} bucket 对象=${objects.length} file_objects 行=${rows.length} 灵感封面引用=${coverRows.length}`,
    "",
    `[主对象] 对账一致 ${result.mainOk}`,
    `[主对象] 孤儿（bucket 有 / DB 无）${result.orphanMain.length}`,
    ...result.orphanMain.map((k) => `  ORPHAN ${k}`),
    `[主对象] 缺失（DB 有 / bucket 无）${result.missingMain.length}`,
    ...result.missingMain.map((k) => `  MISSING ${k}`),
    `[staging] 在途 ${result.stagingFresh.length} / 超龄残留 ${result.stagingStale.length}`,
    ...result.stagingStale.map((k) => `  STALE_STAGING ${k}`),
    ...result.derivedCounts.map((d) => `[派生] ${d.prefix} ${d.count}`),
    `[_renditions] 对账一致 ${result.renditionOk}`,
    `[_renditions] 孤儿（bucket 有 / 登记无）${result.orphanRenditions.length}`,
    ...result.orphanRenditions.map((k) => `  ORPHAN_RENDITION ${k}`),
    `[_renditions] 缺失（ready 行 / bucket 无）${result.missingRenditions.length}`,
    ...result.missingRenditions.map((k) => `  MISSING_RENDITION ${k}`),
    `[灵感封面] 对账一致 ${result.inspirationCoverOk}`,
    `[灵感封面] 孤儿（bucket 有 / 条目无引用）${result.orphanInspirationCovers.length}`,
    ...result.orphanInspirationCovers.map((k) => `  ORPHAN_INSPIRATION_COVER ${k}`),
    `[灵感封面] 缺失（条目 cover_key / bucket 无）${result.missingInspirationCovers.length}`,
    ...result.missingInspirationCovers.map((k) => `  MISSING_INSPIRATION_COVER ${k}`),
    `[旧产物根] ${result.legacyRenditions.length}`,
    ...result.legacyRenditions.map((k) => `  LEGACY_RENDITION ${k}`),
    `[未知 key] ${result.unknown.length}`,
    ...result.unknown.map((k) => `  UNKNOWN ${k}`),
  ];
  console.log(lines.join("\n"));

  if (result.problems > 0) {
    console.error(`审计发现 ${result.problems} 项异常，请人工核对处置清单`);
    process.exitCode = 1;
  } else {
    console.log("审计通过：无孤儿 / 缺失 / 超龄 staging / 遗留产物 / 未知对象");
  }
}

main().catch((err) => {
  console.error("审计执行失败：", err instanceof Error ? err.message : err);
  process.exit(1);
});
