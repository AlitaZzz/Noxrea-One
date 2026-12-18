"use client";

import {
  isPromptOutputType,
  isPromptSurface,
  normalizePromptPlacements,
  PROMPT_OUTPUT_TYPES,
  PROMPT_SURFACE_IDS,
  type PromptOutputType,
  type PromptSurface,
} from "@leosa/shared/prompt-catalog";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Fragment, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  CaretDownOutlined,
  CaretUpOutlined,
  ClockCircleOutlined,
  CopyOutlined,
  DeleteOutlined,
  EditOutlined,
  InfoCircleOutlined,
  LockOutlined,
  PictureOutlined,
  PlusOutlined,
  promptTemplateIconOf,
  SearchOutlined,
  SnippetsOutlined,
  Type,
  UndoOutlined,
  VideoCameraOutlined,
} from "@/components/ui/AppIcon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import ConfirmModal from "@/components/ui/ConfirmModal";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAppFeedback } from "@/components/ui/use-app-feedback";
import { cn } from "@/lib/utils";

import { adminApi, adminErrorMessage } from "../api";
import { formatCount } from "../format";
import {
  localizeBilingual,
  outputLabelOf,
  type PromptTemplateEditorMode,
  sortPromptGroups,
  sortPromptTemplates,
  templateMatchesQuery,
} from "../prompt-templates-meta";
import type { AdminFeaturePromptItem, AdminPromptTemplate } from "../types";
import { AdminErrorState } from "./AdminErrorState";
import { AdminFeaturePromptSheet } from "./AdminFeaturePromptSheet";
import { AdminPageHeader } from "./AdminPageHeader";
import { AdminPromptGroupSheet } from "./AdminPromptGroupSheet";
import { AdminPromptTemplateEditorSheet } from "./AdminPromptTemplateEditorSheet";
import { AdminRefreshButton } from "./AdminRefreshButton";
import { PromptSurfaceChip } from "./PromptSurfaceChip";

const PROMPT_TEMPLATES_QUERY_KEY = ["admin", "prompt-templates"] as const;
const FEATURE_PROMPTS_QUERY_KEY = ["admin", "prompt-features"] as const;

type PageTab = "canvas" | "feature";
type OutputFilter = "all" | PromptOutputType;
type SurfaceFilter = "all" | PromptSurface | "none";
const UNGROUPED_FILTER = "__ungrouped__";

interface EditorState {
  mode: PromptTemplateEditorMode;
  sourceId: string | null;
  session: number;
}

function contentLines(text: string): number {
  return text ? text.split("\n").length : 0;
}

function highlightPlaceholders(text: string) {
  const parts = text.split(/(\{\{[A-Za-z0-9_]+\}\})/g);
  return parts.map((part, index) =>
    /^\{\{[A-Za-z0-9_]+\}\}$/.test(part) ? (
      <span key={index} className="rounded bg-primary/10 px-0.5 font-medium text-primary">
        {part}
      </span>
    ) : (
      <span key={index}>{part}</span>
    ),
  );
}

