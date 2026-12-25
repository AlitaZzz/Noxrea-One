// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { Button } from "@/components/ui/button";

afterEach(cleanup);

describe("Button", () => {
  it("uses the official default variant and size semantics on the native button", () => {
    render(<Button variant="default" size="sm">Save</Button>);

    const button = screen.getByRole("button", { name: "Save" });

    expect(button.dataset.variant).toBe("default");
    expect(button.dataset.size).toBe("sm");
  });

  it("replaces content with the loading state and disables interaction", () => {
    render(<Button loading>Save</Button>);
    const button = screen.getByRole("button");

    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(button.querySelector("svg")).toHaveClass("animate-spin");
  });

  it("gives the secondary variant a soft container border", () => {
    render(<Button variant="secondary">Secondary</Button>);

    const button = screen.getByRole("button", { name: "Secondary" });
    expect(button.className).toContain("bg-secondary");
    expect(button.className).toContain("border-border/40");
  });

  it("uses the shared control surface on dark outline buttons", () => {
    render(<Button variant="outline">Outline</Button>);

    const button = screen.getByRole("button", { name: "Outline" });
    expect(button).toHaveClass(
      "dark:border-input",
      "dark:bg-control-surface",
      "dark:hover:bg-control-surface-hover",
    );
    expect(button).not.toHaveClass("dark:bg-input/30");
  });

  it("uses the surface-independent hover overlay on ghost buttons", () => {
    render(<Button variant="ghost">Ghost</Button>);

    const button = screen.getByRole("button", { name: "Ghost" });
    expect(button).toHaveClass("hover:bg-hover-overlay", "aria-expanded:bg-hover-overlay");
    expect(button).not.toHaveClass("hover:bg-muted", "dark:hover:bg-muted/50");
  });

  it("keeps icon-only buttons square at the selected size", () => {
    render(<Button size="icon-sm" aria-label="More" />);

    const button = screen.getByRole("button", { name: "More" });
    expect(button.className).toContain("size-8");
    expect(button.dataset.size).toBe("icon-sm");
  });
});
