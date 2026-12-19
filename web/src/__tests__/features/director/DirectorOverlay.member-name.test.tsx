/**
 * DirectorOverlay 顶部选中项名称回归：群众成员（_members）被选中时
 * 必须显示成员名，而不是因为只查顶层 entities 而退回空名称。
 */
// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("react-i18next", () => ({
  initReactI18next: { type: "3rdParty", init: () => undefined },
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) =>
      opts && "name" in opts ? `${key}:${String(opts.name)}` : key,
    i18n: { language: "zh" },
  }),
}));

vi.mock("next/dynamic", () => ({ default: () => () => <div data-testid="director-viewport" /> }));
vi.mock("@/features/director/components/Outliner", () => ({ default: () => <div /> }));
vi.mock("@/features/director/components/Dock", () => ({ default: () => <div /> }));
vi.mock("@/features/director/components/ScenePanel", () => ({ default: () => <div /> }));
vi.mock("@/features/director/components/Inspector", () => ({ default: () => <div /> }));

import DirectorOverlay from "@/features/director/components/DirectorOverlay";
import { useDirectorStore } from "@/features/director/director-store";

beforeEach(() => {
  useDirectorStore.getState().reset();
});

describe("DirectorOverlay 选中项名称", () => {
  function renderOverlay() {
    render(
      <DirectorOverlay
        initialState={null}
        onSaveState={vi.fn()}
        onCreateImageNode={vi.fn(async () => {})}
        onClose={vi.fn()}
      />,
    );
  }

  it("选中群众成员时显示成员名称", () => {
    useDirectorStore.getState().setEntities([
      {
        id: "c1",
        type: "crowd",
        name: "群组",
        visible: true,
        _members: [{ id: "m1", type: "character", name: "角色A", visible: true }],
      },
    ]);
    useDirectorStore.getState().setSelectedId("m1");

    renderOverlay();

    expect(screen.getByText(/director\.itemCount/)).toBeTruthy();
    expect(screen.getByText((content) => content.includes("director.selectedLabel:角色A"))).toBeTruthy();
  });

  it("选中顶层实体时显示实体名称", () => {
    useDirectorStore.getState().setEntities([
      { id: "e1", type: "prop", name: "方块", visible: true },
    ]);
    useDirectorStore.getState().setSelectedId("e1");

    renderOverlay();

    expect(screen.getByText((content) => content.includes("director.selectedLabel:方块"))).toBeTruthy();
  });
});
