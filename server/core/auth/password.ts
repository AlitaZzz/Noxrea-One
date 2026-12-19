/**
 * 密码哈希与校验。
 * 基于 bcrypt 提供密码的单向哈希与比对能力。
 *
 * 哈希与比对前统一做 Unicode NFC 规范化：
 * 同一个字符可能存在多种 Unicode 表示（如 é 既可以是 U+00E9 单个码位，
 * 也可以是 e + U+0301 两个码位）。若不规范化，用户在不同输入法 / 设备上
 * 注册与登录会产出不同的字节序列，导致必然登录失败且用户无法自查。
 *
 * 依据 NIST SP 800-63B：接受 Unicode 密码的 verifier SHOULD 在哈希前
 * 应用 NFC 规范化。纯 ASCII 密码经 NFC 后完全不变，
 * 因此该改动对既有账号向后兼容，无需迁移。
 *
 * bcrypt 只处理前 72 字节：规范化与字节上限判定统一复用 shared/auth，
 * 超限密码在哈希侧 fail-fast、在校验侧直接判定不匹配，杜绝尾段被静默忽略
 * 导致的「不同密码可通过校验」。
 */
import bcrypt from "bcryptjs";
import {
  AUTH_PASSWORD_MAX_BYTES,
  isPasswordWithinMaxBytes,
  normalizePassword,
} from "@leosa/shared/auth";

const BCRYPT_ROUNDS = 12;

/** 哈希密码，返回 $2b$ 格式 */
export async function hashPassword(password: string): Promise<string> {
  if (!isPasswordWithinMaxBytes(password)) {
    throw new RangeError(`password exceeds ${AUTH_PASSWORD_MAX_BYTES} UTF-8 bytes after NFC normalization`);
  }
  const salt = await bcrypt.genSalt(BCRYPT_ROUNDS);
  return bcrypt.hash(normalizePassword(password), salt);
}

/** 校验明文密码与哈希值 */
export async function verifyPassword(
  plainPassword: string,
  hashedPassword: string
): Promise<boolean> {
  // bcrypt 会静默截断超过 72 字节的输入：超限输入直接视为不匹配，
  // 避免合法密码的哈希前缀被任意尾缀命中。
  if (!isPasswordWithinMaxBytes(plainPassword)) return false;
  return bcrypt.compare(normalizePassword(plainPassword), hashedPassword);
}
