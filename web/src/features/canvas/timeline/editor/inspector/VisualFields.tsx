"use client";

import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";

import { NumberInput } from "@/components/ui/number-input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  isTimelineBlendMode,
  TIMELINE_BLEND_MODES,
  type TimelineBlendMode,
} from "@/features/canvas/timeline/blend-mode";
import type { TimelineClipTransform } from "@/features/canvas/timeline/model";

interface VisualValue {
  transform: TimelineClipTransform;
  opacity: number;
}

export interface VisualFieldsProps {
  transform: TimelineClipTransform;
  opacity: number;
  blendMode: TimelineBlendMode;
  editable: boolean;
  onPreview: (
    transform: TimelineClipTransform,
    opacity: number,
    blendMode: TimelineBlendMode,
  ) => void;
  onCommit: (
    transform: TimelineClipTransform,
    opacity: number,
    blendMode: TimelineBlendMode,
  ) => void;
  onCancel: () => void;
}

interface VisualFieldDescriptor {
  key: string;
  labelKey: string;
  shortLabel: string;
  min: number;
  max: number;
  step: number;
  precision: number;
  /** 拖拽时每像素变化的数值 */
  sensitivity: number;
  defaultValue: number;
  valueOf: (transform: TimelineClipTransform, opacity: number) => number;
  apply: (value: number, transform: TimelineClipTransform, opacity: number) => VisualValue;
  validate?: (value: number | null) => boolean;
}

const roundToTwo = (value: number): number => Math.round(value * 100) / 100;
const displayOpacity = (opacity: number): number => Math.round(opacity * 10_000) / 100;

function withTransformField(
  key: "positionX" | "positionY" | "scaleX" | "scaleY" | "rotate",
  value: number,
  transform: TimelineClipTransform,
  opacity: number,
): VisualValue {
  return { transform: { ...transform, [key]: value }, opacity };
}

const TRANSFORM_FIELDS: readonly VisualFieldDescriptor[] = [
  {
    key: "positionX",
    labelKey: "timeline.inspector.positionX",
    shortLabel: "X",
    min: -100_000,
    max: 100_000,
    step: 0.01,
    precision: 2,
    sensitivity: 1,
    defaultValue: 0,
    valueOf: (transform) => roundToTwo(transform.positionX),
    apply: (value, transform, opacity) => withTransformField("positionX", value, transform, opacity),
  },
  {
    key: "positionY",
    labelKey: "timeline.inspector.positionY",
    shortLabel: "Y",
    min: -100_000,
    max: 100_000,
    step: 0.01,
    precision: 2,
    sensitivity: 1,
    defaultValue: 0,
    valueOf: (transform) => roundToTwo(transform.positionY),
    apply: (value, transform, opacity) => withTransformField("positionY", value, transform, opacity),
  },
  {
    key: "scaleX",
    labelKey: "timeline.inspector.scaleX",
    shortLabel: "SX",
    min: 0.01,
    max: 1000,
    step: 0.01,
    precision: 2,
    sensitivity: 0.01,
    defaultValue: 1,
    valueOf: (transform) => roundToTwo(transform.scaleX),
    apply: (value, transform, opacity) => withTransformField("scaleX", value, transform, opacity),
  },
  {
    key: "scaleY",
    labelKey: "timeline.inspector.scaleY",
    shortLabel: "SY",
    min: 0.01,
    max: 1000,
    step: 0.01,
    precision: 2,
    sensitivity: 0.01,
    defaultValue: 1,
    valueOf: (transform) => roundToTwo(transform.scaleY),
    apply: (value, transform, opacity) => withTransformField("scaleY", value, transform, opacity),
  },
  {
    key: "rotate",
    labelKey: "timeline.inspector.rotation",
    shortLabel: "°",
    min: -180,
    max: 180,
    step: 1,
    precision: 0,
    sensitivity: 0.5,
    defaultValue: 0,
    valueOf: (transform) => Math.round(transform.rotate),
    apply: (value, transform, opacity) => withTransformField("rotate", value, transform, opacity),
    // 文档契约：旋转 > -180 且 <= 180；-180 本身非法。
    validate: (value) => value !== null && value > -180 && value <= 180,
  },
];

const OPACITY_FIELD: VisualFieldDescriptor = {
  key: "opacityPercent",
  labelKey: "timeline.inspector.opacity",
  shortLabel: "%",
  min: 0,
  max: 100,
  step: 1,
  precision: 0,
  sensitivity: 0.5,
  defaultValue: 100,
  valueOf: (_transform, opacity) => displayOpacity(opacity),
  apply: (value, transform) => ({ transform, opacity: value / 100 }),
};

function sameVisual(
  left: VisualValue,
  transform: TimelineClipTransform,
  opacity: number,
): boolean {
  return left.opacity === opacity
    && left.transform.positionX === transform.positionX
    && left.transform.positionY === transform.positionY
    && left.transform.scaleX === transform.scaleX
    && left.transform.scaleY === transform.scaleY
    && left.transform.rotate === transform.rotate;
}

function isFieldValueValid(field: VisualFieldDescriptor, value: number | null): boolean {
  if (value === null) return false;
  if (field.validate) return field.validate(value);
  return value >= field.min && value <= field.max;
}

