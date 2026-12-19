/**
 * 资产领域公共常量。
 */

/**
 * 资产卡片拖入画布时 dataTransfer 上的自定义标记（值为 AssetItem 的 JSON）。
 * 拖拽源（资产卡片）与落点（画布文件拖放）共用此常量。
 */
export const ASSET_DRAG_TYPE = "application/x-asset";

/**
 * 素材校验限制：定义在 `shared/asset` 供前后端共用，经 entity 公共 API 转发，
 * 调用方不从 shared 深导入（模块契约见 `specs/web/web-module-contracts.md`）。
 */
export {
  ASSET_FOLDER_NAME_MAX_LENGTH,
  ASSET_MAX_TAGS,
  ASSET_NAME_MAX_LENGTH,
  ASSET_PAGE_SIZE,
  ASSET_PROMPT_MAX_LENGTH,
  ASSET_TAG_MAX_LENGTH,
} from "@leosa/shared/asset";
