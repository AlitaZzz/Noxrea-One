"use client";

import {
  CANONICAL_FIELDS,
  type ChannelCapability,
  normalizeVideoModes,
  type ParamField,
  type ParamSchema,
  type ResolvedVideoRole,
  sameOption,
  uniqueValues,
  VIDEO_MODES,
  videoModeByKey,
  videoModeMaxImages,
  videoModeRoles,
  type VideoModes,
  type VideoSourceKey,
} from "@leosa/shared/channels";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import {
  InfoCircleOutlined,
  PictureOutlined,
  SnippetsOutlined,
  Type,
  VideoCameraOutlined,
} from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

import {
  refKindShortLabel,
  schemaFieldLabel,
  schemaOptionLabel,
  videoModeLabelOf,
  videoRoleLabel,
  videoSourceLabelOf,
} from "./channels-meta";

/** 无参考素材的空态行（仅提示词生成 / 暂无可用的视频入口）。 */
function EmptyInline({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-center gap-1.5 rounded-md border border-dashed px-2.5 py-2 text-xs text-muted-foreground">
      <InfoCircleOutlined className="size-3.5 shrink-0" />
      <span className="min-w-0">{children}</span>
    </div>
  );
}

function SourceIcon({ sourceKey }: { sourceKey: VideoSourceKey }) {
  if (sourceKey === "refImages") return <PictureOutlined className="size-3.5 shrink-0" />;
  if (sourceKey === "refVideos") return <VideoCameraOutlined className="size-3.5 shrink-0" />;
  return <Type className="size-3.5 shrink-0" />;
}

function SampleSlot({ role }: { role: ResolvedVideoRole }) {
  const { t } = useTranslation();
  const label = videoRoleLabel(t, role.key);
  return (
    <div className="rounded-lg border border-dashed px-3 py-2">
      <div className="text-[11px] font-medium">
        {label}
        {role.required ? <span className="ml-0.5 text-destructive">*</span> : null}
      </div>
      <div className="mt-1 flex items-center gap-1.5 rounded-md border bg-background px-2 py-1.5 text-xs text-muted-foreground">
        <SourceIcon sourceKey={role.source} />
        {t("admin.channels.schemaPreview.pickRole", { label })}
      </div>
    </div>
  );
}

function VideoModeInputs({ videoModes, modeKey }: { videoModes: VideoModes; modeKey: string }) {
  const { t } = useTranslation();
  const roles = videoModeRoles(modeKey);
  if (!roles.length) {
    return (
      <EmptyInline>
        <Type className="mr-1 inline size-3 align-[-2px]" />
        {t("admin.channels.schemaPreview.noMaterial")}
      </EmptyInline>
    );
  }
  const blocks: ReactNode[] = [];
  for (const sourceKey of uniqueValues(roles.map((role) => role.source))) {
    const sourceRoles = roles.filter((role) => role.source === sourceKey);
    if (sourceKey === "refImages") {
      const max = videoModeMaxImages(videoModes, modeKey);
      if (max > 1 && sourceRoles.length === 1) {
        const role = sourceRoles[0]!;
        blocks.push(
          <div key={sourceKey} className="rounded-lg border border-dashed px-3 py-2">
            <div className="text-[11px] font-medium">
              {videoRoleLabel(t, role.key)}{" "}
              <span className="font-normal text-muted-foreground">
                {t("admin.channels.schemaPreview.maxImages", { count: max })}
              </span>
            </div>
            <div className="mt-1 flex items-center gap-1.5 rounded-md border bg-background px-2 py-1.5 text-xs text-muted-foreground">
              <PictureOutlined className="size-3.5 shrink-0" />
              {t("admin.channels.schemaPreview.pickRefImagesCount", { max })}
            </div>
          </div>,
        );
      } else if (max > 1 && sourceRoles.length > 1) {
        blocks.push(
          <div key={sourceKey} className="grid gap-2 sm:grid-cols-2">
            {sourceRoles.map((role) => (
              <SampleSlot key={role.key} role={role} />
            ))}
          </div>,
        );
      } else {
        const role = sourceRoles[0]!;
        blocks.push(<SampleSlot key={sourceKey} role={role} />);
      }
      continue;
    }
    if (sourceKey === "refVideos" && sourceRoles.some((role) => role.key === "input_video")) {
      const role = sourceRoles.find((item) => item.key === "input_video")!;
      blocks.push(<SampleSlot key={sourceKey} role={role} />);
      continue;
    }
    const role = sourceRoles[0]!;
    blocks.push(
      <div key={sourceKey} className="rounded-lg border border-dashed px-3 py-2">
        <div className="text-[11px] font-medium">
          {videoRoleLabel(t, role.key)}{" "}
          <span className="font-normal text-muted-foreground">{t("admin.channels.schemaPreview.multiSelectable")}</span>
        </div>
        <div className="mt-1 flex items-center gap-1.5 rounded-md border bg-background px-2 py-1.5 text-xs text-muted-foreground">
          <SourceIcon sourceKey={sourceKey} />
          {t("admin.channels.schemaPreview.pickRef", { label: videoSourceLabelOf(t, sourceKey) })}
        </div>
      </div>,
    );
  }
  return <div className="space-y-2">{blocks}</div>;
}

