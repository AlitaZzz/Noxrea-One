// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

async function loadPreferences() {
  vi.resetModules();
  return (await import("@/lib/notification-preferences")).useNotificationPreferences;
}

beforeEach(() => {
  localStorage.clear();
});

describe("notification-preferences", () => {
  it("默认全部开启，并保存在本设备 localStorage", async () => {
    const store = await loadPreferences();
    expect(store.getState().generationNotice).toBe(true);
    expect(store.getState().generationSound).toBe(true);
  });

  it("关闭开关写入 localStorage，重新加载后恢复", async () => {
    const store = await loadPreferences();
    store.getState().setGenerationNotice(false);

    const stored = JSON.parse(localStorage.getItem("noxrea-notification-preferences") ?? "{}") as {
      state?: { generationNotice?: boolean; generationSound?: boolean };
    };
    expect(stored.state).toMatchObject({ generationNotice: false, generationSound: true });

    const reloaded = await loadPreferences();
    expect(reloaded.getState().generationNotice).toBe(false);
    expect(reloaded.getState().generationSound).toBe(true);
  });
});
