/**
 * Agent 抽屉发送门控回归测试：
 * 没有可用文本模型时发送按钮禁用且回车不发起请求；
 * 有可用模型且草稿非空时才允许发送，发送后清空输入。
 */
// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  providers: [] as unknown[],
  initialize: vi.fn(),
  setAgentModel: vi.fn(),
  sendChat: vi.fn(),
  stopStream: vi.fn(),
  newChat: vi.fn(),
  renameChat: vi.fn(),
  loadSessions: vi.fn(),
  loadHistory: vi.fn(),
  deleteChat: vi.fn(),
  respondToConfirm: vi.fn(),
  message: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));

vi.mock("react-i18next", () => import("@/__tests__/test-utils/react-i18next-mock"));
vi.mock("@/components/ui/use-app-feedback", () => ({
  useAppFeedback: () => ({ message: mocks.message, notification: {} }),
}));
vi.mock("@/components/ui/sheet", () => ({
  Sheet: ({ open, children }: { open?: boolean; children?: ReactNode }) =>
    open ? <div>{children}</div> : null,
  SheetContent: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  SheetDescription: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  SheetFooter: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  SheetHeader: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  SheetTitle: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/components/ui/popover", () => ({
  Popover: ({ children }: { children?: ReactNode }) => <>{children}</>,
  PopoverContent: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  PopoverTrigger: ({ children }: { children?: ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/ui/tooltip", () => ({
  Tooltip: ({ children }: { children?: ReactNode }) => <>{children}</>,
  TooltipContent: () => null,
  TooltipTrigger: ({ children }: { children?: ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/model/ModelSelector", () => ({
  ModelSelector: ({ models, value }: { models: unknown[]; value?: string }) => (
    <div
      data-testid="model-selector"
      data-count={models.length}
      data-value={value ?? ""}
    />
  ),
}));
vi.mock("@/features/canvas/agent/hooks/use-canvas-agent-stream", () => ({
  useCanvasAgentStream: () => ({
    messages: [],
    isStreaming: false,
    sendChat: mocks.sendChat,
    stopStream: mocks.stopStream,
    newChat: mocks.newChat,
    chatTitle: null,
    renameChat: mocks.renameChat,
    sessions: [],
    loadSessions: mocks.loadSessions,
    loadHistory: mocks.loadHistory,
    deleteChat: mocks.deleteChat,
    pendingConfirm: null,
    respondToConfirm: mocks.respondToConfirm,
    lastTurnUndo: null,
  }),
}));
vi.mock("@/features/canvas/shared/canvas-edit-actions", () => ({
  hasGeneratingNode: () => false,
  undoAction: () => false,
}));
vi.mock("@/features/canvas/stores/canvas-store", () => ({
  useCanvasStore: (
    selector: (state: { agentModel: string; setAgentModel: (value: string) => void }) => unknown,
  ) => selector({ agentModel: "", setAgentModel: mocks.setAgentModel }),
}));
vi.mock("@/features/canvas/stores/history-store", () => ({
  useHistoryStore: (selector: (state: { version: number }) => unknown) =>
    selector({ version: 0 }),
}));
vi.mock("@/lib/model-store", () => ({
  useModelStore: (
    selector: (state: {
      providers: unknown[];
      initialize: () => Promise<void>;
      initializeFailed: boolean;
    }) => unknown,
  ) =>
    selector({
      providers: mocks.providers,
      initialize: mocks.initialize,
      initializeFailed: false,
    }),
}));

import AgentDrawer from "@/features/canvas/agent/components/AgentDrawer";

const TEXT_PROVIDERS = [
  {
    id: "p1",
    name: "供应商",
    baseUrl: "https://api.example.com/v1",
    apiKey: "k",
    models: [{ id: 1, name: "text-model", capabilities: ["text"] }],
  },
];

function composerOf(container: HTMLElement): HTMLElement {
  const composer = container.querySelector('[contenteditable="true"]');
  if (!(composer instanceof HTMLElement)) throw new Error("composer not found");
  return composer;
}

function typeDraft(composer: HTMLElement, text: string) {
  composer.textContent = text;
  Object.defineProperty(composer, "innerText", {
    value: text,
    configurable: true,
    writable: true,
  });
  fireEvent.input(composer);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.providers = [];
  mocks.initialize.mockResolvedValue(undefined);
});

afterEach(cleanup);

describe("AgentDrawer 发送门控", () => {
  it("仅有无文本能力模型时发送按钮禁用，回车不调用 sendChat", () => {
    mocks.providers = [
      {
        id: "p1",
        name: "供应商",
        baseUrl: "https://api.example.com/v1",
        apiKey: "k",
        models: [{ id: 1, name: "image-model", capabilities: ["image"] }],
      },
    ];
    const { container } = render(
      <AgentDrawer open onClose={vi.fn()} projectId="p1" />,
    );
    const composer = composerOf(container);
    typeDraft(composer, "你好");

    const sendButton = screen.getByRole("button", { name: "agent.sendAria" });
    expect(sendButton).toBeDisabled();
    expect(screen.getByTestId("model-selector")).toHaveAttribute("data-count", "0");

    fireEvent.keyDown(composer, { key: "Enter" });
    expect(mocks.sendChat).not.toHaveBeenCalled();
    expect(composer.innerText).toBe("你好");
  });

  it("有可用文本模型时可发送，回车调用 sendChat 并清空输入", () => {
    mocks.providers = TEXT_PROVIDERS;
    const { container } = render(
      <AgentDrawer open onClose={vi.fn()} projectId="p1" />,
    );
    const composer = composerOf(container);
    typeDraft(composer, "你好");

    const sendButton = screen.getByRole("button", { name: "agent.sendAria" });
    expect(sendButton).not.toBeDisabled();
    expect(screen.getByTestId("model-selector")).toHaveAttribute("data-value", "p1/text-model");
    expect(mocks.setAgentModel).toHaveBeenCalledWith("p1/text-model");

    fireEvent.keyDown(composer, { key: "Enter" });
    expect(mocks.sendChat).toHaveBeenCalledTimes(1);
    expect(mocks.sendChat).toHaveBeenCalledWith("你好");
    expect(composer.innerText).toBe("");
  });
});
