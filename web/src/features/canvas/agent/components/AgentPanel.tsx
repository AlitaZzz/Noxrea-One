/**
 * 画布 Agent 停靠面板（specs/canvas/canvas-agent-architecture.md 规则 8）。
 * 右侧可调整宽度的非模态面板：shadcn Message / Trace / Marker / Questionnaire /
 * InputGroup / AlertDialog 组件组合，无抽屉遮罩，画布仍可交互。
 */
"use client";

import { AGENT_SESSION_TITLE_MAX_LENGTH } from "@leosa/shared/agent";
import type { PublicTextCapabilities } from "@leosa/shared/channels";
import { truncateUtf16 } from "@leosa/shared/text";
import { Fragment, memo, useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { ModelSelector } from "@/components/model/ModelSelector";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  ArrowUpOutlined,
  AutoGenerateIcon,
  CaretDownOutlined,
  CheckOutlined,
  CloseOutlined,
  DeleteOutlined,
  EditOutlined,
  ManualGenerateIcon,
  Minimize2Outlined,
  NewChatIcon,
  PlusOutlined,
} from "@/components/ui/AppIcon";
import { Bubble, BubbleContent } from "@/components/ui/bubble";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  CodeBlock,
  CodeBlockActions,
  CodeBlockContent,
  CodeBlockCopyButton,
  CodeBlockHeader,
  CodeBlockTitle,
} from "@/components/ui/code-block";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from "@/components/ui/input-group";
import { Marker, MarkerContent, MarkerIcon } from "@/components/ui/marker";
import { Message, MessageContent, MessageFooter, MessageHeader } from "@/components/ui/message";
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@/components/ui/message-scroller";
import {
  Questionnaire,
  QuestionnaireActions,
  QuestionnaireChoice,
  QuestionnaireChoiceDescription,
  QuestionnaireChoices,
  QuestionnaireInput,
  QuestionnaireItem,
  QuestionnaireSubmit,
  QuestionnaireTitle,
} from "@/components/ui/questionnaire";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@/components/ui/trace";
import { useAppFeedback } from "@/components/ui/use-app-feedback";
import { useSessionUser } from "@/entities/user";
import { agentApi } from "@/features/canvas/agent/api";
import { AgentMarkdown } from "@/features/canvas/agent/components/AgentMarkdown";
import { useCanvasAgentStream } from "@/features/canvas/agent/hooks/use-canvas-agent-stream";
import { actionRowText, TOOL_META } from "@/features/canvas/agent/tools/Meta";
import type { PendingQuestion, QuestionAnswer } from "@/features/canvas/agent/types";
import { createSectionGrouper } from "@/features/canvas/agent/utils/group-sections";
import { hasGeneratingNode, undoAction } from "@/features/canvas/shared/canvas-edit-actions";
import { modelsForCapability, toModelSelectorGroups } from "@/features/canvas/shared/model-catalog";
import { ThinkingLevelSelect } from "@/features/canvas/shared/ThinkingLevelSelect";
import { useCanvasStore } from "@/features/canvas/stores/canvas-store";
import { useHistoryStore } from "@/features/canvas/stores/history-store";
import { NODE_TYPE } from "@/lib/constants";
import i18n from "@/lib/i18n/config";
import { useModelCatalogStore } from "@/lib/model-catalog-store";

type GenerationMode = "manual" | "auto";
type AttachmentKind = "image" | "video" | "audio";

interface AgentAttachment {
  kind: AttachmentKind;
  src: string;
  label: string;
}

/** 按当前模型输入能力过滤并截断附件：关闭的模态与超出数量上限的项不参与展示与提交。 */
function clampAttachments(
  attachments: readonly AgentAttachment[],
  caps: PublicTextCapabilities | null,
): AgentAttachment[] {
  const maxByKind: Record<AttachmentKind, number> = {
    image: caps?.input.images.maxImages ?? 0,
    video: caps?.input.videos.maxVideos ?? 0,
    audio: caps?.input.audios.maxAudios ?? 0,
  };
  const counts: Record<AttachmentKind, number> = { image: 0, video: 0, audio: 0 };
  const active: AgentAttachment[] = [];
  for (const item of attachments) {
    if (counts[item.kind] >= maxByKind[item.kind]) continue;
    counts[item.kind] += 1;
    active.push(item);
  }
  return active;
}

