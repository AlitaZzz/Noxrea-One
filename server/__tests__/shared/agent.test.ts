/**
 * shared/agent 会话标题契约测试：
 * 前端创建会话与服务端首条消息自动标题共用同一派生规则（trim + 30 码元 + 不拆代理对）。
 */
import { describe, expect, it } from "vitest";

import {
  AGENT_SESSION_AUTO_TITLE_LENGTH,
  AGENT_SESSION_TITLE_MAX_LENGTH,
  deriveAgentSessionTitle,
} from "@leosa/shared/agent";

describe("deriveAgentSessionTitle", () => {
  it("长度上限常量为自动标题 30、手动重命名 100", () => {
    expect(AGENT_SESSION_AUTO_TITLE_LENGTH).toBe(30);
    expect(AGENT_SESSION_TITLE_MAX_LENGTH).toBe(100);
  });

  it("去除首尾空白后保留短消息原文", () => {
    expect(deriveAgentSessionTitle("  hello world  ")).toBe("hello world");
    expect(deriveAgentSessionTitle("你好")).toBe("你好");
  });

  it("超过 30 个 UTF-16 码元时截断，截断后再去掉尾部空白", () => {
    expect(deriveAgentSessionTitle("a".repeat(30))).toBe("a".repeat(30));
    expect(deriveAgentSessionTitle("a".repeat(31))).toBe("a".repeat(30));
    // 第 30 个码元是空格：截断后 trimEnd 去掉
    expect(deriveAgentSessionTitle(`${"a".repeat(29)} b`)).toBe("a".repeat(29));
  });

  it("截断点落在代理对中间时不拆 emoji", () => {
    expect(deriveAgentSessionTitle("😀".repeat(20))).toBe("😀".repeat(15));
    // 1 个 ASCII + 14 个 emoji = 29 码元，第 15 个 emoji 的高位代理落在切点上 → 整体丢弃
    expect(deriveAgentSessionTitle(`a${"😀".repeat(20)}`)).toBe(`a${"😀".repeat(14)}`);
  });

  it("纯空白消息返回空串，调用方据此跳过自动重命名", () => {
    expect(deriveAgentSessionTitle("   \n\t ")).toBe("");
    expect(deriveAgentSessionTitle("")).toBe("");
  });
});
