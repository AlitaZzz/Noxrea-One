/**
 * 认证字段约束（前后端共享值契约）。
 * 服务端 zod 校验与前端表单校验共用同一份长度边界，避免两端规则漂移。
 */

/** 鉴权 cookie 名：服务端签发/解析（middleware/auth.ts）与 Next 路由门（proxy.ts）共用 */
export const AUTH_COOKIE_NAME = "leosa-auth-token";

export const AUTH_USERNAME_MIN_LENGTH = 3;
export const AUTH_USERNAME_MAX_LENGTH = 50;
export const AUTH_PASSWORD_MIN_LENGTH = 6;

/**
 * 密码最大 UTF-8 字节数：bcrypt 只处理前 72 字节，更长的尾段会被静默忽略，
 * 造成「界面上输入了更长的密码，实际只校验前 72 字节」的安全语义错位。
 * 在注册与改密入口按 NFC 规范化后的 UTF-8 字节数拒绝超限密码。
 */
export const AUTH_PASSWORD_MAX_BYTES = 72;

const passwordEncoder = new TextEncoder();

/** 密码规范化（NFC）：哈希侧与校验侧必须共用，保证同一密码在不同输入法下字节一致 */
export function normalizePassword(password: string): string {
  return password.normalize("NFC");
}

/** 密码按 bcrypt 口径（NFC 后的 UTF-8 字节数）的长度 */
export function passwordByteLength(password: string): number {
  return passwordEncoder.encode(normalizePassword(password)).length;
}

/** 密码是否满足 bcrypt 72 字节上限（NFC 后 UTF-8 字节数） */
export function isPasswordWithinMaxBytes(password: string): boolean {
  return passwordByteLength(password) <= AUTH_PASSWORD_MAX_BYTES;
}
