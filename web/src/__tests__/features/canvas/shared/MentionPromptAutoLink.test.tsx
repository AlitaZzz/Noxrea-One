// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ReferenceItem } from "@/features/canvas/shared/reference";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "zh" } }),
}));

vi.mock("@/lib/api/client", () => ({ api: vi.fn() }));

vi.mock("@/features/canvas/shared/MentionDropdown", () => ({
  default: () => <div data-testid="mention-dropdown" />,
}));

vi.mock("@/features/canvas/shared/MentionChip", async () => {
  const { NodeViewWrapper } = await import("@tiptap/react");
  return {
    default: ({ node }: { node: { attrs: { kind: string; src: string; index: number } } }) => (
      <NodeViewWrapper
        as="span"
        data-testid="chip"
        data-src={node.attrs.src}
        data-index={node.attrs.index}
      >
        {node.attrs.kind}
      </NodeViewWrapper>
    ),
  };
});

import MentionPrompt from "@/features/canvas/shared/MentionPrompt";

if (!Range.prototype.getClientRects) {
  const rect = {
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    bottom: 0,
    right: 0,
    width: 0,
    height: 0,
    toJSON: () => ({}),
  };
  Range.prototype.getClientRects = () => [rect] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => rect as DOMRect;
}

const imageA: ReferenceItem = { src: "images/a.png", index: 0, kind: "image" };
const imageB: ReferenceItem = { src: "images/b.png", index: 1, kind: "image" };

const CANDIDATE_LABEL = "generation.smartReference.candidateAria";

function editorDomOf(container: HTMLElement): HTMLElement {
  const editorDom = container.querySelector(".ProseMirror");
  if (!(editorDom instanceof HTMLElement)) throw new Error("editor not mounted");
  return editorDom;
}

function placeCaretAtEnd(container: HTMLElement): void {
  const editorDom = editorDomOf(container);
  act(() => {
    editorDom.focus();
    const paragraph = editorDom.querySelector("p")!;
    const range = document.createRange();
    range.selectNodeContents(paragraph);
    range.collapse(false);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    document.dispatchEvent(new Event("selectionchange"));
  });
}

function pasteText(editorDom: HTMLElement, text: string): void {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", {
    value: {
      getData: (type: string) => (type === "text/plain" || type === "Text" ? text : ""),
    },
  });
  editorDom.dispatchEvent(event);
}

