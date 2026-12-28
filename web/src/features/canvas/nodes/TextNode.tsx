/**
 * 文本节点（text-node）渲染组件。
 * 展示 / 就地编辑文本内容与节点标题，支持清空、复制、下载、生成中状态展示、
 * 四角缩放与上下连接桩；内容变更通过自定义事件回传画布层统一落库。
 * 内容采用 Tiptap 富文本编辑：content 存 HTML 供编辑器渲染，
 * plainText 存纯文本供下游节点消费，复制 / 下载时序列化为 Markdown。
 */

"use client";

import Placeholder from "@tiptap/extension-placeholder";
import { Markdown } from "@tiptap/markdown";
import { type Editor,EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { type NodeProps } from "@xyflow/react";
import { type FocusEvent, useCallback, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";

import { TextIcon } from "@/components/ui/AppIcon";
import { useAppFeedback } from "@/components/ui/use-app-feedback";
import ConnectionSideRail from "@/features/canvas/controls/ConnectionSideRail";
import RichTextPanel from "@/features/canvas/editing/RichTextPanel";
import LimeRing from "@/features/canvas/shared/LimeRing";
import { markDirtyImmediate, useCanvasStore } from "@/features/canvas/stores/canvas-store";
import type { TextNode as TextNodeType } from "@/features/canvas/types";
import { EventNames, isGenerating, TEXT_NODE_MIN_HEIGHT, TEXT_NODE_MIN_WIDTH } from "@/lib/constants";
import { sanitizeFileName } from "@/lib/utils/file-name";
import { copyText, downloadTextFile } from "@/lib/utils/text-export";

import AgentGhostOverlay from "./AgentGhostOverlay";
import GeneratingOverlay from "./GeneratingOverlay";
import GenerationDownloadFailedOverlay from "./GenerationDownloadFailedOverlay";
import NodeTitle from "./NodeTitle";
import SelectionResizeHandle from "./SelectionResizeHandle";

function TextNode({ id, data }: NodeProps<TextNodeType>) {
  const { t } = useTranslation();
  const { message } = useAppFeedback();
  const content = data.content || "";
  const plainText = data.plainText || "";
  // 编辑态由 store 全局驱动（与裁剪/标注模式一致），进入编辑时隐藏节点工具条
  const editingContent = useCanvasStore((s) => s.editingTextNodeId) === id;
  // Agent 提议-确认的幻影蒙层（删除/整理预览）
  const agentGhost = useCanvasStore((s) => s.agentPreviewNodeIds.includes(id));

  const editorRef = useRef<Editor | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  // 编辑器初始化（含内容规范化事务）不算用户编辑：不回写数据、不压历史，
  // 否则节点挂载会幽灵压栈把 redo 栈清空，表现为撤销「按了一下没反应」
  const editorReadyRef = useRef(false);
  // 本次编辑会话是否实际发生过用户内容更新（用于退出编辑时触发停止即存）
  const editedRef = useRef(false);

  const editor = useEditor({
    extensions: [
      StarterKit.configure({ undoRedo: false, underline: false }),
      // marked 默认按 CommonMark 把段内单换行当软换行（保留为文本 \n）：编辑器
      // pre-wrap 下看起来正常，但 getHTML 存的裸 \n 在刷新后按 HTML 规则解析
      // 会被折叠成空格，行结构丢失。breaks:true 让单换行直接变成 <br>，往返稳定。
      Markdown.configure({ markedOptions: { breaks: true } }),
      Placeholder.configure({ placeholder: t("node.textPlaceholder"), showOnlyWhenEditable: false }),
    ],
    content,
    editable: false,
    immediatelyRender: false,
    editorProps: {
      attributes: {
        "data-text-editor": "",
      },
      // 粘贴纯文本时按 Markdown 解析；富文本粘贴（含 HTML）仍走默认解析
      handlePaste: (_view, event) => {
        const editorInstance = editorRef.current;
        if (!editorInstance) return false;
        if (event.clipboardData?.getData("text/html")) return false;
        const text = event.clipboardData?.getData("text/plain") ?? "";
        if (!text) return false;
        editorInstance.commands.insertContent(text, { contentType: "markdown" });
        return true;
      },
    },
    onCreate: () => {
      editorReadyRef.current = true;
    },
    onUpdate: ({ editor }) => {
      if (!editorReadyRef.current) return;
      // 空文档（仅剩一个空段落 <p></p>）时存空串，避免把无意义的空段落写进数据
      const html = editor.isEmpty ? "" : editor.getHTML();
      useCanvasStore.getState().updateNodeVisual(id, {
        data: { content: html, plainText: editor.getText({ blockSeparator: "\n" }) },
      });
      editedRef.current = true;
    },
  });

  // 同步 editor 实例到 ref，供 handlePaste 等编辑器外回调使用
  useEffect(() => {
    editorRef.current = editor;
  }, [editor]);

  // 外部修改 content（如 AI 生成回填、画布级撤销恢复快照）时同步到编辑器，
  // 编辑中同样应用——store 是唯一数据源，编辑器只是它的视图。
  // 自身输入的回写经等值检查为 no-op；emitUpdate:false——程序化回显不算用户
  // 编辑，若触发 onUpdate 会经 updateNodeVisual 走一次历史压栈，把 redo 栈清空
  // （撤销恢复节点 → 重挂回填 → 幽灵压栈，Ctrl+Z 看似失效）。
  useEffect(() => {
    if (!editor) return;
    const html = content || "";
    const current = editor.isEmpty ? "" : editor.getHTML();
    if (html !== current) editor.commands.setContent(html, { emitUpdate: false });
  }, [editor, content]);

  // 编辑态切换：setEditable + 聚焦到末尾。
  // Tiptap 的 setEditable 默认 emitUpdate=true，会在进入/退出编辑时伪造一次 update，
  // 经 onUpdate 回写 store 并发出 2s debounced 保存意图，覆盖退出编辑时刚发的
  // immediate 意图（表现为「点画布后仍等 2s 才保存」）；这里必须显式关闭 emitUpdate。
  useEffect(() => {
    if (!editor) return;
    editor.setEditable(editingContent, false);
    if (editingContent) {
      requestAnimationFrame(() => editor.commands.focus("end"));
    }
  }, [editor, editingContent]);

  const exitEditing = useCallback(() => {
    const edited = editedRef.current;
    editedRef.current = false;
    useCanvasStore.getState().setEditingTextNodeId(null);
    window.getSelection()?.removeAllRanges();
    // 文本退出编辑：本次编辑有实际内容更新时触发 immediate（100ms）保存，停手即存
    if (edited) markDirtyImmediate();
  }, []);

  // 焦点仍在编辑态 UI 内（编辑器自身 / 富文本工具条）时保持编辑态，
  // 兜底键盘 Tab 等焦点确实转移的场景，避免误退出
  const handleEditorBlur = useCallback((e: FocusEvent<HTMLDivElement>) => {
    const next = e.relatedTarget as HTMLElement | null;
    if (next && (e.currentTarget.contains(next) || next.closest("[data-rich-text-toolbar]"))) return;
    exitEditing();
  }, [exitEditing]);

  // 导出为 Markdown：保留标题、列表、加粗等富文本结构，供复制 / 下载复用
  const getMarkdown = useCallback(() => editor?.getMarkdown() ?? "", [editor]);

  const handleCopy = useCallback(async () => {
    const md = getMarkdown();
    if (!md) return;
    const ok = await copyText(md);
    message.success(ok ? t("common.copied") : t("common.copyFailed"));
  }, [getMarkdown, message, t]);

  const handleDownload = useCallback(() => {
    const md = getMarkdown();
    if (!md) return;
    // 文件名取节点标题，空标题回退到默认名；清理非法字符避免保存失败
    const name = sanitizeFileName((data.label || "").trim()) || t("node.text");
    downloadTextFile(`${name}.md`, md);
  }, [getMarkdown, data.label, t]);

  // Listen for node action events from NodeToolbar
  const actionRefs = useRef({ handleCopy, handleDownload });
  useEffect(() => {
    actionRefs.current = { handleCopy, handleDownload };
  }, [handleCopy, handleDownload]);
  useEffect(() => {
    function onNodeAction(e: Event) {
      const ce = e as CustomEvent;
      if (ce.detail?.nodeId !== id) return;
      switch (ce.detail?.action) {
        case "copy": void actionRefs.current.handleCopy(); break;
        case "download": actionRefs.current.handleDownload(); break;
      }
    }
    window.addEventListener(EventNames.CANVAS_NODE_ACTION, onNodeAction);
    return () => window.removeEventListener(EventNames.CANVAS_NODE_ACTION, onNodeAction);
  }, [id]);

  // 编辑状态下阻止 mousedown 冒泡到 React Flow 画布，避免拖动节点/触发框选
  useEffect(() => {
    const el = editor?.view.dom;
    if (!el || !editingContent) return;
    const stopMouse = (e: MouseEvent) => e.stopPropagation();
    el.addEventListener("mousedown", stopMouse);
    return () => el.removeEventListener("mousedown", stopMouse);
  }, [editor, editingContent]);

  // 编辑态或选中态下消费滚轮：仅作用于节点内滚动，不冒泡到画布缩放/平移。
  // 监听常驻：其余状态下滚动区 pointer-events: none（见 globals.css），事件不会
  // 命中它，因此无需把选中态带进节点渲染
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const stopWheel = (e: WheelEvent) => e.stopPropagation();
    el.addEventListener("wheel", stopWheel);
    return () => el.removeEventListener("wheel", stopWheel);
  }, []);

  const generating = isGenerating(data.taskBinding);
  const downloadFailed = data.taskBinding?.status === "failed" && data.taskBinding.retryable === true;
  const charCount = plainText.length;

  return (
    <div className="group relative w-full h-full flex flex-col node-tilt">
      {/* Title tab */}
      <NodeTitle
        nodeId={id}
        className="z-10"
        icon={<TextIcon className="shrink-0" />}
        title={data.label}
        display={data.label || t("node.text")}
        trailing={charCount > 0 ? String(charCount) : null}
      />

      {/* Body */}
      <div
        className="node-body node-surface relative flex-1 flex flex-col overflow-hidden rounded-lg"
        onDoubleClick={(e) => {
          e.stopPropagation();
          useCanvasStore.getState().setEditingTextNodeId(id);
        }}
      >
        <LimeRing />
        {agentGhost && <AgentGhostOverlay />}
        <div
          ref={scrollRef}
          className={`node-text-scroll flex-1 overflow-auto p-4 ${editingContent ? "nodrag" : ""}`}
          data-editing={editingContent ? "true" : undefined}
          onBlur={handleEditorBlur}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              editor?.commands.blur();
            }
          }}
        >
          <EditorContent editor={editor} />
        </div>
        {generating && <GeneratingOverlay absolute startedAt={data.taskBinding?.startedAt} />}
        {downloadFailed && data.taskBinding && (
          <GenerationDownloadFailedOverlay nodeId={id} taskBinding={data.taskBinding} />
        )}
      </div>

      {/* 富文本编辑工具条：定位在节点上方，counter-scale 保持视觉大小恒定 */}
      {editingContent && editor && (
        <div className="pointer-events-none absolute inset-0 overflow-visible">
          <RichTextPanel editor={editor} nodeId={id} />
        </div>
      )}

      <SelectionResizeHandle
        nodeId={id}
        minWidth={TEXT_NODE_MIN_WIDTH}
        minHeight={TEXT_NODE_MIN_HEIGHT}
      />

      <ConnectionSideRail side="left" type="target" />
      <ConnectionSideRail side="right" type="source" />
    </div>
  );
}

export default TextNode;
