// @vitest-environment jsdom
import "@/lib/i18n/config";

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  updateProfile: vi.fn(),
  canvasToBlob: vi.fn(),
  feedback: { message: { error: vi.fn(), info: vi.fn(), success: vi.fn() } },
  userState: {
    user: { id: "01900000-0000-7000-8000-000000000001", username: "tester", avatarKey: null, agentAvatarKey: null, theme: "light", language: "zh" } as {
      id: string; username: string; avatarKey: string | null; agentAvatarKey: string | null; theme: string; language: string;
    },
    storage: null,
    refreshStorage: vi.fn(),
  },
}));

vi.mock("@/lib/utils/image-utils", () => ({ canvasToBlob: mocks.canvasToBlob }));
vi.mock("@/components/ui/use-app-feedback", () => ({ useAppFeedback: () => mocks.feedback }));
vi.mock("@/entities/user", () => ({
  useCurrentUser: () => mocks.userState.user,
  useUserStorage: () => mocks.userState.storage,
  refreshStorage: () => mocks.userState.refreshStorage(),
  updateProfile: (...args: unknown[]) => mocks.updateProfile(...args),
}));

import AvatarCropModal from "@/features/auth/components/AvatarCropModal";
import SettingsModal from "@/features/auth/components/SettingsModal";
import { useNotificationPreferences } from "@/lib/notification-preferences";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("account modals", () => {
  it("resets the settings save state when the API returns no user", async () => {
    mocks.updateProfile.mockResolvedValueOnce(undefined);
    render(<SettingsModal open onClose={vi.fn()} />);

    fireEvent.change(document.getElementById("settings-current-password")!, { target: { value: "old-password" } });
    fireEvent.change(document.getElementById("settings-new-password")!, { target: { value: "new-password" } });
    const saveButton = screen.getByRole("button", { name: "保存修改" });
    fireEvent.click(saveButton);

    await waitFor(() => expect(saveButton).not.toBeDisabled());
    expect(mocks.feedback.message.error).toHaveBeenCalledWith("保存失败");
  });

  it("restores the default Agent character by submitting agentAvatarKey: null", async () => {
    const originalUser = mocks.userState.user;
    mocks.userState.user = { ...originalUser, agentAvatarKey: "01900000-0000-7000-8000-000000000001/aa/" + "a".repeat(64) + ".webp" };
    mocks.updateProfile.mockResolvedValueOnce({ id: "01900000-0000-7000-8000-000000000001" });
    try {
      render(<SettingsModal open onClose={vi.fn()} />);
      fireEvent.click(screen.getByRole("button", { name: "恢复默认" }));
      fireEvent.click(screen.getByRole("button", { name: "保存修改" }));

      await waitFor(() =>
        expect(mocks.updateProfile).toHaveBeenCalledWith({ agentAvatarKey: null }),
      );
    } finally {
      mocks.userState.user = originalUser;
    }
  });

  it("rejects a new password shorter than the shared minimum length", async () => {
    render(<SettingsModal open onClose={vi.fn()} />);

    fireEvent.change(document.getElementById("settings-current-password")!, { target: { value: "old-password" } });
    fireEvent.change(document.getElementById("settings-new-password")!, { target: { value: "12345" } });
    fireEvent.click(screen.getByRole("button", { name: "保存修改" }));

    await waitFor(() =>
      expect(mocks.feedback.message.error).toHaveBeenCalledWith("密码至少 6 位"),
    );
    expect(mocks.updateProfile).not.toHaveBeenCalled();
  });

  it("submits a whitespace-only password verbatim when it meets the length rule", async () => {
    mocks.updateProfile.mockResolvedValueOnce({ id: 1 });
    render(<SettingsModal open onClose={vi.fn()} />);

    fireEvent.change(document.getElementById("settings-current-password")!, { target: { value: "old-password" } });
    fireEvent.change(document.getElementById("settings-new-password")!, { target: { value: "      " } });
    fireEvent.click(screen.getByRole("button", { name: "保存修改" }));

    await waitFor(() =>
      expect(mocks.updateProfile).toHaveBeenCalledWith({
        password: "      ",
        oldPassword: "old-password",
      }),
    );
    expect(mocks.feedback.message.info).not.toHaveBeenCalled();
  });

  it("rejects a whitespace-only password shorter than the minimum length", async () => {
    render(<SettingsModal open onClose={vi.fn()} />);

    fireEvent.change(document.getElementById("settings-current-password")!, { target: { value: "old-password" } });
    fireEvent.change(document.getElementById("settings-new-password")!, { target: { value: "   " } });
    fireEvent.click(screen.getByRole("button", { name: "保存修改" }));

    await waitFor(() =>
      expect(mocks.feedback.message.error).toHaveBeenCalledWith("密码至少 6 位"),
    );
    expect(mocks.updateProfile).not.toHaveBeenCalled();
  });

  it("requires the current password when changing password", async () => {
    render(<SettingsModal open onClose={vi.fn()} />);

    fireEvent.change(document.getElementById("settings-new-password")!, { target: { value: "new-password" } });
    fireEvent.click(screen.getByRole("button", { name: "保存修改" }));

    await waitFor(() =>
      expect(mocks.feedback.message.error).toHaveBeenCalledWith("修改密码需输入当前密码"),
    );
    expect(mocks.updateProfile).not.toHaveBeenCalled();
  });

  it("resets the crop save state when canvas export fails", async () => {
    class MockFileReader {
      result = "data:image/png;base64,mock";
      onload: ((event: ProgressEvent<FileReader>) => void) | null = null;
      readAsDataURL() {
        queueMicrotask(() => this.onload?.({ target: this } as unknown as ProgressEvent<FileReader>));
      }
      abort() {}
    }
    class MockImage {
      naturalWidth = 220;
      naturalHeight = 220;
      onload: (() => void) | null = null;
      set src(_value: string) { queueMicrotask(() => this.onload?.()); }
    }
    vi.stubGlobal("FileReader", MockFileReader);
    vi.stubGlobal("Image", MockImage);
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage: vi.fn() } as unknown as CanvasRenderingContext2D);
    mocks.canvasToBlob.mockRejectedValueOnce(new Error("encode failed"));

    render(<AvatarCropModal open file={new File(["image"], "avatar.png", { type: "image/png" })} onDone={vi.fn()} onClose={vi.fn()} />);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });

    const saveButton = screen.getByRole("button", { name: "保存" });
    fireEvent.click(saveButton);
    await waitFor(() => expect(saveButton).not.toBeDisabled());
    expect(mocks.feedback.message.error).toHaveBeenCalledWith("头像保存失败");
  });
});

