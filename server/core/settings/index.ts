/**
 * 系统设置：启动时把注册表中缺失的键以默认值写入 system_settings，
 * 随后读成进程内只读快照，业务侧通过同步的 getSetting() 读取。
 * 运行期不回退读 env；快照由 reloadSettings() 全量重读校验后整体替换引用
 * （specs/platform/system-settings-db.md 规则 4/5/7/8）。
 */
import { prisma } from "@server/core/database/client";
import { errText, logEvent } from "@server/core/logger/utils";
import { SETTING_DEFS, settingValueText, type SettingKey, type SettingValue } from "./registry";
import { missingS3ConnectionSettings } from "./s3";

type Snapshot = { readonly [K in SettingKey]: SettingValue<K> };

interface SettingRow {
  key: string;
  value: string;
  updatedAt: Date;
}

let snapshot: Snapshot | null = null;
/** 最近一次读库观察到的 system_settings 最新 updatedAt（兜底对账的比对标记，毫秒） */
let observedUpdatedAtMs: number | null = null;
/** 刷新单飞：并发触发共用进行中的读库；期间再次触发则排队一次补跑，避免丢通知 */
let reloadInFlight: Promise<boolean> | null = null;
let queuedReload: Promise<boolean> | null = null;

const KEYS = Object.keys(SETTING_DEFS) as SettingKey[];

function latestUpdatedAtMs(rows: SettingRow[]): number | null {
  let latest: number | null = null;
  for (const row of rows) {
    const ms = row.updatedAt.getTime();
    if (latest === null || ms > latest) latest = ms;
  }
  return latest;
}

interface ParseResult {
  values: Record<string, unknown>;
  issues: string[];
}

/**
 * 按注册表解析库中值并做跨项校验（storage.backend = s3 时必填连接键齐全）。
 * 跨界校验与逐键问题合并返回，调用方决定启动期抛错还是运行期拒收。
 */
function parseStoredValues(stored: Map<string, string>): ParseResult {
  const values: Record<string, unknown> = {};
  const issues: string[] = [];
  for (const key of KEYS) {
    const raw = stored.get(key);
    if (raw === undefined) {
      issues.push(`  - ${key}: missing from system_settings`);
      continue;
    }
    const parsed = SETTING_DEFS[key].schema.safeParse(raw);
    if (parsed.success) values[key] = parsed.data;
    else issues.push(`  - ${key}: ${parsed.error.issues.map((i) => i.message).join("; ")}`);
  }

  if (issues.length === 0 && values["storage.backend"] === "s3") {
    const missing = missingS3ConnectionSettings({
      endpoint: values["storage.s3.endpoint"] as string,
      bucket: values["storage.s3.bucket"] as string,
      region: values["storage.s3.region"] as string,
      accessKeyId: values["storage.s3.access_key_id"] as string,
      secretAccessKey: values["storage.s3.secret_access_key"] as string,
    });
    for (const key of missing) {
      issues.push(`  - ${key}: required when storage.backend = s3`);
    }
  }

  return { values, issues };
}

/** 幂等：补齐缺失键 → 按注册表校验并读入快照。库中值非法时启动失败并指明键名。 */
export async function initSettings(): Promise<void> {
  if (snapshot) return;

  const rows = await prisma.systemSetting.findMany({
    select: { key: true, value: true, updatedAt: true },
  });
  const stored = new Map(rows.map((r) => [r.key, r.value]));
  const missing = KEYS.filter((key) => !stored.has(key));
  let observedMs = latestUpdatedAtMs(rows);

  if (missing.length > 0) {
    // upsert + 空 update = 「不存在才写入」，已有记录绝不覆盖
    await prisma.$transaction(
      missing.map((key) =>
        prisma.systemSetting.upsert({
          where: { key },
          update: {},
          create: { key, value: settingValueText(SETTING_DEFS[key].default) },
        }),
      ),
    );
    for (const key of missing) stored.set(key, settingValueText(SETTING_DEFS[key].default));
    logEvent("settings", { stage: "seeded", keys: missing });
    const seededRows = await prisma.systemSetting.findMany({
      select: { key: true, value: true, updatedAt: true },
    });
    observedMs = latestUpdatedAtMs(seededRows);
  }

  const { values, issues } = parseStoredValues(stored);
  if (issues.length > 0) {
    throw new Error(`Invalid system settings:\n${issues.join("\n")}`);
  }

  snapshot = Object.freeze(values) as Snapshot;
  observedUpdatedAtMs = observedMs;
}

