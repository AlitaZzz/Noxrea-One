/**
 * 系统设置页面元数据：页签 / 分组 / 键归属 / 单位与数值约束校验。
 *
 * 服务端注册表（server/core/settings/registry.ts）是全部 63 个键的唯一权威：
 * 控件类型、枚举选项、生效方式、密钥标记与数值约束一律取自接口返回的 AdminSettingItem，
 * 本文件只负责展示层的分组归属、文案键、单位与输入合法性判定；未知键归入「其他」页签，绝不隐藏。
 */
import type { AdminSettingNumericConstraints } from "./types";

export type AdminSettingsTabId =
  | "auth"
  | "network"
  | "upload"
  | "media"
  | "worker"
  | "storage"
  | "other";

export interface AdminSettingsGroupDef {
  id: string;
  keys: readonly string[];
}

export interface AdminSettingsTabDef {
  id: AdminSettingsTabId;
  groups: readonly AdminSettingsGroupDef[];
}

export const ADMIN_SETTINGS_TABS: readonly AdminSettingsTabDef[] = [
  {
    id: "auth",
    groups: [
      { id: "account", keys: ["auth.registration_enabled", "auth.token_ttl_minutes"] },
      {
        id: "rateLimit",
        keys: [
          "rate_limit.login_ip_max_requests",
          "rate_limit.login_window_seconds",
          "rate_limit.register_ip_max_requests",
          "rate_limit.register_window_seconds",
          "rate_limit.generate_user_max_requests",
          "rate_limit.generate_window_seconds",
          "rate_limit.media_edit_user_max_requests",
          "rate_limit.media_edit_window_seconds",
        ],
      },
    ],
  },
  {
    id: "network",
    groups: [
      {
        id: "proxies",
        keys: ["network.trusted_proxy_cidrs", "network.ssrf_allowed_internal_hosts"],
      },
      {
        id: "outboundProxy",
        keys: ["network.outbound_proxy_enabled", "network.outbound_proxy_url"],
      },
      { id: "publicBase", keys: ["network.public_base_url"] },
    ],
  },
  {
    id: "upload",
    groups: [
      {
        id: "uploadLimits",
        keys: [
          "upload.max_file_mb",
          "upload.batch_max_files",
          "upload.batch_max_concurrent",
          "upload.batch_max_pending",
        ],
      },
    ],
  },
  {
    id: "media",
    groups: [
      {
        id: "heavy",
        keys: [
          "media.ffmpeg_heavy_max_concurrency",
          "media.ffmpeg_heavy_max_pending",
          "media.ffmpeg_heavy_max_wait_seconds",
          "media.ffmpeg_heavy_user_max_concurrency",
          "media.ffmpeg_heavy_user_max_pending",
        ],
      },
      {
        id: "light",
        keys: [
          "media.ffmpeg_light_max_concurrency",
          "media.ffmpeg_light_max_pending",
          "media.ffmpeg_light_max_wait_seconds",
        ],
      },
      {
        id: "sharp",
        keys: [
          "media.sharp_max_concurrency",
          "media.sharp_max_pending",
          "media.sharp_max_wait_seconds",
        ],
      },
      {
        id: "rendition",
        keys: ["media.rendition_worker_concurrency", "media.rendition_superseded_ttl_hours"],
      },
    ],
  },
  {
    id: "worker",
    groups: [
      {
        id: "worker",
        keys: [
          "worker.max_concurrency",
          "worker.api_timeout_seconds",
          "worker.stuck_timeout_minutes",
          "worker.zombie_scan_interval_seconds",
          "worker.max_retries",
          "worker.drain_timeout_seconds",
          "worker.async_poll_interval_seconds",
          "worker.async_poll_max_attempts",
          "worker.async_poll_initial_delay_seconds",
        ],
      },
      {
        id: "http",
        keys: [
          "http.download_timeout_seconds",
          "http.poll_timeout_seconds",
          "http.api_timeout_seconds",
          "http.body_idle_timeout_seconds",
          "http.download_total_timeout_seconds",
        ],
      },
    ],
  },
  {
    id: "storage",
    groups: [
      {
        id: "gc",
        keys: [
          "storage.gc_dry_run",
          "storage.gc_grace_hours",
          "storage.gc_interval_seconds",
          "storage.gc_startup_delay_seconds",
          "storage.gc_batch_size",
        ],
      },
      {
        id: "retention",
        keys: [
          "storage.derived_ttl_hours",
          "storage.staging_max_age_hours",
          "storage.quota.default_mb",
        ],
      },
      {
        id: "backend",
        keys: [
          "storage.backend",
          "storage.s3.provider",
          "storage.s3.endpoint",
          "storage.s3.bucket",
          "storage.s3.region",
          "storage.s3.prefix",
          "storage.s3.access_key_id",
          "storage.s3.secret_access_key",
        ],
      },
      { id: "upstream", keys: ["storage.upstream_ref_delivery"] },
    ],
  },
  {
    id: "other",
    groups: [],
  },
];

