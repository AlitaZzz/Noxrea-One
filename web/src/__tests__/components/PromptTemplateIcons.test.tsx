// @vitest-environment jsdom
import { PROMPT_ICON_KEYS } from "@leosa/shared/prompt-catalog";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import {
  PROMPT_TEMPLATE_ICON_COMPONENTS,
  promptTemplateIconOf,
  Wand2,
} from "@/components/ui/AppIcon";

afterEach(cleanup);

describe("promptTemplateIconOf", () => {
  it("完整覆盖 shared 的 12 个图标键，且每个键都按映射渲染出图标", () => {
    expect(PROMPT_ICON_KEYS).toHaveLength(12);
    expect(Object.keys(PROMPT_TEMPLATE_ICON_COMPONENTS).sort()).toEqual(
      [...PROMPT_ICON_KEYS].sort(),
    );

    for (const key of PROMPT_ICON_KEYS) {
      const Icon = PROMPT_TEMPLATE_ICON_COMPONENTS[key];
      expect(typeof Icon).toBe("function");
      expect(promptTemplateIconOf(key)).toBe(Icon);

      const { container, unmount } = render(
        <Icon className="prompt-template-icon" style={{ fontSize: 17 }} />,
      );
      const svg = container.querySelector("svg");
      expect(svg).not.toBeNull();
      expect(svg?.getAttribute("class") ?? "").toContain("prompt-template-icon");
      expect(svg?.getAttribute("aria-hidden")).toBe("true");
      unmount();
    }
  });

  it("未知、空值与原型链键统一回退 wand", () => {
    const fallback = PROMPT_TEMPLATE_ICON_COMPONENTS.wand;
    expect(fallback).toBe(Wand2);
    expect(PROMPT_TEMPLATE_ICON_COMPONENTS["reverse-prompt"]).not.toBe(fallback);

    for (const key of [
      "unknown",
      "WAND",
      "",
      "   ",
      null,
      undefined,
      "toString",
      "constructor",
      "__proto__",
      "hasOwnProperty",
    ]) {
      expect(promptTemplateIconOf(key)).toBe(fallback);
    }
  });
});
