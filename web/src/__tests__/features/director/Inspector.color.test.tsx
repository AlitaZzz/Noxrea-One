/**
 * Director Inspector 实体色读取回归测试：
 * `_getEntity` 返回 color=0（纯黑）时必须显示 #000000，不能被兜底默认色吞掉；
 * 仅缺失颜色时才回退角色默认色。
 */
// @vitest-environment jsdom

import { cleanup, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("react-i18next", () => import("@/__tests__/test-utils/react-i18next-mock"));
vi.mock("@/components/ui/tooltip", () => ({
  Tooltip: ({ children }: { children?: ReactNode }) => <>{children}</>,
  TooltipContent: () => null,
  TooltipTrigger: ({ children }: { children?: ReactNode }) => <>{children}</>,
}));

import type { DirectorEntityMeta } from "@/entities/director";
import Inspector from "@/features/director/components/Inspector";
import { type DirectorRuntime, useDirectorStore } from "@/features/director/director-store";
import { DIRECTOR_CHARACTER_HEX } from "@/features/director/theme";

function makeRuntime(color?: number): DirectorRuntime {
  const ent = {
    id: "e1",
    name: "方块",
    type: "prop",
    visible: true,
    color,
    root: {
      position: { x: 0, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0 },
      scale: { x: 1, y: 1, z: 1, set: vi.fn() },
    },
  };
  return {
    _getEntity: () => ent,
    requestRender: vi.fn(),
    setEntityColor: vi.fn(),
    rename: vi.fn(),
    toggleVisible: vi.fn(),
    remove: vi.fn(),
  } as unknown as DirectorRuntime;
}

function renderInspector(color?: number) {
  const runtime = makeRuntime(color);
  useDirectorStore.getState().setRuntime(runtime);
  useDirectorStore.getState().setEntities([
    { id: "e1", name: "方块", type: "prop", visible: true, color } as DirectorEntityMeta,
  ]);
  useDirectorStore.getState().setSelectedId("e1");
  render(<Inspector />);
  return { runtime, input: document.querySelector('input[type="color"]') as HTMLInputElement };
}

beforeEach(() => {
  useDirectorStore.getState().reset();
});

afterEach(() => {
  cleanup();
  useDirectorStore.getState().reset();
});

describe("Director Inspector 实体颜色", () => {
  it("实体颜色为 0（纯黑）时显示 #000000，而不是回退默认色", () => {
    const { input } = renderInspector(0);

    expect(input).not.toBeNull();
    expect(input.value).toBe("#000000");
  });

  it("实体未设置颜色时回退角色默认色", () => {
    const { input } = renderInspector(undefined);

    expect(input.value).toBe(DIRECTOR_CHARACTER_HEX);
  });

  it("实体自定义颜色按实际值显示", () => {
    const { input } = renderInspector(0x4f8ef7);

    expect(input.value).toBe("#4f8ef7");
  });
});
