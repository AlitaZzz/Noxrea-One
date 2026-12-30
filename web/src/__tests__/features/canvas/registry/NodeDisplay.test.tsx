// @vitest-environment jsdom
/**
 * 节点类型图标尺寸契约：自定义 SVG 与 Lucide 适配器统一用 width/height="1em"
 * 属性声明默认尺寸，不在内联 style 中写死宽高，外层 CSS（如菜单 size-4）才能一致控制。
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { listNodeDefinitions } from "@/features/canvas/registry/node-registry";
import { getNodeTypeIcon } from "@/features/canvas/registry/NodeDisplay";

describe("getNodeTypeIcon", () => {
  it("全部节点图标使用 1em 属性尺寸且无内联宽高", () => {
    for (const definition of listNodeDefinitions()) {
      const html = renderToStaticMarkup(getNodeTypeIcon(definition.type));
      expect(html).toContain('width="1em"');
      expect(html).toContain('height="1em"');
      expect(html).not.toMatch(/style="[^"]*(?:^|;)\s*(?:width|height):/);
    }
  });
});
