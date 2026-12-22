/**
 * 灵感域服务端常量（specs/platform/inspiration-hub.md 技术影响）。
 * 全部为代码常量，不写入 system_settings。
 */

/** 调度 / 对账 / 保留清理 tick */
export const INSPIRATION_SWEEP_INTERVAL_MS = 60_000;
/** feed 单请求超时 */
export const INSPIRATION_FEED_TIMEOUT_MS = 30_000;
/** 单次运行总超时 */
export const INSPIRATION_RUN_TIMEOUT_MS = 5 * 60_000;
/** 滞留运行判定（2 × 运行超时） */
export const INSPIRATION_STALE_RUN_MS = 2 * INSPIRATION_RUN_TIMEOUT_MS;
/** 封面单图超时 */
export const INSPIRATION_COVER_TIMEOUT_MS = 15_000;
/** Worker 并发：同时最多 2 个来源同步 */
export const INSPIRATION_SYNC_CONCURRENCY = 2;
/** 封面下载与转码共享并发上限 */
export const INSPIRATION_COVER_CONCURRENCY = 4;
/** 每来源运行记录保留条数 / 时长（先到为准） */
export const INSPIRATION_RUN_RETENTION_COUNT = 50;
export const INSPIRATION_RUN_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
/** 孤立封面清理周期与宽限期 */
export const INSPIRATION_COVER_CLEANUP_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const INSPIRATION_COVER_CLEANUP_GRACE_MS = 24 * 60 * 60 * 1000;
/** 试抓取限频：每管理员每分钟 10 次 */
export const INSPIRATION_TEST_FETCH_MAX_PER_MINUTE = 10;
export const INSPIRATION_TEST_FETCH_WINDOW_SECONDS = 60;
/** 出站重定向上限 */
export const INSPIRATION_MAX_REDIRECTS = 3;
/** 受控 User-Agent（不携带任何凭据） */
export const INSPIRATION_USER_AGENT = "NoxreaInspirationBot/1.0 (+inspiration-hub)";
