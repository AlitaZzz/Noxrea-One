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
  AlignLeft,
  AlignRight,
  ReloadOutlined,
  Strikethrough,
  TextDecorationNoneIcon,
  Underline,
  VerticalAlignBottomIcon,
  VerticalAlignMiddleIcon,
  VerticalAlignTopIcon,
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
  /** 当前文档高度对应的默认样式，用于分组修改状态判定 */
  defaultStyle: TimelineTextStyle;
  ranges?: readonly TimelineTextRangeStyle[];
  /** 当前片段内的选区；null 表示无选区，提交块级样式 */
  selection: { readonly start: number; readonly end: number } | null;
  editable: boolean;
  onCommitText: (text: string) => void;
  onCommitStyle: (style: TimelineTextStyle) => void;
  onCommitRangeStyle: (
    start: number,
    end: number,
    patch: Partial<TimelineTextStyle>,
  ) => void;
}

const ALIGNS: readonly { value: TimelineTextAlign; icon: React.ReactNode }[] = [
  { value: "left", icon: <AlignLeft /> },
  { value: "center", icon: <AlignCenter /> },
  { value: "right", icon: <AlignRight /> },
];

const VERTICAL_ALIGNS: readonly {
  value: TimelineTextVerticalAlign;
  icon: React.ReactNode;
}[] = [
  { value: "top", icon: <VerticalAlignTopIcon /> },
  { value: "middle", icon: <VerticalAlignMiddleIcon /> },
  { value: "bottom", icon: <VerticalAlignBottomIcon /> },
];
const DECORATIONS: readonly TimelineTextDecoration[] = ["none", "underline", "line-through"];
const WEIGHTS = [100, 200, 300, 400, 500, 600, 700, 800, 900] as const;
const STROKE_ON_WIDTH = 1;
const SHADOW_ON_BLUR = 4;

const TYPOGRAPHY_STYLE_KEYS: readonly (keyof TimelineTextStyle)[] = [
  "fontFamily",
  "fontSize",
  "fontWeight",
  "fontStyle",
  "color",
  "textDecoration",
  "writingMode",
  "textAlign",
  "verticalAlign",
];
const SPACING_STYLE_KEYS: readonly (keyof TimelineTextStyle)[] = [
  "lineHeight",
  "letterSpacing",
];
const APPEARANCE_STYLE_KEYS: readonly (keyof TimelineTextStyle)[] = [
  "backgroundColor",
  "backgroundRadius",
  "backgroundPaddingX",
  "backgroundPaddingY",
  "backgroundOffsetX",
  "backgroundOffsetY",
  "strokeColor",
  "strokeWidth",
  "shadowColor",
  "shadowBlur",
  "shadowOffsetX",
  "shadowOffsetY",
];

function differsFromDefaults(
  style: TimelineTextStyle,
  defaults: TimelineTextStyle,
  keys: readonly (keyof TimelineTextStyle)[],
): boolean {
  return keys.some((key) => style[key] !== defaults[key]);
}

function hasRangeStyle(
  ranges: readonly TimelineTextRangeStyle[],
  keys: readonly (keyof TimelineTextStyle)[],
): boolean {
  return ranges.some((range) =>
    keys.some((key) => Object.prototype.hasOwnProperty.call(range.style, key)),
  );
}

