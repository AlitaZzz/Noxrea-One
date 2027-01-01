/**
 * 认证相关请求校验模式。
 * 定义登录、注册等认证入参的 zod 校验规则。
 */
import { z } from "zod";

import {
  AUTH_PASSWORD_MIN_LENGTH,
  AUTH_USERNAME_MAX_LENGTH,
  AUTH_USERNAME_MIN_LENGTH,
  isPasswordWithinMaxBytes,
} from "@leosa/shared/auth";
import { isStorageKey } from "@leosa/shared/url";

export const loginRequestSchema = z.object({
  // 用户名归一化（去首尾空白 + 小写）与前端登录表单一致；密码原样保留，不得 trim
  username: z.string().trim().min(1),
  password: z
    .string()
    .min(1)
    .refine(isPasswordWithinMaxBytes, { message: "密码超出 72 字节上限" }),
});

/** 新密码值约束：最短长度 + bcrypt 72 字节上限（NFC 后 UTF-8 字节数） */
const newPasswordSchema = z
  .string()
  .min(AUTH_PASSWORD_MIN_LENGTH)
  .refine(isPasswordWithinMaxBytes, { message: "密码超出 72 字节上限" });

export const registerRequestSchema = z.object({
  username: z.string().trim().min(AUTH_USERNAME_MIN_LENGTH).max(AUTH_USERNAME_MAX_LENGTH),
  password: newPasswordSchema,
}).strict();

export const updateMeSchema = z
  .object({
    // 头像引用：存储 key（{userId}/{hash[:2]}/{hash}{ext}）；头像只来自上传，无外部 URL 值域
    avatarKey: z.string().refine(isStorageKey, { message: "头像引用须为存储 key" }).optional(),
    // Agent 角色入口图片：存储 key 或 null（恢复默认角色图）
    agentAvatarKey: z
      .string()
      .refine(isStorageKey, { message: "Agent 角色图片引用须为存储 key" })
      .nullable()
      .optional(),
    theme: z.string().max(10).optional(),
    language: z.string().max(10).optional(),
    password: newPasswordSchema.optional(),
    oldPassword: z
      .string()
      .min(1)
      .refine(isPasswordWithinMaxBytes, { message: "密码超出 72 字节上限" })
      .optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    // 改密必须同时提供旧密码：不允许路由层把新密码回退当旧密码校验
    if (value.password !== undefined && value.oldPassword === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["oldPassword"],
        message: "修改密码必须提供旧密码",
      });
    }
  });
