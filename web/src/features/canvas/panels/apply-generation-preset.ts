/**
 * 生成面板预设点击的统一处理（图片 / 视频面板共用）：
 * 空节点改写本节点提示词；有素材节点派生子节点承载（源素材只读），选中态跟随派生节点。
 */
import { useCanvasStore } from "@/features/canvas/stores/canvas-store";

import { localizeText, presetTokenOf, type PromptPreset, replacePresetToken } from "../shared/prompt-presets";
import { applySelection } from "../shared/selection";
import { spawnPromptDerivedNode } from "../upload/derived-node";

interface ApplyGenerationPresetOptions {
  nodeId: string;
  presetId: string;
  /** 面板当前提示词（空节点直接在其后追加预设令牌） */
  prompt: string;
  presets: readonly PromptPreset[];
  /** 当前界面语言，用于派生节点标题的预设名本地化 */
  language: string;
  setPrompt: (value: string) => void;
  /** 派生节点工厂（图片 / 视频面板各自对应节点类型） */
  createNode: Parameters<typeof spawnPromptDerivedNode>[2];
}

export function applyGenerationPreset({
  nodeId,
  presetId,
  prompt,
  presets,
  language,
  setPrompt,
  createNode,
}: ApplyGenerationPresetOptions): void {
  const store = useCanvasStore.getState();
  const node = store.nodes.find((n) => n.id === nodeId);
  if (!node) return;

  if ((node.data as { src?: string }).src) {
    const preset = presets.find((p) => p.id === presetId);
    const created = spawnPromptDerivedNode(nodeId, presetTokenOf(presetId), createNode, store, {
      label: preset ? localizeText(preset.label, language) : presetId,
    });
    if (!created) return;
    // 派生节点写入由 commitDerivedNodes 的 addNodes/addEdges 发出 immediate；
    // 单选切到派生节点：派生节点不挂生成面板（genTarget 只认非 upload/derived），
    // 面板随目标失效隐藏，编辑器内容仍留在源节点上
    applySelection(store.getNodes(), (n) => n.id === created.id, store.setNodes);
  } else {
    setPrompt(replacePresetToken(prompt, presetId));
  }
}
