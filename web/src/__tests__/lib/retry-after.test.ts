// @vitest-environment jsdom
/** Retry-After 解析与上传退避边界：解析忠实于响应头，消费点各自钳制 */
import { describe, expect, it } from "vitest";

import {
  MAX_UPLOAD_RETRY_AFTER_MS,
  parseRetryAfterMs,
  uploadRetryAfterMs,
} from "@/lib/utils/retry-after";

describe("parseRetryAfterMs", () => {
  it("秒数与 HTTP 日期按原值返回，超长值也忠实保留", () => {
    expect(parseRetryAfterMs("5")).toBe(5000);
    expect(parseRetryAfterMs("0")).toBe(0);
    expect(parseRetryAfterMs("1e9")).toBe(1e12);
    expect(parseRetryAfterMs(new Date(Date.now() + 4000).toUTCString())).toBeGreaterThan(0);
  });

  it("非法值回退指数退避，过期 HTTP 日期按 0 等待", () => {
    expect(parseRetryAfterMs("not-a-date")).toBeUndefined();
    expect(parseRetryAfterMs(null)).toBeUndefined();
    // 指数记法溢出为 Infinity 会让倒计时与缓存冷却永不结束，必须按非法值回退
    expect(parseRetryAfterMs("1e999")).toBeUndefined();
    expect(parseRetryAfterMs("9".repeat(400))).toBeUndefined();
    // 负数属非法 delay-seconds，不得落入 Date 解析后被误判为已过期日期
    expect(parseRetryAfterMs("-1")).toBeUndefined();
    expect(parseRetryAfterMs("-2")).toBeUndefined();
    expect(parseRetryAfterMs(" -1 ")).toBeUndefined();
    expect(parseRetryAfterMs("1 second ago")).toBeUndefined();
    expect(parseRetryAfterMs(new Date(Date.now() - 4000).toUTCString())).toBe(0);
  });
});

describe("uploadRetryAfterMs", () => {
  it("网关超长 Retry-After 钳制到上传退避硬顶，不让单次请求锁住队列", () => {
    expect(uploadRetryAfterMs("1e9")).toBe(MAX_UPLOAD_RETRY_AFTER_MS);
    expect(uploadRetryAfterMs("3600")).toBe(MAX_UPLOAD_RETRY_AFTER_MS);
    expect(uploadRetryAfterMs("5")).toBe(5000);
    expect(uploadRetryAfterMs("not-a-date")).toBeUndefined();
  });
});
