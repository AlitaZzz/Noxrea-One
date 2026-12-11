// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import MultiAngleEditor from "@/features/canvas/editing/MultiAngleEditor";

vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => ({ t: (key: string) => `translated:${key}` }),
}));
vi.mock("@/components/ui/use-app-feedback", () => ({
  useAppFeedback: () => ({ notification: { error: vi.fn() } }),
}));
vi.mock("@/features/canvas/editing/OrbitScene3D", () => ({ default: () => null }));
vi.mock("@/features/canvas/api/canvas-api", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/features/canvas/api/canvas-api")>(),
  getPromptTemplate: vi.fn(),
}));
vi.mock("@/features/canvas/persistence/save-manager", () => ({
  saveManager: { markDirty: vi.fn(), markDirtyImmediate: vi.fn() },
}));
vi.mock("@/lib/use-file-access-url", () => import("@/__tests__/test-utils/file-access-mock"));

afterEach(cleanup);

function renderEditor() {
  return render(
    <TooltipProvider>
      <MultiAngleEditor src="/api/files/source.png" nodeId="node-1" onClose={() => undefined} />
    </TooltipProvider>,
  );
}

function getAngleInput(label: string) {
  return screen.getByRole("spinbutton", { name: label }) as HTMLInputElement;
}

// 原生 wheel 监听器挂在输入组上，事件从输入框冒泡上去
function wheel(input: HTMLInputElement, deltaY: number) {
  const event = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY });
  fireEvent(input, event);
  return event;
}

describe("MultiAngleEditor angle fields", () => {
  it("uses the shared compact number field with the unit inside", () => {
    renderEditor();
    const azimuth = getAngleInput("translated:angle.azimuth");
    const elevation = getAngleInput("translated:angle.elevation");

    expect(azimuth.value).toBe("0");
    expect(elevation.value).toBe("0");
    // 两个单位都由 NumberInput 的 suffix 渲染在输入组内部
    expect(screen.getAllByText("°")).toHaveLength(2);

    for (const input of [azimuth, elevation]) {
      const group = input.closest('[data-slot="input-group"]');
      expect(group).toHaveAttribute("data-variant", "compact");
      expect(group).toHaveClass("w-11", "h-7");
      expect(group?.querySelector('[data-slot="input-group-addon"]')).not.toBeNull();
    }
    expect(screen.queryByRole("button", { name: "Increase value" })).toBeNull();
  });

  it("keeps preset selection and the compact fields in sync", () => {
    renderEditor();
    fireEvent.click(screen.getByText("translated:angle.tilt"));

    expect(getAngleInput("translated:angle.azimuth").value).toBe("45");
    expect(getAngleInput("translated:angle.elevation").value).toBe("35");
  });

  it("steps the focused field with the wheel and ignores it when unfocused", () => {
    renderEditor();
    const azimuth = getAngleInput("translated:angle.azimuth");
    const elevation = getAngleInput("translated:angle.elevation");

    // 未聚焦：滚轮不被吞掉，值也不变
    const cold = wheel(elevation, -100);
    expect(cold.defaultPrevented).toBe(false);
    expect(elevation.value).toBe("0");

    act(() => azimuth.focus());
    const up = wheel(azimuth, -100);
    expect(up.defaultPrevented).toBe(true);
    expect(azimuth.value).toBe("1");

    wheel(azimuth, 100);
    expect(azimuth.value).toBe("0");

    // 下界钳位：仍吞掉滚动，但不越界
    const clamped = wheel(azimuth, 100);
    expect(clamped.defaultPrevented).toBe(true);
    expect(azimuth.value).toBe("0");
  });

  it("commits valid typed values and reverts out-of-range drafts", () => {
    renderEditor();
    const azimuth = getAngleInput("translated:angle.azimuth");

    fireEvent.change(azimuth, { target: { value: "120" } });
    expect(azimuth.value).toBe("120");
    fireEvent.blur(azimuth);
    expect(azimuth.value).toBe("120");

    // 超出 0–359：失焦后回到属主当前值
    fireEvent.change(azimuth, { target: { value: "400" } });
    fireEvent.blur(azimuth);
    expect(azimuth.value).toBe("120");
  });
});
