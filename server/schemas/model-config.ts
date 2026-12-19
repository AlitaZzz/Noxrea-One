/**
 * 模型配置相关请求校验模式。
 * 定义供应商与模型配置的创建、更新等入参的 zod 校验规则。
 */
import { z } from "zod";

import { isHttpUrl } from "@leosa/shared/url";
import {
  PROVIDER_API_KEY_MAX_LENGTH,
  PROVIDER_BASE_URL_MAX_LENGTH,
  PROVIDER_NAME_MAX_LENGTH,
  PROVIDER_PROTOCOLS,
} from "@leosa/shared/model-config";

/** 供应商地址：只接受语法合法的 http(s) URL，非法值在入口拒绝而不是到首次出站才失败 */
const providerBaseUrlSchema = z
  .string()
  .trim()
  .min(1)
  .max(PROVIDER_BASE_URL_MAX_LENGTH)
  .refine(isHttpUrl, { message: "baseUrl 必须为 http(s) URL" });

export const providerCreateSchema = z.object({
  name: z.string().trim().min(1).max(PROVIDER_NAME_MAX_LENGTH),
  baseUrl: providerBaseUrlSchema,
  apiKey: z.string().max(PROVIDER_API_KEY_MAX_LENGTH).optional(),
  protocol: z.enum(PROVIDER_PROTOCOLS).optional(),
});

export const providerUpdateSchema = z.object({
  name: z.string().trim().min(1).max(PROVIDER_NAME_MAX_LENGTH).optional(),
  baseUrl: providerBaseUrlSchema.optional(),
  apiKey: z.string().max(PROVIDER_API_KEY_MAX_LENGTH).optional(),
  protocol: z.enum(PROVIDER_PROTOCOLS).optional(),
});
