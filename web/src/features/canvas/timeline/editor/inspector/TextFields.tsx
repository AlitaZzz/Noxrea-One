/**
 * 检查器「文本」页：块级样式在有选区时写入选区覆盖，无选区时写入块样式。
 *
 * 一次字段提交只写一步历史；输入框草稿留在组件内部，失焦/Enter 才提交。
 */
"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  ReloadOutlined,
  Strikethrough,
  Underline,
} from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import { ColorPicker } from "@/components/ui/color-picker";
import { NumberInput } from "@/components/ui/number-input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  isSubmittableTimelineText,
  normalizeTimelineText,
  TIMELINE_TEXT_BACKGROUND_OFFSET_MAX,
  TIMELINE_TEXT_BACKGROUND_PADDING_MAX,
  TIMELINE_TEXT_BACKGROUND_RADIUS_MAX,
  TIMELINE_TEXT_BOX_WIDTH_MAX,
  TIMELINE_TEXT_FONT_SIZE_MAX,
  TIMELINE_TEXT_FONT_SIZE_MIN,
  TIMELINE_TEXT_LETTER_SPACING_MAX,
  TIMELINE_TEXT_LETTER_SPACING_MIN,
  TIMELINE_TEXT_LINE_HEIGHT_MAX,
  TIMELINE_TEXT_LINE_HEIGHT_MIN,
  TIMELINE_TEXT_SHADOW_BLUR_MAX,
  TIMELINE_TEXT_SHADOW_OFFSET_MAX,
  TIMELINE_TEXT_STROKE_WIDTH_MAX,
  type TimelineTextAlign,
  type TimelineTextDecoration,
  type TimelineTextRangeStyle,
  type TimelineTextStyle,
  type TimelineTextVerticalAlign,
} from "@/features/canvas/timeline/model";
import {
  fontNearestWeight,
  fontSupportsStyle,
  fontWeights,
} from "@/lib/fonts";

import { TextFontSelect } from "./FontSelect";
import { InspectorAccordionItem } from "./InspectorSection";

export interface TextFieldsProps {
  text: string;
  style: TimelineTextStyle;
  ranges?: readonly TimelineTextRangeStyle[];
  /** 当前片段内的选区；null 表示无选区，提交块级样式 */
  selection: { readonly start: number; readonly end: number } | null;
  /** 显式文本盒宽；undefined = 自动 */
  boxWidth?: number;
  editable: boolean;
  onCommitText: (text: string) => void;
  onCommitStyle: (style: TimelineTextStyle) => void;
  onCommitRangeStyle: (
    start: number,
    end: number,
    patch: Partial<TimelineTextStyle>,
  ) => void;
  /** number 写显式盒宽，null 恢复自动 */
  onCommitBoxWidth: (boxWidth: number | null) => void;
}

const ALIGNS: readonly { value: TimelineTextAlign; icon: React.ReactNode }[] = [
  { value: "left", icon: <AlignLeft /> },
  { value: "center", icon: <AlignCenter /> },
  { value: "right", icon: <AlignRight /> },
  { value: "justify", icon: <AlignJustify /> },
];

const VERTICAL_ALIGNS: readonly TimelineTextVerticalAlign[] = ["top", "middle", "bottom"];
const DECORATIONS: readonly TimelineTextDecoration[] = ["none", "underline", "line-through"];
const WEIGHTS = [100, 200, 300, 400, 500, 600, 700, 800, 900] as const;

export const TIMELINE_TEXT_GROUP_IDS = {
  content: "content",
  typography: "typography",
  spacing: "spacing",
  background: "background",
} as const;

export const TIMELINE_TEXT_DEFAULT_OPEN_GROUPS: readonly string[] = [
  TIMELINE_TEXT_GROUP_IDS.content,
];

function styleAt(
  offset: number,
  base: TimelineTextStyle,
  ranges: readonly TimelineTextRangeStyle[],
): TimelineTextStyle {
  for (const range of ranges) {
    if (offset >= range.start && offset < range.end) return { ...base, ...range.style };
  }
  return base;
}

