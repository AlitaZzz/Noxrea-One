// @vitest-environment jsdom
import "@/lib/i18n/config";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AdminSettingsResponse } from "@/features/admin/types";
import { ApiError } from "@/lib/api/client";

const mocks = vi.hoisted(() => ({
  getSettings: vi.fn(),
  saveSettings: vi.fn(),
  searchParams: new URLSearchParams("tab=storage"),
  feedback: {
    message: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
    notification: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
  },
}));

vi.mock("next/navigation", () => ({
  useSearchParams: () => mocks.searchParams,
}));
vi.mock("@/components/ui/use-app-feedback", () => ({ useAppFeedback: () => mocks.feedback }));
vi.mock("@/features/admin/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/admin/api")>();
  return {
    ...actual,
    adminApi: {
      ...actual.adminApi,
      getSettings: mocks.getSettings,
      saveSettings: mocks.saveSettings,
    },
  };
});

import { AdminSettingsPage } from "@/features/admin/components/AdminSettingsPage";

const settingsFixture: AdminSettingsResponse = {
  hotCount: 1,
  restartCount: 1,
  items: [
    {
      key: "auth.registration_enabled",
      value: "true",
      configured: true,
      default: "true",
      apply: "hot",
      secret: false,
      kind: "boolean",
    },
    {
      key: "auth.token_ttl_minutes",
      value: "1440",
      configured: true,
      default: "1440",
      apply: "hot",
      secret: false,
      kind: "number",
      numeric: { integer: true, min: 1, max: 150_119_987_579 },
    },
    {
      key: "rate_limit.login_ip_max_requests",
      value: "5",
      configured: true,
      default: "5",
      apply: "hot",
      secret: false,
      kind: "number",
      numeric: { integer: true, min: 1, max: Number.MAX_SAFE_INTEGER },
    },
    {
      key: "storage.backend",
      value: "s3",
      configured: true,
      default: "local",
      apply: "restart",
      secret: false,
      kind: "enum",
      options: ["local", "s3"],
    },
  ],
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  mocks.searchParams = new URLSearchParams("tab=storage");
});