function ReasoningTrace({ reasoning, running, label }: { reasoning: string; running: boolean; label: string }) {
  return (
    <Trace>
      <TraceCollapsible defaultOpen={false}>
        <TraceCollapsibleTrigger>
          <TraceLine status={running ? "running" : undefined}>
            <TraceTitle>{label}</TraceTitle>
          </TraceLine>
        </TraceCollapsibleTrigger>
        <TraceCollapsibleContent className="whitespace-pre-wrap">{reasoning}</TraceCollapsibleContent>
      </TraceCollapsible>
    </Trace>
  );
}

function AgentQuestionnaire({
  question,
  onAnswer,
}: {
  question: PendingQuestion;
  onAnswer: (answer: QuestionAnswer) => void;
}) {
  const { t } = useTranslation();
  const hasChoices = question.options.length > 0;
  const items = [{
    name: "choice",
    choices: hasChoices ? question.options.map((option) => ({ value: option.id })) : undefined,
    required: false,
  }];
  return (
    <Questionnaire
      items={items}
      defaultItem="choice"
      onSubmit={(event) => {
        event.preventDefault();
        const formData = new FormData(event.currentTarget);
        const optionIds = new Set(question.options.map((option) => option.id));
        const values = formData.getAll("choice").map(String).map((value) => value.trim()).filter(Boolean);
        const selected = values.filter((value) => optionIds.has(value));
        const text = values.filter((value) => !optionIds.has(value)).join(" ");
        onAnswer({ skipped: false, selected, ...(text ? { text } : {}) });
      }}
    >
      <QuestionnaireItem name="choice" multiple={question.multiple}>
        <QuestionnaireTitle>{question.question}</QuestionnaireTitle>
        {(hasChoices || question.allowFreeText) && (
          <QuestionnaireChoices>
            {question.options.map((option) => (
              <QuestionnaireChoice key={option.id} value={option.id}>
                <span>{option.label}</span>
                {option.description && (
                  <QuestionnaireChoiceDescription>{option.description}</QuestionnaireChoiceDescription>
                )}
              </QuestionnaireChoice>
            ))}
            {question.allowFreeText && (
              <QuestionnaireInput aria-label={t("agent.questionFreeTextAria")} placeholder={t("agent.questionFreeTextPlaceholder")} />
            )}
          </QuestionnaireChoices>
        )}
        <QuestionnaireActions>
          {question.skippable && (
            <Button type="button" variant="outline" onClick={() => onAnswer({ skipped: true, selected: [] })}>
              {t("agent.questionSkip")}
            </Button>
          )}
          <QuestionnaireSubmit>{t("agent.questionSubmit")}</QuestionnaireSubmit>
        </QuestionnaireActions>
      </QuestionnaireItem>
    </Questionnaire>
  );
}

interface Props {
  open: boolean;
  onCollapse: () => void;
  projectId?: string;
}

