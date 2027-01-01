/**
 * 生成任务提交请求校验（specs/platform/admin-channels-models.md 规则 13）。
 * 只校验基础字段形状；model + optionId 是否指向当前可用目录、参数与视频模式是否
 * 符合交集 schema / videoModes 分别由提交服务按目录校验并映射到对应错误码。
 */
import { z } from "zod";

import { PUBLIC_MODEL_CODE_MAX, TEXT_THINKING_LEVELS } from "@leosa/shared/channels";
import { fileRefSchema } from "@server/schemas/file-ref";

const OPTION_ID_MAX = 128;

export const generateTaskSchema = z
  .object({
    type: z.enum(["image", "video", "llm"]),
    model: z.string().min(1).max(PUBLIC_MODEL_CODE_MAX),
    optionId: z.string().min(1).max(OPTION_ID_MAX),
    prompt: z.string().optional(),
    params: z.record(z.unknown()).optional(),
    videoMode: z.string().optional(),
    thinkingLevel: z.enum(["auto", "deep", ...TEXT_THINKING_LEVELS]).optional(),
    refImages: z.array(fileRefSchema).optional(),
    refAudios: z.array(fileRefSchema).optional(),
    refVideos: z.array(fileRefSchema).optional(),
    nodeId: z.string().optional(),
  })
  .strict();

export type GenerateTaskInput = z.infer<typeof generateTaskSchema>;
