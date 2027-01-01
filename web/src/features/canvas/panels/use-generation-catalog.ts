/**
 * 生成面板的目录解析与字段状态（图片 / 视频 / 文本面板共用）。
 *
 * - 模型目录来自全局唯一的 useModelCatalogStore（GET /api/models）；
 * - 当前选项只读节点持久化的 optionId（创建 / 归一化边界已写入具体模型，不做展示层回退）；
 * - 参数展示与提交统一走共享 param-fields（ParamField.key 语义）。
 */

"use client";

import { parameterFieldsOf, type ParamField } from "@leosa/shared/channels";
import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";

import {
  buildParamSubmission,
  fieldDefaults,
  normalizeParamFieldValue,
  toParamFieldViews,
} from "@/components/model/param-fields";
import { useModelCatalogStore } from "@/lib/model-catalog-store";
import type { ChannelCapability } from "@/lib/types/models";

import { writeGenSettings } from "../shared/gen-settings";
import { modelsForCapability, toModelSelectorGroups } from "../shared/model-catalog";

export function useGenerationCatalog(
  capability: ChannelCapability,
  persistedModelKey: string | undefined,
) {
  const { t } = useTranslation();
  const catalog = useModelCatalogStore((s) => s.models);
  const allModels = useMemo(() => modelsForCapability(catalog, capability), [catalog, capability]);
  const modelKey = persistedModelKey && allModels.some((m) => m.value === persistedModelKey)
    ? persistedModelKey
    : "";
  const selected = useMemo(() => allModels.find((m) => m.value === modelKey), [allModels, modelKey]);
  const groups = useMemo(
    () =>
      toModelSelectorGroups(allModels, {
        image: String(t("model.inputCapability.image")),
        video: String(t("model.inputCapability.video")),
        audio: String(t("model.inputCapability.audio")),
      }),
    [allModels, t],
  );
  const fields = useMemo<ParamField[]>(
    () => (selected ? parameterFieldsOf(selected.schema) : []),
    [selected],
  );
  const defaults = useMemo(() => fieldDefaults(fields), [fields]);
  return { allModels, modelKey, selected, groups, fields, defaults };
}

export function useGenerationFieldState(
  nodeId: string,
  fields: readonly ParamField[],
  persisted: Record<string, unknown> | undefined,
  defaults: Record<string, unknown>,
) {
  const { t, i18n } = useTranslation();
  const fieldViews = useMemo(
    () => toParamFieldViews(fields, t, i18n.language),
    [fields, t, i18n.language],
  );
  const fieldValues = useMemo(() => {
    const values: Record<string, unknown> = {};
    for (const field of fields) {
      const raw = persisted?.[field.key] ?? defaults[field.key];
      const value = raw === undefined ? undefined : normalizeParamFieldValue(field, raw);
      if (value !== undefined) values[field.key] = value;
    }
    return values;
  }, [fields, persisted, defaults]);
  const setField = useCallback((key: string, value: unknown) => {
    // 比例变更时的空节点占位框跟随由 writeGenSettings 归一化结果统一触发
    writeGenSettings(nodeId, { [key]: value });
  }, [nodeId]);
  const submitParams = useCallback(
    () => buildParamSubmission(fields, fieldValues),
    [fields, fieldValues],
  );
  return { fieldViews, fieldValues, setField, submitParams };
}
