/**
 * 任务相关请求校验模式。
 * 定义生成任务创建入参的 zod 校验规则。
 */
import { z } from "zod";

import { GENERATION_COUNT_MAX, GENERATION_COUNT_MIN } from "@leosa/shared";
import { MODEL_NAME_MAX_LENGTH } from "@leosa/shared/model-config";
import { fileRefSchema } from "@server/schemas/file-ref";
import { finiteNumberSchema, pgPositiveIntSchema } from "@server/schemas/primitives";

export const taskCreateSchema = z.object({
  // 模态白名单：与产品能力对齐（音频生成未开放，见 T3 决策）；text 为历史归一化输入
  type: z.enum(["image", "video", "llm", "text"]).optional(),
  model: z.string().max(MODEL_NAME_MAX_LENGTH).optional(),
  providerId: pgPositiveIntSchema.optional(),
  prompt: z.string().optional(),
  // 自由形态 config：有限数由请求体 JSON 解析层统一拦截（server/http/json-body）
  config: z.record(z.unknown()).optional(),
  // 引用值域与资产 fileKey 同一规则（fileRefSchema）：来自画布媒体节点 src
  // （上传 key / 外部 URL）或资产库，data:/blob: 预览形态不入引用
  refImages: z.array(fileRefSchema).optional(),
  refAudios: z.array(fileRefSchema).optional(),
  refVideos: z.array(fileRefSchema).optional(),
  nodeId: z.string().optional(),
  // --- 白名单生成参数 ---
  resolution: z.string().optional(),
  ratio: z.string().optional(),
  quality: z.string().optional(),
  n: z.number().int().min(GENERATION_COUNT_MIN).max(GENERATION_COUNT_MAX).optional(),
  strength: finiteNumberSchema.optional(),
  seed: z.number().int().optional(),
  background: z.string().optional(),
  seconds: finiteNumberSchema.optional(),
  frame_rate: finiteNumberSchema.optional(),
  // --- 视频参数（写进 config 的顶层布尔项；此前缺失导致被 zod 默认剥离，前端勾选静默失效） ---
  generateAudio: z.boolean().optional(),
  // --- LLM 参数 ---
  messages: z.array(z.unknown()).optional(),
  temperature: finiteNumberSchema.optional(),
  max_tokens: pgPositiveIntSchema.optional(),
  top_p: finiteNumberSchema.min(0).max(1).optional(),
  stream: z.boolean().optional(),
  stop: z.union([z.string(), z.array(z.string())]).optional(),
  frequency_penalty: finiteNumberSchema.optional(),
  presence_penalty: finiteNumberSchema.optional(),
  // --- 视频参数 ---
  refMode: z.string().optional(),
});
