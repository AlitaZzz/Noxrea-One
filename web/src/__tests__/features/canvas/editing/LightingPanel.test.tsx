// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import LightingPanel from "@/features/canvas/editing/LightingPanel";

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

function renderPanel() {
  return render(
    <TooltipProvider>
      <LightingPanel src="/api/files/source.png" nodeId="node-1" onClose={() => undefined} />
    </TooltipProvider>,
  );
}

function getField(label: string) {
  return screen.getByRole("spinbutton", { name: label }) as HTMLInputElement;
}

// 原生 wheel 监听器挂在输入组上，事件从输入框冒泡上去
function wheel(input: HTMLInputElement, deltaY: number) {
  const event = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY });
  fireEvent(input, event);
  return event;
}

describe("LightingPanel compact fields", () => {
  it("renders intensity and color temperature with the unit inside", () => {
    renderPanel();
    const intensity = getField("translated:lighting.intensity");
    const kelvin = getField("translated:lighting.colorTemp");

    expect(intensity.value).toBe("50");
    expect(kelvin.value).toBe("6500");
    expect(screen.getByText("%")).toBeInTheDocument();
    expect(screen.getByText("K")).toBeInTheDocument();

    const intensityGroup = intensity.closest('[data-slot="input-group"]');
    const kelvinGroup = kelvin.closest('[data-slot="input-group"]');
    expect(intensityGroup).toHaveAttribute("data-variant", "compact");
    expect(kelvinGroup).toHaveAttribute("data-variant", "compact");
    expect(intensityGroup).toHaveClass("w-11", "h-7");
    expect(kelvinGroup).toHaveClass("w-14", "h-7");
    expect(screen.queryByRole("button", { name: "Increase value" })).toBeNull();
  });

  it("steps each focused field with the wheel and ignores it when unfocused", () => {
    renderPanel();
    const intensity = getField("translated:lighting.intensity");
    const kelvin = getField("translated:lighting.colorTemp");

    const cold = wheel(kelvin, -100);
    expect(cold.defaultPrevented).toBe(false);
    expect(kelvin.value).toBe("6500");

    act(() => intensity.focus());
    const up = wheel(intensity, -100);
    expect(up.defaultPrevented).toBe(true);
    expect(intensity.value).toBe("51");

    wheel(intensity, 100);
    expect(intensity.value).toBe("50");

    act(() => kelvin.focus());
    wheel(kelvin, -100);
    expect(kelvin.value).toBe("6501");
  });

  it("commits valid typed values and reverts out-of-range drafts", () => {
    renderPanel();
    const intensity = getField("translated:lighting.intensity");

    fireEvent.change(intensity, { target: { value: "80" } });
    fireEvent.blur(intensity);
    expect(intensity.value).toBe("80");

    // 低于 10%：失焦后回到属主当前值
    fireEvent.change(intensity, { target: { value: "5" } });
    fireEvent.blur(intensity);
    expect(intensity.value).toBe("80");
  });
});
