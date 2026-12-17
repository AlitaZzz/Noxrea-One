/**
 * 健康检查（specs/platform/observability-baseline.md 规则 1）。
 *
 * 存活与就绪是两种语义，分开暴露：
 * - `/api/health/live`：只证明进程在跑，无条件 200。事件循环被阻塞到无法响应时
 *   自然超时——这才是存活探针该抓的故障。
 * - `/api/health/ready`：依赖就绪。致命项（数据库 / Redis / 存储探测）任一失败即 503，
 *   编排层据此摘流但**不重启**：把就绪端点配成存活探针，会让一次可自愈的 Redis 抖动
 *   放大成全量重启。
 *
 * 响应是扁平 JSON 而不是全站响应信封：消费方是编排层与探针脚本，它们只看状态码与
 * 布尔项，不解析 `code` / `msg`；信封在这里只会让探针配置更难写。
 * `checks` 只含布尔与数值，不含错误文本、端点、桶名（规则 1.3）。
 */
import { Hono } from "hono";

import { readReadiness } from "@server/services/health/readiness";

const router = new Hono();

router.get("/api/health/live", (c) => c.json({ status: "ok" }));

router.get("/api/health/ready", async (c) => {
  const { ready, checks } = await readReadiness();
  return c.json(
    ready ? { status: "ready", checks } : { status: "not_ready", checks },
    ready ? 200 : 503,
  );
});

export { router };
