// @vitest-environment jsdom
import "@/lib/i18n/config";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TextInlineEditor } from "@/features/canvas/timeline/editor/preview-edit/TextInlineEditor";
import {
  createTimelineClipTransform,
  createTimelineTextStyle,
} from "@/features/canvas/timeline/model";
import { layoutTimelineText } from "@/features/canvas/timeline/text/text-layout";

afterEach(cleanup);

const STYLE = createTimelineTextStyle(1080);
const FRAME = { x: 0, y: 0, width: 960, height: 540 };

function renderEditor(
  text: string,
  callbacks: { onCommit: (value: string) => void; onCancel: () => void },
) {
  const layout = layoutTimelineText({
    text,
    style: STYLE,
    documentWidth: 1920,
    documentHeight: 1080,
  });
  return render(
    <TextInlineEditor
      text={text}
      style={STYLE}
      layout={layout}
      transform={createTimelineClipTransform()}
      frame={FRAME}
      documentWidth={1920}
      onCommit={callbacks.onCommit}
      onCancel={callbacks.onCancel}
      onSelectionChange={() => undefined}
    />,
  );
}

describe("预览文本就地编辑器", () => {
  it("检查器提交新文本后重置草稿，会话结束不得覆盖外部提交", () => {
    const onCommit = vi.fn();
    const onCancel = vi.fn();
    const { rerender } = renderEditor("seed", { onCommit, onCancel });
    const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;

    fireEvent.change(textarea, { target: { value: "local draft" } });
    expect(textarea.value).toBe("local draft");

    // 检查器内容字段提交：文档文本是唯一权威，就地草稿被重置。
    rerender(
      <TextInlineEditor
        text="from inspector"
        style={STYLE}
        layout={layoutTimelineText({
          text: "from inspector",
          style: STYLE,
          documentWidth: 1920,
          documentHeight: 1080,
        })}
        transform={createTimelineClipTransform()}
        frame={FRAME}
        documentWidth={1920}
        onCommit={onCommit}
        onCancel={onCancel}
        onSelectionChange={() => undefined}
      />,
    );
    expect(textarea.value).toBe("from inspector");

    // 失焦结束会话：DOM 与文档一致，按取消处理，不写回旧草稿。
    fireEvent.blur(textarea);
    expect(onCommit).not.toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("本地草稿仍按当前文档文本判定并提交一次", () => {
    const onCommit = vi.fn();
    const onCancel = vi.fn();
    renderEditor("seed", { onCommit, onCancel });
    const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;

    fireEvent.change(textarea, { target: { value: "edited" } });
    fireEvent.keyDown(textarea, { key: "Enter" });

    expect(onCommit).toHaveBeenCalledWith("edited");
    expect(onCancel).not.toHaveBeenCalled();
  });
});