function FieldPreview({
  capability,
  field,
}: {
  capability: ChannelCapability;
  field: ParamField;
}) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const label = schemaFieldLabel(t, capability, field, locale);
  let control: ReactNode;
  if (field.type === "select" || field.type === "segmented") {
    const options = field.options ?? [];
    control = options.length ? (
      <div className="flex flex-wrap gap-1.5">
        {options.map((option) => {
          const active = sameOption(option, field.default);
          return (
            <span
              key={String(option)}
              className={cn(
                "rounded-md border px-1.5 py-0.5 text-[11px]",
                active ? "border-primary bg-primary/10 font-medium text-primary" : "bg-background text-muted-foreground",
              )}
            >
              {schemaOptionLabel(t, capability, field.key, option, field, locale)}
            </span>
          );
        })}
      </div>
    ) : (
      <div className="text-[11px] text-muted-foreground">{t("admin.channels.schemaPreview.noOptions")}</div>
    );
  } else if (field.type === "slider" || field.type === "number") {
    control = (
      <div className="flex flex-wrap items-baseline gap-1.5 text-xs">
        <span className="font-medium">{String(field.default ?? "—")}</span>
        {field.unit ? <span className="text-[11px] text-muted-foreground">{field.unit}</span> : null}
        {field.type === "slider" ? (
          <span className="text-[11px] text-muted-foreground">
            {t("admin.channels.schemaPreview.range", {
              min: field.min ?? "—",
              max: field.max ?? "—",
            })}
          </span>
        ) : null}
      </div>
    );
  } else if (field.type === "switch") {
    control = (
      <span
        className={cn(
          "inline-flex items-center gap-1.5 text-[11px]",
          field.default ? "text-primary" : "text-muted-foreground",
        )}
      >
        <span
          className={cn(
            "relative inline-flex h-3.5 w-6 items-center rounded-full border",
            field.default ? "bg-primary" : "bg-muted",
          )}
        >
          <span
            className={cn(
              "absolute size-2.5 rounded-full bg-background transition-transform",
              field.default ? "translate-x-3" : "translate-x-0.5",
            )}
          />
        </span>
        {field.default ? t("admin.channels.schemaPreview.switchOn") : t("admin.channels.schemaPreview.switchOff")}
      </span>
    );
  } else if (field.type === "text" || field.type === "textarea") {
    const text = typeof field.default === "string" ? field.default : "";
    control = (
      <div className="space-y-1">
        <div
          className={cn(
            "rounded-md border bg-background px-2 py-1.5 text-xs",
            field.type === "textarea" ? "min-h-[44px] whitespace-pre-wrap break-words" : "truncate",
            !text && "text-muted-foreground",
          )}
        >
          {text || "—"}
        </div>
        {typeof field.maxLength === "number" ? (
          <div className="text-[11px] text-muted-foreground">
            {t("admin.channels.schemaPreview.maxLength", { count: field.maxLength })}
          </div>
        ) : null}
      </div>
    );
  } else if (field.type === "refImages" || field.type === "refVideos" || field.type === "refAudios") {
    const kind = field.type === "refImages" ? "image" : field.type === "refVideos" ? "video" : "audio";
    const sourceKey: VideoSourceKey = field.type === "refImages" ? "refImages" : field.type === "refVideos" ? "refVideos" : "refAudios";
    control = (
      <div className="inline-flex items-center gap-1.5 rounded-md border bg-background px-2 py-1 text-[11px] text-muted-foreground">
        <SourceIcon sourceKey={sourceKey} />
        {t("admin.channels.schemaPreview.pickRefKind", { kind: refKindShortLabel(t, kind) })}
      </div>
    );
  } else {
    control = <div className="text-xs">{String(field.default ?? "")}</div>;
  }
  return (
    <div className="grid gap-1 sm:grid-cols-[minmax(0,140px)_minmax(0,1fr)] sm:items-center sm:gap-3">
      <div className="text-xs font-medium">
        {label} <span className="font-mono text-[10px] font-normal text-muted-foreground">{field.key}</span>
      </div>
      <div className="min-w-0">{control}</div>
    </div>
  );
}