describe("密码字节上限（与共享 auth 契约一致）", () => {
  it("多字节密码按 UTF-8 字节数拒绝超过 72 字节的新密码", async () => {
    render(<SettingsModal open onClose={vi.fn()} />);

    fireEvent.change(document.getElementById("settings-current-password")!, { target: { value: "old-password" } });
    // 25 个中文 = 75 字节（字符数 25 满足最小长度）
    fireEvent.change(document.getElementById("settings-new-password")!, { target: { value: "中".repeat(25) } });
    fireEvent.click(screen.getByRole("button", { name: "保存修改" }));

    await waitFor(() =>
      expect(mocks.feedback.message.error).toHaveBeenCalledWith("密码过长（最多 72 字节）"),
    );
    expect(mocks.updateProfile).not.toHaveBeenCalled();
  });

  it("恰好 72 字节的多字节密码允许提交", async () => {
    mocks.updateProfile.mockResolvedValueOnce({ id: 1 });
    render(<SettingsModal open onClose={vi.fn()} />);

    const password = "中".repeat(24); // 72 字节
    fireEvent.change(document.getElementById("settings-current-password")!, { target: { value: "old-password" } });
    fireEvent.change(document.getElementById("settings-new-password")!, { target: { value: password } });
    fireEvent.click(screen.getByRole("button", { name: "保存修改" }));

    await waitFor(() =>
      expect(mocks.updateProfile).toHaveBeenCalledWith({
        password,
        oldPassword: "old-password",
      }),
    );
  });
});

