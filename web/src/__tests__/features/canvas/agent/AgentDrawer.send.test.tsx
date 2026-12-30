/**
 * Agent 抽屉发送门控回归测试（规则 16、17）：
 * 前端选择器读取平台目录 text 能力选项（key = optionId）；
 * 没有可用文本选项时发送按钮禁用且回车不发起请求；
 * 会话传 model（对外模型 code）+ optionId；旧持久化值（如 provider/model）回退首项并写回。
 */
// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PublicModelCatalogEntry } from "@/lib/types/models";

const mocks = vi.hoisted(() => ({
  catalog: {
    models: [] as PublicModelCatalogEntry[],
    initialize: vi.fn(),
    initializeFailed: false,
  },
  agentModel: "",
  setAgentModel: vi.fn(),
  streamArgs: vi.fn(),
  sendChat: vi.fn(),
  stopStream: vi.fn(),
  newChat: vi.fn(),
  renameChat: vi.fn(),
  loadSessions: vi.fn(),
  loadHistory: vi.fn(),
  deleteChat: vi.fn(),
  respondToConfirm: vi.fn(),
  modelSelectorProps: [] as unknown[],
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
  ModelSelector: (props: {
    groups: Array<{ key: string; name: string; options: Array<{ value: string; name: string }> }>;
    value?: string;
    onValueChange: (value: string) => void;
  }) => {
    mocks.modelSelectorProps.push(props);
    const count = props.groups.reduce((sum, group) => sum + group.options.length, 0);
    return (
      <div
        data-testid="model-selector"
        data-count={count}
        data-value={props.value ?? ""}
        data-groups={props.groups.map((group) => `${group.key}:${group.name}:${group.options.map((o) => `${o.value}=${o.name}`).join(",")}`).join("|")}
      />
    );
  },
}));
vi.mock("@/features/canvas/agent/hooks/use-canvas-agent-stream", () => ({
  useCanvasAgentStream: (...args: unknown[]) => {
    mocks.streamArgs(...args);
    return {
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
    };
  },
}));
vi.mock("@/features/canvas/shared/canvas-edit-actions", () => ({
  hasGeneratingNode: () => false,
  undoAction: () => false,
}));
vi.mock("@/features/canvas/stores/canvas-store", () => ({
  useCanvasStore: (
    selector: (state: { agentModel: string; setAgentModel: (value: string) => void }) => unknown,
  ) => selector({ agentModel: mocks.agentModel, setAgentModel: mocks.setAgentModel }),
}));
vi.mock("@/features/canvas/stores/history-store", () => ({
  useHistoryStore: (selector: (state: { version: number; undoStack: unknown[] }) => unknown) =>
    selector({ version: 0, undoStack: [] }),
}));
vi.mock("@/lib/model-catalog-store", () => ({
  useModelCatalogStore: Object.assign(
    (selector: (state: typeof mocks.catalog) => unknown) => selector(mocks.catalog),
    { getState: () => mocks.catalog },
  ),
}));

import AgentDrawer from "@/features/canvas/agent/components/AgentDrawer";

function textCatalog(): PublicModelCatalogEntry[] {
  return [
    {
      code: "text-model",
      name: "文本模型",
      capability: "text",
      description: "",
      options: [
        {
          id: "opt-text",
          name: "标准",
          description: "通用对话",
          tags: [],
          schema: { version: 1, fields: [] },
          videoModes: null,
        },
        {
          id: "opt-text-2",
          name: "快速",
          description: "低延迟",
          tags: ["fast"],
          schema: { version: 1, fields: [] },
          videoModes: null,
        },
      ],
    },
  ];
}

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
  mocks.catalog.models = [];
  mocks.catalog.initializeFailed = false;
  mocks.catalog.initialize.mockResolvedValue(undefined);
  mocks.agentModel = "";
  mocks.setAgentModel.mockImplementation((value: string) => {
    mocks.agentModel = value;
  });
  mocks.modelSelectorProps = [];
});