/** 选区覆盖的逐段生效样式；无选区返回 null。混合值由调用方按字段比较。 */
function selectionStylesOf(
  base: TimelineTextStyle,
  ranges: readonly TimelineTextRangeStyle[],
  selection: { readonly start: number; readonly end: number } | null,
): TimelineTextStyle[] | null {
  if (!selection || selection.end <= selection.start) return null;
  const boundaries = new Set<number>([selection.start]);
  for (const range of ranges) {
    if (range.start > selection.start && range.start < selection.end) boundaries.add(range.start);
    if (range.end > selection.start && range.end < selection.end) boundaries.add(range.end);
  }
  return [...boundaries]
    .sort((a, b) => a - b)
    .map((offset) => styleAt(offset, base, ranges));
}

function Row({
  label,
  mixed = false,
  children,
}: {
  label: string;
  mixed?: boolean;
  children: React.ReactNode;
}) {
  const { t } = useTranslation();
  const mixedLabel = t("timeline.text.mixed");
  return (
    <div className="flex flex-col gap-1.5">
      <span className="flex items-center gap-1 text-xs text-muted-foreground">
        {label}
        {mixed && (
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="cursor-default text-[10px]" aria-label={mixedLabel}>—</span>
            </TooltipTrigger>
            <TooltipContent side="top">{mixedLabel}</TooltipContent>
          </Tooltip>
        )}
      </span>
      {children}
    </div>
  );
}

