/**
 * 视频生成面板，挂在视频节点下方。
 * 负责提示词输入（支持 @ 引用与首尾帧图片）、模型选项选择、视频模式与目录 schema 参数配置，
 * 提交异步生成任务并把参数持久化到节点数据。
 */

"use client";

import {
  liveVideoModeKeys,
  resolveDisplayVideoMode,
  videoMaterialCounts,
  videoModeLabel,
  videoModeMaxImages,
  videoModeSelectableForMaterials,
  videoModeUsesSource,
} from "@leosa/shared/channels";
import { Fragment, memo, useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";

import { ModelSelector } from "@/components/model/ModelSelector";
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

import { useGenSettings, writeGenSettings } from "../shared/gen-settings";
import GenerationParamsPopover from "../shared/GenerationParamsPopover";
import GenerationRefChrome from "../shared/GenerationRefChrome";
import { buildGenerationRefGroups } from "../shared/GenerationRefGroups";
import { recordLastModel } from "../shared/last-model";
import MentionPrompt from "../shared/MentionPrompt";
import PanelPresetMenu from "../shared/PanelPresetMenu";
import { hasPromptMenuEntries, usePromptTemplateCatalog } from "../shared/prompt-presets";
import { swapOrderItems, writeOrderPref } from "../shared/ref-order";
import { applyGenerationPreset } from "./apply-generation-preset";
import { cancelGeneration } from "./generation-cancel";
import { GENERATION_PANEL_SURFACE_CLASS } from "./generation-panel-surface";
import GenerationPanelActionBar from "./GenerationPanelActionBar";
import { runGeneration } from "./run-generation";
import { useGenPromptSave } from "./use-gen-prompt-save";
import { useGenerationCatalog, useGenerationFieldState } from "./use-generation-catalog";
import { useGenerationPanelState } from "./use-generation-panel-state";
import { useGenerationSubmit } from "./use-generation-submit";

interface Props {
  nodeId: string;
  /** 面板当前是否可见：隐藏时停止订阅、复位本地交互态，仅保留编辑器实例与内容 */
  active: boolean;
}

function videoModeIcon(mode: string) {
  if (mode === "text_to_video") return <TextToVideoIcon className="size-3.5 shrink-0" />;
  if (mode === "image_to_video") return <VideoCameraIcon className="size-3.5 shrink-0" />;
  if (mode === "first_last_frame") return <VideoFrameIcon className="size-3.5 shrink-0" />;
  if (mode === "omni_reference") return <VideoRefIcon className="size-3.5 shrink-0" />;
  return undefined;
}

const VideoGenerationPanel = memo(function VideoGenerationPanel({ nodeId, active }: Props) {
  const { t, i18n } = useTranslation();

  // ── 受控模式：genSettings 是唯一数据源 ──
  // useGenSettings 反应式读取，外部写入（画布 Agent update_node 等）即时可见；
  // 提示词输入走 2s 防抖，失焦/关闭/提交触发 100ms 立即保存；离散设置立即写回
  // （均 skipHistory：连续编辑不压 undo 栈，保存由 SaveManager 合并）。
  // 未持久化的字段回退到当前选项的目录默认值。
  const genSettings = useGenSettings(nodeId, active) as Partial<VideoGenSettings> | undefined;
  const prompt = genSettings?.prompt ?? "";
  const { modelKey, selected, groups, fields, defaults } =
    useGenerationCatalog("video", genSettings?.modelKey);
  const { fieldViews, fieldValues, setField, submitParams } = useGenerationFieldState(
    nodeId,
    fields,
    genSettings as Record<string, unknown> | undefined,
    defaults,
  );

  // write-through setters：编辑立即落 store
  const { setPrompt, flushPromptSave } = useGenPromptSave(nodeId, active);

  // 预设目录来自后端（与视频节点创作菜单同一份数据源），按 video-preset-menu 投放入口投影
  const { data: promptTemplateCatalog } = usePromptTemplateCatalog("video-preset-menu");
  const presets = useMemo(() => promptTemplateCatalog?.entries ?? [], [promptTemplateCatalog]);

  // 模型切换 / 字段越界的纠偏与空节点占位比例统一在数据层完成
  // （writeGenSettings 写入口 + 画布级归一化），挂载面板不再写回节点数据。

  const selectModel = (value: string) => {
    writeGenSettings(nodeId, { modelKey: value });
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

  // 视频模式：仅展示目录选项 videoModes（已按用户可用线路求交集）中的 live 模式；
  // 生效值按「期望值可用则保留 → 交集 default → 当前素材可用模式 → 文生视频」解析。
  // genSettings.videoMode 是持久化偏好，展示与提交统一使用解析后的生效值。
  const videoModes = selected?.videoModes ?? null;
  const liveModes = useMemo(() => liveVideoModeKeys(videoModes), [videoModes]);
  const materialCounts = useMemo(
    () => videoMaterialCounts({
      refImages: refOrder,
      refVideos: refVideoOrder,
      refAudios: audioOrder,
    }),
    [refOrder, refVideoOrder, audioOrder],
  );
  const videoMode = resolveDisplayVideoMode(videoModes, genSettings?.videoMode, materialCounts);
  const noAvailableVideoMode = Boolean(selected) && videoMode === null;

  /** 模式不可用时的禁用原因（挂菜单项 Tooltip）：按模式要求与当前素材给静态文案 */
  const videoModeDisabledReason = (mode: string): string | undefined => {
    if (mode === "text_to_video") return t("video.videoModeDisabled.text_to_video");
    if (mode === "image_to_video" || mode === "first_last_frame") {
      if (materialCounts.videos > 0 || materialCounts.audios > 0) {
        return t("video.videoModeDisabled.materialsOnlyOmni");
      }
      return t(`video.videoModeDisabled.${mode}`);
    }
    if (mode === "omni_reference") {
      const total = materialCounts.images + materialCounts.videos + materialCounts.audios;
      if (total === 0) return t("video.videoModeDisabled.omni_reference");
      const max = videoModeMaxImages(videoModes, mode);
      if (materialCounts.images > max) {
        return t("video.videoModeDisabled.omniTooManyImages", { max });
      }
      return undefined;
    }
    return undefined;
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
   * 参考连上后 videoMode 生效值按素材可用性自动切换。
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
    flushPromptSave();
  }, [nodeId, prompt, setPrompt, flushPromptSave, i18n.language, presets]);

  const hasPromptInput = Boolean(prompt.trim()) || upstreamTexts.length > 0;
  const canGenerate = hasPromptInput && Boolean(modelKey) && Boolean(selected) && videoMode !== null;

  const handleGenerate = async () => {
    if (!canGenerate || !selected || !videoMode || isGenerating || submitting) return;
    flushPromptSave();
    const submitParamsSnapshot = submitParams();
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
        model: selected.modelCode,
        optionId: selected.optionId,
        prompt: submittedPrompt.trim(),
        params: submitParamsSnapshot,
        videoMode,
        refImages: videoModeUsesSource(videoMode, "refImages") && refOrder.length > 0 ? refOrder : undefined,
        refAudios: videoModeUsesSource(videoMode, "refAudios") && audioOrder.length > 0 ? audioOrder : undefined,
        refVideos: videoModeUsesSource(videoMode, "refVideos") && refVideoOrder.length > 0 ? refVideoOrder : undefined,
        nodeId,
      }),
    });
  };

  const handleCancel = () => cancelGeneration({ nodeId, isGenerating, invalidate, setSubmitting });

  return (
    <>
      <WheelGuard asChild>
        <Card className={`${GENERATION_PANEL_SURFACE_CLASS} w-[640px]`}>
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
          onBlur={flushPromptSave}
          placeholder={t("generation.promptPlaceholderVideo")}
        />
        {active && (
        <GenerationPanelActionBar nodeId={nodeId}>
          <ModelSelector
            groups={groups}
            value={modelKey}
            onValueChange={selectModel}
            placeholder={t("modelConfig.selectModel")}
          />
          <Separator orientation="vertical" className="h-7 self-center" />
          {noAvailableVideoMode ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <span
                  className="max-w-[220px] cursor-not-allowed text-xs text-muted-foreground"
                  aria-disabled
                >
                  {t("video.noAvailableMode")}
                </span>
              </TooltipTrigger>
              <TooltipContent side="bottom">{t("video.noAvailableMode")}</TooltipContent>
            </Tooltip>
          ) : liveModes.length > 0 && videoMode !== null && (
            <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="ghost" className="w-[120px] justify-between gap-1.5">
                  <span className="flex min-w-0 items-center gap-1.5 truncate">
                    {videoModeIcon(videoMode)}
                    <span className="truncate">
                      {t(`video.videoMode.${videoMode}`, { defaultValue: videoModeLabel(videoMode) })}
                    </span>
                  </span>
                  <DownOutlined className="size-3 shrink-0 text-muted-foreground" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent side="bottom" align="start">
                <DropdownMenuLabel>{t("video.videoModeTitle")}</DropdownMenuLabel>
                {liveModes.map((m) => {
                  const allowed = videoModeSelectableForMaterials(m, videoModes, materialCounts);
                  const disabledReason = !allowed ? videoModeDisabledReason(m) : undefined;
                  const item = (
                    <DropdownMenuItem
                      aria-disabled={!allowed || undefined}
                      className={`${m === videoMode ? "bg-accent text-accent-foreground" : ""} ${!allowed ? "cursor-not-allowed opacity-50" : ""}`}
                      onSelect={(event) => {
                        if (!allowed) {
                          event.preventDefault();
                          return;
                        }
                        writeGenSettings(nodeId, { videoMode: m });
                      }}
                    >
                      {videoModeIcon(m)}
                      <span className="truncate">
                        {t(`video.videoMode.${m}`, { defaultValue: videoModeLabel(m) })}
                      </span>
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
          {liveModes.length > 0 && (
            <Separator orientation="vertical" className="h-7 self-center" />
          )}
          <GenerationParamsPopover
            hasModel={Boolean(selected)}
            fields={fieldViews}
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
            disabled={!isGenerating && !submitting && (Boolean(timelineBlocked) || !canGenerate)}
            title={timelineBlocked ?? undefined}
            onClick={isGenerating || submitting ? handleCancel : handleGenerate}
          />
        </GenerationPanelActionBar>
        )}
        </Card>
      </WheelGuard>
    </>
  );
});

export default VideoGenerationPanel;
