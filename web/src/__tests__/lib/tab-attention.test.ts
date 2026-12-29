// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { changeSession } from "@/lib/session-lifecycle";
import { clearTabAttention, composeDocumentTitle, remindHiddenTab } from "@/lib/tab-attention";

let hidden = false;

beforeEach(() => {
  hidden = false;
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
  document.title = "Leosa";
  changeSession();
});

afterEach(() => {
  changeSession();
});

describe("tab-attention", () => {
  it("标题组合：计数前缀 + 标签 + 原标题，超过 99 显示 99+", () => {
    expect(composeDocumentTitle("Leosa", 0, "生成完成")).toBe("Leosa");
    expect(composeDocumentTitle("Leosa", 2, "生成完成")).toBe("(2) 生成完成 · Leosa");
    expect(composeDocumentTitle("", 2, "生成完成")).toBe("(2) 生成完成");
    expect(composeDocumentTitle("Leosa", 120, "生成完成")).toBe("(99+) 生成完成 · Leosa");
  });

  it("页面可见时不计数；后台时累计数量并在回到标签页后恢复标题", () => {
    expect(remindHiddenTab(1, "生成完成")).toBe(false);
    expect(document.title).toBe("Leosa");

    hidden = true;
    expect(remindHiddenTab(1, "生成完成")).toBe(true);
    expect(document.title).toBe("(1) 生成完成 · Leosa");
    expect(remindHiddenTab(2, "生成完成")).toBe(true);
    expect(document.title).toBe("(3) 生成完成 · Leosa");

    hidden = false;
    document.dispatchEvent(new Event("visibilitychange"));
    expect(document.title).toBe("Leosa");

    hidden = true;
    remindHiddenTab(1, "生成完成");
    expect(document.title).toBe("(1) 生成完成 · Leosa");
    hidden = false;
    window.dispatchEvent(new Event("focus"));
    expect(document.title).toBe("Leosa");
  });

  it("页面仍隐藏时 clearTabAttention 不清除标题", () => {
    hidden = true;
    remindHiddenTab(2, "生成完成");
    clearTabAttention();
    expect(document.title).toBe("(2) 生成完成 · Leosa");
    hidden = false;
    clearTabAttention();
    expect(document.title).toBe("Leosa");
  });

  it("账号切换无论是否在后台都恢复原标题", () => {
    hidden = true;
    remindHiddenTab(2, "生成完成");
    expect(document.title).toBe("(2) 生成完成 · Leosa");

    changeSession("another-user");
    expect(document.title).toBe("Leosa");
  });
});
