/**
 * 用户生成任务提交校验（specs/platform/admin-channels-models.md 规则 13）。
 * 将请求体解析为任务行所需字段：对外模型 code、选项 id、规范化用户参数,
 * 视频模式与素材约束；任何不合法输入映射到规则约定的错误码。
 */
import {
  normalizeSchemaParams,
  resolveVideoSubmissionMode,
  schemaAllowsRefImages,
  videoMaterialCounts,
} from "@leosa/shared/channels";

import type { GenerateTaskInput } from "@server/schemas/generate-task";
import { resolveSubmitTarget } from "./catalog";

export type SubmissionValidationResult =
  | { ok: true; modelCode: string; optionId: string; prompt: string; config: Record<string, unknown> }
  | { ok: false; status: 400 | 422; errorCode: "generate.model_unavailable" | "generate.invalid_params" };

function count(value: unknown[] | undefined): number {
  return value?.length ?? 0;
}

/** 按当前目录校验提交目标、参数、视频模式与素材；不读写任务表 */
export async function validateGenerateSubmission(
  input: GenerateTaskInput,
): Promise<SubmissionValidationResult> {
  const target = await resolveSubmitTarget({
    type: input.type,
    model: input.model,
    optionId: input.optionId,
  });
  if (!target) {
    return { ok: false, status: 400, errorCode: "generate.model_unavailable" };
  }

  const rawParams = input.params ?? {};
  const normalized = normalizeSchemaParams(target.summary.schema, rawParams);
  if (!normalized.ok) {
    return { ok: false, status: 422, errorCode: "generate.invalid_params" };
  }
  const config: Record<string, unknown> = { ...normalized.values };

  const refImages = input.refImages ?? [];
  const refAudios = input.refAudios ?? [];
  const refVideos = input.refVideos ?? [];
  const counts = videoMaterialCounts({ refImages, refAudios, refVideos });

  if (target.capability === "video") {
    const mode = resolveVideoSubmissionMode(target.summary.videoModes, input.videoMode, counts);
    if (!mode.ok) {
      return { ok: false, status: 422, errorCode: "generate.invalid_params" };
    }
    config.videoMode = mode.videoMode;
  } else {
    if (input.videoMode !== undefined) {
      return { ok: false, status: 422, errorCode: "generate.invalid_params" };
    }
    if (target.capability === "image") {
      if (count(refImages) > 0 && !schemaAllowsRefImages(target.summary.schema)) {
        return { ok: false, status: 422, errorCode: "generate.invalid_params" };
      }
    }
    // 非视频（image / text）不接受音频、视频素材；text 的 refImages 为任务级多模态输入
    if (count(refAudios) > 0 || count(refVideos) > 0) {
      return { ok: false, status: 422, errorCode: "generate.invalid_params" };
    }
  }

  return {
    ok: true,
    modelCode: target.model.code,
    optionId: target.option.id,
    prompt: input.prompt ?? "",
    config,
  };
}
