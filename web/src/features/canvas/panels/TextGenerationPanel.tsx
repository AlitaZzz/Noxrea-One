/**
 * 文本生成面板，挂在文本节点下方。
 * 参考区接入上游文本（拼进 prompt）与图片（任务级多模态参考），按类型分组展示；
 * 负责提示词输入、模型选项选择与目录 schema 参数配置，以流式方式接收生成结果并写回节点内容。
 */

"use client";

import { memo, useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";

import { ModelSelector } from "@/components/model/ModelSelector";
import { Card } from "@/components/ui/card";
import IconActionButton from "@/components/ui/IconActionButton";
import { Separator } from "@/components/ui/separator";
import WheelGuard from "@/components/ui/WheelGuard";
import { generationApi } from "@/features/canvas/api/generation-api";
import { useNodeGenerating } from "@/features/canvas/hooks/use-node-generating";
import { useNodeUpstreamRefs } from "@/features/canvas/hooks/use-node-upstream-refs";
import type { TextGenSettings } from "@/features/canvas/types";
import { useRefUpload } from "@/features/canvas/upload";

import { useGenSettings, writeGenSettings } from "../shared/gen-settings";
import GenerationParamsPopover from "../shared/GenerationParamsPopover";
import GenerationRefChrome from "../shared/GenerationRefChrome";
import { buildGenerationRefGroups } from "../shared/GenerationRefGroups";
import { recordLastModel } from "../shared/last-model";
import MentionPrompt from "../shared/MentionPrompt";
import { EMPTY_ORDER, mergeOrder, swapOrderItems, writeOrderPref } from "../shared/ref-order";
import type { ReferenceItem } from "../shared/reference";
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

const TextGenerationPanel = memo(function TextGenerationPanel({ nodeId, active }: Props) {
  const { t } = useTranslation();

  // ── 受控模式：genSettings 是唯一数据源 ──
  // useGenSettings 反应式读取，外部写入（画布 Agent update_node 等）即时可见；
  // 提示词输入走 2s 防抖，失焦/关闭/提交触发 100ms 立即保存；离散设置立即写回
  // （均 skipHistory，保存由 SaveManager 合并）。
  const genSettings = useGenSettings(nodeId, active) as Partial<TextGenSettings> | undefined;
  const prompt = genSettings?.prompt ?? "";
  const { modelKey, selected, groups, fields, defaults } =
    useGenerationCatalog("text", genSettings?.modelKey);
  const { fieldViews, fieldValues, setField, submitParams } = useGenerationFieldState(
    nodeId,
    fields,
    genSettings as Record<string, unknown> | undefined,
    defaults,
  );
  const { setPrompt, flushPromptSave } = useGenPromptSave(nodeId, active);

  // 悬空选项 id 纠偏统一在数据层完成（writeGenSettings 写入口 + 画布级归一化），
  // 挂载面板不再写回节点数据；展示层仍由 resolveModelKey 回退。

  // 上游引用（图片 / 文本）：文本节点参考区按规则 13 只接受图片与文本；
  // 按内容订阅，位置变化（拖动提交、整理动画）不重渲染。
  const { images: refImages, texts: upstreamTexts } = useNodeUpstreamRefs(nodeId, active);

  // Button disabled state derived from persistent node.data.task_status
  const isGenerating = useNodeGenerating(nodeId, active);

  // ── 生成提交：ownership fencing 收口在 useGenerationSubmit（GEN-01）──
  // owner = 画布项目 + 目标节点 + 提交世代；owner 失效（取消 / 新一轮 / 卸载 /
  // 切项目 / 节点已删）时迟到的 taskId 会被静默取消，绝不写绑定
  const { beginRun, isCurrent, invalidate, timelineBlocked, submitWithOwner, reportBlocked, notifyFailed } =
    useGenerationSubmit({ requiresTimelineSync: true });
  const { submitting, setSubmitting, isRefDragging, setIsRefDragging } =
    useGenerationPanelState(nodeId, active, invalidate);

  // 参考显示顺序：排序偏好（genSettings，唯一写者 = 拖拽排序事件）+ 连线实时列表，纯派生合并。
  // 文本参考不可拖动，图片参考同类内拖放排序。
  const orderPref = genSettings?.refOrder ?? EMPTY_ORDER;
  const refOrder = useMemo(() => mergeOrder(orderPref, refImages), [orderPref, refImages]);

  // 最终 prompt = 上游文本内容（按连线顺序）+ 面板输入
  const finalPrompt = useMemo(() => {
    return [...upstreamTexts.map((t) => t.content), prompt.trim()].filter(Boolean).join("\n");
  }, [upstreamTexts, prompt]);

  // 同类内拖放交换（图↔图）：事件驱动写入排序偏好并即时持久化
  const handleImageReorder = useCallback((dragged: string, target: string) => {
    const next = swapOrderItems(refOrder, dragged, target);
    if (next) writeOrderPref(nodeId, { refOrder: next });
  }, [refOrder, nodeId]);

  // 构建 @ 提及的参考列表：图片编号按 refOrder
  const references = useMemo<ReferenceItem[]>(() => {
    return refOrder.map((src, i) => ({
      src,
      index: i,
      kind: "image",
    }));
  }, [refOrder]);

  // 参考区分组（文本 → 图片）：只收集非空组，渲染时组间插竖线分隔。
  const refGroups = buildGenerationRefGroups({
    nodeId,
    texts: upstreamTexts,
    isRefDragging,
    onRefDragStateChange: setIsRefDragging,
    image: { order: refOrder, onReorder: handleImageReorder },
  });

  /** 参考区添加：上传图片 -> 新建图片参考节点并自动连到当前生成节点 */
  const handleRefUpload = useRefUpload(nodeId);

  const handleGenerate = async () => {
    if ((!prompt.trim() && upstreamTexts.length === 0) || !modelKey || !selected || isGenerating || submitting) return;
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
        type: "llm",
        model: selected.modelCode,
        optionId: selected.optionId,
        prompt: submittedPrompt.trim(),
        params: submitParamsSnapshot,
        refImages: refOrder.length > 0 ? refOrder : undefined,
        nodeId,
      }),
    });
  };

  const handleCancel = () => cancelGeneration({ nodeId, isGenerating, invalidate, setSubmitting });

  return (
    <>
      <WheelGuard asChild>
        <Card className={`${GENERATION_PANEL_SURFACE_CLASS} w-[580px]`}>
        {/* 参考区与操作区随面板显隐：隐藏时整组卸载（Radix 浮层随之关闭、
            参考卡片停止媒体订阅）；编辑器实例与内容常驻，重新可见时只挂这层 chrome */}
        <GenerationRefChrome active={active} groups={refGroups} onUpload={handleRefUpload} />
        <MentionPrompt
          nodeId={nodeId}
          active={active}
          references={references}
          value={prompt}
          onChange={setPrompt}
          onBlur={flushPromptSave}
          placeholder={t("generation.promptPlaceholderText")}
        />
        {active && (
        <GenerationPanelActionBar nodeId={nodeId}>
          <ModelSelector
            groups={groups}
            value={modelKey}
            onValueChange={(value) => {
              writeGenSettings(nodeId, { modelKey: value });
              recordLastModel("text", value);
            }}
            placeholder={t("modelConfig.selectModel")}
          />
          <Separator orientation="vertical" className="h-7 self-center" />
          <GenerationParamsPopover
            hasModel={Boolean(selected)}
            fields={fieldViews}
            summaryFields={fieldViews}
            values={fieldValues}
            onChange={setField}
          />
          <div className="flex-1" />
          <IconActionButton
            cancel={isGenerating || submitting}
            disabled={!isGenerating && !submitting && (Boolean(timelineBlocked) || (!prompt.trim() && upstreamTexts.length === 0) || !modelKey || !selected)}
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

export default TextGenerationPanel;
