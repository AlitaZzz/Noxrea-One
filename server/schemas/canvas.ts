/**
 * 画布相关请求校验模式。
 * 定义画布工程的创建、元数据更新与 operations 保存入参的 zod 校验规则。
 */
import { z } from "zod";

import {
  CANVAS_MUTATION_ID_MAX_LENGTH,
  CANVAS_MUTATION_ID_MIN_LENGTH,
  CANVAS_OPERATIONS_MAX_PER_REQUEST,
  CANVAS_SET_FIELDS,
  type CanvasJsonValue,
} from "@leosa/shared/canvas-document-ops";
import { PROJECT_NAME_MAX_LENGTH } from "@leosa/shared/project";
import { isStorageKey } from "@leosa/shared/url";
import { pgPositiveIntSchema } from "@server/schemas/primitives";

/** 创建契约只接收名称：画布内容由服务端以空文档建立，客户端不得提交初始内容。 */
export const canvasCreateSchema = z
  .object({
    name: z.string().trim().min(1).max(PROJECT_NAME_MAX_LENGTH),
  })
  .strict();

/**
 * 项目元数据更新（改名 / 封面）。严格模式：携带 `canvasData`、`lease`
 * 等画布内容字段的请求一律校验失败（422），内容保存只走 operations 接口。
 */
export const canvasUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(PROJECT_NAME_MAX_LENGTH).optional(),
    // 用户自定义封面（存储 key，`{userId}/{hash[:2]}/{hash}{ext}`）；null 表示清除封面。
    // 纯元数据：与 name 同语义，不参与版本判定、不递增 revision
    coverKey: z.string().max(200).refine(isStorageKey, { message: "封面引用须为存储 key" }).nullable().optional(),
  })
  .strict();

const nonEmptyIdSchema = z.string().min(1);
const jsonObjectSchema = z.record(z.unknown());
const fieldPathSchema = z.array(z.string().min(1)).min(1);

/** JSON 值：键必须存在且不能是 undefined；深层结构沿用 body 解析后的 JSON，不做递归校验以免放大校验开销。 */
const requiredJsonValueSchema = z.custom<CanvasJsonValue>((value) => value !== undefined);

const patchSetEntrySchema = z
  .object({
    path: fieldPathSchema,
    before: requiredJsonValueSchema.optional(),
    value: requiredJsonValueSchema,
  })
  .strict();

const patchUnsetEntrySchema = z
  .object({
    path: fieldPathSchema,
    before: requiredJsonValueSchema.optional(),
  })
  .strict();

const createNodeSchema = z.object({ type: z.literal("create_node"), node: jsonObjectSchema }).strict();
const patchNodeSchema = z
  .object({
    type: z.literal("patch_node"),
    id: nonEmptyIdSchema,
    set: z.array(patchSetEntrySchema).optional(),
    unset: z.array(patchUnsetEntrySchema).optional(),
  })
  .strict();
const removeNodeSchema = z
  .object({ type: z.literal("remove_node"), id: nonEmptyIdSchema, expected: jsonObjectSchema })
  .strict();
const createEdgeSchema = z.object({ type: z.literal("create_edge"), edge: jsonObjectSchema }).strict();
const replaceEdgeSchema = z
  .object({
    type: z.literal("replace_edge"),
    id: nonEmptyIdSchema,
    edge: jsonObjectSchema,
    expected: jsonObjectSchema,
  })
  .strict();
const removeEdgeSchema = z
  .object({ type: z.literal("remove_edge"), id: nonEmptyIdSchema, expected: jsonObjectSchema })
  .strict();
const setFieldSchema = z
  .object({
    type: z.literal("set_field"),
    field: z.enum(CANVAS_SET_FIELDS),
    value: requiredJsonValueSchema,
    before: requiredJsonValueSchema.optional(),
  })
  .strict();

const canvasOperationSchema = z.discriminatedUnion("type", [
  createNodeSchema,
  patchNodeSchema,
  removeNodeSchema,
  createEdgeSchema,
  replaceEdgeSchema,
  removeEdgeSchema,
  setFieldSchema,
]);

/**
 * `PATCH /api/canvas/projects/:id/operations` 请求信封：路由先以本模式校验
 * （失败归 common.invalid_request，属请求契约错误而非操作内容错误）；
 * 再以 canvasOperationSchema 逐条校验 operations（失败归 canvas.invalid_operation）。
 */
export const canvasOperationsEnvelopeSchema = z
  .object({
    mutationId: z.string().min(CANVAS_MUTATION_ID_MIN_LENGTH).max(CANVAS_MUTATION_ID_MAX_LENGTH),
    // 编辑权租约令牌（fencing token）：必须携带，由写用例在项目写临界区内校验
    lease: pgPositiveIntSchema,
    baseRevision: z.number().int().min(0),
    snapshotHash: z.string().min(1).max(64),
    operations: z.array(z.unknown()).min(1).max(CANVAS_OPERATIONS_MAX_PER_REQUEST),
  })
  .strict();

/** 逐条操作校验（路由在信封校验通过后使用；失败归 canvas.invalid_operation）。 */
export const canvasOperationsListSchema = z
  .array(canvasOperationSchema)
  .min(1)
  .max(CANVAS_OPERATIONS_MAX_PER_REQUEST);