function VisualNumberField({
  field,
  transform,
  opacity,
  blendMode,
  editable,
  onPreview,
  onCommit,
  onCancel,
}: VisualFieldsProps & { field: VisualFieldDescriptor }) {
  const { t } = useTranslation();
  const label = t(field.labelKey);
  const value = field.valueOf(transform, opacity);
  // 有未提交预览时才需要在卸载/只读时取消，避免无意义地清空父级瞬态。
  const previewDirtyRef = useRef(false);
  // 卸载清理需要读到最新的取消回调，但不能在渲染期写 ref。
  const cancelRef = useRef(onCancel);
  useEffect(() => {
    cancelRef.current = onCancel;
  }, [onCancel]);

  const cancelPreview = (): void => {
    previewDirtyRef.current = false;
    onCancel();
  };

  const previewValue = (next: number | null): void => {
    if (!editable || !isFieldValueValid(field, next)) return;
    const composed = field.apply(next as number, transform, opacity);
    if (sameVisual(composed, transform, opacity)) {
      if (previewDirtyRef.current) cancelPreview();
      return;
    }
    previewDirtyRef.current = true;
    onPreview(composed.transform, composed.opacity, blendMode);
  };

  const commitValue = (next: number | null): void => {
    previewDirtyRef.current = false;
    if (!isFieldValueValid(field, next)) {
      onCancel();
      return;
    }
    const composed = field.apply(next as number, transform, opacity);
    if (sameVisual(composed, transform, opacity)) {
      onCancel();
      return;
    }
    onCommit(composed.transform, composed.opacity, blendMode);
  };

  const resetValue = (): void => {
    previewDirtyRef.current = false;
    const composed = field.apply(field.defaultValue, transform, opacity);
    if (sameVisual(composed, transform, opacity)) {
      onCancel();
      return;
    }
    onCommit(composed.transform, composed.opacity, blendMode);
  };

  // 选区切换、关闭编辑器或页签卸载时，丢弃未提交预览并恢复文档值。
  useEffect(() => () => {
    if (previewDirtyRef.current) {
      previewDirtyRef.current = false;
      cancelRef.current();
    }
  }, []);

  // 播放/导出开始时 NumberInput 会取消草稿；这里兜底取消仅剩的瞬态预览。
  useEffect(() => {
    if (!editable && previewDirtyRef.current) {
      previewDirtyRef.current = false;
      cancelRef.current();
    }
  }, [editable]);

  return (
    <div className="flex flex-col gap-2">
      <span className="text-xs text-muted-foreground">{label}</span>
      <NumberInput
        aria-label={label}
        value={value}
        min={field.min}
        max={field.max}
        step={field.step}
        precision={field.precision}
        validate={field.validate}
        disabled={!editable}
        controls={false}
        selectOnFocus
        className="h-8 [&>input]:h-8"
        scrubHandle={<span aria-hidden="true">{field.shortLabel}</span>}
        scrubLabel={t("timeline.inspector.scrubField", { label })}
        scrubSensitivity={field.sensitivity}
        resetLabel={t("timeline.inspector.resetField", { label })}
        isDefault={value === field.defaultValue}
        onScrub={previewValue}
        onScrubEnd={commitValue}
        onScrubCancel={cancelPreview}
        onChange={previewValue}
        onCommit={commitValue}
        onDraftCancel={cancelPreview}
        onResetValue={resetValue}
        onPressEnter={(event) => event.currentTarget.blur()}
      />
    </div>
  );
}

const BLEND_MODE_LABEL_KEYS: Readonly<Record<TimelineBlendMode, string>> = {
  normal: "timeline.inspector.blendMode.normal",
  darken: "timeline.inspector.blendMode.darken",
  multiply: "timeline.inspector.blendMode.multiply",
  "color-burn": "timeline.inspector.blendMode.colorBurn",
  lighten: "timeline.inspector.blendMode.lighten",
  screen: "timeline.inspector.blendMode.screen",
  "plus-lighter": "timeline.inspector.blendMode.plusLighter",
  "color-dodge": "timeline.inspector.blendMode.colorDodge",
  overlay: "timeline.inspector.blendMode.overlay",
  "soft-light": "timeline.inspector.blendMode.softLight",
  "hard-light": "timeline.inspector.blendMode.hardLight",
  difference: "timeline.inspector.blendMode.difference",
  exclusion: "timeline.inspector.blendMode.exclusion",
  hue: "timeline.inspector.blendMode.hue",
  saturation: "timeline.inspector.blendMode.saturation",
  color: "timeline.inspector.blendMode.color",
  luminosity: "timeline.inspector.blendMode.luminosity",
};

/** 变换页字段：位置 X/Y、缩放 X/Y、旋转。 */
export function TransformFields(props: VisualFieldsProps) {
  return (
    <>
      {TRANSFORM_FIELDS.map((field) => (
        <VisualNumberField key={field.key} field={field} {...props} />
      ))}
    </>
  );
}

/** 混合页字段：不透明度（百分比显示，文档存 0–1）。 */
export function OpacityField(props: VisualFieldsProps) {
  return <VisualNumberField field={OPACITY_FIELD} {...props} />;
}

/** 混合页字段：片段级混合模式；选择即提交一步历史，不产生瞬态预览。 */
export function BlendModeField({
  transform,
  opacity,
  blendMode,
  editable,
  onCommit,
}: VisualFieldsProps) {
  const { t } = useTranslation();
  const label = t("timeline.inspector.blendModeLabel");

  return (
    <div className="flex flex-col gap-2">
      <span className="text-xs text-muted-foreground">{label}</span>
      <Select
        value={blendMode}
        disabled={!editable}
        onValueChange={(value) => {
          if (!isTimelineBlendMode(value) || value === blendMode) return;
          onCommit(transform, opacity, value);
        }}
      >
        <SelectTrigger aria-label={label} className="h-8 w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {TIMELINE_BLEND_MODES.map((mode) => (
            <SelectItem key={mode} value={mode}>
              {t(BLEND_MODE_LABEL_KEYS[mode])}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
