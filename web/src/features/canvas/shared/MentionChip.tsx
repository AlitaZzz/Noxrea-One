/**
 * @ 引用 chip（Tiptap NodeView）。
 * 渲染为不可拆分的原子节点：素材 chip 展示缩略图 / 波形与「图片N / 音频N / 视频N」标签，
 * 预设 chip 展示预设图标与名称。
 */
"use client";

import { type NodeViewProps, NodeViewWrapper } from "@tiptap/react";
import { createElement } from "react";
import { useTranslation } from "react-i18next";

import { ResolvedImage, ResolvedVideo } from "@/components/media/ResolvedMedia";
import { promptTemplateIconOf, WaveIcon } from "@/components/ui/AppIcon";

import { useGenerationPanelActive } from "./generation-panel-active";
import { findPreset, localizeText, usePromptPresets } from "./prompt-presets";
import { type ReferenceItemAttrs, refLabelKey, refThumbnailUrl } from "./reference";

export default function MentionChip({ node }: NodeViewProps) {
  const { i18n, t } = useTranslation();
  const { data: presets } = usePromptPresets();
  const panelActive = useGenerationPanelActive();
  const item = node.attrs as ReferenceItemAttrs;

  if (item.kind === "preset") {
    const preset = presets ? findPreset(presets, item.presetId || "") : undefined;
    // 目录由画布门页预取，正常路径 presets 必然就绪；查不到 = 预设已被删除
    // （旧画布数据残留令牌）——显示占位文案而非裸 id，提交时 expandPresetTokens 会拒绝。
    // 图标按模板 iconKey 解析（预设缺失或未知 iconKey 兜底 wand）
    return (
      <NodeViewWrapper as="span" className="mention-chip">
        {createElement(promptTemplateIconOf(preset?.iconKey), { className: "mention-preset-icon" })}
        <span>{preset ? localizeText(preset.label, i18n.language) : t("canvas.presetRemoved")}</span>
      </NodeViewWrapper>
    );
  }

  // chip 展示标签走 i18n；提示词存储格式仍由 refLabel 序列化（locale 稳定），两者双轨
  const label = t(refLabelKey(item), { index: item.index + 1 });

  return (
    <NodeViewWrapper as="span" className="mention-chip">
      {item.kind === "audio" ? (
        <span className="mention-wave">
          <WaveIcon style={{ width: 20, height: 20 }} />
        </span>
      ) : !panelActive ? (
        // 面板隐藏：编辑器实例常驻，chip 的缩略图必须停止 URL 解析与 signed
        // 地址的主动刷新，退化为同尺寸占位；重新可见时按缓存地址即时恢复
        <span className="mention-thumb" aria-hidden="true" />
      ) : item.kind === "video" ? (
        <ResolvedVideo
          value={refThumbnailUrl(item.src, item.kind)}
          crossOrigin="anonymous"
          muted
          preload="metadata"
          playsInline
          className="mention-thumb"
          // 地址未就绪 / 失败时保留缩略位，chip 宽度不跳变
          fallback={<span className="mention-thumb" aria-hidden="true" />}
        />
      ) : (
        <ResolvedImage
          value={refThumbnailUrl(item.src, item.kind)}
          alt={label}
          className="mention-thumb"
          fallback={<span className="mention-thumb" aria-hidden="true" />}
        />
      )}
      <span>{label}</span>
    </NodeViewWrapper>
  );
}