function AgentPanel({ open, onCollapse, projectId }: Props) {
  const { t } = useTranslation();
  const { message } = useAppFeedback();
  const catalog = useModelCatalogStore((s) => s.models);
  const initialize = useModelCatalogStore((s) => s.initialize);
  const initializeFailed = useModelCatalogStore((s) => s.initializeFailed);
  const modelOptions = useMemo(() => modelsForCapability(catalog, "text"), [catalog]);
  const modelGroups = useMemo(
    () =>
      toModelSelectorGroups(modelOptions, {
        image: String(t("model.inputCapability.image")),
        video: String(t("model.inputCapability.video")),
        audio: String(t("model.inputCapability.audio")),
      }),
    [modelOptions, t],
  );

  const [generationMode, setGenerationMode] = useState<GenerationMode>("manual");
  const [autoDialogOpen, setAutoDialogOpen] = useState(false);
  const sessionUser = useSessionUser();

  const agentModel = useCanvasStore((s) => s.agentModel);
  const setAgentModel = useCanvasStore((s) => s.setAgentModel);
  const activeOption = modelOptions.find((o) => o.value === agentModel) ?? modelOptions[0];
  const textCaps = activeOption?.textCapabilities ?? null;
  const levels = textCaps?.thinking.levels ?? [];
  const thinkingStorageKey = sessionUser?.id != null && activeOption
    ? `noxrea-agent-thinking:${sessionUser.id}:${activeOption.modelCode}`
    : "";
  const storedThinking = useMemo(() => {
    if (typeof window === "undefined" || !thinkingStorageKey) return "auto";
    try {
      return window.localStorage.getItem(thinkingStorageKey) ?? "auto";
    } catch {
      return "auto";
    }
  }, [thinkingStorageKey]);
  const [thinkingOverride, setThinkingOverride] = useState<{ key: string; value: string } | null>(null);
  const thinkingChoice = thinkingOverride?.key === thinkingStorageKey ? thinkingOverride.value : storedThinking;
  const thinkingLevel = thinkingChoice === "auto" || (levels as readonly string[]).includes(thinkingChoice) ? thinkingChoice : "auto";
  const setThinkingLevel = useCallback((value: string) => {
    setThinkingOverride({ key: thinkingStorageKey, value });
    if (!thinkingStorageKey || typeof window === "undefined") return;
    try {
      if (value === "auto") window.localStorage.removeItem(thinkingStorageKey);
      else window.localStorage.setItem(thinkingStorageKey, value);
    } catch {
      // 本地存储不可用时保留当前面板选择
    }
  }, [thinkingStorageKey]);

  const [attachments, setAttachments] = useState<AgentAttachment[]>([]);
  const [mediaNodes, setMediaNodes] = useState<Array<{ id: string; kind: AttachmentKind; src: string; label: string }>>([]);
  const allowedKinds = useMemo(() => {
    const input = textCaps?.input;
    const out = new Set<AttachmentKind>();
    if ((input?.images.maxImages ?? 0) > 0) out.add("image");
    if ((input?.videos.maxVideos ?? 0) > 0) out.add("video");
    if ((input?.audios.maxAudios ?? 0) > 0) out.add("audio");
    return out;
  }, [textCaps]);
  const activeAttachments = useMemo(() => clampAttachments(attachments, textCaps), [attachments, textCaps]);
  const loadMediaNodes = useCallback(() => {
    const out: Array<{ id: string; kind: AttachmentKind; src: string; label: string }> = [];
    for (const node of useCanvasStore.getState().nodes) {
      const kind: AttachmentKind | null = node.type === NODE_TYPE.IMAGE
        ? "image"
        : node.type === NODE_TYPE.VIDEO
          ? "video"
          : node.type === NODE_TYPE.AUDIO
            ? "audio"
            : null;
      if (!kind || !allowedKinds.has(kind)) continue;
      const data = node.data as { src?: string; label?: string };
      const src = typeof data.src === "string" ? data.src.trim() : "";
      if (!src) continue;
      out.push({ id: node.id, kind, src, label: typeof data.label === "string" && data.label.trim() ? data.label.trim() : src.slice(-24) });
    }
    setMediaNodes(out.slice(0, 60));
  }, [allowedKinds]);
  const toggleAttachment = useCallback((item: AgentAttachment) => {
    setAttachments((prev) => {
      const current = clampAttachments(prev, textCaps);
      if (current.some((entry) => entry.src === item.src)) return current.filter((entry) => entry.src !== item.src);
      const input = textCaps?.input;
      const max = item.kind === "image"
        ? input?.images.maxImages ?? 0
        : item.kind === "video"
          ? input?.videos.maxVideos ?? 0
          : input?.audios.maxAudios ?? 0;
      const count = current.filter((entry) => entry.kind === item.kind).length;
      if (count >= max) {
        message.info(String(t("agent.attachmentLimit")));
        return current;
      }
      return [...current, item];
    });
  }, [message, t, textCaps]);
  const {
    messages, isStreaming, sendChat, stopStream, newChat, chatId,
    chatTitle, renameChat, sessions, loadSessions, loadHistory, deleteChat,
    pendingQuestion, respondToQuestion, lastTurnUndo,
  } = useCanvasAgentStream(activeOption?.modelCode ?? "", activeOption?.optionId ?? "", projectId);
  const undoTopToken = useHistoryStore((s) => s.undoStack[s.undoStack.length - 1]?.token ?? null);
  const [draft, setDraft] = useState("");
  const [sessionMenuOpen, setSessionMenuOpen] = useState(false);
  const [editingSessionId, setEditingSessionId] = useState<number | null>(null);
  const [titleDraft, setTitleDraft] = useState("");

  const [groupSections] = useState(() => createSectionGrouper());
  const sections = useMemo(() => groupSections(messages), [groupSections, messages]);
  const lastSectionIndex = sections.length - 1;
  const canUndoSection = useCallback(
    (index: number, turnId: string | null) =>
      index === lastSectionIndex && !!turnId && turnId === lastTurnUndo?.turnId && undoTopToken === lastTurnUndo.token,
    [lastSectionIndex, lastTurnUndo, undoTopToken],
  );

  const handleUndoTurn = useCallback(() => {
    if (hasGeneratingNode()) {
      message.info(i18n.t("shortcuts.undoBlocked"));
      return;
    }
    if (undoAction()) message.success(i18n.t("agent.undoTurnSuccess"));
  }, [message]);

  useEffect(() => { void initialize(); }, [initialize]);

  // 生成方式以服务端确认状态为准：展开面板或切换会话时重新读取
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void agentApi.getGenerationMode(chatId ?? undefined)
      .then((state) => { if (!cancelled) setGenerationMode(state.mode); })
      .catch(() => { /* 读取失败保持当前显示，发送时仍由服务端 Scope 决定 */ });
    return () => { cancelled = true; };
  }, [chatId, open]);
  useEffect(() => {
    if (modelOptions.length && !modelOptions.some((m) => m.value === agentModel)) {
      setAgentModel(modelOptions[0].value);
    }
  }, [modelOptions, agentModel, setAgentModel]);

  const canSend = !!draft.trim() && Boolean(activeOption);
  const handleSend = useCallback(() => {
    if (!activeOption || !draft.trim() || isStreaming) return;
    void sendChat(draft, {
      refImages: activeAttachments.filter((item) => item.kind === "image").map((item) => item.src),
      refVideos: activeAttachments.filter((item) => item.kind === "video").map((item) => item.src),
      refAudios: activeAttachments.filter((item) => item.kind === "audio").map((item) => item.src),
      thinkingLevel,
    });
    setDraft("");
    setAttachments([]);
  }, [activeAttachments, activeOption, draft, isStreaming, sendChat, thinkingLevel]);

  const startSessionRename = useCallback((session: { id: number; title?: string }) => {
    setTitleDraft(session.title || t("agent.newChat"));
    setEditingSessionId(session.id);
  }, [t]);
  const commitSessionRename = useCallback((sessionId: number) => {
    const title = truncateUtf16(titleDraft.trim(), AGENT_SESSION_TITLE_MAX_LENGTH);
    setEditingSessionId(null);
    if (title) void renameChat(title, sessionId);
  }, [titleDraft, renameChat]);

  const applyGenerationMode = useCallback(async (mode: GenerationMode) => {
    try {
      const state = await agentApi.setGenerationMode(mode, chatId ?? undefined);
      setGenerationMode(state.mode);
    } catch {
      message.error(i18n.t("agent.generationModeSaveFailed"));
    }
  }, [chatId, message]);
  const onGenerationModeChange = useCallback((value: string) => {
    if (value === "auto" && generationMode !== "auto") {
      setAutoDialogOpen(true);
      return;
    }
    if (value === "manual" && generationMode !== "manual") void applyGenerationMode("manual");
  }, [applyGenerationMode, generationMode]);

  if (!open) return null;

  return (
    <aside aria-label={t("agent.title")} className="h-full w-full min-w-0">
      <Card className="flex h-full w-full min-w-0 flex-col gap-0 overflow-hidden rounded-2xl border-border py-0 shadow-2xl max-md:rounded-none max-md:border-0 max-md:shadow-none">
      <header className="flex h-14 shrink-0 items-center gap-1 px-2">
        <div className="min-w-0 flex-1">
          <DropdownMenu
            open={sessionMenuOpen}
            onOpenChange={(open) => {
              setSessionMenuOpen(open);
              if (open) void loadSessions();
              else setEditingSessionId(null);
            }}
          >
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-8 max-w-60 justify-start gap-1 px-2 text-sm font-medium"
              >
                <span className="truncate">{chatTitle || t("agent.newChat")}</span>
                <CaretDownOutlined className="size-3.5 shrink-0 text-muted-foreground" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent side="bottom" align="start" className="w-72 p-1">
              {sessions.length === 0 ? (
                <div className="px-3 py-6 text-center text-xs text-muted-foreground">
                  {t("agent.historyEmpty")}
                </div>
              ) : (
                <div className="flex max-h-[280px] flex-col gap-1 overflow-y-auto scrollbar-thin">
                  {sessions.map((session) => {
                    if (editingSessionId !== null && editingSessionId !== session.id) {
                      return (
                        <div key={session.id} className="shrink-0 truncate rounded-md px-2.5 py-2 text-[13px] text-muted-foreground">
                          {session.title || t("agent.newChat")}
                        </div>
                      );
                    }
                    if (editingSessionId === session.id) {
                      return (
                        <div
                          key={session.id}
                          className="shrink-0 px-2 py-1.5"
                          onPointerDown={(e) => e.stopPropagation()}
                        >
                          <Input
                            autoFocus
                            className="h-7 text-xs"
                            value={titleDraft}
                            maxLength={AGENT_SESSION_TITLE_MAX_LENGTH}
                            onChange={(e) => setTitleDraft(e.target.value)}
                            onFocus={(e) => e.currentTarget.select()}
                            onBlur={() => commitSessionRename(session.id)}
                            onKeyDown={(e) => {
                              e.stopPropagation();
                              if (e.nativeEvent.isComposing) return;
                              if (e.key === "Enter") commitSessionRename(session.id);
                              if (e.key === "Escape") {
                                setTitleDraft("");
                                setEditingSessionId(null);
                              }
                            }}
                          />
                        </div>
                      );
                    }
                    return (
                      <DropdownMenuItem
                        key={session.id}
                        className="group flex shrink-0 items-center gap-1 rounded-md p-0 pr-1.5 text-[13px] focus:bg-accent"
                        onSelect={(e) => {
                          e.preventDefault();
                          setSessionMenuOpen(false);
                          if (session.id !== chatId) void loadHistory(session.id);
                        }}
                      >
                        <span className="min-w-0 flex-1 truncate px-2.5 py-2">
                          {session.title || t("agent.newChat")}
                        </span>
                        {session.id === chatId && (
                          <CheckOutlined className="size-4 shrink-0 text-foreground group-hover:hidden group-focus-within:hidden" />
                        )}
                        <span className="hidden items-center gap-0.5 group-hover:flex group-focus-within:flex">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            className="text-muted-foreground"
                            aria-label={t("agent.renameTooltip")}
                            onPointerDown={(e) => e.stopPropagation()}
                            onPointerUp={(e) => e.stopPropagation()}
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              startSessionRename(session);
                            }}
                          >
                            <EditOutlined className="size-3.5" />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            className="text-muted-foreground"
                            aria-label={t("agent.deleteChatAria", { title: session.title || t("agent.newChat") })}
                            onPointerDown={(e) => e.stopPropagation()}
                            onPointerUp={(e) => e.stopPropagation()}
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              void deleteChat(session.id);
                            }}
                          >
                            <DeleteOutlined className="size-3.5" />
                          </Button>
                        </span>
                      </DropdownMenuItem>
                    );
                  })}
                </div>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button type="button" variant="ghost" size="icon-sm" aria-label={t("agent.newChat")} onClick={() => newChat()}>
              <NewChatIcon />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">{t("agent.newChat")}</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button type="button" variant="ghost" size="icon-sm" aria-label={t("agent.collapseAria")} onClick={onCollapse}>
              <Minimize2Outlined />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">{t("agent.collapseAria")}</TooltipContent>
        </Tooltip>
      </header>

      <MessageScrollerProvider autoScroll defaultScrollPosition="end">
        <MessageScroller className="min-h-0 flex-1">
          <MessageScrollerViewport>
            <MessageScrollerContent className="gap-4 p-3">
              {messages.length === 0 ? (
                <Empty className="min-h-full flex-1 border-0 p-0">
                  <EmptyHeader>
                    <EmptyTitle>Leosa</EmptyTitle>
                    <EmptyDescription>{t("agent.emptySubtitle")}</EmptyDescription>
                  </EmptyHeader>
                </Empty>
              ) : sections.map((section, index) => (
                <MessageScrollerItem
                  key={section.key}
                  messageId={section.key}
                  scrollAnchor={Boolean(section.userMsg)}
                  className="flex flex-col gap-2"
                >
                  {section.userMsg && (
                    <Message align="end">
                      <MessageContent>
                        <Bubble variant="tinted" align="end">
                          <BubbleContent className="whitespace-pre-wrap">
                            {section.userMsg.content}
                          </BubbleContent>
                        </Bubble>
                      </MessageContent>
                    </Message>
                  )}
                  {section.rounds.length > 0 && (
                    <Trace>
                      {section.rounds.map((round) => (
                        <Fragment key={round.key}>
                          {round.reasoning && (
                            <TraceCollapsible defaultOpen={false}>
                              <TraceCollapsibleTrigger>
                                <TraceLine status={isStreaming && index === lastSectionIndex ? "running" : undefined}>
                                  <TraceTitle>
                                    {isStreaming && index === lastSectionIndex ? t("agent.thinking") : t("agent.reasoning")}
                                  </TraceTitle>
                                </TraceLine>
                              </TraceCollapsibleTrigger>
                              <TraceCollapsibleContent className="whitespace-pre-wrap">
                                {round.reasoning}
                              </TraceCollapsibleContent>
                            </TraceCollapsible>
                          )}
                          {round.calls.map((call) => {
                            const result = round.results.get(call.id);
                            const status = result?.failed ? "error" : result?.skipped ? "pending" : undefined;
                            return (
                              <TraceCollapsible key={call.id}>
                                <TraceCollapsibleTrigger>
                                  <TraceLine status={status}>
                                    <TraceIcon>{TOOL_META[call.name]?.icon}</TraceIcon>
                                    <TraceTitle>{actionRowText(call)}</TraceTitle>
                                  </TraceLine>
                                </TraceCollapsibleTrigger>
                                <TraceCollapsibleContent>
                                  <div className="flex flex-col gap-2">
                                    <CodeBlock size="sm">
                                      <CodeBlockHeader>
                                        <CodeBlockTitle>{t("agent.toolArgs")}</CodeBlockTitle>
                                        <CodeBlockActions>
                                          <CodeBlockCopyButton value={call.args} />
                                        </CodeBlockActions>
                                      </CodeBlockHeader>
                                      <CodeBlockContent wrap className="max-h-64">{call.args}</CodeBlockContent>
                                    </CodeBlock>
                                    {result?.content && (
                                      <CodeBlock size="sm">
                                        <CodeBlockHeader>
                                          <CodeBlockTitle>{t("agent.toolResult")}</CodeBlockTitle>
                                          <CodeBlockActions>
                                            <CodeBlockCopyButton value={result.content} />
                                          </CodeBlockActions>
                                        </CodeBlockHeader>
                                        <CodeBlockContent wrap className="max-h-64">{result.content}</CodeBlockContent>
                                      </CodeBlock>
                                    )}
                                  </div>
                                </TraceCollapsibleContent>
                              </TraceCollapsible>
                            );
                          })}
                        </Fragment>
                      ))}
                    </Trace>
                  )}
                  {section.texts.map((m) => (
                    <Fragment key={m.id}>
                    {m.reasoning && (
                      <ReasoningTrace
                        reasoning={m.reasoning}
                        running={isStreaming && index === lastSectionIndex}
                        label={isStreaming && index === lastSectionIndex ? t("agent.thinking") : t("agent.reasoning")}
                      />
                    )}
                    <Message align="start">
                      <MessageContent>
                        <MessageHeader>{m.error ? "⚠" : "Agent"}</MessageHeader>
                        <Bubble variant={m.error ? "destructive" : "ghost"}>
                          <BubbleContent>
                            <AgentMarkdown>{m.content}</AgentMarkdown>
                          </BubbleContent>
                        </Bubble>
                      </MessageContent>
                    </Message>
                    </Fragment>
                  ))}
                  {section.reasoning && (
                    <ReasoningTrace
                      reasoning={section.reasoning}
                      running={isStreaming}
                      label={isStreaming ? t("agent.thinking") : t("agent.reasoning")}
                    />
                  )}
                  {section.thinking && isStreaming && !section.reasoning && (
                    <Marker>
                      <MarkerIcon>
                        <Spinner aria-label={t("agent.thinking")} />
                      </MarkerIcon>
                      <MarkerContent>{t("agent.thinking")}</MarkerContent>
                    </Marker>
                  )}
                  {canUndoSection(index, section.turnId) && (
                    <MessageFooter>
                      <Button type="button" variant="outline" size="sm" onClick={handleUndoTurn}>
                        {t("agent.undoTurn")}
                      </Button>
                    </MessageFooter>
                  )}
                </MessageScrollerItem>
              ))}
              {pendingQuestion && (
                <MessageScrollerItem messageId={pendingQuestion.id} className="min-w-0">
                  <AgentQuestionnaire
                    question={pendingQuestion}
                    onAnswer={(answer) => respondToQuestion({ ...answer, selected: answer.selected })}
                  />
                </MessageScrollerItem>
              )}
            </MessageScrollerContent>
          </MessageScrollerViewport>
          <MessageScrollerButton className="rounded-full border-border bg-muted text-foreground shadow-md hover:bg-accent" />
        </MessageScroller>
      </MessageScrollerProvider>

      <footer className="flex shrink-0 flex-col gap-2 p-2.5">
        {activeAttachments.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {activeAttachments.map((item) => (
              <Button
                key={`${item.kind}-${item.src}`}
                type="button"
                variant="outline"
                size="sm"
                className="h-6 max-w-[180px] gap-1 px-2 text-xs"
                onClick={() => setAttachments((prev) => prev.filter((entry) => entry.src !== item.src))}
              >
                <span className="truncate">{item.label}</span>
                <CloseOutlined className="size-3 shrink-0" />
              </Button>
            ))}
          </div>
        ) : null}
        <InputGroup className="h-auto flex-col items-stretch rounded-2xl border-border bg-popover shadow-none focus-within:border-input has-[[data-slot=input-group-control]:focus-visible]:border-input">
          <InputGroupTextarea
            className="min-h-16 max-h-40"
            value={draft}
            placeholder={t("agent.composerPlaceholder")}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); handleSend(); }
            }}
          />
          <InputGroupAddon align="block-end" className="justify-end gap-1.5">
            <DropdownMenu onOpenChange={(nextOpen) => { if (nextOpen) loadMediaNodes(); }}>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={String(t("agent.attachmentAria"))}
                  className="text-muted-foreground"
                  disabled={!activeOption || allowedKinds.size === 0}
                >
                  <PlusOutlined />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent side="top" align="start" className="scrollbar-ui max-h-64 w-64 overflow-auto">
                {mediaNodes.length > 0 ? (
                  mediaNodes.map((item) => {
                    const attached = activeAttachments.some((entry) => entry.src === item.src);
                    return (
                      <DropdownMenuItem
                        key={`${item.id}-${item.src}`}
                        className="items-start gap-2"
                        onSelect={() => toggleAttachment(item)}
                      >
                        <span className="mt-0.5 text-[10px] text-muted-foreground">
                          {t(`agent.attachmentKind.${item.kind}`)}
                        </span>
                        <span className="min-w-0 flex-1 truncate text-xs">{item.label}</span>
                        {attached ? <CheckOutlined className="mt-0.5 size-3.5 shrink-0" /> : null}
                      </DropdownMenuItem>
                    );
                  })
                ) : (
                  <DropdownMenuItem disabled className="text-xs">
                    {t("agent.noAttachments")}
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`${t("agent.generationModeAria")}：${generationMode === "auto" ? t("agent.generationAuto") : t("agent.generationManual")}`}
                  className="text-muted-foreground"
                >
                  {generationMode === "auto" ? <AutoGenerateIcon /> : <ManualGenerateIcon />}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent side="top" align="start" className="w-64">
                <DropdownMenuItem
                  className="items-start gap-2.5 py-2"
                  onSelect={() => onGenerationModeChange("manual")}
                >
                  <ManualGenerateIcon className="mt-0.5 size-4 shrink-0" />
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="text-sm font-medium">{t("agent.generationManual")}</span>
                    <span className="text-xs text-muted-foreground">
                      {t("agent.generationManualDescription")}
                    </span>
                  </div>
                  {generationMode === "manual" && <CheckOutlined className="mt-0.5 size-4 shrink-0" />}
                </DropdownMenuItem>
                <DropdownMenuItem
                  className="items-start gap-2.5 py-2"
                  onSelect={() => onGenerationModeChange("auto")}
                >
                  <AutoGenerateIcon className="mt-0.5 size-4 shrink-0" />
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="text-sm font-medium">{t("agent.generationAuto")}</span>
                    <span className="text-xs text-muted-foreground">
                      {t("agent.generationAutoDescription")}
                    </span>
                  </div>
                  {generationMode === "auto" && <CheckOutlined className="mt-0.5 size-4 shrink-0" />}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            {initializeFailed && !modelOptions.length ? (
              <InputGroupButton size="sm" onClick={() => void initialize()}>
                {t("agent.modelLoadFailed")}
              </InputGroupButton>
            ) : (
              <>
                <ThinkingLevelSelect
                  levels={levels}
                  value={thinkingLevel}
                  onChange={setThinkingLevel}
                  ariaLabel={String(t("thinking.selectAria"))}
                />
                <ModelSelector
                  groups={modelGroups}
                  value={activeOption?.value}
                  onValueChange={setAgentModel}
                  placeholder={t("modelConfig.selectModel")}
                  ariaLabel={t("agent.selectModelAria")}
                  side="top"
                  align="end"
                />
              </>
            )}
            <InputGroupButton
              size="icon-sm"
              variant={isStreaming ? "destructive" : "default"}
              aria-label={isStreaming ? t("agent.stopAria") : t("agent.sendAria")}
              disabled={!canSend && !isStreaming}
              onClick={isStreaming ? stopStream : handleSend}
            >
              {isStreaming ? <CloseOutlined /> : <ArrowUpOutlined />}
            </InputGroupButton>
          </InputGroupAddon>
        </InputGroup>
      </footer>

      <AlertDialog open={autoDialogOpen} onOpenChange={setAutoDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("agent.generationAutoConfirmTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("agent.generationAutoConfirmDescription")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={() => { setAutoDialogOpen(false); void applyGenerationMode("auto"); }}>
              {t("agent.generationAutoConfirmAction")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      </Card>
    </aside>
  );
}

export default memo(AgentPanel);