export const TIMELINE_TEXT_GROUP_IDS = {
  content: "content",
  typography: "typography",
  spacing: "spacing",
  appearance: "appearance",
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
  defaultStyle,
  ranges = [],
  selection,
  editable,
  onCommitText,
  onCommitStyle,
  onCommitRangeStyle,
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
  // 对齐是块级属性：即使存在文本选区也写块级样式，不写 ranges（Spec 4.4）。
  const commitBlock = (patch: Partial<TimelineTextStyle>): void => {
    if (!editable) return;
    onCommitStyle({ ...style, ...patch });
  };

  const [draft, setDraft] = useState(text);
  const draftClipRef = useRef(text);
  // Escape 取消后紧接着的 blur 不得提交旧草稿；与 NumberInput 同一协议。
  const suppressCommitRef = useRef(false);
  useEffect(() => {
    if (draftClipRef.current !== text) {
      draftClipRef.current = text;
      setDraft(text);
    }
  }, [text]);
  // 与预览就地编辑共用同一规范化与提交口径（Spec 4.4）：只去尾随换行，
  // 空/仅空白不提交。
  const commitDraft = (): void => {
    if (suppressCommitRef.current) {
      suppressCommitRef.current = false;
      return;
    }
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
  const italicUnavailable =
    !italicSupported && !fontStyle.mixed && fontStyle.value !== "italic";

  const strokeWidth = common("strokeWidth");
  const strokeEnabled = strokeWidth.value > 0;
  const shadowBlur = common("shadowBlur");
  const shadowOffsetX = common("shadowOffsetX");
  const shadowOffsetY = common("shadowOffsetY");
  const shadowEnabled =
    shadowBlur.value > 0 || shadowOffsetX.value !== 0 || shadowOffsetY.value !== 0;

  const typographyModified =
    differsFromDefaults(style, defaultStyle, TYPOGRAPHY_STYLE_KEYS) ||
    hasRangeStyle(ranges, TYPOGRAPHY_STYLE_KEYS);
  const spacingModified =
    differsFromDefaults(style, defaultStyle, SPACING_STYLE_KEYS) ||
    hasRangeStyle(ranges, SPACING_STYLE_KEYS);
  const appearanceModified =
    differsFromDefaults(style, defaultStyle, APPEARANCE_STYLE_KEYS) ||
    hasRangeStyle(ranges, APPEARANCE_STYLE_KEYS);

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
                suppressCommitRef.current = true;
                setDraft(text);
                event.currentTarget.blur();
              } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                event.currentTarget.blur();
              }
            }}
          />
        </Row>
      </InspectorAccordionItem>

      <InspectorAccordionItem
        value={TIMELINE_TEXT_GROUP_IDS.typography}
        title={t("timeline.text.group.typography")}
        modified={typographyModified}
        modifiedLabel={t("timeline.text.modified")}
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
                    {weight} · {t(`timeline.text.weightName.${weight}`)}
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
                aria-disabled={italicUnavailable || undefined}
                disabled={!editable}
                className={italicUnavailable ? "cursor-not-allowed opacity-50" : undefined}
                onClick={() => {
                  if (italicUnavailable) return;
                  commit({ fontStyle: fontStyle.value === "italic" ? "normal" : "italic" });
                }}
              >
                <span className="font-serif text-sm italic">I</span>
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top">
              {italicUnavailable
                ? t("timeline.text.italicUnsupported")
                : t("timeline.text.italic")}
            </TooltipContent>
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
                    ? <TextDecorationNoneIcon />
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

        <Row label={t("timeline.text.alignLabel")}>
          <div
            className="flex w-fit flex-col gap-1"
            role="group"
            aria-label={t("timeline.text.alignLabel")}
          >
            <div className="flex items-center gap-1.5">
              <span className="shrink-0 text-[11px] text-muted-foreground">
                {t("timeline.text.align.rowHorizontal")}
              </span>
              <div className="grid grid-cols-3 gap-1">
                {ALIGNS.map((item) => (
                  <Button
                    key={item.value}
                    type="button"
                    variant={
                      style.writingMode === "horizontal" && style.textAlign === item.value
                        ? "secondary"
                        : "ghost"
                    }
                    size="icon-sm"
                    aria-pressed={
                      style.writingMode === "horizontal" && style.textAlign === item.value
                    }
                    aria-label={t(`timeline.text.align.${item.value}`)}
                    disabled={!editable}
                    onClick={() =>
                      commitBlock({
                        writingMode: "horizontal",
                        textAlign: item.value,
                        verticalAlign: "middle",
                      })}
                  >
                    {item.icon}
                  </Button>
                ))}
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="shrink-0 text-[11px] text-muted-foreground">
                {t("timeline.text.align.rowVertical")}
              </span>
              <div className="grid grid-cols-3 gap-1">
                {VERTICAL_ALIGNS.map((item) => (
                  <Button
                    key={item.value}
                    type="button"
                    variant={
                      style.writingMode === "vertical" && style.verticalAlign === item.value
                        ? "secondary"
                        : "ghost"
                    }
                    size="icon-sm"
                    aria-pressed={
                      style.writingMode === "vertical" && style.verticalAlign === item.value
                    }
                    aria-label={t(`timeline.text.verticalAlign.${item.value}`)}
                    disabled={!editable}
                    onClick={() =>
                      commitBlock({
                        writingMode: "vertical",
                        verticalAlign: item.value,
                        textAlign: "center",
                      })}
                  >
                    {item.icon}
                  </Button>
                ))}
              </div>
            </div>
          </div>
        </Row>
      </InspectorAccordionItem>

      <InspectorAccordionItem
        value={TIMELINE_TEXT_GROUP_IDS.spacing}
        title={t("timeline.text.group.spacing")}
        modified={spacingModified}
        modifiedLabel={t("timeline.text.modified")}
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
        value={TIMELINE_TEXT_GROUP_IDS.appearance}
        title={t("timeline.text.group.appearance")}
        modified={appearanceModified}
        modifiedLabel={t("timeline.text.modified")}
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

        <div className="flex items-center justify-between">
          <span className="text-xs text-muted-foreground">{t("timeline.text.stroke")}</span>
          <Switch
            aria-label={t("timeline.text.stroke")}
            checked={strokeEnabled}
            disabled={!editable}
            onCheckedChange={(checked) =>
              commit(
                checked
                  ? {
                      strokeWidth:
                        strokeWidth.value > 0 ? strokeWidth.value : STROKE_ON_WIDTH,
                    }
                  : { strokeWidth: 0 },
              )}
          />
        </div>

        {strokeEnabled && (
          <div className="flex flex-col gap-2 rounded-md border border-border/60 p-2">
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">
                {t("timeline.text.strokeColor")}
              </span>
              <ColorPicker
                size="sm"
                value={common("strokeColor").value}
                disabled={!editable}
                onChangeComplete={(color) => commit({ strokeColor: color })}
              />
            </div>
            <NumberField
              label={t("timeline.text.strokeWidth")}
              value={strokeWidth.value}
              min={0}
              max={TIMELINE_TEXT_STROKE_WIDTH_MAX}
              editable={editable}
              onCommit={(value) => commit({ strokeWidth: value })}
            />
          </div>
        )}

        <div className="flex items-center justify-between">
          <span className="text-xs text-muted-foreground">{t("timeline.text.shadow")}</span>
          <Switch
            aria-label={t("timeline.text.shadow")}
            checked={shadowEnabled}
            disabled={!editable}
            onCheckedChange={(checked) =>
              commit(
                checked
                  ? { shadowBlur: SHADOW_ON_BLUR, shadowOffsetX: 0, shadowOffsetY: 0 }
                  : { shadowBlur: 0, shadowOffsetX: 0, shadowOffsetY: 0 },
              )}
          />
        </div>

        {shadowEnabled && (
          <div className="flex flex-col gap-2 rounded-md border border-border/60 p-2">
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">
                {t("timeline.text.shadowColor")}
              </span>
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
                value={shadowBlur.value}
                min={0}
                max={TIMELINE_TEXT_SHADOW_BLUR_MAX}
                editable={editable}
                onCommit={(value) => commit({ shadowBlur: value })}
              />
              <NumberField
                label={t("timeline.text.shadowOffsetX")}
                value={shadowOffsetX.value}
                min={-TIMELINE_TEXT_SHADOW_OFFSET_MAX}
                max={TIMELINE_TEXT_SHADOW_OFFSET_MAX}
                editable={editable}
                onCommit={(value) => commit({ shadowOffsetX: value })}
              />
              <NumberField
                label={t("timeline.text.shadowOffsetY")}
                value={shadowOffsetY.value}
                min={-TIMELINE_TEXT_SHADOW_OFFSET_MAX}
                max={TIMELINE_TEXT_SHADOW_OFFSET_MAX}
                editable={editable}
                onCommit={(value) => commit({ shadowOffsetY: value })}
              />
            </div>
          </div>
        )}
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
