/**
 * 资产库前后端共享契约：资产类型词表、批量上限、名称长度与分页游标编解码。
 * 只包含值契约，不依赖 zod 或任何运行环境。
 */
import { PG_INT_MAX } from "./integer";

/** 素材类型枚举（前后端、数据库 type 列共用的值域） */
export const ASSET_TYPES = ["character", "scene", "object", "style", "audio", "other"] as const;
export type AssetType = (typeof ASSET_TYPES)[number];

export function isAssetType(value: unknown): value is AssetType {
  return typeof value === "string" && (ASSET_TYPES as readonly string[]).includes(value);
}

/** 单次批量操作（创建 / 更新 / 删除）的素材数量上限；前端按同一上限分片提交，服务端仅作兜底校验。 */
export const ASSET_BATCH_LIMIT = 200;

/** 素材名称长度上限；前端输入限制与服务端校验共用。 */
export const ASSET_NAME_MAX_LENGTH = 200;

/** 素材文件夹名称长度上限；创建 / 重命名输入限制与服务端校验共用。 */
export const ASSET_FOLDER_NAME_MAX_LENGTH = 50;

/** 单个素材标签长度上限；前端输入限制与服务端校验共用。 */
export const ASSET_TAG_MAX_LENGTH = 20;

/** 单个素材标签数量上限；前端输入限制与服务端校验共用。 */
export const ASSET_MAX_TAGS = 6;

/** 按 fileKey 批量取消收藏（DELETE /api/assets/items/by-file-keys）单次请求的引用条数上限 */
export const ASSET_DELETE_BY_FILE_KEYS_MAX = 50;

/** 资产列表单次查询默认条数与服务端上限；前端分页大小前后端共用同一契约。 */
export const ASSET_LIST_DEFAULT_LIMIT = 20;
export const ASSET_LIST_MAX_LIMIT = 200;
export const ASSET_PAGE_SIZE = 50;

/** 素材提示词长度上限；前端输入限制与服务端校验共用。 */
export const ASSET_PROMPT_MAX_LENGTH = 10000;

/** 资产列表 keyset 游标：`<createdAt 毫秒>_<id>`，前后端共用同一编解码契约。 */
export interface AssetCursor {
  createdAtMs: number;
  id: number;
}

export function encodeAssetCursor(createdAtMs: number, id: number): string {
  return `${createdAtMs}_${id}`;
}

/** JavaScript Date 可表示的最大时间戳（±8.64e15 ms） */
const MAX_DATE_MS = 8_640_000_000_000_000;

export function parseAssetCursor(raw: string): AssetCursor | null {
  const match = /^(\d+)_(\d+)$/.exec(raw);
  if (!match) return null;
  const createdAtMs = Number(match[1]);
  const id = Number(match[2]);
  // 必须是合法 Date 毫秒数与 PostgreSQL integer 主键：越界会把 Invalid Date 或溢出值带入数据库查询
  if (!Number.isSafeInteger(createdAtMs) || createdAtMs < 0 || createdAtMs > MAX_DATE_MS) return null;
  if (Number.isNaN(new Date(createdAtMs).getTime())) return null;
  if (!Number.isSafeInteger(id) || id < 1 || id > PG_INT_MAX) return null;
  return { createdAtMs, id };
}
