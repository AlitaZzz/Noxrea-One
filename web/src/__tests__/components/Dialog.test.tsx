// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

vi.mock("react-i18next", () => import("@/__tests__/test-utils/react-i18next-mock"));

afterEach(cleanup);

describe("Dialog", () => {
  it("renders the official dialog structure and closes through onOpenChange", () => {
    const onOpenChange = vi.fn();
    render(
      <Dialog open onOpenChange={onOpenChange}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Settings</DialogTitle>
            <DialogDescription>Account settings</DialogDescription>
          </DialogHeader>
        </DialogContent>
      </Dialog>,
    );

    const dialog = screen.getByRole("dialog");
    expect(dialog).toBeTruthy();
    expect(dialog.className).toContain("relative");
    expect(dialog.className).toContain("ring-border/40");
    expect(dialog.className).not.toContain("ring-foreground/10");
    expect(dialog.className).not.toContain("-translate-x-1/2");
    expect(document.querySelector('[data-slot="dialog-positioner"]')).toHaveClass("fixed", "place-items-center");
    expect(document.querySelector('[data-slot="dialog-positioner"]')).toHaveStyle({ zIndex: "1000" });
    const closeButton = screen.getByRole("button", { name: "common.close" });
    expect(closeButton.dataset.slot).toBe("dialog-close");
    expect(closeButton.dataset.variant).toBe("ghost");
    expect(closeButton.dataset.size).toBe("icon-sm");
    expect(closeButton.className).toContain("absolute");
    expect(closeButton.className).toContain("top-4");
    expect(closeButton.className).toContain("right-4");
    expect(closeButton.className).toContain("size-8");
    expect(screen.getByRole("heading", { name: "Settings" }).className).toContain("cn-font-heading");
    expect(screen.getByText("Settings")).toBeTruthy();
    expect(screen.getByText("Account settings")).toBeTruthy();
    fireEvent.click(closeButton);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("can omit the overlay for non-modal content", () => {
    render(
      <Dialog open>
        <DialogContent showOverlay={false}>
          <DialogTitle>Canvas</DialogTitle>
        </DialogContent>
      </Dialog>,
    );

    expect(document.querySelector('[data-slot="dialog-overlay"]')).toBeNull();
  });

  it("focuses the first editable control instead of an action button", () => {
    render(
      <Dialog open>
        <DialogContent>
          <DialogTitle>Edit profile</DialogTitle>
          <button type="button">Search</button>
          <input aria-label="Name" />
        </DialogContent>
      </Dialog>,
    );

    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Name" }));
  });

  it("prefers a data-autofocus target over editable controls", () => {
    render(
      <Dialog open>
        <DialogContent>
          <DialogTitle>Timeline</DialogTitle>
          <header data-autofocus tabIndex={-1}>Timeline editor</header>
          <input aria-label="Name" />
        </DialogContent>
      </Dialog>,
    );

    expect(document.activeElement).toBe(screen.getByText("Timeline editor"));
  });

  it("keeps the dialog open when a control inside the content cancels pointerdown early", async () => {
    // react-resizable-panels 在 document 捕获阶段取消分隔条的 pointerdown；
    // Radix 的 React 树内判定会因此失效，把内容区内的按下误判为外部交互。
    const onOpenChange = vi.fn();
    render(
      <Dialog open onOpenChange={onOpenChange}>
        <DialogContent>
          <DialogTitle>Timeline</DialogTitle>
          <div role="separator" aria-orientation="horizontal" data-testid="splitter" />
        </DialogContent>
      </Dialog>,
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    const cancelPointerDown = (event: Event) => {
      if (event.type === "pointerdown") event.preventDefault();
    };
    document.addEventListener("pointerdown", cancelPointerDown, true);
    try {
      const splitter = screen.getByTestId("splitter");
      fireEvent.pointerDown(splitter, { button: 0, pointerType: "mouse" });
      fireEvent.click(splitter);
    } finally {
      document.removeEventListener("pointerdown", cancelPointerDown, true);
    }

    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("dismisses on a pointerdown whose target is outside the content", async () => {
    const onOpenChange = vi.fn();
    render(
      <Dialog open onOpenChange={onOpenChange}>
        <DialogContent>
          <DialogTitle>Timeline</DialogTitle>
        </DialogContent>
      </Dialog>,
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    fireEvent.pointerDown(document.body, { button: 0, pointerType: "mouse" });
    fireEvent.click(document.body);

    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("falls back to the dialog surface when no editable control exists", () => {
    render(
      <Dialog open>
        <DialogContent>
          <DialogTitle>Assets</DialogTitle>
          <button type="button">Search</button>
        </DialogContent>
      </Dialog>,
    );

    expect(document.activeElement).toBe(screen.getByRole("dialog"));
  });
});
