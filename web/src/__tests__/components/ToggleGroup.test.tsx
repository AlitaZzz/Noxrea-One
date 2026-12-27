// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

afterEach(cleanup);

describe("ToggleGroup", () => {
  it("uses the shadcn contract and emits a single selected value", () => {
    const onValueChange = vi.fn();
    render(
      <ToggleGroup type="single" variant="outline" defaultValue="perspective" onValueChange={onValueChange} aria-label="View">
        <ToggleGroupItem value="perspective">Perspective</ToggleGroupItem>
        <ToggleGroupItem value="front">Front</ToggleGroupItem>
      </ToggleGroup>,
    );

    const group = screen.getByRole("radiogroup", { name: "View" });
    const perspective = screen.getByRole("radio", { name: "Perspective" });
    const front = screen.getByRole("radio", { name: "Front" });

    expect(group).toHaveAttribute("data-slot", "toggle-group");
    expect(group).toHaveAttribute("data-spacing", "2");
    expect(perspective).toHaveAttribute("data-slot", "toggle-group-item");
    expect(perspective).toHaveAttribute("data-variant", "outline");
    expect(perspective).toHaveClass("border-input");
    expect(perspective).toHaveAttribute("aria-checked", "true");

    fireEvent.click(front);

    expect(onValueChange).toHaveBeenCalledExactlyOnceWith("front");
    expect(front).toHaveAttribute("aria-checked", "true");
    expect(perspective).toHaveAttribute("aria-checked", "false");
  });

  it("renders chip variant with the hover surface applied to the selected state", () => {
    render(
      <ToggleGroup type="single" variant="chip" defaultValue="all" aria-label="Category">
        <ToggleGroupItem value="all">All</ToggleGroupItem>
        <ToggleGroupItem value="art">Art</ToggleGroupItem>
      </ToggleGroup>,
    );

    const active = screen.getByRole("radio", { name: "All" });
    const inactive = screen.getByRole("radio", { name: "Art" });
    expect(active).toHaveAttribute("data-state", "on");
    expect(active).toHaveClass(
      "rounded-lg",
      "hover:bg-muted",
      "hover:text-foreground",
      "data-[state=on]:bg-muted",
      "data-[state=on]:text-foreground",
    );
    expect(inactive).toHaveClass(
      "text-muted-foreground",
      "hover:bg-muted",
      "hover:text-foreground",
      "transition-[color,box-shadow,background-color]",
      "motion-reduce:transition-none",
    );
    expect(inactive).not.toHaveClass("data-[state=on]:bg-primary");
  });
});