describe("AvatarCropModal 边界处理", () => {
  it("图片加载失败时提示错误且不崩溃", async () => {
    class MockFileReader {
      result = "data:image/png;base64,mock";
      onload: ((event: ProgressEvent<FileReader>) => void) | null = null;
      readAsDataURL() {
        queueMicrotask(() => this.onload?.({ target: this } as unknown as ProgressEvent<FileReader>));
      }
      abort() {}
    }
    class MockImage {
      naturalWidth = 10;
      naturalHeight = 10;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) { queueMicrotask(() => this.onerror?.()); }
    }
    vi.stubGlobal("FileReader", MockFileReader);
    vi.stubGlobal("Image", MockImage);

    render(<AvatarCropModal open file={new File(["image"], "avatar.png", { type: "image/png" })} onDone={vi.fn()} onClose={vi.fn()} />);
    await waitFor(() =>
      expect(mocks.feedback.message.error).toHaveBeenCalledWith("头像图片加载失败"),
    );
  });

  it("小图初始缩放被钳制在最大倍率，源裁切窗口不小于 220/3", async () => {
    class MockFileReader {
      result = "data:image/png;base64,mock";
      onload: ((event: ProgressEvent<FileReader>) => void) | null = null;
      readAsDataURL() {
        queueMicrotask(() => this.onload?.({ target: this } as unknown as ProgressEvent<FileReader>));
      }
      abort() {}
    }
    class MockImage {
      naturalWidth = 10;
      naturalHeight = 10;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) { queueMicrotask(() => this.onload?.()); }
    }
    vi.stubGlobal("FileReader", MockFileReader);
    vi.stubGlobal("Image", MockImage);
    const drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D);

    render(<AvatarCropModal open file={new File(["image"], "avatar.png", { type: "image/png" })} onDone={vi.fn()} onClose={vi.fn()} />);
    await waitFor(() => expect(drawImage).toHaveBeenCalled());

    const firstCall = drawImage.mock.calls[0] as unknown[];
    expect(firstCall[3]).toBeCloseTo(220 / 3, 5);
    expect(firstCall[4]).toBeCloseTo(220 / 3, 5);
  });
});

describe("SettingsModal 通知偏好", () => {
  it("生成完成提醒与提示音开关更新本设备偏好并持久化", () => {
    localStorage.removeItem("noxrea-notification-preferences");
    useNotificationPreferences.setState({ generationNotice: true, generationSound: true });
    render(<SettingsModal open onClose={vi.fn()} />);

    const noticeSwitch = screen.getByRole("switch", { name: "生成完成提醒" });
    const soundSwitch = screen.getByRole("switch", { name: "提示音" });
    expect(noticeSwitch).toHaveAttribute("data-state", "checked");
    expect(soundSwitch).toHaveAttribute("data-state", "checked");

    fireEvent.click(noticeSwitch);
    expect(useNotificationPreferences.getState().generationNotice).toBe(false);
    expect(noticeSwitch).toHaveAttribute("data-state", "unchecked");
    expect(soundSwitch).toHaveAttribute("data-state", "unchecked");
    expect(soundSwitch).toBeDisabled();
    const stored = JSON.parse(localStorage.getItem("noxrea-notification-preferences") ?? "{}") as {
      state?: { generationNotice?: boolean; generationSound?: boolean };
    };
    expect(stored.state?.generationNotice).toBe(false);

    fireEvent.click(noticeSwitch);
    expect(useNotificationPreferences.getState().generationNotice).toBe(true);
    expect(soundSwitch).not.toBeDisabled();
    expect(soundSwitch).toHaveAttribute("data-state", "checked");
  });
});
