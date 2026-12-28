"use client";

import { useCallback, useEffect, useRef } from "react";

import { markDirtyImmediate } from "@/features/canvas/stores/canvas-store";

import { writeGenSettings } from "../shared/gen-settings";
import type { PromptChangeSource } from "../shared/prompt-editor";

/**
 * 生成面板提示词输入的统一保存策略（与画布文本节点一致）：
 * - 连续输入经 writeGenSettings(debounced) 走 2s 防抖；
 * - 失焦（onBlur）、面板关闭（active=false）或提交生成前调用 flushPromptSave，
 *   若本次编辑会话确有输入则触发 immediate（100ms）保存；
 * - 程序化同步（引用移除/序号变化，source="sync"）属于离散变更，直接立即保存；
 * - 保留 genSettings 的 skipHistory：提示词编辑不进入画布撤销栈。
 */
export function useGenPromptSave(nodeId: string, active: boolean) {
  const editedRef = useRef(false);

  const setPrompt = useCallback(
    (value: string, source: PromptChangeSource = "input") => {
      if (source === "sync") {
        editedRef.current = false;
        writeGenSettings(nodeId, { prompt: value }, { saveIntent: "immediate" });
        return;
      }
      editedRef.current = true;
      writeGenSettings(nodeId, { prompt: value }, { saveIntent: "debounced" });
    },
    [nodeId],
  );

  const flushPromptSave = useCallback(() => {
    if (!editedRef.current) return;
    editedRef.current = false;
    markDirtyImmediate();
  }, []);

  // 面板隐藏（取消选中 / 切换面板类型 / 换节点）等同失焦：把未保存的连续输入转入立即保存
  useEffect(() => {
    if (active) return;
    flushPromptSave();
  }, [active, flushPromptSave]);

  return { setPrompt, flushPromptSave };
}
