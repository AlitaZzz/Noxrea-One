/**
 * 资产相关请求校验模式。
 * 定义文件夹与资产的创建、更新等入参的 zod 校验规则。
 */
import {
  ASSET_BATCH_LIMIT,
  ASSET_DELETE_BY_FILE_KEYS_MAX,
  ASSET_FOLDER_NAME_MAX_LENGTH,
  ASSET_MAX_TAGS,
  ASSET_NAME_MAX_LENGTH,
  ASSET_PROMPT_MAX_LENGTH,
  ASSET_TAG_MAX_LENGTH,
  ASSET_TYPES,
} from "@leosa/shared/asset";
import { z } from "zod";

import { fileRefSchema } from "@server/schemas/file-ref";
import { pgPositiveIntSchema } from "@server/schemas/primitives";

// Folder
export const folderCreateSchema = z.object({
  name: z.string().trim().min(1).max(ASSET_FOLDER_NAME_MAX_LENGTH),
  scope: z.literal("personal").optional(),
  parentId: pgPositiveIntSchema.nullable().optional(),
});

export const folderUpdateSchema = z.object({
  name: z.string().trim().min(1).max(ASSET_FOLDER_NAME_MAX_LENGTH),
});

// Asset Item
/** 标签：单个 1~20 字符，每个素材最多 6 个；与前端共用 shared/asset 的上限常量。 */
const tagsSchema = z
  .array(z.string().trim().min(1).max(ASSET_TAG_MAX_LENGTH))
  .max(ASSET_MAX_TAGS);

const assetTypeSchema = z.enum(ASSET_TYPES);

export const assetCreateSchema = z.object({
  name: z.string().trim().min(1).max(ASSET_NAME_MAX_LENGTH),
  type: assetTypeSchema.optional(),
  mediaType: z.enum(["image", "video", "audio", ""]).optional(),
  fileKey: fileRefSchema.optional(),
  sourceType: z.string().max(20).optional(),
  description: z.string().optional(),
  tags: tagsSchema.optional(),
  prompt: z.string().max(ASSET_PROMPT_MAX_LENGTH).optional(),
  folderId: pgPositiveIntSchema.nullable().optional(),
  scope: z.literal("personal").optional(),
});

export const assetBatchCreateSchema = z.array(assetCreateSchema).min(1).max(ASSET_BATCH_LIMIT);

export const assetUpdateSchema = z.object({
  name: z.string().trim().min(1).max(ASSET_NAME_MAX_LENGTH).optional(),
  type: assetTypeSchema.optional(),
  description: z.string().optional(),
  folderId: pgPositiveIntSchema.nullable().optional(),
  tags: tagsSchema.optional(),
  prompt: z.string().max(ASSET_PROMPT_MAX_LENGTH).optional(),
});

export const assetBatchUpdateSchema = z.object({
  ids: z.array(pgPositiveIntSchema).min(1).max(ASSET_BATCH_LIMIT),
  updates: z.object({
    folderId: pgPositiveIntSchema.nullable().optional(),
    type: assetTypeSchema.optional(),
  }),
});

export const assetBatchDeleteSchema = z.object({
  ids: z.array(pgPositiveIntSchema).min(1).max(ASSET_BATCH_LIMIT),
});

/** 画布「取消收藏」：按 fileKey 删除个人库中的资产条目 */
export const assetDeleteByFileKeysSchema = z.object({
  fileKeys: z.array(fileRefSchema).min(1).max(ASSET_DELETE_BY_FILE_KEYS_MAX),
});
