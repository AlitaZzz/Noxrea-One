/**
 * 模型配置相关校验模式。
 * 定义模型信息创建、批量设置与能力更新的 zod 校验规则。
 */
import { z } from "zod";

import {
  MODEL_BATCH_MAX_COUNT,
  MODEL_CAPABILITIES,
  MODEL_NAME_MAX_LENGTH,
} from "@leosa/shared/model-config";

const capabilitySchema = z.enum(MODEL_CAPABILITIES);

const modelInfoInputSchema = z.object({
  name: z.string().trim().min(1).max(MODEL_NAME_MAX_LENGTH),
  capabilities: z.array(capabilitySchema).optional(),
});

// Model Info schemas

export const modelInfoCreateSchema = modelInfoInputSchema;

// 批量设置模型：数量有上限；同名模型不允许出现在同一批次中（否则重建后产生重复行）

export const batchSetModelsSchema = z
  .object({
    models: z.array(modelInfoInputSchema).max(MODEL_BATCH_MAX_COUNT),
  })
  .superRefine((value, ctx) => {
    const seen = new Set<string>();
    for (let i = 0; i < value.models.length; i += 1) {
      const name = value.models[i].name;
      if (seen.has(name)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["models", i, "name"],
          message: "模型名重复",
        });
      }
      seen.add(name);
    }
  });

// 更新模型能力

export const updateCapabilitySchema = z.object({
  capabilities: z.array(capabilitySchema),
});
