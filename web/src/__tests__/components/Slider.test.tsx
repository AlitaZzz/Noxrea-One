// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Slider } from "@/components/ui/slider";

afterEach(cleanup);

describe("Slider", () => {
  it("renders the shadcn structure and reports numeric keyboard changes", () => {
    const onValueChange = vi.fn();
    render(<Slider aria-label="Opacity" min={10} max={90} step={5} value={[30]} onValueChange={onValueChange} />);
    const slider = screen.getByRole("slider");

    expect(slider).toHaveAttribute("aria-valuemin", "10");
    expect(slider).toHaveAttribute("aria-valuemax", "90");
    expect(slider).toHaveAttribute("aria-valuenow", "30");
    expect(document.querySelector('[data-slot="slider"]')).toBeInTheDocument();
    expect(document.querySelector('[data-slot="slider-track"]')).toBeInTheDocument();
    expect(document.querySelector('[data-slot="slider-range"]')).toBeInTheDocument();
    expect(document.querySelector('[data-slot="slider-thumb"]')).toBeInTheDocument();

    fireEvent.keyDown(slider, { key: "ArrowRight" });

    expect(onValueChange).toHaveBeenCalledWith([35]);
  });

  it("names the thumb, which carries the slider role, not the root", () => {
    render(<Slider aria-label="Opacity" value={[30]} />);

    expect(screen.getByRole("slider", { name: "Opacity" })).toBe(screen.getByRole("slider"));
    expect(document.querySelector('[data-slot="slider"]')).not.toHaveAttribute("aria-label");
  });

  it("forwards aria-valuetext to the thumb, not the root", () => {
    render(
      <Slider
        aria-label="Bitrate"
        min={1}
        max={15}
        step={0.1}
        value={[3.5]}
        aria-valuetext="3.5 Mbps"
      />,
    );

    expect(screen.getByRole("slider")).toHaveAttribute("aria-valuetext", "3.5 Mbps");
    expect(document.querySelector('[data-slot="slider"]')).not.toHaveAttribute("aria-valuetext");
  });

  it("supports uncontrolled keyboard interaction", () => {
    render(<Slider aria-label="Scale" min={0.2} max={3} step={0.1} defaultValue={[1.3]} />);
    const slider = screen.getByRole("slider");

    fireEvent.keyDown(slider, { key: "ArrowRight" });

    expect(slider).toHaveAttribute("aria-valuenow", "1.4");
  });

  it("does not report changes while disabled", () => {
    const onValueChange = vi.fn();
    render(<Slider aria-label="Disabled" value={[20]} disabled onValueChange={onValueChange} />);

    fireEvent.keyDown(screen.getByRole("slider"), { key: "ArrowRight" });

    expect(onValueChange).not.toHaveBeenCalled();
  });

  it("uses the hand cursor when enabled and drops it when disabled", () => {
    const { rerender } = render(<Slider aria-label="Volume" value={[50]} />);

    const root = document.querySelector('[data-slot="slider"]');
    expect(root).toHaveClass("cursor-pointer");
    expect(root).not.toHaveAttribute("data-disabled");
    expect(document.querySelector('[data-slot="slider-track"]')).toHaveClass("cursor-pointer");
    expect(document.querySelector('[data-slot="slider-range"]')).toHaveClass("cursor-pointer");
    expect(document.querySelector('[data-slot="slider-thumb"]')).toHaveClass("cursor-pointer");

    rerender(<Slider aria-label="Volume" value={[50]} disabled />);

    expect(root).toHaveAttribute("data-disabled");
    expect(root).toHaveClass("data-disabled:cursor-not-allowed");
    expect(root).not.toHaveClass("disabled:cursor-not-allowed");
    expect(document.querySelector('[data-slot="slider-track"]')).toHaveClass("data-disabled:cursor-not-allowed");
    expect(document.querySelector('[data-slot="slider-range"]')).toHaveClass("data-disabled:cursor-not-allowed");
    expect(document.querySelector('[data-slot="slider-thumb"]')).toHaveClass("data-disabled:cursor-not-allowed");
    // 同一元素上禁用规则必须位于启用规则之后，否则等优先级下 cursor-pointer 会胜出。
    const thumbClass = document.querySelector('[data-slot="slider-thumb"]')?.className ?? "";
    expect(thumbClass.indexOf("data-disabled:cursor-not-allowed")).toBeGreaterThan(
      thumbClass.indexOf("cursor-pointer"),
    );
    expect(document.querySelector('[data-slot="slider-track"]')).not.toHaveClass("disabled:cursor-not-allowed");
    expect(document.querySelector('[data-slot="slider-range"]')).not.toHaveClass("disabled:cursor-not-allowed");
  });

  it("supports the official two-thumb range contract", () => {
    render(<Slider aria-label="Range" min={4} max={12} defaultValue={[4, 12]} />);

    expect(screen.getAllByRole("slider")).toHaveLength(2);
    expect(screen.getAllByRole("slider")[0]).toHaveAttribute("aria-valuenow", "4");
    expect(screen.getAllByRole("slider")[1]).toHaveAttribute("aria-valuenow", "12");
  });

  it("uses the nova track and thumb dimensions", () => {
    render(<Slider aria-label="Compact" value={[50]} />);

    expect(document.querySelector('[data-slot="slider-track"]')).toHaveClass(
      "data-horizontal:h-1",
      "data-vertical:w-1",
    );
    expect(document.querySelector('[data-slot="slider-thumb"]')).toHaveClass(
      "size-3",
      "after:-inset-2",
      "border-ring",
      "hover:ring-3",
      "focus-visible:ring-3",
      "active:ring-3",
    );
  });

  it("allows root class customization while keeping the official slots", () => {
    render(<Slider aria-label="Styled" value={[50]} className="custom-slider" />);

    expect(document.querySelector('[data-slot="slider"]')).toHaveClass("custom-slider");
    expect(document.querySelector('[data-slot="slider-track"]')).toHaveClass("bg-muted");
    expect(document.querySelector('[data-slot="slider-range"]')).toHaveClass("bg-primary");
    expect(document.querySelector('[data-slot="slider-thumb"]')).toHaveClass("bg-white");
  });
});