function editorCommands(editorDom: HTMLElement): { undo: () => boolean; redo: () => boolean } {
  const editor = (editorDom as unknown as { editor?: { commands: { undo: () => boolean; redo: () => boolean } } }).editor;
  if (!editor) throw new Error("editor instance not attached");
  return editor.commands;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("MentionPrompt 内联智能引用", () => {
  it("输入别名后出现候选，Tab 转换为 chip 且可单步撤销/重做", async () => {
    const onChange = vi.fn();
    const { container } = render(
      <MentionPrompt
        nodeId="t1"
        active
        references={[imageA, imageB]}
        value="参考 图1"
        onChange={onChange}
        placeholder="prompt"
      />,
    );

    await waitFor(() => expect(container.querySelector(".ProseMirror")).not.toBeNull());
    placeCaretAtEnd(container);

    await waitFor(() => expect(screen.queryByRole("button", { name: CANDIDATE_LABEL })).not.toBeNull());
    const editorDom = editorDomOf(container);
    onChange.mockClear();

    const notPrevented = fireEvent.keyDown(editorDom, { key: "Tab" });
    expect(notPrevented).toBe(false);

    await waitFor(() => expect(container.querySelector('[data-testid="chip"]')).not.toBeNull());
    expect(container.querySelector('[data-testid="chip"]')?.getAttribute("data-src")).toBe("images/a.png");
    expect(onChange).toHaveBeenLastCalledWith("参考 图片1");
    await waitFor(() => expect(screen.queryByRole("button", { name: CANDIDATE_LABEL })).toBeNull());

    act(() => {
      editorCommands(editorDom).undo();
    });
    await waitFor(() => expect(container.querySelector('[data-testid="chip"]')).toBeNull());
    expect(container.querySelector(".ProseMirror")?.textContent).toBe("参考 图1");
    expect(onChange).toHaveBeenLastCalledWith("参考 图1");

    act(() => {
      editorCommands(editorDom).redo();
    });
    await waitFor(() => expect(container.querySelector('[data-testid="chip"]')).not.toBeNull());
    expect(onChange).toHaveBeenLastCalledWith("参考 图片1");
  });

  it("点击候选（不夺焦点）同样转换，英文别名序列化为规范文本", async () => {
    const onChange = vi.fn();
    const { container } = render(
      <MentionPrompt
        nodeId="t1"
        active
        references={[imageA, imageB]}
        value="使用 Image 1"
        onChange={onChange}
        placeholder="prompt"
      />,
    );

    await waitFor(() => expect(container.querySelector(".ProseMirror")).not.toBeNull());
    placeCaretAtEnd(container);
    const candidate = await waitFor(() => screen.getByRole("button", { name: CANDIDATE_LABEL }));
    expect(candidate).toHaveClass("hover:bg-accent", "dark:hover:bg-accent");
    expect(candidate).not.toHaveClass("dark:hover:bg-muted/50");
    const editorDom = editorDomOf(container);
    onChange.mockClear();

    fireEvent.mouseDown(candidate);
    fireEvent.click(candidate);

    await waitFor(() => expect(container.querySelector('[data-testid="chip"]')).not.toBeNull());
    expect(document.activeElement).toBe(editorDom);
    expect(onChange).toHaveBeenLastCalledWith("使用 图片1");
  });

  it("面板隐藏（active=false）时不显示候选", async () => {
    const { container, rerender } = render(
      <MentionPrompt
        nodeId="t1"
        active
        references={[imageA]}
        value="参考 图1"
        onChange={vi.fn()}
        placeholder="prompt"
      />,
    );

    await waitFor(() => expect(container.querySelector(".ProseMirror")).not.toBeNull());
    placeCaretAtEnd(container);
    await waitFor(() => expect(screen.queryByRole("button", { name: CANDIDATE_LABEL })).not.toBeNull());

    rerender(
      <MentionPrompt
        nodeId="t1"
        active={false}
        references={[imageA]}
        value="参考 图1"
        onChange={vi.fn()}
        placeholder="prompt"
      />,
    );
    await waitFor(() => expect(screen.queryByRole("button", { name: CANDIDATE_LABEL })).toBeNull());
  });

  it("Shift+Tab、无候选或非折叠选区时不拦截也不转换", async () => {
    const onChange = vi.fn();
    const { container } = render(
      <MentionPrompt
        nodeId="t1"
        active
        references={[imageA]}
        value="参考 图1"
        onChange={onChange}
        placeholder="prompt"
      />,
    );

    await waitFor(() => expect(container.querySelector(".ProseMirror")).not.toBeNull());
    placeCaretAtEnd(container);
    await waitFor(() => expect(screen.queryByRole("button", { name: CANDIDATE_LABEL })).not.toBeNull());
    const editorDom = editorDomOf(container);

    expect(fireEvent.keyDown(editorDom, { key: "Tab", shiftKey: true })).toBe(true);
    expect(container.querySelector('[data-testid="chip"]')).toBeNull();

    // 非折叠选区：光标前别名不再构成候选
    act(() => {
      const paragraph = editorDom.querySelector("p")!;
      const range = document.createRange();
      range.setStart(paragraph.firstChild!, 0);
      range.setEnd(paragraph.firstChild!, 2);
      const selection = window.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      document.dispatchEvent(new Event("selectionchange"));
    });
    await waitFor(() => expect(screen.queryByRole("button", { name: CANDIDATE_LABEL })).toBeNull());
    expect(fireEvent.keyDown(editorDom, { key: "Tab" })).toBe(true);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("光标滚出提示词可见区时候选隐藏且 Tab 不转换，滚回后恢复", async () => {
    const onChange = vi.fn();
    const { container } = render(
      <MentionPrompt
        nodeId="t1"
        active
        references={[imageA]}
        value="参考 图1"
        onChange={onChange}
        placeholder="prompt"
      />,
    );

    await waitFor(() => expect(container.querySelector(".ProseMirror")).not.toBeNull());
    const editorDom = editorDomOf(container);
    const editor = (editorDom as unknown as {
      editor: { view: { coordsAtPos: (pos: number) => { left: number; right: number; top: number; bottom: number } } };
    }).editor;
    const scrollElement = editorDom.closest(".scrollbar-ui") as HTMLElement;
    vi.spyOn(scrollElement, "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 600,
      bottom: 240,
      width: 600,
      height: 240,
      toJSON: () => ({}),
    } as DOMRect);
    let caretBottom = 120;
    vi.spyOn(editor.view, "coordsAtPos").mockImplementation(() => ({
      left: 10,
      right: 20,
      top: caretBottom - 18,
      bottom: caretBottom,
    }));

    placeCaretAtEnd(container);
    await waitFor(() => expect(screen.queryByRole("button", { name: CANDIDATE_LABEL })).not.toBeNull());

    // 光标滚出滚动容器可见区（bottom=240）：候选隐藏，Tab 不被消费也不转换
    caretBottom = 400;
    act(() => {
      scrollElement.dispatchEvent(new Event("scroll"));
    });
    await waitFor(() => expect(screen.queryByRole("button", { name: CANDIDATE_LABEL })).toBeNull());
    expect(fireEvent.keyDown(editorDom, { key: "Tab" })).toBe(true);
    expect(container.querySelector('[data-testid="chip"]')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();

    // 滚回可见区：候选恢复
    caretBottom = 120;
    act(() => {
      scrollElement.dispatchEvent(new Event("scroll"));
    });
    await waitFor(() => expect(screen.queryByRole("button", { name: CANDIDATE_LABEL })).not.toBeNull());
  });
});

describe("MentionPrompt 粘贴后自动整篇转换", () => {
  it("粘贴时自动转换整篇文档（含已有普通别名与粘贴内容），单步撤销/重做", async () => {
    const onChange = vi.fn();
    const { container } = render(
      <MentionPrompt
        nodeId="t1"
        active
        references={[imageA, imageB]}
        value="已有，图1"
        onChange={onChange}
        placeholder="prompt"
      />,
    );

    await waitFor(() => expect(container.querySelector(".ProseMirror")).not.toBeNull());
    const editorDom = editorDomOf(container);
    editorDom.focus();
    placeCaretAtEnd(container);
    await waitFor(() => expect(container.querySelector(".ProseMirror")?.textContent).toBe("已有，图1"));
    onChange.mockClear();

    act(() => {
      pasteText(editorDom, " 和 Image 2");
    });

    await waitFor(() => expect(container.querySelectorAll('[data-testid="chip"]')).toHaveLength(2));
    const chips = [...container.querySelectorAll('[data-testid="chip"]')];
    expect(chips.map((chip) => chip.getAttribute("data-src"))).toEqual(["images/a.png", "images/b.png"]);
    expect(onChange).toHaveBeenLastCalledWith("已有，图片1 和 图片2");
    expect(container.querySelector(".ProseMirror")?.textContent).toBe("已有，image 和 image");

    act(() => {
      editorCommands(editorDom).undo();
    });
    await waitFor(() => expect(container.querySelectorAll('[data-testid="chip"]')).toHaveLength(0));
    expect(container.querySelector(".ProseMirror")?.textContent).toBe("已有，图1");
    expect(onChange).toHaveBeenLastCalledWith("已有，图1");

    act(() => {
      editorCommands(editorDom).redo();
    });
    await waitFor(() => expect(container.querySelectorAll('[data-testid="chip"]')).toHaveLength(2));
    expect(onChange).toHaveBeenLastCalledWith("已有，图片1 和 图片2");
  });

  it("无可转换别名时粘贴保持原行为", async () => {
    const onChange = vi.fn();
    const { container } = render(
      <MentionPrompt
        nodeId="t1"
        active
        references={[imageA]}
        value="你好"
        onChange={onChange}
        placeholder="prompt"
      />,
    );

    await waitFor(() => expect(container.querySelector(".ProseMirror")).not.toBeNull());
    const editorDom = editorDomOf(container);
    editorDom.focus();
    placeCaretAtEnd(container);
    onChange.mockClear();

    act(() => {
      pasteText(editorDom, "世界");
    });

    await waitFor(() => expect(container.querySelector(".ProseMirror")?.textContent).toBe("你好世界"));
    expect(container.querySelectorAll('[data-testid="chip"]')).toHaveLength(0);
    expect(onChange).toHaveBeenLastCalledWith("你好世界");
  });

  it("相邻别名分别转换，@[preset:...] 令牌文本跳过", async () => {
    const onChange = vi.fn();
    const { container } = render(
      <MentionPrompt
        nodeId="t1"
        active
        references={[imageA, imageB]}
        value=""
        onChange={onChange}
        placeholder="prompt"
      />,
    );

    await waitFor(() => expect(container.querySelector(".ProseMirror")).not.toBeNull());
    const editorDom = editorDomOf(container);
    editorDom.focus();
    placeCaretAtEnd(container);
    onChange.mockClear();

    act(() => {
      pasteText(editorDom, "图片1图片1@[preset:image1]");
    });

    await waitFor(() => expect(container.querySelectorAll('[data-testid="chip"]')).toHaveLength(2));
    expect(onChange).toHaveBeenLastCalledWith("图片1图片1@[preset:image1]");
  });

  it("转换后的 chip 随参考重排更新序号", async () => {
    const onChange = vi.fn();
    function Harness({ references }: { references: ReferenceItem[] }) {
      const [value, setValue] = useState("参考 图1");
      return (
        <MentionPrompt
          nodeId="t1"
          active
          references={references}
          value={value}
          onChange={(next) => {
            setValue(next);
            onChange(next);
          }}
          placeholder="prompt"
        />
      );
    }

    const { container, rerender } = render(<Harness references={[imageA, imageB]} />);
    await waitFor(() => expect(container.querySelector(".ProseMirror")).not.toBeNull());
    const editorDom = editorDomOf(container);
    editorDom.focus();
    placeCaretAtEnd(container);

    await waitFor(() => expect(screen.queryByRole("button", { name: CANDIDATE_LABEL })).not.toBeNull());
    fireEvent.keyDown(editorDom, { key: "Tab" });
    await waitFor(() => expect(container.querySelector('[data-testid="chip"]')).not.toBeNull());
    expect(container.querySelector('[data-testid="chip"]')?.getAttribute("data-index")).toBe("0");

    rerender(<Harness references={[{ ...imageA, index: 1 }, { ...imageB, index: 0 }]} />);
    await waitFor(() => expect(container.querySelector('[data-testid="chip"]')?.getAttribute("data-index")).toBe("1"));
    expect(onChange).toHaveBeenLastCalledWith("参考 图片2");
  });
});
