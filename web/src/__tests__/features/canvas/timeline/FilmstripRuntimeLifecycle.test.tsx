// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, describe, expect, it } from "vitest";

import { useFilmstripRuntimeInstance } from "@/features/canvas/timeline/editor/filmstrip-runtime";

afterEach(cleanup);

describe("useFilmstripRuntimeInstance（10.15.5.1 / StrictMode）", () => {
  it("StrictMode 双执行 effect 后运行时保持可用，真正卸载后才释放", async () => {
    const { result, unmount } = renderHook(() => useFilmstripRuntimeInstance(), {
      wrapper: ({ children }) => <StrictMode>{children}</StrictMode>,
    });
    const runtime = result.current;
    expect(runtime.isDisposed).toBe(false);

    unmount();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    expect(runtime.isDisposed).toBe(true);
  });
});