interface Props {
  capability: ChannelCapability;
  schema: ParamSchema;
  videoModes?: VideoModes | null;
  /** 当前选中的视频模式（仅在模型开放的模式内生效） */
  activeVideoMode?: string | null;
  /** 交互模式：已上线模式可点击切换；非交互模式仅静态展示默认模式 */
  interactive?: boolean;
  onSelectVideoMode?: (modeKey: string) => void;
  className?: string;
}

/** 前台参数表单预览：按渠道模型开放的前台字段与视频模式生成（渠道模型抽屉与前台预览共用）。 */
export function ChannelSchemaPreview({
  capability,
  schema,
  videoModes,
  activeVideoMode,
  interactive = false,
  onSelectVideoMode,
  className,
}: Props) {
  const { t } = useTranslation();
  const managedKeys = new Set(
    (CANONICAL_FIELDS[capability] ?? []).filter((field) => field.managedByModes).map((field) => field.key),
  );
  const fields = (schema?.fields ?? []).filter((field) => !managedKeys.has(field.key));

  let videoBlock: ReactNode = null;
  if (capability === "video") {
    const vm = normalizeVideoModes(videoModes);
    const active =
      activeVideoMode && vm.supported.includes(activeVideoMode)
        ? activeVideoMode
        : interactive
          ? null
          : vm.default;
    const activeMode = active ? videoModeByKey(active) : null;
    videoBlock = (
      <div className="space-y-2">
        <div className="text-xs font-medium">
          {t("admin.channels.schemaPreview.videoModesLabel")}{" "}
          <span className="font-normal text-muted-foreground">
            {t("admin.channels.schemaPreview.videoModesCount", { count: vm.supported.length })}
          </span>
        </div>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label={t("admin.channels.schemaPreview.videoModesAria")}>
          {vm.supported.map((key) => {
            const mode = VIDEO_MODES.find((item) => item.key === key);
            if (!mode) return null;
            const planned = mode.status !== "live";
            const isActive = key === active;
            const label = videoModeLabelOf(t, key);
            const content = (
              <>
                {label}
                {planned ? (
                  <span className="ml-1 rounded bg-muted px-1 text-[10px] font-normal text-muted-foreground">
                    {t("admin.channels.videoModes.plannedBadge")}
                  </span>
                ) : null}
              </>
            );
            const chipClass = cn(
              "inline-flex items-center rounded-md border px-2 py-1 text-xs transition-colors",
              isActive
                ? "border-primary bg-primary/10 font-medium text-primary"
                : "border-border bg-background text-muted-foreground",
              planned && "opacity-60",
            );
            if (interactive && !planned) {
              return (
                <Button
                  key={key}
                  type="button"
                  variant="outline"
                  size="xs"
                  aria-pressed={isActive}
                  className={cn(chipClass, "h-auto px-2 py-1 font-normal")}
                  onClick={() => onSelectVideoMode?.(key)}
                >
                  {content}
                </Button>
              );
            }
            if (interactive) {
              return (
                <Tooltip key={key}>
                  <TooltipTrigger asChild>
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      disabled
                      aria-pressed={isActive}
                      className={cn(chipClass, "h-auto px-2 py-1 font-normal")}
                    >
                      {content}
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{t("admin.channels.schemaPreview.plannedTip")}</TooltipContent>
                </Tooltip>
              );
            }
            return (
              <span key={key} aria-pressed={isActive} className={chipClass}>
                {content}
              </span>
            );
          })}
        </div>
        <div className="space-y-2">
          {!active ? (
            <EmptyInline>
              {vm.supported.length
                ? t("admin.channels.schemaPreview.onlyPlannedModes")
                : t("admin.channels.schemaPreview.noCommonVideoMode")}
            </EmptyInline>
          ) : (
            <>
              {activeMode && activeMode.status !== "live" ? (
                <EmptyInline>
                  {t("admin.channels.schemaPreview.plannedModeHint", { label: videoModeLabelOf(t, activeMode.key) })}
                </EmptyInline>
              ) : null}
              <VideoModeInputs videoModes={vm} modeKey={active} />
            </>
          )}
        </div>
      </div>
    );
  }

  const fieldsNode = fields.length ? (
    <div className="space-y-2.5">
      {fields.map((field) => (
        <FieldPreview key={field.key} capability={capability} field={field} />
      ))}
    </div>
  ) : null;

  if (!videoBlock && !fieldsNode) {
    return (
      <div
        className={cn(
          "flex items-center gap-2 rounded-lg border border-dashed px-3 py-3 text-xs text-muted-foreground",
          className,
        )}
      >
        <SnippetsOutlined className="size-4 shrink-0" />
        <span>{t("admin.channels.schemaPreview.empty")}</span>
      </div>
    );
  }

  return (
    <div className={cn("space-y-3 rounded-lg border bg-muted/20 p-3", className)}>
      {videoBlock}
      {fieldsNode}
    </div>
  );
}

