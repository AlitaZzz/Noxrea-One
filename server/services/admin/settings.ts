/**
 * 管理后台系统设置读写（specs/platform/admin-console.md 规则 6，D3）。
 *
 * - 读取：按注册表顺序返回全部 63 个键的当前库值 + 元数据（生效方式 / 密钥 / 控件类型 / 数值约束）；
 *   密钥键向 admin 返回原值（前端默认掩码展示，路由响应禁止缓存）。
 * - 保存：仅接受已变更键；逐键按注册表校验 + storage.backend = s3 时跨项必填校验
 *   （复用 missingS3ConnectionSettings，缺失键名随错误返回）；业务写入与审计同事务；
 *   事务提交后本进程重读快照并通知其他实例（失败只记日志，不回滚写入）。
 */
import { prisma } from "@server/core/database/client";
import { withTransaction } from "@server/core/database/transaction";
import { logEvent } from "@server/core/logger/utils";
import {
  SETTING_DEFS,
  type SettingApplyMode,
  type SettingKey,
  type SettingKind,
  type SettingNumericConstraints,
} from "@server/core/settings/registry";
import { missingS3ConnectionSettings } from "@server/core/settings/s3";
import { notifySettingsChanged } from "@server/services/settings/runtime";
import { AUDIT_REDACTED, writeAdminAuditTx } from "./audit";
import { AdminError } from "./errors";

const SETTING_KEYS = Object.keys(SETTING_DEFS) as SettingKey[];

export interface AdminSettingItem {
  key: SettingKey;
  /** 库中当前文本（密钥键亦返回原值，由前端默认掩码展示） */
  value: string;
  /** 库中值是否非空 */
  configured: boolean;
  default: string;
  apply: SettingApplyMode;
  secret: boolean;
  kind: SettingKind;
  options?: readonly string[];
  /** 数值型设置的约束元数据（仅 kind === "number"） */
  numeric?: SettingNumericConstraints;
}

export interface AdminSettingsResponse {
  items: AdminSettingItem[];
  hotCount: number;
  restartCount: number;
}

export async function listAdminSettings(): Promise<AdminSettingsResponse> {
  const rows = await prisma.systemSetting.findMany({ select: { key: true, value: true } });
  const stored = new Map(rows.map((r) => [r.key, r.value]));

  const items = SETTING_KEYS.map((key): AdminSettingItem => {
    const def = SETTING_DEFS[key];
    const raw = stored.get(key) ?? String(def.default);
    return {
      key,
      value: raw,
      configured: raw !== "",
      default: String(def.default),
      apply: def.apply,
      secret: def.secret,
      kind: def.kind,
      ...(def.options ? { options: def.options } : {}),
      ...(def.numeric ? { numeric: def.numeric } : {}),
    };
  });

  const restartCount = SETTING_KEYS.filter((key) => SETTING_DEFS[key].apply === "restart").length;
  return { items, hotCount: SETTING_KEYS.length - restartCount, restartCount };
}

export interface SaveAdminSettingsInput {
  operatorId: number;
  changes: Record<string, string>;
  ip: string | null;
}

export interface SaveAdminSettingsResult {
  saved: SettingKey[];
  restartRequired: boolean;
}

export async function saveAdminSettings(
  input: SaveAdminSettingsInput,
): Promise<SaveAdminSettingsResult> {
  const entries = Object.entries(input.changes);
  if (entries.length === 0) throw new AdminError(422, "common.invalid_request");

  const unknownKeys = entries
    .map(([key]) => key)
    .filter((key) => !Object.prototype.hasOwnProperty.call(SETTING_DEFS, key));
  if (unknownKeys.length > 0) {
    throw new AdminError(422, "admin.settings_invalid", { keys: unknownKeys.join(", ") });
  }

  const submitted = new Map<SettingKey, string>();
  for (const [key, value] of entries as Array<[SettingKey, string]>) {
    // 密钥键空串 = 未提交 / 保持原值：不支持经后台显式清空密钥
    if (SETTING_DEFS[key].secret && value === "") continue;
    submitted.set(key, value);
  }
  if (submitted.size === 0) throw new AdminError(422, "common.invalid_request");

  let saved: SettingKey[] = [];

  await withTransaction(async (tx) => {
    const rows = await tx.systemSetting.findMany({ select: { key: true, value: true } });
    const stored = new Map(rows.map((r) => [r.key, r.value]));
    const rawOf = (key: SettingKey): string => stored.get(key) ?? String(SETTING_DEFS[key].default);

    // 1) 逐键按注册表校验并规范化（存规范化文本，与播种 / 读取同一口径）
    const invalidKeys: string[] = [];
    const normalized = new Map<SettingKey, string>();
    for (const [key, raw] of submitted) {
      const parsed = SETTING_DEFS[key].schema.safeParse(raw);
      if (!parsed.success) {
        invalidKeys.push(key);
        continue;
      }
      normalized.set(key, String(parsed.data));
    }
    if (invalidKeys.length > 0) {
      throw new AdminError(422, "admin.settings_invalid", { keys: invalidKeys.join(", ") });
    }

    // 2) 跨项必填校验：候选值 = 本次提交（已规范化）覆盖库中现值
    const candidateBackend = normalized.get("storage.backend") ?? rawOf("storage.backend");
    if (candidateBackend === "s3") {
      const missing = missingS3ConnectionSettings({
        endpoint: normalized.get("storage.s3.endpoint") ?? rawOf("storage.s3.endpoint"),
        bucket: normalized.get("storage.s3.bucket") ?? rawOf("storage.s3.bucket"),
        region: normalized.get("storage.s3.region") ?? rawOf("storage.s3.region"),
        accessKeyId: normalized.get("storage.s3.access_key_id") ?? rawOf("storage.s3.access_key_id"),
        secretAccessKey:
          normalized.get("storage.s3.secret_access_key") ?? rawOf("storage.s3.secret_access_key"),
      });
      if (missing.length > 0) {
        throw new AdminError(422, "admin.s3_settings_missing", { keys: missing.join(", ") });
      }
    }

    // 3) 仅实际发生变化的键写库并进入审计摘要（并发下以事务内读到的值为准）
    const actual: SettingKey[] = [];
    for (const [key, value] of normalized) {
      if (rawOf(key) !== value) actual.push(key);
    }
    if (actual.length === 0) throw new AdminError(422, "common.invalid_request");

    const before: Record<string, string> = {};
    const after: Record<string, string> = {};
    for (const key of actual) {
      const def = SETTING_DEFS[key];
      const prev = rawOf(key);
      const next = normalized.get(key)!;
      before[key] = def.secret ? AUDIT_REDACTED : prev;
      after[key] = def.secret ? AUDIT_REDACTED : next;
      await tx.systemSetting.update({ where: { key }, data: { value: next } });
    }

    await writeAdminAuditTx(tx, {
      operatorId: input.operatorId,
      action: "settings.save",
      targetType: "settings",
      targetId: "system_settings",
      before,
      after,
      ip: input.ip,
    });

    saved = actual;
  });

  const restartRequired = saved.some((key) => SETTING_DEFS[key].apply === "restart");
  logEvent("settings", { stage: "admin_saved", keys: saved, restartRequired });

  // 事务已提交：本进程重读快照 + 跨进程通知；通知失败只记日志，不回滚写入
  await notifySettingsChanged();

  return { saved, restartRequired };
}
