import { AUTH_COOKIE_NAME } from "@leosa/shared/auth";
import { type NextRequest,NextResponse } from "next/server";

import { backendOrigin } from "@/lib/backend-origin";
import { USER_COOKIE } from "@/lib/user-cookie-name";

/**
 * 路由级鉴权门（Next 16 起由 middleware.ts 改名 proxy.ts，职责不变）。
 * 方案 2：proxy 向后端实测校验 token。
 *
 * 两级校验：
 * 1. 本地无签名 exp 解码——过期/损坏 token 直接按未登录处理，不发后端请求；
 *    这是「跳公开首页又被弹回 /project」死循环的唯一出口（JS 清不掉 httpOnly cookie）。
 * 2. 向后端 /api/auth/me 转发 cookie 实测——吊销（改密码递增 tokenVersion、封禁）
 *    立即生效，而非等到 JWT 自然过期。服务端直接请求后端内部地址
 *    （WEB_API_ORIGIN，缺省按 API_PORT 推导）：生产由 Nginx 网关将 /api 直连 api，
 *    Next 路由门不能绕请求的公开 origin，否则会经公网入口回环甚至不可达。
 *
 * 首页与访问分流（specs/web/public-home-login-modal.md 规则 1「首页与访问分流」）：
 * - `/` 对游客与已登录都进入公开首页 `/inspirations`（游客带 `login=1` 自动弹登录弹窗）；
 * - `/project`、`/canvas`、`/admin` 仍要求登录，未登录回落到 `/inspirations?login=1&next=<原路径>`；
 * - `/inspirations` 为公开页面，不在 matcher 内（会话由客户端 `/me` 探测确认）。
 *
 * 后端不可达/超时的放行策略由 WEB_AUTH_GATE_MODE 决定（默认 fail-open 放行，
 * 本地签名校验真实性仍由 API 401 拦截器兜底）：自托管 NAS 场景可用性优先于即时吊销。
 * 设为 fail-closed 则后端不可达按未登录处理（安全优先，后端故障期间受保护页面不可用）。
 * 签名校验本身仍在后端逐请求进行。
 */
/** 后端实测校验超时：超过按后端故障处理，不阻塞整页加载 */
const BACKEND_CHECK_TIMEOUT_MS = 2000;

/** 后端不可达时的放行策略：fail-open（可用性优先）/ fail-closed（安全优先） */
const FAIL_CLOSED = process.env.WEB_AUTH_GATE_MODE === "fail-closed";

/** 无验证解码 JWT payload 的 exp（秒）。结构损坏或已过期返回 true */
function tokenExpired(token: string): boolean {
  const payloadPart = token.split(".")[1];
  if (!payloadPart) return true;
  try {
    const payload = JSON.parse(atob(payloadPart.replace(/-/g, "+").replace(/_/g, "/"))) as { exp?: number };
    return typeof payload.exp !== "number" || payload.exp * 1000 <= Date.now();
  } catch {
    return true;
  }
}

type BackendVerdict =
  | { status: "valid"; role: string | null }
  | { status: "revoked" };

/**
 * 从 /api/auth/me 成功响应（envelope { code, data }）读取角色。
 * 响应体缺失或无法解析时按「无角色」处理：只收窄 /admin 门（非 admin 跳 /project），
 * 不影响其余路由的已登录放行，也不作为权限依据（/api/admin/* 逐请求查库，见 D6）。
 */
async function readRole(res: Response): Promise<string | null> {
  try {
    if (typeof res.json !== "function") return null;
    const body = (await res.json()) as { data?: { role?: unknown } };
    return typeof body?.data?.role === "string" ? body.data.role : null;
  } catch {
    return null;
  }
}

/** 向后端实测 token。返回 null 表示后端不可达（放行策略见 WEB_AUTH_GATE_MODE） */
async function backendVerdict(token: string): Promise<BackendVerdict | null> {
  try {
    const res = await fetch(`${backendOrigin()}/api/auth/me`, {
      headers: { cookie: `${AUTH_COOKIE_NAME}=${token}` },
      cache: "no-store",
      signal: AbortSignal.timeout(BACKEND_CHECK_TIMEOUT_MS),
    });
    if (res.status === 200) return { status: "valid", role: await readRole(res) };
    if (res.status === 401) return { status: "revoked" };
    return null;
  } catch {
    return null;
  }
}

/** 管理后台路由门：/admin 与 /admin/*（specs/platform/admin-console.md D1） */
function isAdminRoute(pathname: string): boolean {
  return pathname === "/admin" || pathname.startsWith("/admin/");
}

/** 过期用户展示缓存 cookie（判定无有效会话时清理，避免残留身份继续触发鉴权请求） */
function expireUserCookie(res: NextResponse): NextResponse {
  res.cookies.set(USER_COOKIE, "", { path: "/", maxAge: 0 });
  return res;
}

/**
 * 公开首页地址（未登录目标）：默认带 `login=1` 自动打开登录弹窗；
 * 受保护路由可带 `next`（原 pathname + search，由客户端按白名单校验后用于登录成功后回跳）。
 */
function publicHomeRedirect(req: NextRequest, next?: string): NextResponse {
  const url = new URL("/inspirations", req.url);
  url.searchParams.set("login", "1");
  if (next) url.searchParams.set("next", next);
  return NextResponse.redirect(url);
}

export async function proxy(req: NextRequest) {
  const rawToken = req.cookies.get(AUTH_COOKIE_NAME)?.value;
  const token = rawToken && !tokenExpired(rawToken) ? rawToken : null;
  const { pathname, search } = req.nextUrl;
  const atRoot = pathname === "/";
  const nextTarget = `${pathname}${search}`;

  /** 有效会话访问 `/` → 公开首页（不自动弹窗）；受保护路由照常放行 */
  const handleAuthenticated = (): NextResponse => {
    if (atRoot) {
      return NextResponse.redirect(new URL("/inspirations", req.url));
    }
    return NextResponse.next();
  };

  if (token) {
    const verdict = await backendVerdict(token);

    if (verdict?.status === "revoked") {
      // 已吊销：清掉 httpOnly cookie（服务端下发 Set-Cookie 可以做到）与展示缓存，
      // 按「未登录」处理，避免有效页面与 401 拦截器互相弹跳
      const res = atRoot ? publicHomeRedirect(req) : publicHomeRedirect(req, nextTarget);
      res.cookies.set(AUTH_COOKIE_NAME, "", { path: "/", maxAge: 0 });
      return expireUserCookie(res);
    }

    if (verdict?.status === "valid") {
      // 管理后台入口按会话角色收口：非 admin 回创作台（后端 /api/admin/* 仍逐请求查库鉴权）
      if (!atRoot && isAdminRoute(pathname) && verdict.role !== "admin") {
        return NextResponse.redirect(new URL("/project", req.url));
      }
      return handleAuthenticated();
    }

    // 后端不可达：fail-open 放行（/admin 页壳由 API 401/403 错误态兜底）；
    // fail-closed 按未登录处理，但不清 cookie（后端恢复后可继续会话）
    if (!FAIL_CLOSED) {
      return handleAuthenticated();
    }
    return atRoot ? publicHomeRedirect(req) : publicHomeRedirect(req, nextTarget);
  }

  // 无 token / 本地过期或损坏 token：确定为未登录，清理残留展示缓存后回公开首页
  const res = atRoot ? publicHomeRedirect(req) : publicHomeRedirect(req, nextTarget);
  return expireUserCookie(res);
}

export const config = {
  matcher: ["/", "/project/:path*", "/canvas/:path*", "/admin/:path*"],
};
