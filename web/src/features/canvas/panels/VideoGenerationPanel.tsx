/**
 * 视频生成面板，挂在视频节点下方。
 * 负责提示词输入（支持 @ 引用与首尾帧图片）、模型与分辨率 / 比例 / 时长 / 音频等参数配置，
 * 提交异步生成任务并把参数持久化到节点数据。
 */

"use client";

import { Fragment, memo, useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";

import { ModelSelector } from "@/components/model/ModelSelector";
import { fieldDefaults, hasField, toParamFieldViews } from "@/components/model/param-fields";
import {
  DownOutlined,
  TextToVideoIcon,
  VideoCameraIcon,
  VideoFrameIcon,
  VideoRefIcon,
} from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import IconActionButton from "@/components/ui/IconActionButton";
import { Separator } from "@/components/ui/separator";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import WheelGuard from "@/components/ui/WheelGuard";
import { generationApi } from "@/features/canvas/api/generation-api";
import { useVideoGenPanel } from "@/features/canvas/hooks/use-video-gen-panel";
import { createVideoNode } from "@/features/canvas/node-defaults";
import type { VideoGenSettings } from "@/features/canvas/types";
import { useRefUpload } from "@/features/canvas/upload";
import { useModelStore } from "@/lib/model-store";

import { useGenSettings, writeGenSettings } from "../shared/gen-settings";
import GenerationParamsPopover from "../shared/GenerationParamsPopover";
import GenerationRefChrome from "../shared/GenerationRefChrome";
import { buildGenerationRefGroups } from "../shared/GenerationRefGroups";
import { recordLastModel, resolveModelKey } from "../shared/last-model";
import MentionPrompt from "../shared/MentionPrompt";
import { modelsForCapability } from "../shared/model-catalog";
import PanelPresetMenu from "../shared/PanelPresetMenu";
import { hasPromptMenuEntries, usePromptTemplateCatalog } from "../shared/prompt-presets";
import { applyRatioToNode } from "../shared/ratio-size";
import { deriveAllowedRefModes, resolveRefMode } from "../shared/ref-modes";
import { swapOrderItems, writeOrderPref } from "../shared/ref-order";
import { applyGenerationPreset } from "./apply-generation-preset";
import { cancelGeneration } from "./generation-cancel";
import { runGeneration } from "./run-generation";
import { useGenerationPanelState } from "./use-generation-panel-state";
import { useGenerationSubmit } from "./use-generation-submit";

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
  const { beginRun, isCurrent, invalidate, timelineBlocked, submitWithOwner, reportBlocked, notifyFailed } =
    useGenerationSubmit({ requiresTimelineSync: true });
  const { submitting, setSubmitting, isRefDragging, setIsRefDragging, menuOpen, setMenuOpen, presetMenuOpen, setPresetMenuOpen } =
    useGenerationPanelState(nodeId, active, invalidate);
  // 该入口无预设（或目录刷新后变空）时复位打开态，避免残留无触发器浮层
  if (!hasPromptMenuEntries(promptTemplateCatalog) && presetMenuOpen) setPresetMenuOpen(false);

  // 参考区分组（文本 → 音频 → 图片 → 视频）：只收集非空组，渲染时组间插竖线分隔。
  // 组内顺序即该类参考的排序偏好，排序只在同类型内生效（跨类型拖放由卡片拒绝）。
  const refGroups = buildGenerationRefGroups({
    nodeId,
    texts: upstreamTexts,
    isRefDragging,
    onRefDragStateChange: setIsRefDragging,
    audio: { order: audioOrder, items: upstreamAudio, onReorder: handleAudioReorder },
    image: { order: refOrder, onReorder: handleImageReorder },
    video: { order: refVideoOrder, onReorder: handleVideoReorder },
  });

  /**
   * 参考区添加：上传图片 -> 新建参考节点并自动连到当前生成节点。
   * 参考连上后 allowedRefModes 会包含 full，生效的参考方式由派生规则自动切出「文生视频」。
   */
  const handleRefUpload = useRefUpload(nodeId);

  // ── 预设：空节点改写本节点提示词；有视频节点派生子节点承载（源视频只读），选中态跟随 ──
  const handleApplyPreset = useCallback((presetId: string) => {
    applyGenerationPreset({
      nodeId,
      presetId,
      prompt,
      presets,
      language: i18n.language,
      setPrompt,
      createNode: createVideoNode,
    });
  }, [nodeId, prompt, setPrompt, i18n.language, presets]);

  const hasPromptInput = Boolean(prompt.trim()) || upstreamTexts.length > 0;

  const handleGenerate = async () => {
    if (!hasPromptInput || !modelKey || isGenerating || submitting) return;
    const entry = allModels.find((m) => m.value === modelKey);
    if (!entry) return;
    const provider = providers.find((c) => c.id === entry.providerId);
    if (!provider) return;
    const isTextToVideo = refMode === "text";
    await runGeneration({
      nodeId,
      prompt: finalPrompt,
      setSubmitting,
      beginRun,
      isCurrent,
      submitWithOwner,
      reportBlocked,
      notifyFailed,
      buildRequest: (submittedPrompt) => generationApi.submitGenerationTask({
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
  };

  const handleCancel = () => cancelGeneration({ nodeId, isGenerating, invalidate, setSubmitting });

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
          <GenerationParamsPopover
            hasModel={Boolean(modelKey)}
            fields={modelParams ? fieldViews : null}
            summaryFields={fieldViews}
            values={fieldValues}
            onChange={setField}
          />
          <PanelPresetMenu
            catalog={promptTemplateCatalog}
            open={presetMenuOpen}
            onOpenChange={setPresetMenuOpen}
            onSelect={handleApplyPreset}
          />
          <div className="flex-1" />
          <IconActionButton
            cancel={isGenerating || submitting}
            disabled={!isGenerating && !submitting && (Boolean(timelineBlocked) || !hasPromptInput || !modelKey)}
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
