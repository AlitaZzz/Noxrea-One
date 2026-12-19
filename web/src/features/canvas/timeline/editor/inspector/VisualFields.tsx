"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { LinkOutlined, ResetIcon } from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import { NumberInput } from "@/components/ui/number-input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  isTimelineBlendMode,
  TIMELINE_BLEND_MODES,
  type TimelineBlendMode,
} from "@/features/canvas/timeline/blend-mode";
import {
  TIMELINE_TRANSFORM_SCALE_MAX,
  TIMELINE_TRANSFORM_SCALE_MIN,
  type TimelineAnimatableChannel,
  type TimelineClipTransform,
} from "@/features/canvas/timeline/model";

import { KeyframeToggle, type VisualKeyframeContext } from "./KeyframeControls";

interface VisualValue {
  transform: TimelineClipTransform;
  opacity: number;
}

export interface VisualFieldsProps {
  /** 播放头处的求值结果（有动画通道时随播放头变化）。 */
  transform: TimelineClipTransform;
  opacity: number;
  blendMode: TimelineBlendMode;
  editable: boolean;
  /** 关键帧控件上下文；混合模式等不可动画字段不消费。 */
  keyframes?: VisualKeyframeContext;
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
  /** 可动画字段的通道；缺省表示静态字段（无关键帧开关）。 */
  channel?: TimelineAnimatableChannel;
  shortLabel: string;
  /** min/max/step/precision/sensitivity/defaultValue 使用显示单位：缩放为整数百分比。 */
  min: number;
  max: number;
  step: number;
  precision: number;
  /** 拖拽时每像素变化的数值 */
  sensitivity: number;
  defaultValue: number;
  /** 返回显示单位的值 */
  valueOf: (transform: TimelineClipTransform, opacity: number) => number;
  /** 接收显示单位的值，写入文档单位 */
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

/** 检查器以整数百分比显示缩放：100 = 文档倍数 1，范围随文档契约（1–500%）。 */
const SCALE_PERCENT_MIN = Math.round(TIMELINE_TRANSFORM_SCALE_MIN * 100);
const SCALE_PERCENT_MAX = Math.round(TIMELINE_TRANSFORM_SCALE_MAX * 100);
const toScalePercent = (value: number): number => Math.round(value * 100);

const clampScale = (value: number): number =>
  Math.min(TIMELINE_TRANSFORM_SCALE_MAX, Math.max(TIMELINE_TRANSFORM_SCALE_MIN, value));

/**
 * 等比联动：以 `value / current` 为倍率缩放另一轴，并钳制到文档合法范围。
 * 合法文档的缩放不小于 0.01；损坏值退化为单轴写入，避免除零产生 NaN。
 */
function withLinkedScaleField(
  axis: "scaleX" | "scaleY",
  value: number,
  transform: TimelineClipTransform,
  opacity: number,
): VisualValue {
  const otherAxis = axis === "scaleX" ? "scaleY" : "scaleX";
  const current = transform[axis];
  if (!(current > 0) || !Number.isFinite(current)) {
    return withTransformField(axis, value, transform, opacity);
  }
  const linked = roundToTwo(clampScale(transform[otherAxis] * (value / current)));
  return {
    transform: { ...transform, [axis]: value, [otherAxis]: linked },
    opacity,
  };
}

const POSITION_FIELDS: readonly VisualFieldDescriptor[] = [
  {
    key: "positionX",
    labelKey: "timeline.inspector.positionX",
    channel: "transform.positionX",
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
    channel: "transform.positionY",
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
];

const SCALE_FIELD: VisualFieldDescriptor = {
  key: "scaleX",
  labelKey: "timeline.inspector.scaleX",
  channel: "transform.scaleX",
  shortLabel: "SX",
  min: SCALE_PERCENT_MIN,
  max: SCALE_PERCENT_MAX,
  step: 1,
  precision: 0,
  sensitivity: 1,
  defaultValue: 100,
  valueOf: (transform) => toScalePercent(transform.scaleX),
  apply: (value, transform, opacity) => withTransformField(
    "scaleX",
    value / 100,
    transform,
    opacity,
  ),
};

const SCALE_Y_FIELD: VisualFieldDescriptor = {
  ...SCALE_FIELD,
  key: "scaleY",
  labelKey: "timeline.inspector.scaleY",
  shortLabel: "SY",
  channel: "transform.scaleY",
  valueOf: (transform) => toScalePercent(transform.scaleY),
  apply: (value, transform, opacity) => withTransformField(
    "scaleY",
    value / 100,
    transform,
    opacity,
  ),
};

const ROTATION_FIELD: VisualFieldDescriptor = {
  key: "rotate",
  labelKey: "timeline.inspector.rotation",
  channel: "transform.rotate",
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
};

const OPACITY_FIELD: VisualFieldDescriptor = {
  key: "opacityPercent",
  labelKey: "timeline.inspector.opacity",
  channel: "opacity",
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
  keyframes,
  onPreview,
  onCommit,
  onCancel,
  showLabel = true,
}: VisualFieldsProps & {
  field: VisualFieldDescriptor;
  /** 两列网格单元格由分组标题承担标签，不再重复整行标签 */
  showLabel?: boolean;
}) {
  const { t } = useTranslation();
  const label = t(field.labelKey);
  const channel = field.channel;
  const keyframeState = channel !== undefined && keyframes ? keyframes.stateOf(channel) : null;
  // 已动画通道在播放头外禁用编辑；未动画字段仍写静态属性（规则 3.3）。
  const fieldEditable = editable && (!keyframeState?.animated || keyframes?.inside === true);
  const fieldValue = field.valueOf(transform, opacity);
  const value = fieldValue;
  const composeValue = (next: number): VisualValue => field.apply(next, transform, opacity);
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
    const composed = composeValue(next as number);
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
    const composed = composeValue(next as number);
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

  const input = (
    <NumberInput
      aria-label={label}
      value={value}
      min={field.min}
      max={field.max}
      step={field.step}
      precision={field.precision}
      validate={field.validate}
      disabled={!fieldEditable}
      controls={false}
      selectOnFocus
      className="h-8 [&>input]:h-8"
      scrubHandle={<span aria-hidden="true">{field.shortLabel}</span>}
      scrubLabel={t("timeline.inspector.scrubField", { label })}
      scrubSensitivity={field.sensitivity}
      resetLabel={t("timeline.inspector.resetField", { label })}
      isDefault={fieldValue === field.defaultValue}
      onScrub={previewValue}
      onScrubEnd={commitValue}
      onScrubCancel={cancelPreview}
      onChange={previewValue}
      onCommit={commitValue}
      onDraftCancel={cancelPreview}
      onResetValue={resetValue}
      onPressEnter={(event) => event.currentTarget.blur()}
    />
  );

  const body = (
    <div className="flex min-w-0 flex-col gap-1">
      <div className="flex min-w-0 items-center gap-1">
        <div className="min-w-0 flex-1">{input}</div>
        {channel !== undefined && keyframes && keyframeState && (
          <KeyframeToggle
            label={label}
            animated={keyframeState.animated}
            atPlayhead={keyframeState.atPlayhead}
            disabled={!editable || !keyframes.inside}
            onToggle={() => keyframes.onToggle(channel)}
          />
        )}
      </div>
    </div>
  );

  if (!showLabel) return body;

  return (
    <div className="flex flex-col gap-2">
      <span className="text-xs text-muted-foreground">{label}</span>
      {body}
    </div>
  );
}

interface LinkedScaleFieldProps extends VisualFieldsProps {
  /** 已动画通道在播放头外时按字段只读处理。 */
  editable: boolean;
}

function LinkedScaleField({
  transform,
  opacity,
  blendMode,
  editable,
  keyframes,
  onPreview,
  onCommit,
  onCancel,
}: LinkedScaleFieldProps) {
  const { t } = useTranslation();
  const label = t("timeline.inspector.scale");
  const resetLabel = t("timeline.inspector.resetField", { label });
  const sliderLabel = t("timeline.inspector.sliderLabel", { label });
  const keyframeState = keyframes?.stateOf("transform.scaleX") ?? null;
  const fieldEditable = editable && (!keyframeState?.animated || keyframes?.inside === true);
  const current = toScalePercent(transform.scaleX);
  // 编辑中的草稿百分比：文档值只在提交后变化，但滑杆/数字框必须在预览期就跟手。
  const [draftPercent, setDraftPercent] = useState<number | null>(null);
  const previewDirtyRef = useRef(false);
  const cancelRef = useRef(onCancel);
  useEffect(() => {
    cancelRef.current = onCancel;
  }, [onCancel]);

  const cancelPreview = useCallback((): void => {
    setDraftPercent(null);
    if (!previewDirtyRef.current) return;
    previewDirtyRef.current = false;
    cancelRef.current();
  }, []);

  const compose = useCallback((percent: number): VisualValue => (
    withLinkedScaleField("scaleX", percent / 100, transform, opacity)
  ), [transform, opacity]);

  const previewValue = (percent: number | null): void => {
    if (!fieldEditable || percent === null || percent < SCALE_PERCENT_MIN
      || percent > SCALE_PERCENT_MAX) return;
    const composed = compose(percent);
    if (sameVisual(composed, transform, opacity)) {
      cancelPreview();
      return;
    }
    previewDirtyRef.current = true;
    setDraftPercent(percent);
    onPreview(composed.transform, composed.opacity, blendMode);
  };

  const commitValue = (percent: number | null): void => {
    if (!fieldEditable) return;
    if (percent === null || percent < SCALE_PERCENT_MIN || percent > SCALE_PERCENT_MAX) {
      onCancel();
      return;
    }
    const composed = compose(percent);
    if (sameVisual(composed, transform, opacity)) {
      onCancel();
      return;
    }
    previewDirtyRef.current = false;
    setDraftPercent(null);
    onCommit(composed.transform, composed.opacity, blendMode);
  };

  const resetValue = (): void => {
    const composed: VisualValue = {
      transform: { ...transform, scaleX: 1, scaleY: 1 },
      opacity,
    };
    if (sameVisual(composed, transform, opacity)) {
      onCancel();
      return;
    }
    previewDirtyRef.current = false;
    onCommit(composed.transform, composed.opacity, blendMode);
  };

  useEffect(() => () => {
    if (previewDirtyRef.current) cancelRef.current();
  }, []);

  const isDefault = roundToTwo(transform.scaleX) === 1 && roundToTwo(transform.scaleY) === 1;
  const displayPercent = draftPercent ?? current;

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div className="flex h-9 min-w-0 items-center gap-1.5 rounded-xl px-2">
        <Slider
          min={SCALE_PERCENT_MIN}
          max={SCALE_PERCENT_MAX}
          step={SCALE_FIELD.step}
          value={[Math.min(SCALE_PERCENT_MAX, Math.max(SCALE_PERCENT_MIN, displayPercent))]}
          disabled={!fieldEditable}
          aria-label={sliderLabel}
          className="min-w-0 flex-1"
          onValueChange={([next]) => {
            if (next !== undefined) previewValue(next);
          }}
          onValueCommit={([next]) => {
            if (next !== undefined) commitValue(next);
          }}
        />
        <NumberInput
          variant="compact"
          aria-label={label}
          value={displayPercent}
          min={SCALE_PERCENT_MIN}
          max={SCALE_PERCENT_MAX}
          step={SCALE_FIELD.step}
          precision={SCALE_FIELD.precision}
          suffix="%"
          className="w-14 shrink-0"
          disabled={!fieldEditable}
          selectOnFocus
          onChange={previewValue}
          onCommit={commitValue}
          onDraftCancel={cancelPreview}
          onPressEnter={(event) => event.currentTarget.blur()}
        />
        {!isDefault && (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={resetLabel}
            disabled={!fieldEditable}
            className="shrink-0 text-muted-foreground"
            onMouseDown={(event) => event.preventDefault()}
            onClick={resetValue}
          >
            <ResetIcon className="size-3.5" />
          </Button>
        )}
      </div>
      {keyframeState && (
        <div className="flex justify-end">
          <KeyframeToggle
            label={label}
            animated={keyframeState.animated}
            atPlayhead={keyframeState.atPlayhead}
            disabled={!editable || !keyframes?.inside}
            onToggle={() => keyframes?.onToggle("transform.scaleX")}
          />
        </div>
      )}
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

export interface TransformFieldsProps extends VisualFieldsProps {
  scaleLinked: boolean;
  onScaleLinkedChange: (linked: boolean) => void;
}

/** 变换页字段：位置 X/Y 两列；缩放联动时单行滑杆，关闭后两列，旋转整行。 */
export function TransformFields({
  scaleLinked,
  onScaleLinkedChange,
  ...props
}: TransformFieldsProps) {
  const { t } = useTranslation();
  const scaleLinkLabel = t("timeline.inspector.scaleLink");

  return (
    <>
      <div className="flex flex-col gap-2">
        <span className="text-xs text-muted-foreground">{t("timeline.inspector.position")}</span>
        <div className="grid grid-cols-2 gap-2">
          {POSITION_FIELDS.map((field) => (
            <VisualNumberField
              key={field.key}
              field={field}
              {...props}
              showLabel={false}
            />
          ))}
        </div>
      </div>
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <span className="text-xs text-muted-foreground">{t("timeline.inspector.scale")}</span>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-pressed={scaleLinked}
                aria-label={scaleLinkLabel}
                disabled={!props.editable}
                className={scaleLinked
                  ? "bg-secondary text-foreground hover:bg-secondary"
                  : "text-muted-foreground"}
                onClick={() => onScaleLinkedChange(!scaleLinked)}
              >
                <LinkOutlined />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="left">{scaleLinkLabel}</TooltipContent>
          </Tooltip>
        </div>
        {scaleLinked ? (
          <LinkedScaleField {...props} />
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <VisualNumberField field={SCALE_FIELD} {...props} showLabel={false} />
            <VisualNumberField field={SCALE_Y_FIELD} {...props} showLabel={false} />
          </div>
        )}
      </div>
      <VisualNumberField field={ROTATION_FIELD} {...props} />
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
