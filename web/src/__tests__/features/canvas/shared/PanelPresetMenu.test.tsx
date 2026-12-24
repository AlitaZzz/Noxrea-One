// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import PanelPresetMenu from "@/features/canvas/shared/PanelPresetMenu";
import type { PromptTemplateCatalog } from "@/features/canvas/shared/prompt-presets";

vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "zh" } }),
}));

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

afterEach(() => {
  cleanup();
});

describe("PanelPresetMenu", () => {
  it.each([undefined, { groups: [], entries: [] } as PromptTemplateCatalog])(
    "renders nothing (including the leading separator) when the surface has no presets",
    (catalog) => {
      const { container } = render(
        <TooltipProvider>
          <PanelPresetMenu catalog={catalog} open={false} onOpenChange={vi.fn()} onSelect={vi.fn()} />
        </TooltipProvider>,
      );
      expect(container).toBeEmptyDOMElement();
    },
  );

  it("renders the trigger and closes before selecting a preset", () => {
    const onOpenChange = vi.fn();
    const onSelect = vi.fn();
    const { container } = render(
      <TooltipProvider>
        <PanelPresetMenu catalog={CATALOG} open onOpenChange={onOpenChange} onSelect={onSelect} />
      </TooltipProvider>,
    );
    expect(container.querySelectorAll('button[aria-haspopup="dialog"]')).toHaveLength(1);
    expect(container.querySelector('[data-slot="separator"]')).not.toBeNull();
    const presetButton = screen.getByRole("button", { name: "模板 说明" });
    expect(presetButton).toHaveClass("hover:bg-accent", "dark:hover:bg-accent");
    expect(presetButton).not.toHaveClass("hover:bg-muted", "dark:hover:bg-muted/50");
    fireEvent.click(presetButton);
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onSelect).toHaveBeenCalledWith("p1");
  });
});
