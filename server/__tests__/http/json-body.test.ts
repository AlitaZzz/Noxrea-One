/**
 * 请求体 JSON 解析回归测试：JSON.parse 会把 1e400 静默转成 Infinity，
 * 任何位置出现非有限数都必须按非法 JSON（400）拒绝。
 */
import { Hono } from "hono";
import { describe, expect, it } from "vitest";

import { INVALID_JSON, parseJsonText, readJsonBody } from "@server/http/json-body";

describe("parseJsonText", () => {
  it("合法 JSON 原样返回（含嵌套对象/数组/null/有限大数）", () => {
    expect(parseJsonText('{"a":1,"b":[true,null,"x",1e308],"c":{"d":0.5}}')).toEqual({
      a: 1,
      b: [true, null, "x", 1e308],
      c: { d: 0.5 },
    });
  });

  it.each([
    '{"n":1e400}',
    '{"n":-1e400}',
    '{"nested":{"list":[1,{"deep":1e400}]}}',
    '[0,{"x":1e400}]',
  ])("任意嵌套层级的非有限数字 %j 抛 SyntaxError", (text) => {
    expect(() => parseJsonText(text)).toThrow(SyntaxError);
  });

  it("非法语法抛错", () => {
    expect(() => parseJsonText("{bad")).toThrow();
  });
});

describe("readJsonBody", () => {
  const app = new Hono();
  app.post("/parse", async (c) => {
    const body = await readJsonBody(c);
    if (body === INVALID_JSON) return c.json({ invalid: true });
    return c.json({ invalid: false, body });
  });

  const post = (text: string) =>
    app.request("/parse", { method: "POST", body: text, headers: { "Content-Type": "application/json" } });

  it("合法 JSON 原样解析", async () => {
    const res = await post('{"ok":true}');
    expect(await res.json()).toEqual({ invalid: false, body: { ok: true } });
  });

  it("语法错误返回 INVALID_JSON 哨兵", async () => {
    const res = await post("{bad");
    expect(await res.json()).toEqual({ invalid: true });
  });

  it("嵌套非有限数返回 INVALID_JSON 哨兵", async () => {
    const res = await post('{"config":{"n":1e400}}');
    expect(await res.json()).toEqual({ invalid: true });
  });
});
