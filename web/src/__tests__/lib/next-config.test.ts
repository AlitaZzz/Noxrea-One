import { DEFAULT_UPLOAD_BATCH_MAX_MB } from "@leosa/shared/upload";
import { afterEach, describe, expect, it, vi } from "vitest";

const rootEnv = vi.hoisted(() => ({ content: "" }));

vi.mock("fs", () => ({
  existsSync: () => true,
  readFileSync: () => rootEnv.content,
}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
  delete process.env.WEB_API_ORIGIN;
  delete process.env.WEB_AUTH_GATE_MODE;
});

async function loadRewrites() {
  const { default: config } = await import("../../../next.config");
  return config.rewrites!();
}

describe("Next 配置与服务端环境一致性", () => {
  it("process.env 优先于根 .env 中的批次限制与代理目标", async () => {
    rootEnv.content = "UPLOAD_BATCH_MAX_MB=128\nWEB_API_ORIGIN=http://file-backend:9211\n";
    vi.stubEnv("UPLOAD_BATCH_MAX_MB", "256");
    vi.stubEnv("UPLOAD_DERIVED_BODY_MAX_MB", "512");
    vi.stubEnv("WEB_API_ORIGIN", "http://runtime-backend:9211");
    const { default: config } = await import("../../../next.config");
    // 上传字节由流式上传路由转发，不走 rewrite 代理；代理预算只跟随普通批次上限，
    // 不因 derived 通道的更大体积抬高全局缓冲上限。
    expect(config.experimental?.proxyClientMaxBodySize).toBe("261mb");
    const rules = await config.rewrites!();
    expect(rules).toEqual({
      fallback: [
        { source: "/api/:path*", destination: "http://runtime-backend:9211/api/:path*" },
      ],
    });
    // 上传路由处理器运行时读取同一目标：根 .env 解析结果回填进进程环境。
    expect(process.env.WEB_API_ORIGIN).toBe("http://runtime-backend:9211");
  });

  it("未配置批次上限时代理预算取共享默认批次上限", async () => {
    rootEnv.content = "";
    vi.stubEnv("UPLOAD_BATCH_MAX_MB", "");
    const { default: config } = await import("../../../next.config");
    expect(config.experimental?.proxyClientMaxBodySize).toBe(
      `${DEFAULT_UPLOAD_BATCH_MAX_MB + 5}mb`,
    );
  });

  it("WEB_API_ORIGIN 缺省时代理目标随 API_PORT 推导", async () => {
    rootEnv.content = "API_PORT=4001\n";
    vi.stubEnv("WEB_API_ORIGIN", "");
    await expect(loadRewrites()).resolves.toEqual({
      fallback: [
        { source: "/api/:path*", destination: "http://localhost:4001/api/:path*" },
      ],
    });
    expect(process.env.WEB_API_ORIGIN).toBe("http://localhost:4001");
  });

  it("WEB_API_ORIGIN 与 API_PORT 都缺省时回落 9211，且去除末尾斜杠", async () => {
    rootEnv.content = "";
    vi.stubEnv("WEB_API_ORIGIN", "");
    await expect(loadRewrites()).resolves.toEqual({
      fallback: [
        { source: "/api/:path*", destination: "http://localhost:9211/api/:path*" },
      ],
    });

    vi.resetModules();
    vi.stubEnv("WEB_API_ORIGIN", "http://remote-backend:9211/");
    await expect(loadRewrites()).resolves.toEqual({
      fallback: [
        { source: "/api/:path*", destination: "http://remote-backend:9211/api/:path*" },
      ],
    });
  });

  it("redirects 将旧登录地址与 /canvas 分别重定向到公开首页与项目列表", async () => {
    rootEnv.content = "";
    const { default: config } = await import("../../../next.config");
    await expect(config.redirects!()).resolves.toEqual([
      { source: "/canvas", destination: "/project", permanent: false },
      { source: "/login", destination: "/inspirations", permanent: false },
    ]);
  });

  it("根 .env 中的 WEB_AUTH_GATE_MODE 回填到进程环境，供 proxy.ts 运行时读取", async () => {
    rootEnv.content = "WEB_AUTH_GATE_MODE=fail-closed\n";
    delete process.env.WEB_AUTH_GATE_MODE;
    await import("../../../next.config");
    expect(process.env.WEB_AUTH_GATE_MODE).toBe("fail-closed");
  });
});
