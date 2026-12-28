// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  resolveSaveRecovery: vi.fn(),
  dismissSaveRecovery: vi.fn(),
}));

vi.mock("react-i18next", () => import("@/__tests__/test-utils/react-i18next-mock"));
vi.mock("@/features/canvas/persistence/save-manager", () => ({
  saveManager: {
    resolveSaveRecovery: (...args: unknown[]) => mocks.resolveSaveRecovery(...args),
    dismissSaveRecovery: () => mocks.dismissSaveRecovery(),
  },
}));
vi.mock("@/components/ui/button", () => ({
  Button: ({ children, ...props }: ButtonHTMLAttributes<HTMLButtonElement>) => (
    <button type="button" {...props}>{children}</button>
  ),
}));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ children, onOpenChange }: { children?: ReactNode; onOpenChange?: (open: boolean) => void }) => (
    <div>
      {children}
      <button type="button" data-testid="dialog-close" onClick={() => onOpenChange?.(false)} />
    </div>
  ),
  DialogContent: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  DialogHeader: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  DialogTitle: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  DialogDescription: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  DialogFooter: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));

import CanvasSaveRecoveryDialog from "@/features/canvas/root/CanvasSaveRecoveryDialog";
import { useSaveRecoveryStore } from "@/features/canvas/session/save-recovery-store";

beforeEach(() => {
  vi.clearAllMocks();
  useSaveRecoveryStore.getState().show("restore");
});

afterEach(() => {
  cleanup();
  useSaveRecoveryStore.getState().reset();
});

describe("CanvasSaveRecoveryDialog", () => {
  it("执行恢复动作期间忽略关闭，空闲时关闭才触发 dismiss", async () => {
    let finish!: () => void;
    mocks.resolveSaveRecovery.mockImplementation(
      () => new Promise<void>((resolve) => { finish = resolve; }),
    );
    render(<CanvasSaveRecoveryDialog />);

    fireEvent.click(screen.getByText("canvas.saveRecovery.discard"));
    await waitFor(() => expect(mocks.resolveSaveRecovery).toHaveBeenCalledWith("discard"));

    fireEvent.click(screen.getByTestId("dialog-close"));
    expect(mocks.dismissSaveRecovery).not.toHaveBeenCalled();

    await act(async () => {
      finish();
      await Promise.resolve();
    });
    fireEvent.click(screen.getByTestId("dialog-close"));
    expect(mocks.dismissSaveRecovery).toHaveBeenCalledTimes(1);
  });
});
