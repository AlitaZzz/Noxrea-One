// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ModelSelector,
  type ModelSelectorGroup,
  modelSelectorLabel,
} from "@/components/model/ModelSelector";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (k: string, opts?: Record<string, unknown>) =>
      k === "modelConfig.optionCount" ? `${String(opts?.count)} options` : k,
    i18n: { language: "zh" },
  }),
}));

afterEach(cleanup);

const groups: ModelSelectorGroup[] = [
  {
    key: "seedream",
    name: "Seedream 4.0",
    options: [
      { value: "seedream-fast", name: "极速", description: "最快出图", tags: ["快速", "低价"] },
      { value: "seedream-pro", name: "专业", description: "细节更丰富", tags: ["高画质"] },
    ],
  },
  {
    key: "gpt-image",
    name: "GPT Image",
    options: [
      { value: "gpt-image-1", name: "GPT Image", description: "通用图像生成" },
    ],
  },
];

function renderSelector(nextGroups: readonly ModelSelectorGroup[], value?: string) {
  const onValueChange = vi.fn();
  render(
    <ModelSelector
      groups={nextGroups}
      value={value}
      onValueChange={onValueChange}
      placeholder="Select model"
      ariaLabel="Select model"
    />,
  );
  return {
    trigger: screen.getByRole("button", { name: "Select model" }),
    onValueChange,
  };
}

describe("ModelSelector", () => {
  it("renders model name and option name in the trigger and selects an option across groups", () => {
    const { trigger, onValueChange } = renderSelector(groups, "seedream-fast");
    expect(trigger).toHaveTextContent("Seedream 4.0 · 极速");

    fireEvent.click(trigger);

    const groupBar = screen.getByRole("group", { name: "modelConfig.modelGroupsAria" });
    expect(groupBar).toHaveTextContent("2 options");
    expect(groupBar.className).toContain("w-auto");
    expect(groupBar.className).toContain("max-w-[min(280px,55%)]");
    expect(groupBar.className).not.toContain("w-[190px]");
    expect(groupBar.className).not.toContain("border-r");
    const divider = groupBar.parentElement?.querySelector('[data-slot="separator"]');
    expect(divider).toHaveAttribute("data-orientation", "vertical");
    expect(divider?.className).toContain("my-2");
    expect(divider?.className).toContain("bg-border/40");
    const groupButtons = screen.getAllByRole("button", { pressed: true });
    expect(groupButtons).toHaveLength(1);
    expect(groupButtons[0]).toHaveTextContent("Seedream 4.0");
    expect(groupButtons[0].className).toContain("bg-accent");
    expect(groupButtons[0].firstElementChild?.className).not.toContain("bg-background");
    expect(screen.getByRole("button", { name: /GPT Image/ }).className).toContain("hover:bg-accent");

    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(2);
    expect(options[0]).toHaveAttribute("aria-selected", "true");
    expect(options[0].className).toContain("bg-accent");
    expect(options[0].className).not.toContain("bg-primary/5");
    expect(options[0].className).not.toContain("border-primary");
    expect(options[1].className).toContain("hover:bg-accent");
    expect(options[0]).toHaveTextContent("极速");
    expect(options[0]).toHaveTextContent("最快出图");
    expect(options[0]).toHaveTextContent("快速");
    expect(options[0]).toHaveTextContent("低价");

    fireEvent.click(screen.getByText("GPT Image"));
    expect(screen.getByRole("option", { name: /GPT Image/ })).toHaveAttribute("aria-selected", "false");
    fireEvent.click(screen.getByRole("option", { name: /GPT Image/ }));

    expect(onValueChange).toHaveBeenCalledExactlyOnceWith("gpt-image-1");
  });

  it("disables the trigger and shows the empty state directly when there are no options", () => {
    const { trigger, onValueChange } = renderSelector([], "missing");
    expect(trigger).toHaveTextContent("modelConfig.emptyModels");
    expect(trigger).toBeDisabled();

    fireEvent.click(trigger);

    expect(screen.queryByRole("group", { name: "modelConfig.modelGroupsAria" })).toBeNull();
    expect(screen.queryAllByRole("option")).toHaveLength(0);
    expect(onValueChange).not.toHaveBeenCalled();
  });

  it("restores trigger focus when Escape closes the popover", async () => {
    const { trigger } = renderSelector(groups, "seedream-fast");
    fireEvent.click(trigger);
    expect(screen.getByRole("group", { name: "modelConfig.modelGroupsAria" })).toBeTruthy();

    fireEvent.keyDown(document.activeElement ?? trigger, { key: "Escape" });
    await waitFor(() =>
      expect(screen.queryByRole("group", { name: "modelConfig.modelGroupsAria" })).toBeNull(),
    );
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it("enables the selector and allows choosing an option when groups become available", () => {
    const onValueChange = vi.fn();
    const { rerender } = render(
      <ModelSelector groups={[]} onValueChange={onValueChange} placeholder="Select model" />,
    );
    const trigger = screen.getByRole("button", { name: "modelConfig.emptyModels" });
    expect(trigger).toBeDisabled();
    expect(trigger).toHaveTextContent("modelConfig.emptyModels");

    rerender(<ModelSelector groups={groups} onValueChange={onValueChange} placeholder="Select model" />);
    const enabled = screen.getByRole("button", { name: "Select model" });
    expect(enabled).not.toBeDisabled();
    expect(enabled).toHaveTextContent("Select model");
    fireEvent.click(enabled);
    fireEvent.click(screen.getByRole("option", { name: /极速/ }));
    expect(onValueChange).toHaveBeenCalledExactlyOnceWith("seedream-fast");
  });

  it("formats the trigger label without duplicating identical model and option names", () => {
    expect(modelSelectorLabel("GPT Image", "GPT Image")).toBe("GPT Image");
    expect(modelSelectorLabel("GPT Image", "  ")).toBe("GPT Image");
    expect(modelSelectorLabel("Seedream 4.0", "极速")).toBe("Seedream 4.0 · 极速");
  });
});