export function getSetting<K extends SettingKey>(key: K): SettingValue<K> {
  if (!snapshot) {
    throw new Error(`System settings are not initialized (reading "${key}"); call bootstrap() first`);
  }
  return snapshot[key];
}

async function doReload(): Promise<boolean> {
  let rows: SettingRow[];
  try {
    rows = await prisma.systemSetting.findMany({
      select: { key: true, value: true, updatedAt: true },
    });
  } catch (err) {
    logEvent("settings", {
      level: "error",
      stage: "reload_failed",
      reason: "db_read",
      error: errText(err),
    });
    return false;
  }

  // 先更新观察标记：校验失败也只在库再次变化时重试，避免兜底周期反复拒收刷日志
  observedUpdatedAtMs = latestUpdatedAtMs(rows);

  const { values, issues } = parseStoredValues(new Map(rows.map((r) => [r.key, r.value])));
  if (issues.length > 0) {
    logEvent("settings", { level: "error", stage: "reload_rejected", issues });
    return false;
  }

  const previous = snapshot;
  if (!previous) {
    throw new Error("System settings are not initialized; call initSettings() first");
  }

  // restart 键不参与热更新：新快照沿用当前运行值，库中新值仅在进程重启后的 initSettings 生效
  const next: Record<string, unknown> = {};
  for (const key of KEYS) {
    next[key] = SETTING_DEFS[key].apply === "restart" ? previous[key] : values[key];
  }
  snapshot = Object.freeze(next) as Snapshot;
  logEvent("settings", { stage: "reloaded" });
  return true;
}

/**
 * 运行期快照刷新：全量读库 → 校验（含 S3 跨项校验）→ 原子替换引用。
 * 校验失败或读库失败保留上次有效快照并记错误日志；并发触发合并为单飞，
 * 进行中再次触发会排队补跑一次。
 */
export function reloadSettings(): Promise<boolean> {
  if (!snapshot) {
    return Promise.reject(
      new Error("System settings are not initialized; call initSettings() first"),
    );
  }
  if (reloadInFlight) {
    queuedReload ??= reloadInFlight.then(() => {
      queuedReload = null;
      return reloadSettings();
    });
    return queuedReload;
  }
  const run = doReload().finally(() => {
    if (reloadInFlight === run) reloadInFlight = null;
  });
  reloadInFlight = run;
  return run;
}

/**
 * 兜底对账：比对 system_settings 最新 updatedAt 与最近观察标记，不一致才刷新。
 * 覆盖 Pub/Sub 断线 / 丢消息与应用外直接改库；读库失败返回 false 交由下一周期重试。
 */
export async function reconcileSettings(): Promise<boolean> {
  if (!snapshot) return false;
  let latestMs: number | null;
  try {
    const agg = await prisma.systemSetting.aggregate({ _max: { updatedAt: true } });
    latestMs = agg._max.updatedAt ? agg._max.updatedAt.getTime() : null;
  } catch (err) {
    logEvent("settings", {
      level: "warn",
      stage: "reconcile_probe_failed",
      error: errText(err),
    });
    return false;
  }
  if (latestMs === null) return false;
  if (observedUpdatedAtMs !== null && latestMs <= observedUpdatedAtMs) return false;
  return reloadSettings();
}

export type { SettingKey, SettingValue };
