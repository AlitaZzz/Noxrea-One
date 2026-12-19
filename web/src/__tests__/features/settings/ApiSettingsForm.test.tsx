/**
 * ApiSettingsForm 异步明文回填回归测试：等待拉取/复制期间用户手动输入密钥时，
 * 迟到的服务端明文不得覆盖用户输入；复制仍应复制服务端明文。
 */
// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ModelProvider } from "@/lib/types/models";

const mocks = vi.hoisted(() => ({
  ensurePlain: vi.fn(),
  copyWithFeedback: vi.fn(),
  updateProvider: vi.fn(),
  addProvider: vi.fn(),
  message: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "zh" } }),
}));
vi.mock("@/components/ui/use-app-feedback", () => ({
  useAppFeedback: () => ({ message: mocks.message, notification: {} }),
}));
vi.mock("@/features/settings/use-provider-api-key", () => ({
  useProviderApiKey: () => ({
    loading: false,
    plain: "",
    ensurePlain: mocks.ensurePlain,
    copyWithFeedback: mocks.copyWithFeedback,
    copyKey: vi.fn(),
  }),
}));
vi.mock("@/lib/model-store", () => ({
  useModelStore: (selector: (state: unknown) => unknown) =>
    selector({ addProvider: mocks.addProvider, updateProvider: mocks.updateProvider }),
}));
vi.mock("@/components/ui/sheet", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/ui/sheet")>()),
  SheetTitle: ({ children }: { children?: React.ReactNode }) => <h2>{children}</h2>,
}));
vi.mock("@/components/ui/select", () => ({
  Select: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  SelectTrigger: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  SelectValue: () => null,
  SelectContent: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  SelectItem: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
}));

import ApiSettingsForm from "@/features/settings/ApiSettingsForm";

const PROVIDER = {
  id: "p1",
  name: "供应商",
  baseUrl: "https://api.example.com/v1",
  apiKey: "masked",
  models: [],
} as ModelProvider;

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => { resolve = res; });
  return { promise, resolve };
}

function renderForm() {
  render(
    <ApiSettingsForm
      mode="edit"
      provider={PROVIDER}
      presets={[]}
      onDone={vi.fn()}
      onCancel={vi.fn()}
    />,
  );
  const input = document.getElementById("api-settings-api-key") as HTMLInputElement;
  return { input };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.copyWithFeedback.mockResolvedValue(undefined);
});

afterEach(cleanup);

describe("ApiSettingsForm 密钥明文异步回填", () => {
  it("揭示等待期间用户已输入密钥：迟到明文不覆盖用户输入", async () => {
    const pending = deferred<string | null>();
    mocks.ensurePlain.mockImplementationOnce(() => pending.promise);
    const { input } = renderForm();

    fireEvent.click(screen.getByRole("button", { name: "auth.login.showPassword" }));
    expect(mocks.ensurePlain).toHaveBeenCalledTimes(1);

    fireEvent.change(input, { target: { value: "sk-user-draft" } });
    await act(async () => {
      pending.resolve("sk-server-plain");
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(input.value).toBe("sk-user-draft");
  });

  it("复制等待期间用户已输入密钥：不覆盖输入且仍复制服务端明文", async () => {
    const pending = deferred<string | null>();
    mocks.ensurePlain.mockImplementationOnce(() => pending.promise);
    const { input } = renderForm();

    fireEvent.click(screen.getByRole("button", { name: "modelConfig.copy" }));
    expect(mocks.ensurePlain).toHaveBeenCalledTimes(1);

    fireEvent.change(input, { target: { value: "sk-user-draft" } });
    await act(async () => {
      pending.resolve("sk-server-plain");
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(input.value).toBe("sk-user-draft");
    expect(mocks.copyWithFeedback).toHaveBeenCalledWith("sk-server-plain");
    // 用户已手动输入时，复制分支不得强行把密钥显示出来
    expect(screen.getByRole("button", { name: "auth.login.showPassword" })).toBeTruthy();
  });

  it("无用户编辑时揭示成功正常回填服务端明文", async () => {
    const pending = deferred<string | null>();
    mocks.ensurePlain.mockImplementationOnce(() => pending.promise);
    const { input } = renderForm();

    fireEvent.click(screen.getByRole("button", { name: "auth.login.showPassword" }));
    await act(async () => {
      pending.resolve("sk-server-plain");
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(input.value).toBe("sk-server-plain");
  });
});
