import { describe, expect, it } from "vitest";

import {
  captureSession,
  changeSession,
  SessionChangedError,
  withSessionSignal,
} from "@/lib/session-lifecycle";

describe("withSessionSignal", () => {
  it("keeps the caller's abort reason when cancellation lands just after the task resolves", async () => {
    const caller = new AbortController();
    const reason = new Error("caller cancelled");
    const scope = withSessionSignal(captureSession(), caller.signal);

    const pending = scope.run(async () => {
      await Promise.resolve();
      caller.abort(reason);
      return "done";
    });

    await expect(pending).rejects.toBe(reason);
  });

  it("keeps session cancellation dominant when the caller also aborts", async () => {
    const caller = new AbortController();
    const scope = withSessionSignal(captureSession(), caller.signal);

    const pending = scope.run(async () => {
      await Promise.resolve();
      caller.abort(new Error("caller cancelled"));
      changeSession();
      return "done";
    });

    await expect(pending).rejects.toBeInstanceOf(SessionChangedError);
  });
});