describe("AdminSettingsPage", () => {
  it("从路由 search params 读取 ?tab 作为初始页签（软导航渲染期也能生效）", async () => {
    mocks.getSettings.mockResolvedValue(settingsFixture);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <AdminSettingsPage />
      </QueryClientProvider>,
    );

    const storageTab = await screen.findByRole("tab", { name: /存储与回收/ });
    expect(storageTab).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByText("storage.backend")).toBeInTheDocument();
    expect(screen.queryByText("auth.registration_enabled")).toBeNull();
  });

  it("?tab=other 且没有未知键时回退到默认页签，不出现空白内容区", async () => {
    mocks.searchParams = new URLSearchParams("tab=other");
    mocks.getSettings.mockResolvedValue(settingsFixture);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <AdminSettingsPage />
      </QueryClientProvider>,
    );

    const authTab = await screen.findByRole("tab", { name: /认证与安全/ });
    expect(authTab).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByText("auth.registration_enabled")).toBeInTheDocument();
  });

  it("重新载入失败时通知使用已存在的错误文案 key", async () => {
    mocks.searchParams = new URLSearchParams("tab=auth");
    mocks.getSettings
      .mockResolvedValueOnce(settingsFixture)
      .mockRejectedValueOnce(new Error("network down"));
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <AdminSettingsPage />
      </QueryClientProvider>,
    );

    await screen.findByText("auth.registration_enabled");
    fireEvent.click(screen.getByRole("button", { name: /重新载入/ }));
    await waitFor(() =>
      expect(mocks.feedback.notification.error).toHaveBeenCalledWith(
        expect.objectContaining({ title: "加载失败", description: "操作失败" }),
      ),
    );
  });

  it("数值设置使用共享 NumberInput：输入非数字立即标记非法，失焦后恢复基线值", async () => {
    mocks.searchParams = new URLSearchParams("tab=auth");
    mocks.getSettings.mockResolvedValue(settingsFixture);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <AdminSettingsPage />
      </QueryClientProvider>,
    );

    const input = (await screen.findByLabelText("登录态有效期")) as HTMLInputElement;
    expect(input).toHaveAttribute("role", "spinbutton");
    expect(input.value).toBe("1440");

    fireEvent.change(input, { target: { value: "abc" } });
    expect(input.value).toBe("abc");
    expect(input).toHaveAttribute("aria-invalid", "true");
    // 无效数值草稿不计入已修改，不出现已修改标签与保存栏
    expect(screen.queryByText("已修改")).toBeNull();
    expect(screen.queryByRole("button", { name: "保存修改" })).toBeNull();

    fireEvent.blur(input);
    await waitFor(() => expect(input.value).toBe("1440"));
    expect(input).not.toHaveAttribute("aria-invalid", "true");

    // 整数约束：键入小数按 precision=0 截断
    fireEvent.change(input, { target: { value: "12.5" } });
    expect(input.value).toBe("12");
    fireEvent.blur(input);
    await waitFor(() => expect(input.value).toBe("12"));

    // 下界约束（min=1）：越界立即标记非法，失焦恢复基线值
    fireEvent.change(input, { target: { value: "0" } });
    expect(input).toHaveAttribute("aria-invalid", "true");
    fireEvent.blur(input);
    await waitFor(() => expect(input.value).toBe("1440"));

    // 上界约束：超过 max 立即标记非法，失焦恢复基线值
    fireEvent.change(input, { target: { value: "150119987580" } });
    expect(input).toHaveAttribute("aria-invalid", "true");
    fireEvent.blur(input);
    await waitFor(() => expect(input.value).toBe("1440"));

    fireEvent.change(input, { target: { value: "60" } });
    fireEvent.blur(input);
    await waitFor(() => expect(input.value).toBe("60"));
  });

  it("密钥设置预填已保存值并默认掩码，点击显示按钮切换明文", async () => {
    mocks.searchParams = new URLSearchParams("tab=network");
    mocks.getSettings.mockResolvedValue({
      hotCount: 0,
      restartCount: 1,
      items: [
        {
          key: "network.outbound_proxy_url",
          value: "http://user:secret@proxy",
          configured: true,
          default: "",
          apply: "restart",
          secret: true,
          kind: "text",
        },
      ],
    } satisfies AdminSettingsResponse);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <AdminSettingsPage />
      </QueryClientProvider>,
    );

    const input = (await screen.findByLabelText("代理地址")) as HTMLInputElement;
    expect(input).toHaveAttribute("type", "password");
    expect(input.value).toBe("http://user:secret@proxy");
    expect(screen.getByText("已配置")).toBeInTheDocument();

    const toggle = screen.getByRole("button", { name: "显示密码" });
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(toggle);
    expect(input).toHaveAttribute("type", "text");
    expect(input.value).toBe("http://user:secret@proxy");
    const hide = screen.getByRole("button", { name: "隐藏密码" });
    expect(hide).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(hide);
    expect(input).toHaveAttribute("type", "password");
  });

  it("密钥清空视为保持原值不计入修改；输入新值才标记修改并提交", async () => {
    mocks.searchParams = new URLSearchParams("tab=network");
    mocks.getSettings.mockResolvedValue({
      hotCount: 0,
      restartCount: 1,
      items: [
        {
          key: "network.outbound_proxy_url",
          value: "http://user:secret@proxy",
          configured: true,
          default: "",
          apply: "restart",
          secret: true,
          kind: "text",
        },
      ],
    } satisfies AdminSettingsResponse);
    mocks.saveSettings.mockResolvedValue({
      saved: ["network.outbound_proxy_url"],
      restartRequired: false,
    });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <AdminSettingsPage />
      </QueryClientProvider>,
    );

    const input = (await screen.findByLabelText("代理地址")) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "" } });
    expect(input.value).toBe("");
    expect(input).toHaveAttribute("placeholder", "已配置，留空保持不变");
    expect(screen.queryByText("已修改")).toBeNull();
    expect(screen.queryByRole("button", { name: "保存修改" })).toBeNull();

    fireEvent.change(input, { target: { value: "http://new-proxy:9090" } });
    expect(screen.getAllByText("已修改")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "保存修改" }));
    await waitFor(() =>
      expect(mocks.saveSettings).toHaveBeenCalledWith({
        "network.outbound_proxy_url": "http://new-proxy:9090",
      }),
    );
  });

  it("Escape 放弃合法或非法数值草稿并恢复基线，不留下脏标记", async () => {
    mocks.searchParams = new URLSearchParams("tab=auth");
    mocks.getSettings.mockResolvedValue(settingsFixture);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <AdminSettingsPage />
      </QueryClientProvider>,
    );

    const input = (await screen.findByLabelText("登录态有效期")) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "60" } });
    expect(input.value).toBe("60");
    expect(screen.getByText("已修改")).toBeInTheDocument();
    fireEvent.keyDown(input, { key: "Escape" });
    await waitFor(() => expect(input.value).toBe("1440"));
    expect(screen.queryByText("已修改")).toBeNull();
    expect(screen.queryByRole("button", { name: "保存修改" })).toBeNull();

    fireEvent.change(input, { target: { value: "abc" } });
    expect(input).toHaveAttribute("aria-invalid", "true");
    fireEvent.keyDown(input, { key: "Escape" });
    await waitFor(() => expect(input.value).toBe("1440"));
    expect(input).not.toHaveAttribute("aria-invalid", "true");
    expect(screen.queryByText("已修改")).toBeNull();
  });

  it("数值草稿按解析值判断是否修改并提交规范文本", async () => {
    mocks.searchParams = new URLSearchParams("tab=auth");
    mocks.getSettings.mockResolvedValue(settingsFixture);
    mocks.saveSettings.mockResolvedValue({
      saved: ["auth.token_ttl_minutes"],
      restartRequired: false,
    });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <AdminSettingsPage />
      </QueryClientProvider>,
    );

    const input = (await screen.findByLabelText("登录态有效期")) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "01440" } });
    expect(screen.queryByText("已修改")).toBeNull();
    expect(screen.queryByRole("button", { name: "保存修改" })).toBeNull();

    fireEvent.change(input, { target: { value: "0060" } });
    expect(screen.getByText("已修改")).toBeInTheDocument();
    fireEvent.blur(input);
    await waitFor(() => expect(input.value).toBe("60"));
    fireEvent.click(screen.getByRole("button", { name: "保存修改" }));
    await waitFor(() =>
      expect(mocks.saveSettings).toHaveBeenCalledWith({ "auth.token_ttl_minutes": "60" }),
    );
  });

  it("存在无效数值草稿时禁用保存并提示；修正后恢复可保存", async () => {
    mocks.searchParams = new URLSearchParams("tab=auth");
    mocks.getSettings.mockResolvedValue(settingsFixture);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <AdminSettingsPage />
      </QueryClientProvider>,
    );

    const ttlInput = (await screen.findByLabelText("登录态有效期")) as HTMLInputElement;
    const limitInput = (await screen.findByLabelText("登录 · 单 IP 最大请求数")) as HTMLInputElement;

    fireEvent.change(limitInput, { target: { value: "6" } });
    fireEvent.blur(limitInput);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "保存修改" })).toBeEnabled(),
    );

    fireEvent.change(ttlInput, { target: { value: "abc" } });
    expect(ttlInput).toHaveAttribute("aria-invalid", "true");
    expect(screen.getAllByText("已修改")).toHaveLength(1);
    expect(screen.getByText(/已修改 1 项设置/)).toBeInTheDocument();
    expect(screen.getByText("请先修正标红的设置项")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "保存修改" })).toBeDisabled();

    fireEvent.blur(ttlInput);
    await waitFor(() => expect(ttlInput.value).toBe("1440"));
    expect(screen.getByRole("button", { name: "保存修改" })).toBeEnabled();
    expect(screen.queryByText("请先修正标红的设置项")).toBeNull();
  });

  it("小数设置提交与失焦显示使用十进制展开文本，不产生科学计数法", async () => {
    mocks.searchParams = new URLSearchParams("tab=worker");
    mocks.getSettings.mockResolvedValue({
      hotCount: 1,
      restartCount: 0,
      items: [
        {
          key: "worker.async_poll_initial_delay_seconds",
          value: "0.5",
          configured: true,
          default: "0.5",
          apply: "hot",
          secret: false,
          kind: "number",
          numeric: { integer: false, min: 0, minExclusive: true, max: 86_400 },
        },
      ],
    } satisfies AdminSettingsResponse);
    mocks.saveSettings.mockResolvedValue({
      saved: ["worker.async_poll_initial_delay_seconds"],
      restartRequired: false,
    });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <AdminSettingsPage />
      </QueryClientProvider>,
    );

    const input = (await screen.findByLabelText("异步轮询首次延迟")) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "0.0000001" } });
    expect(screen.getByText("已修改")).toBeInTheDocument();
    fireEvent.blur(input);
    await waitFor(() => expect(input.value).toBe("0.0000001"));
    fireEvent.click(screen.getByRole("button", { name: "保存修改" }));

    await waitFor(() =>
      expect(mocks.saveSettings).toHaveBeenCalledWith({
        "worker.async_poll_initial_delay_seconds": "0.0000001",
      }),
    );
  });

  it("服务端 422 返回数组型 ctx.keys 时标记对应行无效并保留草稿，修改后清除标记", async () => {
    mocks.searchParams = new URLSearchParams("tab=storage");
    mocks.getSettings.mockResolvedValue({
      hotCount: 0,
      restartCount: 1,
      items: [
        {
          key: "storage.s3.prefix",
          value: "old/",
          configured: true,
          default: "",
          apply: "restart",
          secret: false,
          kind: "text",
        },
      ],
    } satisfies AdminSettingsResponse);
    mocks.saveSettings.mockRejectedValueOnce(
      new ApiError(422, "设置值非法：storage.s3.prefix", {
        error: "admin.settings_invalid",
        ctx: { keys: ["storage.s3.prefix"] },
      }),
    );
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <AdminSettingsPage />
      </QueryClientProvider>,
    );

    const input = (await screen.findByLabelText("对象 Key 前缀")) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "new/" } });
    fireEvent.click(screen.getByRole("button", { name: "保存修改" }));

    await waitFor(() => expect(input).toHaveAttribute("aria-invalid", "true"));
    expect(screen.getByText("值无效")).toBeInTheDocument();
    expect(input.value).toBe("new/");
    expect(mocks.feedback.notification.error).toHaveBeenCalledWith(
      expect.objectContaining({ title: "设置保存被拒绝" }),
    );

    fireEvent.change(input, { target: { value: "newer/" } });
    await waitFor(() => expect(input).not.toHaveAttribute("aria-invalid", "true"));
    expect(screen.queryByText("值无效")).toBeNull();
  });

  it("枚举默认值按当前语言渲染；布尔开关切换后可保存", async () => {
    mocks.searchParams = new URLSearchParams("tab=storage");
    mocks.getSettings.mockResolvedValue({
      hotCount: 1,
      restartCount: 1,
      items: [
        {
          key: "storage.gc_dry_run",
          value: "true",
          configured: true,
          default: "true",
          apply: "hot",
          secret: false,
          kind: "boolean",
        },
        {
          key: "storage.backend",
          value: "s3",
          configured: true,
          default: "local",
          apply: "restart",
          secret: false,
          kind: "enum",
          options: ["local", "s3"],
        },
      ],
    } satisfies AdminSettingsResponse);
    mocks.saveSettings.mockResolvedValue({
      saved: ["storage.gc_dry_run"],
      restartRequired: false,
    });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <AdminSettingsPage />
      </QueryClientProvider>,
    );

    const toggle = await screen.findByRole("switch", { name: "试运行模式" });
    expect(toggle).toBeChecked();
    expect(screen.getByText("默认 已开启")).toBeInTheDocument();
    // 枚举默认值 local 渲染为本地化选项文案而不是裸值
    expect(screen.getByText("默认 local（本地盘）")).toBeInTheDocument();

    fireEvent.click(toggle);
    expect(toggle).not.toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "保存修改" }));
    await waitFor(() =>
      expect(mocks.saveSettings).toHaveBeenCalledWith({ "storage.gc_dry_run": "false" }),
    );
  });

  it("保存进行中禁用重新载入 / 输入 / 撤销，并阻止重复提交；完成后恢复", async () => {
    mocks.searchParams = new URLSearchParams("tab=auth");
    mocks.getSettings.mockResolvedValue(settingsFixture);
    let resolveSave: (value: { saved: string[]; restartRequired: boolean }) => void = () => {};
    mocks.saveSettings.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveSave = resolve;
      }),
    );
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <AdminSettingsPage />
      </QueryClientProvider>,
    );

    const ttlInput = (await screen.findByLabelText("登录态有效期")) as HTMLInputElement;
    fireEvent.change(ttlInput, { target: { value: "60" } });
    fireEvent.blur(ttlInput);
    const saveButton = await waitFor(() => {
      const button = screen.getByRole("button", { name: "保存修改" });
      expect(button).toBeEnabled();
      return button;
    });

    fireEvent.click(saveButton);
    await waitFor(() => expect(mocks.saveSettings).toHaveBeenCalledTimes(1));

    expect(ttlInput).toBeDisabled();
    expect(screen.getByRole("button", { name: "撤销" })).toBeDisabled();
    expect(screen.getByRole("button", { name: /重新载入/ })).toBeDisabled();
    expect(saveButton).toBeDisabled();
    expect(saveButton).toHaveAttribute("aria-busy", "true");
    fireEvent.click(saveButton);
    expect(mocks.saveSettings).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveSave({ saved: ["auth.token_ttl_minutes"], restartRequired: false });
    });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /重新载入/ })).not.toBeDisabled(),
    );
    expect(ttlInput).not.toBeDisabled();
    // 保存成功后草稿清空，保存栏随之收起；再次编辑时按钮重新可用
    expect(screen.queryByRole("button", { name: "保存修改" })).toBeNull();
    fireEvent.change(ttlInput, { target: { value: "61" } });
    fireEvent.blur(ttlInput);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "保存修改" })).toBeEnabled(),
    );
  });

  it("重新载入进行中禁用刷新与设置控件，重复点击不发起第二次请求", async () => {
    mocks.searchParams = new URLSearchParams("tab=auth");
    let resolveReload: (value: AdminSettingsResponse) => void = () => {};
    mocks.getSettings
      .mockResolvedValueOnce(settingsFixture)
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveReload = resolve;
        }),
      );
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <AdminSettingsPage />
      </QueryClientProvider>,
    );

    await screen.findByLabelText("登录态有效期");
    const reloadButton = screen.getByRole("button", { name: "重新载入" });
    fireEvent.click(reloadButton);
    await waitFor(() => expect(mocks.getSettings).toHaveBeenCalledTimes(2));

    expect(reloadButton).toBeDisabled();
    expect(screen.getByLabelText("登录态有效期")).toBeDisabled();
    fireEvent.click(reloadButton);
    expect(mocks.getSettings).toHaveBeenCalledTimes(2);

    await act(async () => {
      resolveReload(settingsFixture);
    });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "重新载入" })).not.toBeDisabled(),
    );
    expect(screen.getByLabelText("登录态有效期")).not.toBeDisabled();
  });

  it("未知键归入「其他」页签；切换页签用 replaceState 同步 ?tab", async () => {
    const replaceSpy = vi.spyOn(window.history, "replaceState").mockImplementation(() => {});
    mocks.searchParams = new URLSearchParams();
    mocks.getSettings.mockResolvedValue({
      hotCount: 1,
      restartCount: 0,
      items: [
        {
          key: "future.unknown_key",
          value: "value",
          configured: true,
          default: "",
          apply: "hot",
          secret: false,
          kind: "text",
        },
      ],
    } satisfies AdminSettingsResponse);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <AdminSettingsPage />
      </QueryClientProvider>,
    );

    const otherTab = await screen.findByRole("tab", { name: /其他/ });
    fireEvent.mouseDown(otherTab, { button: 0 });
    await waitFor(() => expect(otherTab).toHaveAttribute("aria-selected", "true"));
    expect(screen.getByRole("textbox", { name: "future.unknown_key" })).toBeInTheDocument();
    expect(replaceSpy).toHaveBeenCalled();
    const lastCall = replaceSpy.mock.calls.at(-1);
    expect(String(lastCall?.[2])).toContain("tab=other");
    replaceSpy.mockRestore();
  });
});
