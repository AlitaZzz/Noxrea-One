// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ModelSelector, type ModelSelectorGroup } from "@/components/model/ModelSelector";
import { type ParamFieldView } from "@/components/ui/ParamFields";
import { TooltipProvider } from "@/components/ui/tooltip";
import GenerationPanelActionBar from "@/features/canvas/panels/GenerationPanelActionBar";
import { useGenerationPanelState } from "@/features/canvas/panels/use-generation-panel-state";
import GenerationParamsPopover from "@/features/canvas/shared/GenerationParamsPopover";
import PanelPresetMenu from "@/features/canvas/shared/PanelPresetMenu";
import type { PromptTemplateCatalog } from "@/features/canvas/shared/prompt-presets";

vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "zh" } }),
}));

const GROUPS: readonly ModelSelectorGroup[] = [
  {
    key: "g",
    name: "Model",
    options: [
      { value: "m1", name: "M1" },
      { value: "m2", name: "M2" },
    ],
  },
];

const CATALOG: PromptTemplateCatalog = {
  groups: [{ id: "g", label: { zh: "分组", en: "Group" }, column: 1, order: 1 }],
  entries: [{
    id: "p1",
    outputType: "image",
    group: "g",
    label: { zh: "模板", en: "Preset" },
    description: { zh: "说明", en: "Description" },
    order: 1,
    template: "BODY",
    iconKey: "wand",
    placements: ["image-preset-menu"],
  }],
};

const invalidate = () => {};

const SAMPLE_FIELDS: ParamFieldView[] = [{
  name: "ratio",
  type: "select",
  label: "比例",
  options: [{ value: "1:1", label: "1:1" }],
  defaultValue: "1:1",
  formatValue: (value) => String(value),
}];

function OverlayHarness({ nodeId }: { nodeId: string }) {
  const { presetMenuOpen, setPresetMenuOpen } = useGenerationPanelState(nodeId, true, invalidate);
  return (
    <TooltipProvider>
      <GenerationPanelActionBar nodeId={nodeId}>
        <ModelSelector
          groups={GROUPS}
          value="m1"
          onValueChange={vi.fn()}
          placeholder="select"
          ariaLabel="model-selector"
        />
        <GenerationParamsPopover
          hasModel
          fields={SAMPLE_FIELDS}
          summaryFields={SAMPLE_FIELDS}
          values={{}}
          onChange={vi.fn()}
        />
        <PanelPresetMenu
          catalog={CATALOG}
          open={presetMenuOpen}
          onOpenChange={setPresetMenuOpen}
          onSelect={vi.fn()}
        />
      </GenerationPanelActionBar>
    </TooltipProvider>
  );
}

function overlayTriggers(container: HTMLElement) {
  return container.querySelectorAll<HTMLButtonElement>('button[aria-haspopup="dialog"]');
}

afterEach(cleanup);

describe("GenerationPanelActionBar", () => {
  it("切换目标节点时关闭模型选择菜单", () => {
    const { container, rerender } = render(<OverlayHarness nodeId="node-a" />);
    fireEvent.click(screen.getByRole("button", { name: "model-selector" }));
    expect(screen.getByRole("dialog", { name: "model-selector" })).toBeTruthy();

    rerender(<OverlayHarness nodeId="node-b" />);

    expect(screen.queryByRole("dialog", { name: "model-selector" })).toBeNull();
    expect(overlayTriggers(container)[0]).toHaveAttribute("aria-expanded", "false");
  });

  it("切换目标节点时关闭参数面板", () => {
    const { container, rerender } = render(<OverlayHarness nodeId="node-a" />);
    fireEvent.click(overlayTriggers(container)[1]);
    expect(screen.getByRole("dialog")).toBeTruthy();

    rerender(<OverlayHarness nodeId="node-b" />);

    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("切换目标节点时关闭预设菜单", () => {
    const { container, rerender } = render(<OverlayHarness nodeId="node-a" />);
    fireEvent.click(overlayTriggers(container)[2]);
    expect(screen.getByRole("button", { name: "模板 说明" })).toBeTruthy();

    rerender(<OverlayHarness nodeId="node-b" />);

    expect(screen.queryByRole("button", { name: "模板 说明" })).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("同一目标节点重渲染时保留浮层状态", () => {
    const { rerender } = render(<OverlayHarness nodeId="node-a" />);
    fireEvent.click(screen.getByRole("button", { name: "model-selector" }));
    expect(screen.getByRole("dialog", { name: "model-selector" })).toBeTruthy();

    rerender(<OverlayHarness nodeId="node-a" />);

    expect(screen.getByRole("dialog", { name: "model-selector" })).toBeTruthy();
  });

  it("无可用字段时不渲染参数入口", () => {
    const { container } = render(
      <TooltipProvider>
        <GenerationParamsPopover
          hasModel
          fields={[]}
          summaryFields={[]}
          values={{}}
          onChange={vi.fn()}
        />
      </TooltipProvider>,
    );
    expect(container.querySelector("button")).toBeNull();
  });
});