function PromptTableSkeleton({ feature = false }: { feature?: boolean }) {
  return (
    <div className="scrollbar-ui overflow-x-auto">
      <table className={cn("w-full text-sm", feature ? "min-w-[860px]" : "min-w-[980px]")}>
        <thead>
          <tr>
            {Array.from({ length: 7 }, (_, index) => (
              <th key={index} className="h-9 px-4 text-left">
                <Skeleton className="h-3 w-16" />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: 6 }, (_, row) => (
            <tr key={row} className="border-t">
              <td className="px-4 py-3">
                <Skeleton className="size-4 rounded" />
              </td>
              <td className="px-4 py-3">
                <div className="flex items-center gap-2.5">
                  <Skeleton className="size-8 rounded-md" />
                  <div className="flex flex-col gap-1.5">
                    <Skeleton className="h-3.5 w-28" />
                    <Skeleton className="h-3 w-36" />
                  </div>
                </div>
              </td>
              <td className="px-4 py-3">
                <Skeleton className="h-4 w-14 rounded-md" />
              </td>
              <td className="px-4 py-3">
                <Skeleton className="h-3.5 w-24" />
              </td>
              <td className="px-4 py-3">
                <Skeleton className="h-4 w-20 rounded-md" />
              </td>
              <td className="px-4 py-3">
                <Skeleton className="h-4 w-14 rounded-md" />
              </td>
              <td className="px-4 py-3">
                <div className="flex justify-end gap-1.5">
                  <Skeleton className="h-6 w-14 rounded-md" />
                  <Skeleton className="h-6 w-14 rounded-md" />
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** 提示词模板管理页（/admin/prompt-templates）：画布模板与功能提示词两个页签。 */
export function AdminPromptTemplatesPage() {
  const { t, i18n } = useTranslation();
  const { message, notification } = useAppFeedback();
  const queryClient = useQueryClient();
  const sessionRef = useRef(0);

  const [activeTab, setActiveTab] = useState<PageTab>("canvas");

  const templatesQuery = useQuery({
    queryKey: PROMPT_TEMPLATES_QUERY_KEY,
    queryFn: () => adminApi.listPromptTemplates(),
    staleTime: 0,
  });
  const featuresQuery = useQuery({
    queryKey: FEATURE_PROMPTS_QUERY_KEY,
    queryFn: () => adminApi.listFeaturePrompts(),
    staleTime: 0,
  });

  const data = templatesQuery.data;
  const groups = data?.groups ?? [];
  const templates = data?.templates ?? [];
  const features = featuresQuery.data?.prompts ?? [];

  const [search, setSearch] = useState("");
  const [groupFilter, setGroupFilter] = useState<string>("all");
  const [outputFilter, setOutputFilter] = useState<OutputFilter>("all");
  const [surfaceFilter, setSurfaceFilter] = useState<SurfaceFilter>("all");
  const [expandedIds, setExpandedIds] = useState<string[]>([]);

  const [editor, setEditor] = useState<EditorState | null>(null);
  const [groupSheetOpen, setGroupSheetOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<AdminPromptTemplate | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [featureEditor, setFeatureEditor] = useState<AdminFeaturePromptItem | null>(null);

  const sortedGroups = sortPromptGroups(groups);
  const groupById = new Map(groups.map((group) => [group.id, group]));
  const sortedTemplates = sortPromptTemplates(templates, sortedGroups);

  // 分组筛选指向的分组已不存在（例如刚删除空分组）时按「全部分组」处理，避免在渲染中写状态
  const activeGroupFilter =
    data &&
    groupFilter !== "all" &&
    groupFilter !== UNGROUPED_FILTER &&
    !groups.some((group) => group.id === groupFilter)
      ? "all"
      : groupFilter;

  const hasFilters =
    search.trim() !== "" ||
    activeGroupFilter !== "all" ||
    outputFilter !== "all" ||
    surfaceFilter !== "all";

  const filteredTemplates = sortedTemplates.filter((template) => {
    if (activeGroupFilter === UNGROUPED_FILTER) {
      if (template.group !== null) return false;
    } else if (activeGroupFilter !== "all" && template.group !== activeGroupFilter) {
      return false;
    }
    if (outputFilter !== "all" && template.outputType !== outputFilter) return false;
    if (surfaceFilter === "none") {
      if (template.placements.length > 0) return false;
    } else if (surfaceFilter !== "all" && !template.placements.includes(surfaceFilter)) {
      return false;
    }
    return templateMatchesQuery(
      template,
      template.group ? groupById.get(template.group) : undefined,
      search,
      t,
    );
  });

  const resetFilters = () => {
    setSearch("");
    setGroupFilter("all");
    setOutputFilter("all");
    setSurfaceFilter("all");
  };

  const toggleExpanded = (key: string) => {
    setExpandedIds((prev) =>
      prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key],
    );
  };

  const openEditor = (mode: PromptTemplateEditorMode, sourceId: string | null = null) => {
    sessionRef.current += 1;
    setEditor({ mode, sourceId, session: sessionRef.current });
  };

  const refreshCatalog = async () => {
    await queryClient.invalidateQueries({ queryKey: PROMPT_TEMPLATES_QUERY_KEY });
  };

  const refreshFeatures = async () => {
    await queryClient.invalidateQueries({ queryKey: FEATURE_PROMPTS_QUERY_KEY });
  };

  const handleTemplateSaved = async (template: AdminPromptTemplate) => {
    await refreshCatalog();
    const name = localizeBilingual(template.label, i18n.language);
    message.success(t("admin.promptTemplates.messages.saved", { name }));
    setEditor(null);
  };

  const handleConfirmDelete = async () => {
    const target = pendingDelete;
    if (!target || deleting) return;
    setDeleting(true);
    try {
      await adminApi.deletePromptTemplate(target.id);
      await refreshCatalog();
      message.success(
        t("admin.promptTemplates.messages.deleted", {
          name: localizeBilingual(target.label, i18n.language),
        }),
      );
      setExpandedIds((prev) => prev.filter((id) => id !== target.id));
      setPendingDelete(null);
    } catch (error) {
      notification.error({
        title: t("admin.errors.actionFailed"),
        description: adminErrorMessage(error),
      });
      setPendingDelete(null);
      await refreshCatalog();
    } finally {
      setDeleting(false);
    }
  };

  const handleFeatureSaved = async (prompt: AdminFeaturePromptItem) => {
    await refreshFeatures();
    message.success(
      t("admin.promptTemplates.messages.featureSaved", {
        name: localizeBilingual(prompt.name, i18n.language),
      }),
    );
    setFeatureEditor(null);
  };

  const activeQuery = activeTab === "canvas" ? templatesQuery : featuresQuery;
  const handleRefresh = () => {
    void activeQuery.refetch();
  };

  const headerDescription =
    activeTab === "canvas"
      ? data
        ? t("admin.promptTemplates.descriptionCanvas", {
            groups: formatCount(groups.length),
            templates: formatCount(templates.length),
          })
        : t("admin.promptTemplates.descriptionCanvasBase")
      : featuresQuery.data
        ? t("admin.promptTemplates.descriptionFeature", {
            count: formatCount(features.length),
          })
        : t("admin.promptTemplates.descriptionFeatureBase");

  const handleTabChange = (value: string) => {
    if (value !== "canvas" && value !== "feature") return;
    setActiveTab(value);
    setExpandedIds([]);
  };

  const renderCanvasTab = () => {
    if (templatesQuery.isPending) {
      return (
        <Card className="min-w-0 gap-0 overflow-hidden py-0 shadow-none">
          <div className="flex flex-wrap items-center gap-2 border-b px-4 py-3">
            <Skeleton className="h-8 w-full max-w-[280px] sm:w-[260px]" />
            <Skeleton className="h-8 w-[128px]" />
            <Skeleton className="h-8 w-[120px]" />
            <Skeleton className="h-8 w-[128px]" />
          </div>
          <PromptTableSkeleton />
        </Card>
      );
    }

    if (templatesQuery.isError && !data) {
      return (
        <Card className="min-w-0 gap-0 overflow-hidden py-0 shadow-none">
          <div className="p-4">
            <AdminErrorState
              error={templatesQuery.error}
              onRetry={() => void templatesQuery.refetch()}
              retrying={templatesQuery.isFetching}
            />
          </div>
        </Card>
      );
    }

    const emptyIsFiltered = hasFilters && templates.length > 0;

    return (
      <Card className="min-w-0 gap-0 overflow-hidden py-0 shadow-none">
        <div className="flex flex-wrap items-center gap-2 border-b px-4 py-3">
          <div className="relative min-w-[200px] flex-1 sm:max-w-[300px]">
            <SearchOutlined className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-sm text-muted-foreground" />
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={t("admin.promptTemplates.toolbar.searchPlaceholder")}
              aria-label={t("admin.promptTemplates.toolbar.searchLabel")}
              className="h-8 pl-8 text-[13px]"
            />
          </div>

          <Select
            value={activeGroupFilter}
            onValueChange={(value) => setGroupFilter(value)}
          >
            <SelectTrigger
              size="sm"
              className="w-[136px] text-[13px]"
              aria-label={t("admin.promptTemplates.toolbar.groupFilter")}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("admin.promptTemplates.toolbar.allGroups")}</SelectItem>
              <SelectItem value={UNGROUPED_FILTER}>
                {t("admin.promptTemplates.table.notGrouped")}
              </SelectItem>
              {sortedGroups.map((group) => (
                <SelectItem key={group.id} value={group.id}>
                  {localizeBilingual(group.label, i18n.language)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select
            value={outputFilter}
            onValueChange={(value) => {
              if (value === "all" || isPromptOutputType(value)) {
                setOutputFilter(value);
              }
            }}
          >
            <SelectTrigger
              size="sm"
              className="w-[124px] text-[13px]"
              aria-label={t("admin.promptTemplates.toolbar.outputFilter")}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("admin.promptTemplates.toolbar.allOutputs")}</SelectItem>
              {PROMPT_OUTPUT_TYPES.map((outputType) => (
                <SelectItem key={outputType} value={outputType}>
                  {outputLabelOf(outputType, t)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select
            value={surfaceFilter}
            onValueChange={(value) => {
              if (value === "all" || value === "none" || isPromptSurface(value)) {
                setSurfaceFilter(value);
              }
            }}
          >
            <SelectTrigger
              size="sm"
              className="w-[152px] text-[13px]"
              aria-label={t("admin.promptTemplates.toolbar.surfaceFilter")}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">
                {t("admin.promptTemplates.toolbar.allSurfaces")}
              </SelectItem>
              {PROMPT_SURFACE_IDS.map((surface) => (
                <SelectItem key={surface} value={surface}>
                  {t(`admin.promptTemplates.surfaces.${surface}.short`)}
                </SelectItem>
              ))}
              <SelectItem value="none">{t("admin.promptTemplates.toolbar.unplaced")}</SelectItem>
            </SelectContent>
          </Select>

          {hasFilters && (
            <Button variant="ghost" size="sm" onClick={resetFilters}>
              <UndoOutlined />
              {t("admin.promptTemplates.toolbar.reset")}
            </Button>
          )}

          <div className="ml-auto text-xs whitespace-nowrap text-muted-foreground">
            {hasFilters
              ? t("admin.promptTemplates.toolbar.countFiltered", {
                  filtered: formatCount(filteredTemplates.length),
                  total: formatCount(templates.length),
                })
              : t("admin.promptTemplates.toolbar.countTotal", {
                  total: formatCount(templates.length),
                })}
          </div>
        </div>

        {templatesQuery.isError && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 border-b border-destructive/30 bg-destructive/5 px-4 py-2 text-xs text-destructive"
          >
            <span>{adminErrorMessage(templatesQuery.error)}</span>
            <Button variant="ghost" size="xs" onClick={() => void templatesQuery.refetch()}>
              {t("admin.common.retry")}
            </Button>
          </div>
        )}

        <div className="scrollbar-ui overflow-x-auto">
          <table className="w-full min-w-[980px] text-sm">
            <thead>
              <tr className="text-xs text-muted-foreground">
                <th className="h-9 w-10 px-3 text-left font-medium">
                  <span className="sr-only">
                    {t("admin.promptTemplates.columns.expand")}
                  </span>
                </th>
                <th className="h-9 px-4 text-left font-medium">
                  {t("admin.promptTemplates.columns.template")}
                </th>
                <th className="h-9 px-4 text-left font-medium">
                  {t("admin.promptTemplates.columns.output")}
                </th>
                <th className="h-9 px-4 text-left font-medium">
                  {t("admin.promptTemplates.columns.group")}
                </th>
                <th className="h-9 px-4 text-left font-medium">
                  {t("admin.promptTemplates.columns.placements")}
                </th>
                <th className="h-9 px-4 text-left font-medium">
                  {t("admin.promptTemplates.columns.identity")}
                </th>
                <th className="h-9 px-4 text-right font-medium">
                  {t("admin.promptTemplates.columns.actions")}
                </th>
              </tr>
            </thead>
            <tbody>
              {filteredTemplates.length === 0 ? (
                <tr className="border-t">
                  <td colSpan={7} className="px-4 py-14 text-center">
                    <div className="text-[13px] font-medium">
                      {t(
                        emptyIsFiltered
                          ? "admin.promptTemplates.table.emptyFilteredTitle"
                          : "admin.promptTemplates.table.emptyLibraryTitle",
                      )}
                    </div>
                    <div className="mt-1 text-xs text-muted-foreground">
                      {t(
                        emptyIsFiltered
                          ? "admin.promptTemplates.table.emptyFilteredDesc"
                          : "admin.promptTemplates.table.emptyLibraryDesc",
                      )}
                    </div>
                    {emptyIsFiltered && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="mt-3"
                        onClick={resetFilters}
                      >
                        <UndoOutlined />
                        {t("admin.promptTemplates.table.resetFilters")}
                      </Button>
                    )}
                  </td>
                </tr>
              ) : (
                filteredTemplates.map((template) => {
                  const expanded = expandedIds.includes(template.id);
                  const group = template.group ? groupById.get(template.group) : undefined;
                  const groupName = group
                    ? localizeBilingual(group.label, i18n.language)
                    : t("admin.promptTemplates.table.notGrouped");
                  const groupSub = group
                    ? t("admin.promptTemplates.table.groupMeta", {
                        column: group.column,
                        order: template.order,
                      })
                    : t("admin.promptTemplates.table.groupMetaNoGroup");
                  const Icon = promptTemplateIconOf(template.iconKey);
                  const name =
                    localizeBilingual(template.label, i18n.language) || template.id;
                  const placements = normalizePromptPlacements(template.placements);
                  const outputVisual =
                    template.outputType === "image"
                      ? {
                          Icon: PictureOutlined,
                          className:
                            "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300",
                        }
                      : template.outputType === "video"
                        ? {
                            Icon: VideoCameraOutlined,
                            className:
                              "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
                          }
                        : {
                            Icon: Type,
                            className:
                              "border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300",
                          };
                  const OutputIcon = outputVisual.Icon;
                  return (
                    <Fragment key={template.id}>
                      <tr className="border-t transition-colors hover:bg-muted/30">
                        <td className="px-3 py-2.5 align-top">
                          <Button
                            variant="ghost"
                            size="icon-xs"
                            aria-expanded={expanded}
                            aria-label={t(
                              expanded
                                ? "admin.promptTemplates.table.collapse"
                                : "admin.promptTemplates.table.expand",
                              { name },
                            )}
                            onClick={() => toggleExpanded(template.id)}
                          >
                            {expanded ? <CaretUpOutlined /> : <CaretDownOutlined />}
                          </Button>
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="flex items-center gap-2.5">
                            <span className="flex size-8 shrink-0 items-center justify-center rounded-md border bg-muted/40 text-foreground">
                              <Icon className="shrink-0" style={{ fontSize: 17 }} />
                            </span>
                            <div className="min-w-0">
                              <div className="max-w-[180px] truncate text-[13px] font-medium">
                                {name}
                              </div>
                              <div className="max-w-[220px] truncate text-xs text-muted-foreground">
                                <span className="font-mono">{template.id}</span>
                                {" · "}
                                {template.label.en}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-2.5">
                          <span
                            className={cn(
                              "inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] whitespace-nowrap",
                              outputVisual.className,
                            )}
                          >
                            <OutputIcon className="size-3" />
                            {outputLabelOf(template.outputType, t)}
                          </span>
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="text-[13px]">{groupName}</div>
                          <div className="text-xs whitespace-nowrap text-muted-foreground tabular-nums">
                            {groupSub}
                          </div>
                        </td>
                        <td className="px-4 py-2.5">
                          {placements.length > 0 ? (
                            <div className="flex flex-wrap items-center gap-1">
                              {placements.map((surface) => (
                                <PromptSurfaceChip key={surface} surface={surface} />
                              ))}
                            </div>
                          ) : (
                            <span className="text-xs text-muted-foreground">
                              {t("admin.promptTemplates.table.unplaced")}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2.5">
                          {template.isBuiltin ? (
                            <Badge variant="secondary" className="gap-1">
                              <LockOutlined className="size-3" />
                              {t("admin.promptTemplates.table.builtin")}
                            </Badge>
                          ) : (
                            <Badge variant="outline">
                              {t("admin.promptTemplates.table.custom")}
                            </Badge>
                          )}
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="flex items-center justify-end gap-1">
                            <Button
                              variant="ghost"
                              size="xs"
                              onClick={() => openEditor("edit", template.id)}
                            >
                              <EditOutlined />
                              {t("admin.promptTemplates.actions.edit")}
                            </Button>
                            <Button
                              variant="ghost"
                              size="xs"
                              onClick={() => openEditor("duplicate", template.id)}
                            >
                              <CopyOutlined />
                              {t("admin.promptTemplates.actions.duplicate")}
                            </Button>
                            <Button
                              variant="ghost"
                              size="xs"
                              className={
                                template.isBuiltin
                                  ? undefined
                                  : "text-destructive hover:text-destructive"
                              }
                              disabled={template.isBuiltin}
                              aria-label={
                                template.isBuiltin
                                  ? t("admin.promptTemplates.table.deleteBuiltinAria")
                                  : t("admin.promptTemplates.actions.delete")
                              }
                              title={
                                template.isBuiltin
                                  ? t("admin.promptTemplates.table.deleteBuiltinAria")
                                  : undefined
                              }
                              onClick={() => setPendingDelete(template)}
                            >
                              {template.isBuiltin ? <LockOutlined /> : <DeleteOutlined />}
                              {t("admin.promptTemplates.actions.delete")}
                            </Button>
                          </div>
                        </td>
                      </tr>
                      {expanded && (
                        <tr className="border-t bg-muted/20">
                          <td colSpan={7} className="px-4 py-3">
                            <div className="rounded-lg border bg-background">
                              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-3 py-2 text-xs text-muted-foreground">
                                <span className="font-medium text-foreground">
                                  {t("admin.promptTemplates.table.expandTitle")}
                                </span>
                                <span className="inline-flex items-center gap-1 tabular-nums">
                                  <ClockCircleOutlined className="size-3" />
                                  {t("admin.promptTemplates.table.expandStats", {
                                    chars: formatCount(template.template.length),
                                    lines: formatCount(contentLines(template.template)),
                                  })}
                                </span>
                                <code className="ml-auto rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] break-all text-foreground">
                                  {`@[preset:${template.id}]`}
                                </code>
                              </div>
                              <pre className="scrollbar-ui max-h-80 overflow-auto p-3 font-mono text-xs leading-relaxed break-words whitespace-pre-wrap">
                                {template.template}
                              </pre>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="flex items-start gap-2 border-t px-4 py-3 text-[11px] leading-relaxed text-muted-foreground">
          <InfoCircleOutlined className="mt-0.5 size-3.5 shrink-0" />
          <span>{t("admin.promptTemplates.tableFoot.canvas")}</span>
        </div>
      </Card>
    );
  };

  const renderFeatureTab = () => {
    if (featuresQuery.isPending) {
      return (
        <Card className="min-w-0 gap-0 overflow-hidden py-0 shadow-none">
          <div className="border-b px-4 py-3">
            <Skeleton className="h-4 w-48" />
            <Skeleton className="mt-2 h-3 w-full max-w-xl" />
          </div>
          <PromptTableSkeleton feature />
        </Card>
      );
    }

    if (featuresQuery.isError && !featuresQuery.data) {
      return (
        <Card className="min-w-0 gap-0 overflow-hidden py-0 shadow-none">
          <div className="p-4">
            <AdminErrorState
              error={featuresQuery.error}
              onRetry={() => void featuresQuery.refetch()}
              retrying={featuresQuery.isFetching}
            />
          </div>
        </Card>
      );
    }

    return (
      <Card className="min-w-0 gap-0 overflow-hidden py-0 shadow-none">
        <div className="flex items-start gap-2.5 border-b bg-muted/20 px-4 py-3">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
            <SnippetsOutlined className="size-4" />
          </span>
          <div className="min-w-0">
            <div className="text-[13px] font-medium">
              {t("admin.promptTemplates.feature.introTitle")}
            </div>
            <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
              {t("admin.promptTemplates.feature.introDesc")}
            </p>
          </div>
        </div>

        {featuresQuery.isError && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 border-b border-destructive/30 bg-destructive/5 px-4 py-2 text-xs text-destructive"
          >
            <span>{adminErrorMessage(featuresQuery.error)}</span>
            <Button variant="ghost" size="xs" onClick={() => void featuresQuery.refetch()}>
              {t("admin.common.retry")}
            </Button>
          </div>
        )}

        <div className="scrollbar-ui overflow-x-auto">
          <table className="w-full min-w-[860px] text-sm">
            <thead>
              <tr className="text-xs text-muted-foreground">
                <th className="h-9 w-10 px-3 text-left font-medium">
                  <span className="sr-only">
                    {t("admin.promptTemplates.columns.expand")}
                  </span>
                </th>
                <th className="h-9 px-4 text-left font-medium">
                  {t("admin.promptTemplates.columns.feature")}
                </th>
                <th className="h-9 px-4 text-left font-medium">
                  {t("admin.promptTemplates.columns.consumer")}
                </th>
                <th className="h-9 px-4 text-left font-medium">
                  {t("admin.promptTemplates.columns.placeholders")}
                </th>
                <th className="h-9 px-4 text-left font-medium">
                  {t("admin.promptTemplates.columns.body")}
                </th>
                <th className="h-9 px-4 text-left font-medium">
                  {t("admin.promptTemplates.columns.identity")}
                </th>
                <th className="h-9 px-4 text-right font-medium">
                  {t("admin.promptTemplates.columns.actions")}
                </th>
              </tr>
            </thead>
            <tbody>
              {features.length === 0 ? (
                <tr className="border-t">
                  <td colSpan={7} className="px-4 py-14 text-center">
                    <div className="text-[13px] font-medium">
                      {t("admin.promptTemplates.table.emptyLibraryTitle")}
                    </div>
                    <div className="mt-1 text-xs text-muted-foreground">
                      {t("admin.promptTemplates.table.emptyLibraryDesc")}
                    </div>
                  </td>
                </tr>
              ) : (
                features.map((feature) => {
                  const expandKey = `feature:${feature.id}`;
                  const expanded = expandedIds.includes(expandKey);
                  const name =
                    localizeBilingual(feature.name, i18n.language) || feature.id;
                  const consumer =
                    localizeBilingual(feature.consumer, i18n.language) || feature.id;
                  return (
                    <Fragment key={feature.id}>
                      <tr className="border-t transition-colors hover:bg-muted/30">
                        <td className="px-3 py-2.5 align-top">
                          <Button
                            variant="ghost"
                            size="icon-xs"
                            aria-expanded={expanded}
                            aria-label={t(
                              expanded
                                ? "admin.promptTemplates.table.collapseFeature"
                                : "admin.promptTemplates.table.expandFeature",
                              { name },
                            )}
                            onClick={() => toggleExpanded(expandKey)}
                          >
                            {expanded ? <CaretUpOutlined /> : <CaretDownOutlined />}
                          </Button>
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="flex items-center gap-2.5">
                            <span className="flex size-8 shrink-0 items-center justify-center rounded-md border bg-muted/40 text-muted-foreground">
                              <SnippetsOutlined style={{ fontSize: 16 }} />
                            </span>
                            <div className="min-w-0">
                              <div className="max-w-[180px] truncate text-[13px] font-medium">
                                {name}
                              </div>
                              <div className="max-w-[220px] truncate text-xs text-muted-foreground">
                                <span className="font-mono">{feature.id}</span>
                                {" · "}
                                {feature.name.en}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="text-[13px]">{consumer}</div>
                          <div className="text-xs text-muted-foreground">
                            {t("admin.promptTemplates.table.featureCalls")}
                          </div>
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="flex flex-wrap gap-1">
                            {feature.required.map((key) => (
                              <code
                                key={key}
                                className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] whitespace-nowrap text-muted-foreground"
                              >
                                {`{{${key}}}`}
                              </code>
                            ))}
                          </div>
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="text-[13px] whitespace-nowrap tabular-nums">
                            {t("admin.promptTemplates.table.featureChars", {
                              chars: formatCount(feature.template.length),
                            })}
                          </div>
                          <div className="text-xs whitespace-nowrap text-muted-foreground tabular-nums">
                            {t("admin.promptTemplates.table.featureLines", {
                              lines: formatCount(contentLines(feature.template)),
                            })}
                          </div>
                        </td>
                        <td className="px-4 py-2.5">
                          <Badge variant="secondary" className="gap-1">
                            <LockOutlined className="size-3" />
                            {t("admin.promptTemplates.feature.systemFixed")}
                          </Badge>
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="flex items-center justify-end">
                            <Button
                              variant="ghost"
                              size="xs"
                              onClick={() => setFeatureEditor(feature)}
                            >
                              <EditOutlined />
                              {t("admin.promptTemplates.actions.editBody")}
                            </Button>
                          </div>
                        </td>
                      </tr>
                      {expanded && (
                        <tr className="border-t bg-muted/20">
                          <td colSpan={7} className="px-4 py-3">
                            <div className="rounded-lg border bg-background">
                              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-3 py-2 text-xs text-muted-foreground">
                                <span className="font-medium text-foreground">
                                  {t("admin.promptTemplates.table.featureExpandTitle")}
                                </span>
                                <span className="inline-flex items-center gap-1 tabular-nums">
                                  <ClockCircleOutlined className="size-3" />
                                  {t("admin.promptTemplates.table.expandStats", {
                                    chars: formatCount(feature.template.length),
                                    lines: formatCount(contentLines(feature.template)),
                                  })}
                                </span>
                                <span className="ml-auto">
                                  {t("admin.promptTemplates.table.featurePlaceholderNote")}
                                </span>
                              </div>
                              <pre className="scrollbar-ui max-h-80 overflow-auto p-3 font-mono text-xs leading-relaxed break-words whitespace-pre-wrap">
                                {highlightPlaceholders(feature.template)}
                              </pre>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="flex items-start gap-2 border-t px-4 py-3 text-[11px] leading-relaxed text-muted-foreground">
          <InfoCircleOutlined className="mt-0.5 size-3.5 shrink-0" />
          <span>{t("admin.promptTemplates.tableFoot.feature")}</span>
        </div>
      </Card>
    );
  };

  return (
    <div className="min-w-0">
      <AdminPageHeader
        title={t("admin.promptTemplates.title")}
        description={headerDescription}
        actions={
          <>
            {activeTab === "feature" ? (
              <Badge variant="secondary" className="gap-1">
                <LockOutlined className="size-3" />
                {t("admin.promptTemplates.feature.systemFixed")}
              </Badge>
            ) : (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!data}
                  onClick={() => setGroupSheetOpen(true)}
                >
                  {t("admin.promptTemplates.actions.groups")}
                </Button>
                <Button
                  size="sm"
                  disabled={!data}
                  onClick={() => openEditor("create")}
                >
                  <PlusOutlined />
                  {t("admin.promptTemplates.actions.newTemplate")}
                </Button>
              </>
            )}
            <AdminRefreshButton
              label={t("admin.overview.refresh")}
              busy={activeQuery.isFetching}
              onClick={handleRefresh}
            />
          </>
        }
      />

      <Tabs value={activeTab} onValueChange={handleTabChange} className="gap-3">
        <div className="scrollbar-ui overflow-x-auto overflow-y-hidden">
          <TabsList aria-label={t("admin.promptTemplates.tabsLabel")} className="max-w-full">
            <TabsTrigger value="canvas" className="flex-none px-3 text-[13px]">
              <PictureOutlined />
              {t("admin.promptTemplates.tabs.canvas")}
              <span className="text-xs text-muted-foreground tabular-nums">
                {data ? formatCount(templates.length) : "—"}
              </span>
            </TabsTrigger>
            <TabsTrigger value="feature" className="flex-none px-3 text-[13px]">
              <SnippetsOutlined />
              {t("admin.promptTemplates.tabs.feature")}
              <span className="text-xs text-muted-foreground tabular-nums">
                {featuresQuery.data ? formatCount(features.length) : "—"}
              </span>
            </TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="canvas" className="mt-0 min-w-0">
          {renderCanvasTab()}
        </TabsContent>
        <TabsContent value="feature" className="mt-0 min-w-0">
          {renderFeatureTab()}
        </TabsContent>
      </Tabs>

      {editor && data && (
        <AdminPromptTemplateEditorSheet
          key={`${editor.mode}-${editor.sourceId ?? "new"}-${editor.session}`}
          mode={editor.mode}
          sourceId={editor.sourceId}
          groups={groups}
          templates={templates}
          onClose={() => setEditor(null)}
          onSaved={handleTemplateSaved}
        />
      )}

      {groupSheetOpen && (
        <AdminPromptGroupSheet
          groups={groups}
          templates={templates}
          onClose={() => setGroupSheetOpen(false)}
          onChanged={refreshCatalog}
          error={templatesQuery.isError && !data ? templatesQuery.error : undefined}
          onRetry={() => void templatesQuery.refetch()}
          retrying={templatesQuery.isFetching}
        />
      )}

      {featureEditor && (
        <AdminFeaturePromptSheet
          key={featureEditor.id}
          feature={featureEditor}
          onClose={() => setFeatureEditor(null)}
          onSaved={handleFeatureSaved}
        />
      )}

      <ConfirmModal
        global
        open={pendingDelete !== null}
        title={t("admin.promptTemplates.deleteModal.title")}
        content={
          pendingDelete
            ? t("admin.promptTemplates.deleteModal.content", {
                name: localizeBilingual(pendingDelete.label, i18n.language) || pendingDelete.id,
                id: pendingDelete.id,
              })
            : ""
        }
        okText={t("admin.promptTemplates.deleteModal.confirm")}
        confirmVariant="destructive"
        confirmLoading={deleting}
        onOk={() => void handleConfirmDelete()}
        onCancel={() => {
          if (!deleting) setPendingDelete(null);
        }}
      />
    </div>
  );
}
