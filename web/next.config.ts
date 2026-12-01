import { existsSync,readFileSync } from "fs";
import type { NextConfig } from "next";
import path from "path";

// 从项目根目录 .env 读取全部变量
function loadRootEnv(): Record<string, string> {
  const envPath = path.join(__dirname, "..", ".env");
  if (!existsSync(envPath)) return {};
  const raw = readFileSync(envPath, "utf-8");
  const env: Record<string, string> = {};
  for (const line of raw.split("\n")) {
    const match = line.match(/^(\w+)\s*=\s*["']?([^"'\n]+)["']?/);
    if (!match) continue;
    env[match[1]] = match[2];
  }
  return env;
}

const rootEnv = loadRootEnv();

/** 部署环境变量优先于根 .env，保证 Next 代理与 Hono 读取同一份运行时配置。 */
function envValue(name: string): string | undefined {
  return process.env[name] ?? rootEnv[name];
}

// 仅暴露 NEXT_PUBLIC_* + WEB_APP_NAME 给浏览器端
const publicEnv: Record<string, string> = {};
for (const [k, v] of Object.entries({ ...rootEnv, ...process.env })) {
  if (v !== undefined && k.startsWith("NEXT_PUBLIC_")) publicEnv[k] = v;
}
const appName = envValue("WEB_APP_NAME");
if (appName) publicEnv["NEXT_PUBLIC_APP_NAME"] = appName;

// Next 的外部 rewrite 代理会把整个请求体缓冲进内存（proxyClientMaxBodySize，全局生效）。
// 上传字节改由 App Router 的流式上传路由（src/app/api/files/upload/route.ts）直接转发，
// 不走 rewrite 代理；这里只需覆盖普通 API 请求，保持普通批次的代理预算，不因 derived 抬高。
const regularUploadMB = Number(envValue("UPLOAD_BATCH_MAX_MB")) || 128;

const nextConfig: NextConfig = {
  // 保持 React 默认的双挂载检查：组件 effect 必须写成幂等（挂载两次不产生重复副作用）
  reactStrictMode: true,
  env: publicEnv,
  transpilePackages: ["@noxrea/shared", "@xyflow/react", "react-markdown", "remark-gfm", "rehype-raw", "rehype-sanitize"],
  outputFileTracingRoot: path.join(__dirname, ".."),
  serverExternalPackages: ["sharp", "pino"],
  experimental: {
    proxyClientMaxBodySize: `${regularUploadMB + 5}mb`,
    // 禁用 Turbopack dev 文件系统缓存：Next 16.1+ 默认把编译结果累积进内存，
    // 打开画布等大模块图页面时会持续吃掉堆内存（见 GitHub issue #92246）。
    turbopackFileSystemCacheForDev: false,
  },
  // 画布以 URL 上的项目 ID 为唯一身份标识：/canvas 不带 ID 时直接回项目列表。
  // 不回落至 localStorage 的激活项目——否则同一 URL 在不同设备 / 不同用户下会指向
  // 不同画布，违背 URL 可寻址性，多用户共用浏览器时还会串到别人的画布。
  async redirects() {
    return [
      { source: "/canvas", destination: "/project", permanent: false },
    ];
  },
  // 透明代理：所有未由 App Router 处理的 /api/* 请求转发到后端 Hono 服务。
  // 必须是 fallback（动态路由之后）：上传字节由 app/api/files/upload/route.ts 流式转发，
  // 不能先被 rewrite 代理截获并整段缓冲。
  // 目标在 `next build` 时固化进 routes-manifest：默认随后端端口 API_PORT 推导（同机），
  // 分开部署时用 WEB_API_ORIGIN 指向远程 Hono 地址
  async rewrites() {
    const apiPort = envValue("API_PORT") || "4000";
    const backendUrl = (envValue("WEB_API_ORIGIN") || `http://localhost:${apiPort}`).replace(/\/$/, "");
    // 根 .env 只由本文件解析（Next 仅自动加载 web/.env）；上传路由处理器运行时
    // 需要与 rewrite 完全相同的目标，因此把解析结果回填到进程环境。
    process.env.WEB_API_ORIGIN = backendUrl;
    return {
      fallback: [
        {
          source: "/api/:path*",
          destination: `${backendUrl}/api/:path*`,
        },
      ],
    };
  },
};

export default nextConfig;