export type AdminSettingsUnit = "minutes" | "seconds" | "hours" | "mb" | "items" | "batches" | "rows" | "times";

/** 键 → 单位文案键（admin.settings.units.<unit>）；无合适单位的数字键不列入 */
export const ADMIN_SETTING_UNITS: Readonly<Record<string, AdminSettingsUnit>> = {
  "auth.token_ttl_minutes": "minutes",
  "rate_limit.login_window_seconds": "seconds",
  "rate_limit.register_window_seconds": "seconds",
  "rate_limit.generate_window_seconds": "seconds",
  "rate_limit.media_edit_window_seconds": "seconds",
  "upload.max_file_mb": "mb",
  "upload.batch_max_files": "items",
  "upload.batch_max_concurrent": "batches",
  "upload.batch_max_pending": "batches",
  "media.ffmpeg_heavy_max_wait_seconds": "seconds",
  "media.ffmpeg_heavy_user_max_pending": "items",
  "media.ffmpeg_heavy_max_pending": "items",
  "media.ffmpeg_light_max_wait_seconds": "seconds",
  "media.ffmpeg_light_max_pending": "items",
  "media.sharp_max_wait_seconds": "seconds",
  "media.sharp_max_pending": "items",
  "media.rendition_superseded_ttl_hours": "hours",
  "worker.api_timeout_seconds": "seconds",
  "worker.stuck_timeout_minutes": "minutes",
  "worker.zombie_scan_interval_seconds": "seconds",
  "worker.max_retries": "times",
  "worker.drain_timeout_seconds": "seconds",
  "worker.async_poll_interval_seconds": "seconds",
  "worker.async_poll_max_attempts": "times",
  "worker.async_poll_initial_delay_seconds": "seconds",
  "http.download_timeout_seconds": "seconds",
  "http.poll_timeout_seconds": "seconds",
  "http.api_timeout_seconds": "seconds",
  "http.body_idle_timeout_seconds": "seconds",
  "http.download_total_timeout_seconds": "seconds",
  "storage.gc_grace_hours": "hours",
  "storage.gc_interval_seconds": "seconds",
  "storage.gc_startup_delay_seconds": "seconds",
  "storage.gc_batch_size": "rows",
  "storage.derived_ttl_hours": "hours",
  "storage.staging_max_age_hours": "hours",
  "storage.quota.default_mb": "mb",
};

const KEY_META: ReadonlyMap<string, { tab: AdminSettingsTabId; group: string }> = new Map(
  ADMIN_SETTINGS_TABS.flatMap((tab) =>
    tab.groups.flatMap((group) => group.keys.map((key) => [key, { tab: tab.id, group: group.id }] as const)),
  ),
);

export function settingTabOf(key: string): AdminSettingsTabId {
  return KEY_META.get(key)?.tab ?? "other";
}

const TAB_IDS: ReadonlySet<string> = new Set(ADMIN_SETTINGS_TABS.map((tab) => tab.id));

export function isAdminSettingsTabId(value: string): value is AdminSettingsTabId {
  return TAB_IDS.has(value);
}

/** 返回键所属分组 id；未知键返回 null（由 UI 回退到「其他」） */
export function settingGroupOf(key: string): string | null {
  return KEY_META.get(key)?.group ?? null;
}

export function settingUnitOf(key: string): AdminSettingsUnit | null {
  return ADMIN_SETTING_UNITS[key] ?? null;
}

/**
 * 数值输入草稿是否满足注册表下发的数值约束（与 NumberInput 的 validate 契约一致：null 非法）。
 * `numeric` 缺失时只要求为有限数值；整数约束按安全整数判定，与服务端文本解析口径一致。
 */
export function isValidSettingNumber(
  value: number | null,
  numeric: AdminSettingNumericConstraints | undefined,
): boolean {
  if (value === null) return false;
  if (!numeric) return true;
  if (numeric.integer && !Number.isSafeInteger(value)) return false;
  if (numeric.minExclusive ? value <= numeric.min : value < numeric.min) return false;
  return value <= numeric.max;
}
