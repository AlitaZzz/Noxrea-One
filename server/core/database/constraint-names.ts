/**
 * 业务代码依赖的 PostgreSQL 唯一索引名（定义于 prisma/migrations）。
 *
 * adapter-pg 的 P2002 只暴露索引名（见 errors.ts）。索引改名必须同步迁移、此处
 * 与所有调用方；真实库测试有意使用字面量，以锁定数据库中的实际索引名。
 */

/** users.username @unique（迁移 20261015061549_baseline） */
export const USERS_USERNAME_KEY = "users_username_key";

/** channel_models.(channel_id, upstream_model_key) @unique（迁移 20261220070419_admin-channels-models） */
export const CHANNEL_MODELS_CHANNEL_UPSTREAM_KEY = "channel_models_channel_id_upstream_model_key_key";

/** public_models.code @unique（迁移 20261220070419_admin-channels-models） */
export const PUBLIC_MODELS_CODE_KEY = "public_models_code_key";

/** model_options (model_id, lower(name)) 函数唯一索引（迁移 20261220070419_admin-channels-models） */
export const MODEL_OPTIONS_MODEL_LOWER_NAME_KEY = "model_options_model_id_lower_name_key";

/** inspiration_entries (source_id, external_id) @unique（迁移 20261222132924_add-inspiration-hub） */
export const INSPIRATION_ENTRIES_SOURCE_EXTERNAL_KEY = "inspiration_entries_source_id_external_id_key";

/** inspiration_sync_runs 同来源活跃运行部分唯一索引（迁移 20261222132924_add-inspiration-hub） */
export const INSPIRATION_SYNC_RUNS_ACTIVE_SOURCE_KEY = "inspiration_sync_runs_active_source_key";
