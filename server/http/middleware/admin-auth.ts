/**
 * 管理后台鉴权（specs/platform/admin-console.md 权限与安全，D6）。
 *
 * 在普通会话校验之外，按 AuthUser.id 逐次查库读取 users.role，要求 role = admin。
 * 不修改 Redis 鉴权快照结构，也不改变普通路由的鉴权路径；禁用 / 降级后的权限变更
 * 在下一个请求即生效。查库异常不捕获——交给全局错误处理返回 5xx，绝不降级放行。
 */
import { prisma } from "@server/core/database/client";
import { failCode } from "@server/core/response";
import { authenticateRequest, type AuthUser } from "./auth";

export async function requireAdmin(
  request: Request,
): Promise<{ user: AuthUser } | { error: Response }> {
  const auth = await authenticateRequest(request);
  if ("error" in auth) return auth;

  // 逐次查库：数据库不可达时异常向上抛出 → 全局 500，而不是放行或回落到旧快照
  const row = await prisma.user.findUnique({
    where: { id: auth.user.id },
    select: { role: true },
  });
  if (!row) return { error: failCode(401, "auth.user_inactive") };
  if (row.role !== "admin") return { error: failCode(403, "admin.forbidden") };
  return { user: auth.user };
}
