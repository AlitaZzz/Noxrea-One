/**
 * 提示词占位符切分回归测试（shared/prompt-catalog splitPromptPlaceholders）：
 * 校验与高亮共用同一单遍扫描；相邻占位符必须各自成段，否则分析会把两个名字拼成一个。
 */
import { describe, expect, it } from "vitest";

import {
  analyzePromptPlaceholders,
  promptMenuPlacementViolation,
  splitPromptPlaceholders,
} from "@leosa/shared/prompt-catalog";

describe("splitPromptPlaceholders", () => {
  it("空串返回空片段；纯文本作为单个 text 段", () => {
    expect(splitPromptPlaceholders("")).toEqual([]);
    expect(splitPromptPlaceholders("hello world")).toEqual([
      { kind: "text", text: "hello world" },
    ]);
  });

  it("合法占位符与正文按出现顺序切分", () => {
    expect(splitPromptPlaceholders("A {{viewpoint}} B")).toEqual([
      { kind: "text", text: "A " },
      { kind: "placeholder", text: "{{viewpoint}}" },
      { kind: "text", text: " B" },
    ]);
  });

  it("相邻占位符分别成段，不合并", () => {
    expect(splitPromptPlaceholders("{{a}}{{b}}")).toEqual([
      { kind: "placeholder", text: "{{a}}" },
      { kind: "placeholder", text: "{{b}}" },
    ]);
  });

  it("三花括号、尾随多余括号、非法字符、未闭合与孤立花括号归为 malformed", () => {
    expect(splitPromptPlaceholders("{{{viewpoint}}}")).toEqual([
      { kind: "malformed", text: "{{{viewpoint}}}" },
    ]);
    expect(splitPromptPlaceholders("{{viewpoint}}}")).toEqual([
      { kind: "malformed", text: "{{viewpoint}}}" },
    ]);
    expect(splitPromptPlaceholders("{{bad-name}}")).toEqual([
      { kind: "malformed", text: "{{bad-name}}" },
    ]);
    expect(splitPromptPlaceholders("{{viewpoint")).toEqual([
      { kind: "malformed", text: "{{viewpoint" },
    ]);
    expect(splitPromptPlaceholders("direction}}")).toEqual([
      { kind: "text", text: "direction" },
      { kind: "malformed", text: "}}" },
    ]);
    expect(splitPromptPlaceholders("{literal}")).toEqual([
      { kind: "malformed", text: "{literal}" },
    ]);
  });

  it("相邻 malformed 片段分别成段", () => {
    expect(splitPromptPlaceholders("{a}{b}")).toEqual([
      { kind: "malformed", text: "{a}" },
      { kind: "malformed", text: "{b}" },
    ]);
  });

  it("混合序列保持原文拼接不变", () => {
    const template = "a {{x}} b {{bad-name}} c {{y}}";
    const segments = splitPromptPlaceholders(template);
    expect(segments.map((segment) => segment.kind)).toEqual([
      "text",
      "placeholder",
      "text",
      "malformed",
      "text",
      "placeholder",
    ]);
    expect(segments.map((segment) => segment.text).join("")).toBe(template);
  });
});

describe("analyzePromptPlaceholders 与切分共用语义", () => {
  it("相邻占位符各自识别为合法名字", () => {
    expect(analyzePromptPlaceholders("{{a}}{{b}}", ["a", "b"])).toEqual({
      names: ["a", "b"],
      missing: [],
      undeclared: [],
      malformed: [],
      empty: false,
      valid: true,
    });
  });

  it("相邻重复占位符去重且合法", () => {
    expect(analyzePromptPlaceholders("{{a}}{{a}}", ["a"])).toEqual({
      names: ["a"],
      missing: [],
      undeclared: [],
      malformed: [],
      empty: false,
      valid: true,
    });
  });

  it("相邻 malformed 分别记录", () => {
    const analysis = analyzePromptPlaceholders("{a}{b}", []);
    expect(analysis.malformed).toEqual(["{a}", "{b}"]);
    expect(analysis.valid).toBe(false);
  });
});

describe("promptMenuPlacementViolation", () => {
  it("有预设菜单投放时必须同时提供 group 与 position", () => {
    expect(promptMenuPlacementViolation(["image-preset-menu"], null, null)).toBe("group_required");
    expect(promptMenuPlacementViolation(["video-preset-menu"], "g1", null)).toBe("position_required");
    expect(promptMenuPlacementViolation(["image-preset-menu", "image-node-toolbar"], "g1", 0)).toBeNull();
  });

  it("仅工具栏或未投放时 group 与 position 必须均为 null", () => {
    expect(promptMenuPlacementViolation(["image-node-toolbar"], null, null)).toBeNull();
    expect(promptMenuPlacementViolation([], null, null)).toBeNull();
    expect(promptMenuPlacementViolation(["image-node-toolbar"], "g1", null)).toBe("unexpected");
    expect(promptMenuPlacementViolation([], null, 1)).toBe("unexpected");
  });
});
