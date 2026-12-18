/**
 * 视频生成面板，挂在视频节点下方。
 * 负责提示词输入（支持 @ 引用与首尾帧图片）、模型与分辨率 / 比例 / 时长 / 音频等参数配置，
 * 提交异步生成任务并把参数持久化到节点数据。
 */

"use client";

import { Fragment, memo, useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";

import ModelParamFields from "@/components/model/ModelParamFields";
import { ModelSelector } from "@/components/model/ModelSelector";
import { fieldDefaults, hasField, toParamFieldViews } from "@/components/model/param-fields";
import { DownOutlined } from "@/components/ui/AppIcon";
import { ParamsIcon } from "@/components/ui/AppIcon";
import { TextToVideoIcon } from "@/components/ui/AppIcon";
import { VideoCameraIcon } from "@/components/ui/AppIcon";
import { VideoFrameIcon } from "@/components/ui/AppIcon";
import { VideoRefIcon } from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import IconActionButton from "@/components/ui/IconActionButton";
import { ParamSummary } from "@/components/ui/ParamFields";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useAppFeedback } from "@/components/ui/use-app-feedback";
import WheelGuard from "@/components/ui/WheelGuard";
import { generationApi } from "@/features/canvas/api/generation-api";
import { useVideoGenPanel } from "@/features/canvas/hooks/use-video-gen-panel";
import { createVideoNode } from "@/features/canvas/node-defaults";
import { markDirtyImmediate, useCanvasStore } from "@/features/canvas/stores/canvas-store";
import type { MediaGenFields, VideoGenSettings } from "@/features/canvas/types";
import { useRefUpload } from "@/features/canvas/upload";
import { useModelStore } from "@/lib/model-store";

import AudioRefCard from "../shared/AudioRefCard";
import { useGenSettings, writeGenSettings } from "../shared/gen-settings";
import GenerationRefChrome from "../shared/GenerationRefChrome";
import ImageRefCard from "../shared/ImageRefCard";
import { recordLastModel, resolveModelKey } from "../shared/last-model";
import MentionPrompt from "../shared/MentionPrompt";
import { modelsForCapability } from "../shared/model-catalog";
import PanelPresetMenu from "../shared/PanelPresetMenu";
import {
  expandPresetTokens,
  hasPromptMenuEntries,
  localizeText,
  presetTokenOf,
  replacePresetToken,
  usePromptTemplateCatalog,
} from "../shared/prompt-presets";
import { applyRatioToNode } from "../shared/ratio-size";
import { deriveAllowedRefModes, resolveRefMode } from "../shared/ref-modes";
import { swapOrderItems, writeOrderPref } from "../shared/ref-order";
import { applySelection } from "../shared/selection";
import TextRefChip from "../shared/TextRefChip";
import VideoRefCard from "../shared/VideoRefCard";
import { spawnPromptDerivedNode } from "../upload/derived-node";
import { useGenerationPanelState } from "./use-generation-panel-state";
import { popPreGenSnapshot, useGenerationSubmit } from "./use-generation-submit";

interface Props {
  nodeId: string;
  /** 面板当前是否可见：隐藏时停止订阅、复位本地交互态，仅保留编辑器实例与内容 */
  active: boolean;
}