export function TextFields({
  text,
  style,
  ranges = [],
  selection,
  boxWidth,
  editable,
  onCommitText,
  onCommitStyle,
  onCommitRangeStyle,
  onCommitBoxWidth,
}: TextFieldsProps) {
  const { t } = useTranslation();
  const selectionStyles = selectionStylesOf(style, ranges, selection);
  const common = <K extends keyof TimelineTextStyle>(
    key: K,
  ): { value: TimelineTextStyle[K]; mixed: boolean } => {
    if (!selectionStyles || selectionStyles.length === 0) {
      return { value: style[key], mixed: false };
    }
    const first = selectionStyles[0][key];
    return {
      value: first,
      mixed: selectionStyles.some((candidate) => candidate[key] !== first),
    };
  };
  const commit = (patch: Partial<TimelineTextStyle>): void => {
    if (!editable) return;
    if (selection && selection.end > selection.start) {
      onCommitRangeStyle(selection.start, selection.end, patch);
      return;
    }
    onCommitStyle({ ...style, ...patch });
  };

  const [draft, setDraft] = useState(text);
  const draftClipRef = useRef(text);
  useEffect(() => {
    if (draftClipRef.current !== text) {
      draftClipRef.current = text;
      setDraft(text);
    }
  }, [text]);
  // 与预览就地编辑共用同一规范化与提交口径（Spec 4.4）：只去尾随换行，
  // 空/仅空白不提交。
  const commitDraft = (): void => {
    const next = normalizeTimelineText(draft);
    if (!isSubmittableTimelineText(next) || next === text) {
      setDraft(text);
      return;
    }
    onCommitText(next);
  };

  const backgroundColor = common("backgroundColor");
  const backgroundEnabled = backgroundColor.value !== "transparent";
  const fontFamily = common("fontFamily");
  const fontWeight = common("fontWeight");
  const fontStyle = common("fontStyle");
  const align = common("textAlign");
  const verticalAlign = common("verticalAlign");
  const decoration = common("textDecoration");
  const selectedFontFamily = fontFamily.mixed ? null : fontFamily.value;
  const weightOptions = selectedFontFamily
    ? [...new Set([...fontWeights(selectedFontFamily), fontWeight.value])].sort(
        (left, right) => left - right,
      )
    : WEIGHTS;
  const italicSupported = selectedFontFamily
    ? fontSupportsStyle(selectedFontFamily, "italic")
    : true;

  return (
    <>
      <InspectorAccordionItem
        value={TIMELINE_TEXT_GROUP_IDS.content}
        title={t("timeline.text.group.content")}
      >
        <Row label={t("timeline.text.content")}>
          <Textarea
            aria-label={t("timeline.text.content")}
            value={draft}
            disabled={!editable}
            rows={4}
            className="min-h-20 resize-y text-xs"
            onChange={(event) => setDraft(event.target.value)}
            onBlur={commitDraft}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                setDraft(text);
                event.currentTarget.blur();
              } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                event.currentTarget.blur();
              }
            }}
          />
        </Row>

        <Row label={t("timeline.text.boxWidth")}>
          <NumberInput
            aria-label={t("timeline.text.boxWidth")}
            value={boxWidth === undefined ? null : boxWidth}
            min={1}
            max={TIMELINE_TEXT_BOX_WIDTH_MAX}
            step={1}
            precision={0}
            disabled={!editable}
            controls={false}
            className="h-8 [&>input]:h-8"
            suffix={
              boxWidth === undefined
                ? t("timeline.text.boxWidthAuto")
                : "px"
            }
            // 越界值交给提交层钳制；空值/非数值不提交，恢复自动只走重置按钮。
            validate={() => true}
            onCommit={(value) => {
              if (value !== null && editable) onCommitBoxWidth(value);
            }}
            onResetValue={() => {
              if (editable) onCommitBoxWidth(null);
            }}
            isDefault={boxWidth === undefined}
            resetLabel={t("timeline.text.boxWidthReset")}
            onPressEnter={(event) => event.currentTarget.blur()}
          />
        </Row>
      </InspectorAccordionItem>

      <InspectorAccordionItem
        value={TIMELINE_TEXT_GROUP_IDS.typography}
        title={t("timeline.text.group.typography")}
      >
        <Row label={t("timeline.text.fontFamily")} mixed={fontFamily.mixed}>
          <TextFontSelect
            value={fontFamily.mixed ? undefined : fontFamily.value}
            disabled={!editable}
            onChange={(nextFamily) => {
              commit({
                fontFamily: nextFamily,
                fontWeight: fontNearestWeight(nextFamily, fontWeight.value),
                fontStyle:
                  fontStyle.value === "italic" &&
                  !fontSupportsStyle(nextFamily, "italic")
                    ? "normal"
                    : fontStyle.value,
              });
            }}
          />
        </Row>

        <div className="grid grid-cols-2 gap-2">
          <Row label={t("timeline.text.fontSize")} mixed={common("fontSize").mixed}>
            <NumberInput
              aria-label={t("timeline.text.fontSize")}
              value={common("fontSize").value}
              min={TIMELINE_TEXT_FONT_SIZE_MIN}
              max={TIMELINE_TEXT_FONT_SIZE_MAX}
              step={1}
              disabled={!editable}
              controls={false}
              className="h-8 [&>input]:h-8"
              onCommit={(value) => {
                if (value !== null) commit({ fontSize: value });
              }}
              onPressEnter={(event) => event.currentTarget.blur()}
            />
          </Row>
          <Row label={t("timeline.text.fontWeight")} mixed={fontWeight.mixed}>
            <Select
              value={fontWeight.mixed ? undefined : String(fontWeight.value)}
              disabled={!editable}
              onValueChange={(value) => commit({ fontWeight: Number(value) as TimelineTextStyle["fontWeight"] })}
            >
              <SelectTrigger aria-label={t("timeline.text.fontWeight")} className="h-8 w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {weightOptions.map((weight) => (
                  <SelectItem key={weight} value={String(weight)}>
                    {weight}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Row>
        </div>

        <div className="flex items-end gap-2">
          <Row label={t("timeline.text.color")} mixed={common("color").mixed}>
            <ColorPicker
              size="lg"
              value={common("color").value}
              disabled={!editable}
              onChangeComplete={(color) => commit({ color })}
            />
          </Row>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant={fontStyle.value === "italic" && !fontStyle.mixed ? "secondary" : "ghost"}
                size="icon-sm"
                aria-pressed={fontStyle.value === "italic" && !fontStyle.mixed}
                aria-label={t("timeline.text.italic")}
                disabled={
                  !editable ||
                  (!italicSupported && !fontStyle.mixed && fontStyle.value !== "italic")
                }
                onClick={() => commit({ fontStyle: fontStyle.value === "italic" ? "normal" : "italic" })}
              >
                <span className="font-serif text-sm italic">I</span>
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top">{t("timeline.text.italic")}</TooltipContent>
          </Tooltip>
          {DECORATIONS.map((value) => (
            <Tooltip key={value}>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant={!decoration.mixed && decoration.value === value ? "secondary" : "ghost"}
                  size="icon-sm"
                  aria-pressed={!decoration.mixed && decoration.value === value}
                  aria-label={t(`timeline.text.decoration.${value === "line-through" ? "lineThrough" : value}`)}
                  disabled={!editable}
                  onClick={() => commit({ textDecoration: value })}
                >
                  {value === "none"
                    ? <span className="text-xs">A</span>
                    : value === "underline"
                      ? <Underline />
                      : <Strikethrough />}
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top">
                {t(`timeline.text.decoration.${value === "line-through" ? "lineThrough" : value}`)}
              </TooltipContent>
            </Tooltip>
          ))}
        </div>

        <Row label={t("timeline.text.alignLabel")} mixed={align.mixed}>
          <div className="flex gap-1">
            {ALIGNS.map((item) => (
              <Button
                key={item.value}
                type="button"
                variant={!align.mixed && align.value === item.value ? "secondary" : "ghost"}
                size="icon-sm"
                aria-pressed={!align.mixed && align.value === item.value}
                aria-label={t(`timeline.text.align.${item.value}`)}
                disabled={!editable}
                onClick={() => commit({ textAlign: item.value })}
              >
                {item.icon}
              </Button>
            ))}
          </div>
        </Row>

        <Row label={t("timeline.text.verticalAlignLabel")} mixed={verticalAlign.mixed}>
          <Select
            value={verticalAlign.mixed ? undefined : verticalAlign.value}
            disabled={!editable}
            onValueChange={(value) => commit({ verticalAlign: value as TimelineTextVerticalAlign })}
          >
            <SelectTrigger aria-label={t("timeline.text.verticalAlignLabel")} className="h-8 w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {VERTICAL_ALIGNS.map((value) => (
                <SelectItem key={value} value={value}>
                  {t(`timeline.text.verticalAlign.${value}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Row>
      </InspectorAccordionItem>

      <InspectorAccordionItem
        value={TIMELINE_TEXT_GROUP_IDS.spacing}
        title={t("timeline.text.group.spacing")}
      >
        <div className="grid grid-cols-2 gap-2">
          <Row label={t("timeline.text.lineHeight")} mixed={common("lineHeight").mixed}>
            <NumberInput
              aria-label={t("timeline.text.lineHeight")}
              value={common("lineHeight").value}
              min={TIMELINE_TEXT_LINE_HEIGHT_MIN}
              max={TIMELINE_TEXT_LINE_HEIGHT_MAX}
              step={0.05}
              precision={2}
              disabled={!editable}
              controls={false}
              className="h-8 [&>input]:h-8"
              onCommit={(value) => {
                if (value !== null) commit({ lineHeight: value });
              }}
              onPressEnter={(event) => event.currentTarget.blur()}
            />
          </Row>
          <Row label={t("timeline.text.letterSpacing")} mixed={common("letterSpacing").mixed}>
            <NumberInput
              aria-label={t("timeline.text.letterSpacing")}
              value={common("letterSpacing").value}
              min={TIMELINE_TEXT_LETTER_SPACING_MIN}
              max={TIMELINE_TEXT_LETTER_SPACING_MAX}
              step={1}
              disabled={!editable}
              controls={false}
              className="h-8 [&>input]:h-8"
              onCommit={(value) => {
                if (value !== null) commit({ letterSpacing: value });
              }}
              onPressEnter={(event) => event.currentTarget.blur()}
            />
          </Row>
        </div>
      </InspectorAccordionItem>

      <InspectorAccordionItem
        value={TIMELINE_TEXT_GROUP_IDS.background}
        title={t("timeline.text.group.background")}
      >
        <div className="flex items-center justify-between">
          <span className="text-xs text-muted-foreground">{t("timeline.text.background")}</span>
          <Switch
            aria-label={t("timeline.text.background")}
            checked={backgroundEnabled}
            disabled={!editable}
            onCheckedChange={(checked) => commit({ backgroundColor: checked ? "#000000" : "transparent" })}
          />
        </div>

        {backgroundEnabled && (
          <div className="flex flex-col gap-2 rounded-md border border-border/60 p-2">
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">{t("timeline.text.backgroundColor")}</span>
              <ColorPicker
                size="sm"
                value={backgroundColor.value}
                disabled={!editable}
                onChangeComplete={(color) => commit({ backgroundColor: color })}
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <NumberField
                label={t("timeline.text.backgroundRadius")}
                value={common("backgroundRadius").value}
                min={0}
                max={TIMELINE_TEXT_BACKGROUND_RADIUS_MAX}
                editable={editable}
                onCommit={(value) => commit({ backgroundRadius: value })}
              />
              <NumberField
                label={t("timeline.text.backgroundPaddingX")}
                value={common("backgroundPaddingX").value}
                min={0}
                max={TIMELINE_TEXT_BACKGROUND_PADDING_MAX}
                editable={editable}
                onCommit={(value) => commit({ backgroundPaddingX: value })}
              />
              <NumberField
                label={t("timeline.text.backgroundPaddingY")}
                value={common("backgroundPaddingY").value}
                min={0}
                max={TIMELINE_TEXT_BACKGROUND_PADDING_MAX}
                editable={editable}
                onCommit={(value) => commit({ backgroundPaddingY: value })}
              />
              <NumberField
                label={t("timeline.text.backgroundOffsetX")}
                value={common("backgroundOffsetX").value}
                min={-TIMELINE_TEXT_BACKGROUND_OFFSET_MAX}
                max={TIMELINE_TEXT_BACKGROUND_OFFSET_MAX}
                editable={editable}
                onCommit={(value) => commit({ backgroundOffsetX: value })}
              />
              <NumberField
                label={t("timeline.text.backgroundOffsetY")}
                value={common("backgroundOffsetY").value}
                min={-TIMELINE_TEXT_BACKGROUND_OFFSET_MAX}
                max={TIMELINE_TEXT_BACKGROUND_OFFSET_MAX}
                editable={editable}
                onCommit={(value) => commit({ backgroundOffsetY: value })}
              />
            </div>
          </div>
        )}

        <div className="flex flex-col gap-2 rounded-md border border-border/60 p-2">
          <div className="flex items-center justify-between">
            <span className="text-xs text-muted-foreground">{t("timeline.text.stroke")}</span>
            <ColorPicker
              size="sm"
              value={common("strokeColor").value}
              disabled={!editable}
              onChangeComplete={(color) => commit({ strokeColor: color })}
            />
          </div>
          <NumberField
            label={t("timeline.text.strokeWidth")}
            value={common("strokeWidth").value}
            min={0}
            max={TIMELINE_TEXT_STROKE_WIDTH_MAX}
            editable={editable}
            onCommit={(value) => commit({ strokeWidth: value })}
          />
        </div>

        <div className="flex flex-col gap-2 rounded-md border border-border/60 p-2">
          <div className="flex items-center justify-between">
            <span className="text-xs text-muted-foreground">{t("timeline.text.shadow")}</span>
            <ColorPicker
              size="sm"
              value={common("shadowColor").value}
              disabled={!editable}
              onChangeComplete={(color) => commit({ shadowColor: color })}
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <NumberField
              label={t("timeline.text.shadowBlur")}
              value={common("shadowBlur").value}
              min={0}
              max={TIMELINE_TEXT_SHADOW_BLUR_MAX}
              editable={editable}
              onCommit={(value) => commit({ shadowBlur: value })}
            />
            <NumberField
              label={t("timeline.text.shadowOffsetX")}
              value={common("shadowOffsetX").value}
              min={-TIMELINE_TEXT_SHADOW_OFFSET_MAX}
              max={TIMELINE_TEXT_SHADOW_OFFSET_MAX}
              editable={editable}
              onCommit={(value) => commit({ shadowOffsetX: value })}
            />
            <NumberField
              label={t("timeline.text.shadowOffsetY")}
              value={common("shadowOffsetY").value}
              min={-TIMELINE_TEXT_SHADOW_OFFSET_MAX}
              max={TIMELINE_TEXT_SHADOW_OFFSET_MAX}
              editable={editable}
              onCommit={(value) => commit({ shadowOffsetY: value })}
            />
          </div>
        </div>
      </InspectorAccordionItem>
    </>
  );
}

export function TextStyleResetButton({
  editable,
  onReset,
}: {
  editable: boolean;
  onReset: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      disabled={!editable}
      className="justify-start gap-1.5 text-xs text-muted-foreground"
      onClick={onReset}
    >
      <ReloadOutlined className="size-3.5" />
      {t("timeline.text.reset")}
    </Button>
  );
}

function NumberField({
  label,
  value,
  min,
  max,
  editable,
  onCommit,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  editable: boolean;
  onCommit: (value: number) => void;
}) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-[11px] text-muted-foreground">{label}</span>
      <NumberInput
        aria-label={label}
        value={value}
        min={min}
        max={max}
        step={1}
        disabled={!editable}
        controls={false}
        className="h-8 [&>input]:h-8"
        onCommit={(next) => {
          if (next !== null) onCommit(next);
        }}
        onPressEnter={(event) => event.currentTarget.blur()}
      />
    </div>
  );
}