afterEach(cleanup);

describe("AgentDrawer 发送门控", () => {
  it("目录仅有非文本能力模型时发送按钮禁用，回车不调用 sendChat", () => {
    mocks.catalog.models = [{
      code: "image-model",
      name: "图像模型",
      capability: "image",
      description: "",
      options: [{
        id: "opt-image",
        name: "默认",
        description: "",
        tags: [],
        schema: { version: 1, fields: [] },
        videoModes: null,
      }],
    }];
    const { container } = render(
      <AgentDrawer open onClose={vi.fn()} projectId="p1" />,
    );
    const composer = composerOf(container);
    typeDraft(composer, "你好");

    const sendButton = screen.getByRole("button", { name: "agent.sendAria" });
    expect(sendButton).toBeDisabled();
    expect(screen.getByTestId("model-selector")).toHaveAttribute("data-count", "0");
    expect(mocks.streamArgs).toHaveBeenLastCalledWith("", "", "p1");
    expect(mocks.catalog.initialize).toHaveBeenCalled();

    fireEvent.keyDown(composer, { key: "Enter" });
    expect(mocks.sendChat).not.toHaveBeenCalled();
    expect(composer.innerText).toBe("你好");
  });

  it("有可用文本选项时以首项 optionId 回退并发送，ModelSelector 收到两级分组", () => {
    mocks.catalog.models = textCatalog();
    const { container } = render(
      <AgentDrawer open onClose={vi.fn()} projectId="p1" />,
    );
    const composer = composerOf(container);
    typeDraft(composer, "你好");

    const sendButton = screen.getByRole("button", { name: "agent.sendAria" });
    expect(sendButton).not.toBeDisabled();
    const selector = screen.getByTestId("model-selector");
    expect(selector).toHaveAttribute("data-value", "opt-text");
    expect(selector).toHaveAttribute("data-groups", "text-model:文本模型:opt-text=标准,opt-text-2=快速");
    expect(mocks.setAgentModel).toHaveBeenCalledWith("opt-text");
    expect(mocks.streamArgs).toHaveBeenLastCalledWith("text-model", "opt-text", "p1");

    fireEvent.keyDown(composer, { key: "Enter" });
    expect(mocks.sendChat).toHaveBeenCalledTimes(1);
    expect(mocks.sendChat).toHaveBeenCalledWith("你好");
    expect(composer.innerText).toBe("");
  });

  it("持久化的 optionId 命中目录时直接使用该选项", () => {
    mocks.catalog.models = textCatalog();
    mocks.agentModel = "opt-text-2";
    render(<AgentDrawer open onClose={vi.fn()} projectId="p2" />);

    expect(screen.getByTestId("model-selector")).toHaveAttribute("data-value", "opt-text-2");
    expect(mocks.setAgentModel).not.toHaveBeenCalled();
    expect(mocks.streamArgs).toHaveBeenLastCalledWith("text-model", "opt-text-2", "p2");
  });

  it("旧格式 agentModel（provider/model）不命中目录时回退首项并写回 optionId", () => {
    mocks.catalog.models = textCatalog();
    mocks.agentModel = "p1/text-model";
    render(<AgentDrawer open onClose={vi.fn()} projectId="p1" />);

    expect(screen.getByTestId("model-selector")).toHaveAttribute("data-value", "opt-text");
    expect(mocks.setAgentModel).toHaveBeenCalledWith("opt-text");
    expect(mocks.streamArgs).toHaveBeenLastCalledWith("text-model", "opt-text", "p1");
  });

  it("目录加载失败且无选项时显示重试按钮，点击重新初始化", () => {
    mocks.catalog.initializeFailed = true;
    render(<AgentDrawer open onClose={vi.fn()} projectId="p1" />);
    expect(screen.queryByTestId("model-selector")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "agent.modelLoadFailed" }));
    // 挂载 effect 一次 + 重试点击一次
    expect(mocks.catalog.initialize).toHaveBeenCalledTimes(2);
  });
});