const VideoGenerationPanel = memo(function VideoGenerationPanel({ nodeId, active }: Props) {
  const { t, i18n } = useTranslation();
  const providers = useModelStore((s) => s.providers);
  const allModels = useMemo(() => modelsForCapability(providers, "video"), [providers]);

  // ── 受控模式：genSettings 是唯一数据源 ──
  // useGenSettings 反应式读取，外部写入（画布 Agent update_node 等）即时可见；
  // 编辑经 writeGenSettings 立即写回（skipHistory：连续编辑不压 undo 栈，保存由 SaveManager 合并）。
  // 未持久化的字段回退到当前模型的默认值。
  const genSettings = useGenSettings(nodeId, active) as Partial<VideoGenSettings> | undefined;
  const modelKey = resolveModelKey(genSettings?.modelKey, "video", allModels);

  // 查找当前模型的参数配置（params + defaults + constraints）
  const modelParams = useModelStore((state) => {
    const entry = allModels.find((m) => m.value === modelKey);
    return entry ? state.findModelParams(entry.providerId, entry.name, "video") : null;
  });

  const defaults = useMemo(
    () => (Array.isArray(modelParams?.fields) ? fieldDefaults(modelParams.fields) : {}),
    [modelParams]
  );
  const prompt = genSettings?.prompt ?? "";
  // 未就绪不落值：params 缓存未到达时 defaults 为空、fields 为空（参数区本就不渲染），
  // 字段保持 undefined，等缓存到达后由 defaults 物化——不硬编码兜底值，杜绝
  // 「错误兜底值被渲染一瞬再被改写」的双写与闪烁
  const resolution = genSettings?.resolution ?? (defaults.resolution as string | undefined);
  const ratio = genSettings?.ratio ?? (defaults.ratio as string | undefined);
  const seconds = genSettings?.seconds ?? (defaults.seconds as number | undefined);
  const generateAudio = genSettings?.generateAudio ?? (defaults.generateAudio as boolean | undefined);
  const n = genSettings?.n ?? (defaults.n as number | undefined);

  // write-through setters：保持旧签名，编辑立即落 store
  const setPrompt = useCallback((v: string) => writeGenSettings(nodeId, { prompt: v }), [nodeId]);
  const setModelKey = useCallback((v: string) => writeGenSettings(nodeId, { modelKey: v }), [nodeId]);

  // 预设目录来自后端（与视频节点创作菜单同一份数据源），按 video-preset-menu 投放入口投影
  const { data: promptTemplateCatalog } = usePromptTemplateCatalog("video-preset-menu");
  const presets = useMemo(() => promptTemplateCatalog?.entries ?? [], [promptTemplateCatalog]);

  // capabilities 能力声明：refMode 选项由模型声明，未声明则不渲染（不支持参考）
  const refModeOptions = useMemo(
    () => modelParams?.capabilities?.refMode?.options ?? [],
    [modelParams?.capabilities?.refMode?.options],
  );

  // fields 为唯一数据源：渲染控件 + 默认值
  const fields = Array.isArray(modelParams?.fields) ? modelParams.fields : [];
  const fieldViews = toParamFieldViews(fields, t);
  const fieldValues: Record<string, unknown> = { resolution, ratio, seconds, generateAudio, n };
  const setField = (name: string, value: unknown) => {
    if (name === "resolution") writeGenSettings(nodeId, { resolution: value });
    else if (name === "ratio") {
      writeGenSettings(nodeId, { ratio: value });
      // 空节点占位框跟随所选比例（已有内容 / adaptive 跳过）
      applyRatioToNode(nodeId, value as string);
    }
    else if (name === "seconds") writeGenSettings(nodeId, { seconds: value });
    else if (name === "generateAudio") writeGenSettings(nodeId, { generateAudio: value });
    else if (name === "n") writeGenSettings(nodeId, { n: value });
  };

  // 模型切换 / 持久化值越界的纠偏与空节点占位比例统一在数据层完成
  // （writeGenSettings 写入口 + 画布级归一化），挂载面板不再写回节点数据。

  const selectModel = (value: string) => {
    // 字段纠偏由数据层统一处理：切换模型后 writeGenSettings 会按新模型
    // 把不属于 options 的持久化值收敛到字段默认值，这里不再重复一份
    setModelKey(value);
    recordLastModel("video", value);
  };

  // ── 派生数据与持久化副作用（抽到 useVideoGenPanel） ──
  // 参考存在性与显示顺序均为纯派生：存在性来自连线，顺序 = 排序偏好(genSettings) + 连线合并，
  // 无本地同步状态、首帧即正确；排序偏好由拖拽排序事件（writeOrderPref）即时持久化。
  const {
    refOrder, audioOrder, refVideoOrder,
    upstreamTexts, upstreamAudio, references, finalPrompt, isGenerating,
  } = useVideoGenPanel({ nodeId, prompt, active });

  // 同类内拖放交换（图↔图 / 音↔音 / 视频↔视频）：事件驱动写入排序偏好并即时持久化
  const handleAudioReorder = useCallback((dragged: string, target: string) => {
    const next = swapOrderItems(audioOrder, dragged, target);
    if (next) writeOrderPref(nodeId, { refAudioOrder: next });
  }, [audioOrder, nodeId]);

  const handleImageReorder = useCallback((dragged: string, target: string) => {
    const next = swapOrderItems(refOrder, dragged, target);
    if (next) writeOrderPref(nodeId, { refOrder: next });
  }, [refOrder, nodeId]);

  const handleVideoReorder = useCallback((dragged: string, target: string) => {
    const next = swapOrderItems(refVideoOrder, dragged, target);
    if (next) writeOrderPref(nodeId, { refVideoOrder: next });
  }, [refVideoOrder, nodeId]);

  // 参考模式可用范围（与画布 Agent 参数校验共用 shared/ref-modes 的推导规则）：
  //   视频或音频 → 仅全能参考；1 张图 → 图生/全能；2 张图 → 首尾帧/全能；≥3 张图 → 仅全能参考；无图/视频/音频（仅文本或空）→ 只能文生视频
  const allowedRefModes = useMemo(
    () => deriveAllowedRefModes({ refOrder, refAudioOrder: audioOrder, refVideoOrder }),
    [refOrder, audioOrder, refVideoOrder],
  );

  // 参考方式（text = 文生视频）：genSettings.refMode 是持久化偏好，生效值按
  // 「上游参考推导 ∩ 模型能力声明」派生（resolveRefMode 幂等）；挂载或选中时不写回节点，
  // 用户主动选择才经 setRefMode 落库，展示与提交统一使用收敛后的生效值。
  const refMode = useMemo(
    () => resolveRefMode(genSettings?.refMode || "full", refModeOptions, allowedRefModes).value,
    [genSettings?.refMode, refModeOptions, allowedRefModes],
  );
  const setRefMode = useCallback((v: string) => writeGenSettings(nodeId, { refMode: v }), [nodeId]);

  /** 模式不可用时的禁用原因（挂菜单项 Tooltip）：按模式本身的要求给静态文案。
      refModeOptions 来自模型能力声明，可能出现四个标准模式之外的自定义值——
      无对应文案时返回 undefined，不显示 Tooltip（而不是把 i18n key 串暴露给用户） */
  const refModeDisabledReason = (m: string): string | undefined => {
    const key = `video.refModeDisabled.${m}`;
    return i18n.exists(key) ? i18n.t(key) : undefined;
  };

  // ── 生成提交：ownership fencing 收口在 useGenerationSubmit（GEN-01）──
  // owner = 画布项目 + 目标节点 + 提交世代；owner 失效（取消 / 新一轮 / 卸载 /
  // 切项目 / 节点已删）时迟到的 taskId 会被静默取消，绝不写绑定
  const { notification } = useAppFeedback();
  const { beginRun, isCurrent, invalidate, timelineBlocked, submitWithOwner, reportBlocked } =
    useGenerationSubmit({ requiresTimelineSync: true });
  const { submitting, setSubmitting, isRefDragging, setIsRefDragging, menuOpen, setMenuOpen, presetMenuOpen, setPresetMenuOpen } =
    useGenerationPanelState(nodeId, active, invalidate);
  // 该入口无预设（或目录刷新后变空）时复位打开态，避免残留无触发器浮层
  if (!hasPromptMenuEntries(promptTemplateCatalog) && presetMenuOpen) setPresetMenuOpen(false);

  // 参考区分组（文本 → 音频 → 图片 → 视频）：只收集非空组，渲染时组间插竖线分隔。
  // 组内顺序即该类参考的排序偏好，排序只在同类型内生效（跨类型拖放由卡片拒绝）。
  const refGroups: { key: string; content: React.ReactNode }[] = [];
  if (upstreamTexts.length > 0) {
    refGroups.push({
      key: "text",
      content: upstreamTexts.map((txt) => (
        <TextRefChip key={`text-${txt.id}`} id={txt.id} content={txt.content} nodeId={nodeId} />
      )),
    });
  }
  if (audioOrder.length > 0) {
    refGroups.push({
      key: "audio",
      content: audioOrder.map((src, i) => {
        const aud = upstreamAudio.find((a) => a.src === src);
        if (!aud) return null;
        return (
          <AudioRefCard
            key={`audio-${aud.id}`}
            audio={aud}
            nodeId={nodeId}
            index={i}
            onReorder={handleAudioReorder}
            onDragStateChange={setIsRefDragging}
          />
        );
      }),
    });
  }
  if (refOrder.length > 0) {
    refGroups.push({
      key: "image",
      content: refOrder.map((img, i) => (
        <ImageRefCard
          key={img}
          src={img}
          nodeId={nodeId}
          index={i}
          onReorder={handleImageReorder}
          onDragStateChange={setIsRefDragging}
          dragActive={isRefDragging}
        />
      )),
    });
  }
  if (refVideoOrder.length > 0) {
    refGroups.push({
      key: "video",
      content: refVideoOrder.map((vid, i) => (
        <VideoRefCard
          key={`video-${vid}`}
          src={vid}
          nodeId={nodeId}
          index={i}
          onReorder={handleVideoReorder}
          onDragStateChange={setIsRefDragging}
          dragActive={isRefDragging}
        />
      )),
    });
  }

  /**
   * 参考区添加：上传图片 -> 新建参考节点并自动连到当前生成节点。
   * 参考连上后 allowedRefModes 会包含 full，生效的参考方式由派生规则自动切出「文生视频」。
   */
  const handleRefUpload = useRefUpload(nodeId);

  // ── 预设：空节点改写本节点提示词；有视频节点派生子节点承载（源视频只读），选中态跟随 ──
  const handleApplyPreset = useCallback((presetId: string) => {
    const store = useCanvasStore.getState();
    const node = store.nodes.find((n) => n.id === nodeId);
    if (!node) return;

    if ((node.data as { src?: string }).src) {
      const preset = presets.find((p) => p.id === presetId);
      const created = spawnPromptDerivedNode(nodeId, presetTokenOf(presetId), createVideoNode, store, {
        label: preset ? localizeText(preset.label, i18n.language) : presetId,
      });
      if (!created) return;
      markDirtyImmediate();
      // 单选切到派生节点：派生节点不挂生成面板（genTarget 只认非 upload/derived），
      // 面板随目标失效隐藏，编辑器内容仍留在源节点上
      applySelection(store.getNodes(), (n) => n.id === created.id, store.setNodes);
    } else {
      setPrompt(replacePresetToken(prompt, presetId));
    }
  }, [nodeId, prompt, setPrompt, i18n, presets]);

  const handleGenerate = async () => {
    if (!prompt.trim() || !modelKey || isGenerating || submitting) return;
    const entry = allModels.find((m) => m.value === modelKey);
    if (!entry) return;
    const provider = providers.find((c) => c.id === entry.providerId);
    if (!provider) return;

    // 任务创建前置：拿到真实 taskId 之前不写 taskBinding，杜绝空 taskId 中间态
    // 被自动保存落库（刷新后监控扫描按 taskId 过滤会跳过该节点，遮罩永久卡死）。
    // 提交期间按钮取消态由 submitting 驱动；owner 失效时 submitWithOwner 会
    // 主动取消已创建的后端任务，不产生孤儿任务。
    const runId = beginRun();
    setSubmitting(true);
    const isTextToVideo = refMode === "text";

    // preset 令牌在提交前展开为模板全文（任务记录保存可读全文；模板热更新每次生效）
    try {
      const submittedPrompt = await expandPresetTokens(finalPrompt);
      if (!isCurrent(runId)) return;
      const outcome = await submitWithOwner({
        runId,
        nodeId,
        request: () => generationApi.submitGenerationTask({
          type: "video",
          prompt: submittedPrompt.trim(),
          model: entry.name,
          providerId: entry.providerId,
          resolution: hasField(fields, "resolution") ? resolution : undefined,
          ratio: hasField(fields, "ratio") ? ratio : undefined,
          seconds: hasField(fields, "seconds") ? seconds : undefined,
          generateAudio: hasField(fields, "generateAudio") ? generateAudio : undefined,
          n: hasField(fields, "n") ? n : undefined,
          refImages: !isTextToVideo && refOrder.length > 0 ? refOrder : undefined,
          refAudios: !isTextToVideo && audioOrder.length > 0 ? audioOrder : undefined,
          refVideos: !isTextToVideo && refVideoOrder.length > 0 ? refVideoOrder : undefined,
          refMode: refMode || undefined,
          nodeId,
        }),
      });

      if (!isCurrent(runId)) return;

      if (outcome.status === "blocked") {
        reportBlocked(outcome.reason, nodeId);
        return;
      }
      if (outcome.status === "failed") {
        notification.error({
          title: i18n.t("generation.failed"),
          description: outcome.error,
          placement: "bottomRight",
          duration: 15,
          key: `generation-failed-${nodeId}`,
        });
      }
      // stale：owner 已失效，任务已被静默取消，不提示不写状态
    } catch (error: unknown) {
      if (!isCurrent(runId)) return;
      notification.error({
        title: i18n.t("generation.failed"),
        description: error instanceof Error ? error.message : "",
        placement: "bottomRight",
        duration: 15,
        key: `generation-failed-${nodeId}`,
      });
    } finally {
      // 仅当自己仍是最新一轮时收尾复位取消态
      if (isCurrent(runId)) {
        setSubmitting(false);
      }
    }
  };

  const handleCancel = () => {
    // 取消分两种：生成中（binding 处于进行中态）才取消后端任务并回滚本轮快照；
    // 提交在途（本轮 binding 尚未写入，节点上至多是上一轮已结束任务的遗留绑定）
    // 只需失效提交流程——无状态可清，误清会删掉上一轮 succeeded 绑定、误弹
    // 上一轮的快照丢一步撤销历史。孤儿任务由 submitWithOwner 检测 owner 失效后
    // 主动取消
    invalidate();
    if (isGenerating) {
      const node = useCanvasStore.getState().nodes.find((n) => n.id === nodeId);
      const tid = (node?.data as MediaGenFields)?.taskBinding?.taskId;
      if (tid) {
        generationApi.cancelGenerationTask(tid).catch(() => {});
        popPreGenSnapshot(tid);
      }
      useCanvasStore.getState().updateNodeData(nodeId, {
        taskBinding: undefined,
      }, undefined, { skipHistory: true });
      markDirtyImmediate();
    }
    setSubmitting(false);
  };

  return (
    <>
      <WheelGuard asChild>
        <Card className="ui-select-none nodrag nopan w-[640px] gap-2 px-4 py-3">
        {/* 参考区常驻显示：文生视频（无参考）时也要能看到素材并上传，否则没有入口加参考。
            文本参考不可拖动，按连线顺序排在首位。
            参考区与操作区随面板显隐：隐藏时整组卸载（Radix 浮层随之关闭、参考卡片
            停止媒体订阅）；编辑器实例与内容常驻，重新可见时只挂这层 chrome */}
        <GenerationRefChrome active={active} groups={refGroups} onUpload={handleRefUpload} />
        <MentionPrompt
          nodeId={nodeId}
          active={active}
          references={references}
          value={prompt}
          onChange={setPrompt}
          placeholder={t("generation.promptPlaceholderVideo")}
        />
        {active && (
        <div className="flex items-center gap-2">
          <ModelSelector
            models={allModels}
            value={modelKey}
            onValueChange={selectModel}
            placeholder={t("modelConfig.selectModel")}
          />
          <Separator orientation="vertical" className="h-7 self-center" />
          {refModeOptions.length > 0 && (
            <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="ghost" className="w-[120px] justify-between gap-1.5">
                  <span className="flex min-w-0 items-center gap-1.5 truncate">
                    {refMode === "full" && <VideoRefIcon className="size-3.5 shrink-0" />}
                    {refMode === "first-last" && <VideoFrameIcon className="size-3.5 shrink-0" />}
                    {refMode === "image" && <VideoCameraIcon className="size-3.5 shrink-0" />}
                    {refMode === "text" && <TextToVideoIcon className="size-3.5 shrink-0" />}
                    {t(`video.refMode.${refMode}`)}
                  </span>
                  <DownOutlined className="size-3 shrink-0 text-muted-foreground" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent side="bottom" align="start">
                <DropdownMenuLabel>{t("video.refModeTitle")}</DropdownMenuLabel>
                {refModeOptions.map((m: string) => {
                  const allowed = allowedRefModes.includes(m);
                  const modeIcon =
                    m === "full" ? <VideoRefIcon className="size-3.5 shrink-0" />
                    : m === "first-last" ? <VideoFrameIcon className="size-3.5 shrink-0" />
                    : m === "image" ? <VideoCameraIcon className="size-3.5 shrink-0" />
                    : m === "text" ? <TextToVideoIcon className="size-3.5 shrink-0" />
                    : undefined;
                  const disabledReason = !allowed ? refModeDisabledReason(m) : undefined;
                  const item = (
                    <DropdownMenuItem
                      aria-disabled={!allowed || undefined}
                      className={`${m === refMode ? "bg-accent text-accent-foreground" : ""} ${!allowed ? "cursor-not-allowed opacity-50" : ""}`}
                      onSelect={(event) => {
                        if (!allowed) {
                          event.preventDefault();
                          return;
                        }
                        setRefMode(m);
                      }}
                    >
                      {modeIcon}
                      {t(`video.refMode.${m}`)}
                    </DropdownMenuItem>
                  );
                  return disabledReason ? (
                    <Tooltip key={m}>
                      <TooltipTrigger asChild>{item}</TooltipTrigger>
                      <TooltipContent side="right">{disabledReason}</TooltipContent>
                    </Tooltip>
                  ) : (
                    <Fragment key={m}>{item}</Fragment>
                  );
                })}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {refModeOptions.length > 0 && (
            <Separator orientation="vertical" className="h-7 self-center" />
          )}
          <Popover>
            <PopoverTrigger asChild>
              <Button size="sm" variant="ghost" className="shrink-0 gap-1">
                <ParamsIcon className="size-4 shrink-0" />
                <ParamSummary fields={fieldViews} values={fieldValues} />
              </Button>
            </PopoverTrigger>
            <PopoverContent side="bottom" align="start" className="w-[360px] max-w-[calc(100vw-2rem)] p-3">
              <ModelParamFields hasModel={Boolean(modelKey)} fields={modelParams ? fieldViews : null} values={fieldValues} onChange={setField} />
            </PopoverContent>
          </Popover>
          <PanelPresetMenu
            catalog={promptTemplateCatalog}
            open={presetMenuOpen}
            onOpenChange={setPresetMenuOpen}
            onSelect={handleApplyPreset}
          />
          <div className="flex-1" />
          <IconActionButton
            cancel={isGenerating || submitting}
            disabled={!isGenerating && !submitting && (Boolean(timelineBlocked) || !prompt.trim() || !modelKey)}
            title={timelineBlocked ?? undefined}
            onClick={isGenerating || submitting ? handleCancel : handleGenerate}
          />
        </div>
        )}
        </Card>
      </WheelGuard>
    </>
  );
});

export default VideoGenerationPanel;
