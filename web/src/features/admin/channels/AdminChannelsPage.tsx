"use client";

import {
  channelById,
  type ChannelCapability,
  channelCapabilityOf,
  type ChannelModelRecord,
  coverageForChannelModel,
  effectiveOptionsOfModel,
  formatPercent,
  isChannelCapability,
  mappingHasTarget,
  optionCapabilityReport,
  optionsOfModel,
  protocolById,
  type PublicModelRecord,
  routesOfChannelModel,
  uniqueValues,
} from "@leosa/shared/channels";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Fragment, type ReactNode, useCallback, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  CaretRightOutlined,
  DatabaseOutlined,
  DeleteOutlined,
  EditOutlined,
  LockOutlined,
  PictureOutlined,
  PlusOutlined,
  Type,
  UndoOutlined,
  VideoCameraOutlined,
  WarningOutlined,
} from "@/components/ui/AppIcon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import ConfirmModal from "@/components/ui/ConfirmModal";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useAppFeedback } from "@/components/ui/use-app-feedback";
import { cn } from "@/lib/utils";

import { adminApi, adminErrorMessage } from "../api";
import { AdminAlert } from "../components/AdminAlert";
import { AdminErrorState } from "../components/AdminErrorState";
import { AdminListSearchField } from "../components/AdminListSearchField";
import { AdminPageHeader } from "../components/AdminPageHeader";
import { AdminRefreshButton } from "../components/AdminRefreshButton";
import { formatCount } from "../format";
import { CatalogPickerSheet } from "./CatalogPickerSheet";
import { ChannelModelSheet } from "./ChannelModelSheet";
import {
  type ChannelDraft,
  channelDraftOf,
  newChannelDraft,
  refreshAfterWriteConflict,
} from "./channels-drafts";
import {
  capabilityFieldParts,
  capabilityLabel,
  capabilitySummaryText,
  publicModelDeleteContent,
  videoModeLabelOf,
} from "./channels-meta";
import { ChannelSheet } from "./ChannelSheet";
import { ChannelsPreviewSection } from "./ChannelsPreviewSection";
import {
  CapabilityBadge,
  CoverageBadge,
  EntityStatusBadge,
  ProtocolBadge,
} from "./ChannelsUi";
import { PublicModelSheet } from "./PublicModelSheet";

const CHANNELS_SNAPSHOT_QUERY_KEY = ["admin", "channels", "snapshot"] as const;

type Step = "channels" | "channelModels" | "publicModels" | "preview";
type StatusFilter = "all" | "enabled" | "disabled";
type CapabilityFilter = "all" | ChannelCapability;

interface ChannelSheetState {
  key: number;
  mode: "create" | "edit";
  channelId: string | null;
}

interface CatalogSheetState {
  key: number;
  channelId: string;
  returnTo: "list" | "channel";
}

interface ChannelModelSheetState {
  key: number;
  channelModelId: string;
}

interface PublicSheetState {
  key: number;
  mode: "create" | "edit";
  modelId: string | null;
}

function CapabilityEntityIcon({ capability }: { capability: ChannelCapability }) {
  const Icon = capability === "image" ? PictureOutlined : capability === "video" ? VideoCameraOutlined : Type;
  return (
    <span className="flex size-8 shrink-0 items-center justify-center rounded-md border bg-muted/40 text-foreground">
      <Icon className="size-4" />
    </span>
  );
}

function EmptyRow({
  colSpan,
  icon,
  title,
  description,
  action,
}: {
  colSpan: number;
  icon: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <tr>
      <td colSpan={colSpan} className="px-4 py-14 text-center">
        <span className="mx-auto flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
          {icon}
        </span>
        <div className="mt-3 text-[13px] font-medium">{title}</div>
        <div className="mx-auto mt-1 max-w-md text-xs text-muted-foreground">{description}</div>
        {action ? <div className="mt-3 flex justify-center">{action}</div> : null}
      </td>
    </tr>
  );
}

function TableSkeleton({ rows }: { rows: number }) {
  return (
    <div>
      <div className="flex items-center gap-6 px-4 py-2.5">
        {[0, 1, 2, 3, 4, 5].map((index) => (
          <Skeleton key={index} className="h-3 w-16" />
        ))}
      </div>
      {Array.from({ length: rows }, (_, rowIndex) => (
        <div key={rowIndex} className="flex items-center gap-6 border-t px-4 py-3">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <Skeleton className="size-8 shrink-0 rounded-md" />
            <div className="flex flex-col gap-1.5">
              <Skeleton className="h-3.5 w-28" />
              <Skeleton className="h-3 w-36" />
            </div>
          </div>
          <Skeleton className="h-3.5 w-24" />
          <Skeleton className="h-4 w-14 rounded-md" />
          <Skeleton className="h-4 w-16 rounded-md" />
          <Skeleton className="h-6 w-14 rounded-md" />
        </div>
      ))}
    </div>
  );
}

function PageSkeleton() {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {[0, 1, 2, 3].map((index) => (
          <Skeleton key={index} className="h-[52px] w-[190px] rounded-lg" />
        ))}
      </div>
      <Card className="min-w-0 gap-0 overflow-hidden py-0 shadow-none">
        <div className="flex flex-wrap items-center gap-2 border-b px-4 py-3">
          <Skeleton className="h-8 w-full max-w-[280px] sm:w-[260px]" />
          <Skeleton className="h-8 w-[120px]" />
          <Skeleton className="ml-auto h-4 w-20" />
        </div>
        <TableSkeleton rows={6} />
      </Card>
    </div>
  );
}

let sheetKeySeq = 0;

/** 生成抽屉/弹窗实例的递增值，用于重新打开时重置内部状态。 */
function nextSheetKey(): number {
  sheetKeySeq += 1;
  return sheetKeySeq;
}

/** 渠道与模型管理页（specs/platform/admin-channels-models.md 规则 11）。 */
export function AdminChannelsPage() {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const { message } = useAppFeedback();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: CHANNELS_SNAPSHOT_QUERY_KEY,
    queryFn: ({ signal }) => adminApi.getChannelsSnapshot(signal),
    staleTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  const [step, setStep] = useState<Step>("channels");
  const [actionError, setActionError] = useState<string | null>(null);

  const [channelSearch, setChannelSearch] = useState("");
  const [channelStatus, setChannelStatus] = useState<StatusFilter>("all");

  const [cmSearch, setCmSearch] = useState("");
  const [cmChannel, setCmChannel] = useState<string>("all");
  const [cmCapability, setCmCapability] = useState<CapabilityFilter>("all");
  const [cmStatus, setCmStatus] = useState<StatusFilter>("all");

  const [pmSearch, setPmSearch] = useState("");
  const [pmCapability, setPmCapability] = useState<CapabilityFilter>("all");
  const [pmStatus, setPmStatus] = useState<StatusFilter>("all");

  const [channelSheet, setChannelSheet] = useState<ChannelSheetState | null>(null);
  // 渠道抽屉草稿由页面持有：跳转「选择上游模型」再返回时不丢失未保存编辑
  const [channelDraft, setChannelDraft] = useState<ChannelDraft | null>(null);
  const [catalogSheet, setCatalogSheet] = useState<CatalogSheetState | null>(null);
  const [channelModelSheet, setChannelModelSheet] = useState<ChannelModelSheetState | null>(null);
  const [publicSheet, setPublicSheet] = useState<PublicSheetState | null>(null);

  const [cmDeleteTarget, setCmDeleteTarget] = useState<ChannelModelRecord | null>(null);
  const [pmDeleteTarget, setPmDeleteTarget] = useState<PublicModelRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  const refreshSnapshot = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: CHANNELS_SNAPSHOT_QUERY_KEY });
  }, [queryClient]);

  const snapshot = query.data;
  const header = (
    <AdminPageHeader
      title={String(t("admin.channels.page.title"))}
      description={
        snapshot
          ? String(
              t("admin.channels.page.descriptionWithCounts", {
                channels: formatCount(snapshot.channels.length),
                channelModels: formatCount(snapshot.channelModels.length),
                publicModels: formatCount(snapshot.publicModels.length),
              }),
            )
          : String(t("admin.channels.page.descriptionBase"))
      }
      actions={
        <>
          <Button
            type="button"
            size="sm"
            disabled={!snapshot}
            onClick={() => {
              setActionError(null);
              setChannelSheet({ key: nextSheetKey(), mode: "create", channelId: null });
              setChannelDraft(newChannelDraft());
            }}
          >
            <PlusOutlined />
            {t("admin.channels.page.createChannel")}
          </Button>
          <AdminRefreshButton
            label={String(t("admin.overview.refresh"))}
            busy={query.isFetching}
            disabled={query.isPending}
            onClick={() => void query.refetch()}
          />
        </>
      }
    />
  );

  if (query.isPending) {
    return (
      <div className="min-w-0">
        {header}
        <PageSkeleton />
      </div>
    );
  }

  if (!snapshot) {
    return (
      <div className="min-w-0">
        {header}
        <Card className="min-w-0 gap-0 overflow-hidden py-0 shadow-none">
          <div className="p-4">
            <AdminErrorState
              error={query.error}
              onRetry={() => void query.refetch()}
              retrying={query.isFetching}
            />
          </div>
        </Card>
      </div>
    );
  }

  const selectStep = (next: Step) => {
    setStep(next);
    setActionError(null);
  };

  // ── ① 渠道筛选与映射 ──
  const channelQuery = channelSearch.trim().toLowerCase();
  const channelStatusLabel = (enabled: boolean) =>
    enabled ? String(t("admin.channels.common.enabled")) : String(t("admin.channels.common.disabled"));
  const filteredChannels = snapshot.channels.filter((channel) => {
    if (channelStatus === "enabled" && !channel.enabled) return false;
    if (channelStatus === "disabled" && channel.enabled) return false;
    if (!channelQuery) return true;
    return (
      channel.name.toLowerCase().includes(channelQuery) ||
      channel.id.toLowerCase().includes(channelQuery) ||
      channel.baseUrl.toLowerCase().includes(channelQuery) ||
      channelStatusLabel(channel.enabled).toLowerCase().includes(channelQuery)
    );
  });
  const channelFilterActive = channelQuery !== "" || channelStatus !== "all";
  const resetChannelFilters = () => {
    setChannelSearch("");
    setChannelStatus("all");
  };
  const channelModelsByChannel = new Map<string, ChannelModelRecord[]>();
  for (const cm of snapshot.channelModels) {
    const list = channelModelsByChannel.get(cm.channelId);
    if (list) list.push(cm);
    else channelModelsByChannel.set(cm.channelId, [cm]);
  }

  // ── ② 渠道模型筛选 ──
  const cmQuery = cmSearch.trim().toLowerCase();
  const activeCmChannel =
    cmChannel !== "all" && !snapshot.channels.some((channel) => channel.id === cmChannel)
      ? "all"
      : cmChannel;
  const filteredChannelModels = snapshot.channelModels.filter((cm) => {
    if (cmCapability !== "all" && cm.capability !== cmCapability) return false;
    if (activeCmChannel !== "all" && cm.channelId !== activeCmChannel) return false;
    if (cmStatus === "enabled" && !cm.enabled) return false;
    if (cmStatus === "disabled" && cm.enabled) return false;
    if (!cmQuery) return true;
    const channel = channelById(snapshot, cm.channelId);
    return (
      cm.upstreamModelKey.toLowerCase().includes(cmQuery) ||
      cm.id.toLowerCase().includes(cmQuery) ||
      (channel ? channel.name.toLowerCase().includes(cmQuery) : false)
    );
  });
  const cmFilterActive =
    cmQuery !== "" || activeCmChannel !== "all" || cmCapability !== "all" || cmStatus !== "all";
  const resetCmFilters = () => {
    setCmSearch("");
    setCmChannel("all");
    setCmCapability("all");
    setCmStatus("all");
  };

  // ── ③ 对外模型筛选 ──
  const pmQuery = pmSearch.trim().toLowerCase();
  const filteredPublicModels = snapshot.publicModels
    .slice()
    .sort((a, b) => a.sortOrder - b.sortOrder || String(a.id).localeCompare(String(b.id)))
    .filter((model) => {
      if (pmCapability !== "all" && model.capability !== pmCapability) return false;
      if (pmStatus === "enabled" && !model.enabled) return false;
      if (pmStatus === "disabled" && model.enabled) return false;
      if (!pmQuery) return true;
      return (
        model.name.toLowerCase().includes(pmQuery) ||
        model.code.toLowerCase().includes(pmQuery) ||
        (model.description ?? "").toLowerCase().includes(pmQuery)
      );
    });
  const pmFilterActive = pmQuery !== "" || pmCapability !== "all" || pmStatus !== "all";
  const resetPmFilters = () => {
    setPmSearch("");
    setPmCapability("all");
    setPmStatus("all");
  };

  // ── 抽屉与列表操作 ──
  const openEditChannel = (channelId: string) => {
    setActionError(null);
    const channel = channelById(snapshot, channelId);
    setChannelSheet({ key: nextSheetKey(), mode: "edit", channelId });
    setChannelDraft(channel ? channelDraftOf(channel) : null);
  };
  const closeChannelSheet = () => {
    setChannelSheet(null);
    setChannelDraft(null);
  };
  const openCatalogFor = (channelId: string, returnTo: "list" | "channel") => {
    setActionError(null);
    if (returnTo === "list") setChannelDraft(null);
    setChannelSheet(null);
    setCatalogSheet({ key: nextSheetKey(), channelId, returnTo });
  };
  const closeCatalog = () => {
    if (!catalogSheet) return;
    const { channelId, returnTo } = catalogSheet;
    setCatalogSheet(null);
    if (returnTo === "channel") {
      if (!channelDraft) {
        const channel = channelById(snapshot, channelId);
        setChannelDraft(channel ? channelDraftOf(channel) : null);
      }
      setChannelSheet({ key: nextSheetKey(), mode: "edit", channelId });
    }
  };
  const handleManageModels = (channelId: string) => {
    closeChannelSheet();
    selectStep("channelModels");
    setCmChannel(channelId);
    setCmCapability("all");
    setCmStatus("all");
    setCmSearch("");
  };
  const handleChannelCreated = async () => {
    await refreshSnapshot();
    closeChannelSheet();
  };
  const openChannelModel = (channelModelId: string) => {
    setActionError(null);
    setChannelModelSheet({ key: nextSheetKey(), channelModelId });
  };

  const handleConfirmDeleteCm = async () => {
    const target = cmDeleteTarget;
    if (!target || deleting) return;
    setDeleting(true);
    setActionError(null);
    try {
      await adminApi.deleteChannelModel(target.id);
      setCmDeleteTarget(null);
      await refreshSnapshot();
      message.success(
        String(t("admin.channels.messages.channelModelDeleted", { key: target.upstreamModelKey })),
      );
    } catch (err) {
      setCmDeleteTarget(null);
      setActionError(adminErrorMessage(err));
      await refreshAfterWriteConflict(err, refreshSnapshot);
    } finally {
      setDeleting(false);
    }
  };

  const handleConfirmDeletePm = async () => {
    const target = pmDeleteTarget;
    if (!target || deleting) return;
    setDeleting(true);
    setActionError(null);
    try {
      await adminApi.deletePublicModel(target.id);
      setPmDeleteTarget(null);
      await refreshSnapshot();
      message.success(String(t("admin.channels.messages.publicModelDeleted", { name: target.name })));
    } catch (err) {
      setPmDeleteTarget(null);
      setActionError(adminErrorMessage(err));
      await refreshAfterWriteConflict(err, refreshSnapshot);
    } finally {
      setDeleting(false);
    }
  };

  // ── ③ 对外模型列渲染 ──
  const optionDisplayName = (option: { name: string }) =>
    option.name.trim() || String(t("admin.channels.common.untitledOption"));

  const renderPublicCapabilityCell = (model: PublicModelRecord) => {
    const entries = effectiveOptionsOfModel(model, snapshot);
    if (!entries.length) {
      const configured = optionsOfModel(model);
      return configured.length ? (
        <>
          <div className="text-[13px] font-medium">
            {t("admin.channels.publicModels.noEffectiveOptions")}
          </div>
          <div className="mt-0.5 text-xs text-muted-foreground">
            {t("admin.channels.publicModels.noEffectiveOptionsSub", {
              count: formatCount(configured.length),
            })}
          </div>
        </>
      ) : (
        <>
          <div className="text-[13px] font-medium">
            {t("admin.channels.publicModels.noOptionsConfigured")}
          </div>
          <div className="mt-0.5 text-xs text-muted-foreground">
            {t("admin.channels.publicModels.noOptionsConfiguredSub")}
          </div>
        </>
      );
    }
    const items = entries.map((entry) => ({
      option: entry.option,
      report: optionCapabilityReport(model.capability, entry.effective, snapshot),
    }));
    const primary = items[0]!;
    const fieldParts = capabilityFieldParts(
      t,
      model.capability,
      primary.report.schema.fields,
      locale,
    );
    const vm = model.capability === "video" ? primary.report.videoModes : null;
    const hasDiffs = primary.report.diffs.length > 0;
    const subParts: string[] = [];
    if (vm) {
      subParts.push(
        vm.supported.length
          ? String(
              t("admin.channels.publicModels.videoModesLine", {
                count: vm.supported.length,
                defaultMode: videoModeLabelOf(t, vm.default),
              }),
            )
          : String(t("admin.channels.capabilitySummary.noCommonModes")),
      );
    }
    if (items.length > 1) {
      subParts.push(
        hasDiffs
          ? String(t("admin.channels.publicModels.sourceEachIntersect"))
          : String(t("admin.channels.publicModels.sourceEach")),
      );
    } else if (hasDiffs) {
      subParts.push(String(t("admin.channels.publicModels.sourceMultiIntersect")));
    }
    const titleParts = fieldParts.length
      ? fieldParts.slice()
      : [String(t("admin.channels.publicModels.noCapabilityParams"))];
    if (items.length > 1) titleParts[0] = `${optionDisplayName(primary.option)}：${titleParts[0]}`;
    const titleNode = (
      <span className="flex flex-wrap items-baseline gap-x-1 gap-y-0.5 text-[13px] font-medium">
        {titleParts.map((part, index) => (
          <Fragment key={index}>
            {index > 0 ? <span className="text-muted-foreground">·</span> : null}
            <span className="whitespace-nowrap">{part}</span>
          </Fragment>
        ))}
      </span>
    );
    return (
      <>
        {items.length > 1 ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <div className="cursor-default">{titleNode}</div>
            </TooltipTrigger>
            <TooltipContent className="max-w-[360px] whitespace-pre-line">
              {items
                .map(
                  ({ option, report }) =>
                    `${optionDisplayName(option)}：${capabilitySummaryText(t, report, model.capability, locale)}`,
                )
                .join("\n")}
            </TooltipContent>
          </Tooltip>
        ) : (
          titleNode
        )}
        {subParts.length ? (
          <div className="mt-0.5 text-xs text-muted-foreground">{subParts.join(" · ")}</div>
        ) : null}
      </>
    );
  };

  const renderPublicOptionsCell = (model: PublicModelRecord) => {
    const options = optionsOfModel(model);
    if (!options.length) {
      return (
        <Badge className="border border-amber-500/35 bg-amber-500/10 px-1.5 font-normal text-amber-700 dark:text-amber-300">
          <WarningOutlined className="size-3" />
          {t("admin.channels.publicModels.routeNotConfigured")}
        </Badge>
      );
    }
    const entries = effectiveOptionsOfModel(model, snapshot);
    if (!entries.length) {
      return (
        <>
          <div className="text-[13px] font-medium">
            {t("admin.channels.publicModels.noEffectiveOptions")}
          </div>
          <div className="mt-0.5 text-xs text-muted-foreground">
            {t("admin.channels.publicModels.noEffectiveOptionsSub", {
              count: formatCount(options.length),
            })}
          </div>
        </>
      );
    }
    const totalRoutes = entries.reduce((sum, entry) => sum + entry.effective.length, 0);
    const parts = [
      String(t("admin.channels.publicModels.routeCount", { count: formatCount(totalRoutes) })),
    ];
    const split = entries.find((entry) => entry.tiers[0] && entry.tiers[0].items.length > 1);
    if (split && split.tiers[0]) {
      parts.push(
        String(
          t("admin.channels.publicModels.splitPercents", {
            option: optionDisplayName(split.option),
            percents: split.tiers[0].items
              .map(({ percent }) => `${formatPercent(percent)}%`)
              .join(" / "),
          }),
        ),
      );
    }
    return (
      <>
        <div className="text-[13px] font-medium break-words">
          {entries.map((entry) => optionDisplayName(entry.option)).join(" / ")}
        </div>
        <div className="mt-0.5 text-xs text-muted-foreground">{parts.join(" · ")}</div>
      </>
    );
  };

  // ── 步骤条 ──
  const steps: Array<{
    key: Step;
    no: number;
    label: string;
    hint: string;
    count: number | null;
  }> = [
    {
      key: "channels",
      no: 1,
      label: String(t("admin.channels.steps.channels")),
      hint: String(t("admin.channels.steps.channelsHint")),
      count: snapshot.channels.length,
    },
    {
      key: "channelModels",
      no: 2,
      label: String(t("admin.channels.steps.channelModels")),
      hint: String(t("admin.channels.steps.channelModelsHint")),
      count: snapshot.channelModels.length,
    },
    {
      key: "publicModels",
      no: 3,
      label: String(t("admin.channels.steps.publicModels")),
      hint: String(t("admin.channels.steps.publicModelsHint")),
      count: snapshot.publicModels.length,
    },
    {
      key: "preview",
      no: 4,
      label: String(t("admin.channels.steps.preview")),
      hint: String(t("admin.channels.steps.previewHint")),
      count: null,
    },
  ];

  // ── ① 渠道列表 ──
  const renderChannelsStep = () => (
    <Card className="min-w-0 gap-0 overflow-hidden py-0 shadow-none">
      <div className="flex flex-wrap items-center gap-2 border-b px-4 py-3">
        <AdminListSearchField
          value={channelSearch}
          onChange={setChannelSearch}
          placeholder={String(t("admin.channels.channels.searchPlaceholder"))}
          ariaLabel={String(t("admin.channels.channels.searchAria"))}
        />
        <Select
          value={channelStatus}
          onValueChange={(value) => {
            if (value === "all" || value === "enabled" || value === "disabled") {
              setChannelStatus(value);
            }
          }}
        >
          <SelectTrigger
            size="sm"
            className="w-[120px] text-[13px]"
            aria-label={String(t("admin.channels.filters.statusAria"))}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("admin.channels.filters.statusAll")}</SelectItem>
            <SelectItem value="enabled">{t("admin.channels.filters.statusEnabled")}</SelectItem>
            <SelectItem value="disabled">{t("admin.channels.filters.statusDisabled")}</SelectItem>
          </SelectContent>
        </Select>
        {channelFilterActive ? (
          <Button variant="ghost" size="sm" onClick={resetChannelFilters}>
            <UndoOutlined />
            {t("admin.channels.filters.reset")}
          </Button>
        ) : null}
        <div className="ml-auto text-xs whitespace-nowrap text-muted-foreground">
          {channelFilterActive
            ? t("admin.channels.channels.countFiltered", {
                filtered: formatCount(filteredChannels.length),
                total: formatCount(snapshot.channels.length),
              })
            : t("admin.channels.channels.countTotal", {
                total: formatCount(snapshot.channels.length),
              })}
        </div>
      </div>
      {actionError ? (
        <div className="border-b px-4 py-3">
          <AdminAlert className="mb-0">{actionError}</AdminAlert>
        </div>
      ) : null}
      <div className="scrollbar-ui overflow-x-auto">
        <table className="w-full min-w-[860px] text-sm">
          <thead>
            <tr className="text-xs text-muted-foreground">
              <th className="h-9 px-4 text-left font-medium">
                {t("admin.channels.channels.colChannel")}
              </th>
              <th className="h-9 px-3 text-left font-medium">
                {t("admin.channels.channels.colBaseUrl")}
              </th>
              <th className="h-9 px-3 text-left font-medium">
                {t("admin.channels.channels.colCredential")}
              </th>
              <th className="h-9 px-3 text-left font-medium">
                {t("admin.channels.channels.colModels")}
              </th>
              <th className="h-9 px-3 text-center font-medium">
                {t("admin.channels.channels.colStatus")}
              </th>
              <th className="h-9 px-4 text-right font-medium">
                {t("admin.channels.channels.colActions")}
              </th>
            </tr>
          </thead>
          <tbody>
            {filteredChannels.length ? (
              filteredChannels.map((channel) => {
                const cms = channelModelsByChannel.get(channel.id) ?? [];
                const enabledCount = cms.filter((cm) => cm.enabled).length;
                const joinedKeys = new Set(cms.map((cm) => cm.upstreamModelKey));
                const catalog = channel.catalog ?? [];
                const unjoinedCount = catalog.filter((entry) => !joinedKeys.has(entry.key)).length;
                let catalogSub: string;
                if (catalog.length) {
                  catalogSub = String(
                    t("admin.channels.channels.catalogLine", { count: formatCount(catalog.length) }),
                  );
                  if (unjoinedCount) {
                    catalogSub += ` · ${String(
                      t("admin.channels.channels.catalogUnjoined", {
                        count: formatCount(unjoinedCount),
                      }),
                    )}`;
                  } else if (!cms.length) {
                    catalogSub += ` · ${String(t("admin.channels.channels.catalogNotJoined"))}`;
                  }
                } else {
                  catalogSub = String(t("admin.channels.channels.catalogNone"));
                  if (!cms.length) {
                    catalogSub += ` · ${String(t("admin.channels.channels.catalogNotJoined"))}`;
                  }
                }
                return (
                  <tr
                    key={channel.id}
                    className="cursor-pointer border-t transition-colors hover:bg-muted/30"
                    onClick={() => openEditChannel(channel.id)}
                  >
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-2.5">
                        <span className="flex size-8 shrink-0 items-center justify-center rounded-md border bg-muted/40 text-foreground">
                          <DatabaseOutlined className="size-4" />
                        </span>
                        <div className="min-w-0">
                          <div className="max-w-[200px] truncate text-[13px] font-medium">
                            {channel.name}
                          </div>
                          <div className="max-w-[200px] truncate text-xs text-muted-foreground">
                            <span className="font-mono">{channel.id}</span>
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <span className="block max-w-[180px] cursor-default truncate font-mono text-xs">
                            {channel.baseUrl}
                          </span>
                        </TooltipTrigger>
                        <TooltipContent className="max-w-[420px] break-all">
                          {channel.baseUrl}
                        </TooltipContent>
                      </Tooltip>
                    </td>
                    <td className="px-3 py-2.5">
                      {channel.hasApiKey ? (
                        <>
                          <div className="flex items-center gap-1.5 text-xs">
                            <LockOutlined className="size-3 shrink-0 text-muted-foreground" />
                            <span className="font-mono">{channel.apiKeyMask || "••••••••"}</span>
                          </div>
                          <div className="mt-0.5 text-[11px] text-muted-foreground">
                            {t("admin.channels.channels.credentialSub")}
                          </div>
                        </>
                      ) : (
                        <Badge className="border border-amber-500/35 bg-amber-500/10 px-1.5 font-normal text-amber-700 dark:text-amber-300">
                          <WarningOutlined className="size-3" />
                          {t("admin.channels.channels.credentialMissing")}
                        </Badge>
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="text-[13px] font-medium">
                        {t("admin.channels.channels.modelsLine", {
                          total: formatCount(cms.length),
                          enabled: formatCount(enabledCount),
                        })}
                      </div>
                      <div className="mt-0.5 text-xs text-muted-foreground">{catalogSub}</div>
                    </td>
                    <td className="px-3 py-2.5 text-center">
                      <EntityStatusBadge enabled={channel.enabled} />
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="flex items-center justify-end gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2 text-xs"
                          onClick={(event) => {
                            event.stopPropagation();
                            openEditChannel(channel.id);
                          }}
                        >
                          <EditOutlined className="size-3.5" />
                          {t("admin.channels.common.edit")}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2 text-xs"
                          onClick={(event) => {
                            event.stopPropagation();
                            openCatalogFor(channel.id, "list");
                          }}
                        >
                          <PlusOutlined className="size-3.5" />
                          {t("admin.channels.channels.pickModels")}
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })
            ) : (
              <EmptyRow
                colSpan={6}
                icon={<DatabaseOutlined className="size-5" />}
                title={
                  channelFilterActive
                    ? String(t("admin.channels.channels.emptyFilteredTitle"))
                    : String(t("admin.channels.channels.emptyTitle"))
                }
                description={
                  channelFilterActive
                    ? String(t("admin.channels.filters.emptyFilteredDesc"))
                    : String(t("admin.channels.channels.emptyDesc"))
                }
                action={
                  channelFilterActive ? (
                    <Button variant="outline" size="sm" onClick={resetChannelFilters}>
                      <UndoOutlined />
                      {t("admin.channels.filters.reset")}
                    </Button>
                  ) : undefined
                }
              />
            )}
          </tbody>
        </table>
      </div>
    </Card>
  );

  // ── ② 渠道模型列表 ──
  const renderChannelModelsStep = () => (
    <Card className="min-w-0 gap-0 overflow-hidden py-0 shadow-none">
      <div className="flex flex-wrap items-center gap-2 border-b px-4 py-3">
        <AdminListSearchField
          value={cmSearch}
          onChange={setCmSearch}
          placeholder={String(t("admin.channels.channelModels.searchPlaceholder"))}
          ariaLabel={String(t("admin.channels.channelModels.searchAria"))}
        />
        <Select
          value={activeCmChannel}
          onValueChange={(value) => setCmChannel(value)}
        >
          <SelectTrigger
            size="sm"
            className="w-[140px] text-[13px]"
            aria-label={String(t("admin.channels.channelModels.channelFilterAria"))}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("admin.channels.filters.channelAll")}</SelectItem>
            {snapshot.channels.map((channel) => (
              <SelectItem key={channel.id} value={channel.id}>
                {channel.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={cmCapability}
          onValueChange={(value) => {
            if (value === "all" || isChannelCapability(value)) setCmCapability(value);
          }}
        >
          <SelectTrigger
            size="sm"
            className="w-[120px] text-[13px]"
            aria-label={String(t("admin.channels.filters.capabilityAria"))}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("admin.channels.filters.capabilityAll")}</SelectItem>
            {(["video", "image", "text"] as const).map((capability) => (
              <SelectItem key={capability} value={capability}>
                {capabilityLabel(t, capability)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={cmStatus}
          onValueChange={(value) => {
            if (value === "all" || value === "enabled" || value === "disabled") setCmStatus(value);
          }}
        >
          <SelectTrigger
            size="sm"
            className="w-[112px] text-[13px]"
            aria-label={String(t("admin.channels.filters.statusAria"))}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("admin.channels.filters.statusAll")}</SelectItem>
            <SelectItem value="enabled">{t("admin.channels.filters.statusEnabled")}</SelectItem>
            <SelectItem value="disabled">{t("admin.channels.filters.statusDisabled")}</SelectItem>
          </SelectContent>
        </Select>
        {cmFilterActive ? (
          <Button variant="ghost" size="sm" onClick={resetCmFilters}>
            <UndoOutlined />
            {t("admin.channels.filters.reset")}
          </Button>
        ) : null}
        <div className="ml-auto text-xs whitespace-nowrap text-muted-foreground">
          {cmFilterActive
            ? t("admin.channels.channelModels.countFiltered", {
                filtered: formatCount(filteredChannelModels.length),
                total: formatCount(snapshot.channelModels.length),
              })
            : t("admin.channels.channelModels.countTotal", {
                total: formatCount(snapshot.channelModels.length),
              })}
        </div>
      </div>
      {actionError ? (
        <div className="border-b px-4 py-3">
          <AdminAlert className="mb-0">{actionError}</AdminAlert>
        </div>
      ) : null}
      <div className="scrollbar-ui overflow-x-auto">
        <table className="w-full min-w-[900px] text-sm">
          <thead>
            <tr className="text-xs text-muted-foreground">
              <th className="h-9 px-4 text-left font-medium">
                {t("admin.channels.channelModels.colModel")}
              </th>
              <th className="h-9 px-3 text-left font-medium">
                {t("admin.channels.channelModels.colChannel")}
              </th>
              <th className="h-9 px-3 text-left font-medium">
                {t("admin.channels.channelModels.colCapability")}
              </th>
              <th className="h-9 px-3 text-left font-medium">
                {t("admin.channels.channelModels.colMapping")}
              </th>
              <th className="h-9 px-3 text-left font-medium">
                {t("admin.channels.channelModels.colReferences")}
              </th>
              <th className="h-9 px-3 text-center font-medium">
                {t("admin.channels.channelModels.colStatus")}
              </th>
              <th className="h-9 px-4 text-right font-medium">
                {t("admin.channels.channelModels.colActions")}
              </th>
            </tr>
          </thead>
          <tbody>
            {filteredChannelModels.length ? (
              filteredChannelModels.map((cm) => {
                const channel = channelById(snapshot, cm.channelId);
                const capConfig = channelCapabilityOf(cm);
                const capFields = capConfig.schema.fields ?? [];
                const coverage = coverageForChannelModel(cm, locale);
                const mappedCount = (cm.executionConfig?.mappings ?? []).filter(mappingHasTarget).length;
                const endpointCount = Object.keys(cm.executionConfig?.endpoints ?? {}).length;
                const routes = routesOfChannelModel(snapshot, cm.id);
                const modelNames = uniqueValues(
                  routes.map((ref) => ref.model?.name).filter((name): name is string => Boolean(name)),
                );
                const protocolInfo = protocolById(cm.protocol);
                const plannedProtocol = Boolean(protocolInfo && protocolInfo.status !== "live");
                const videoModeCount =
                  cm.capability === "video" && capConfig.videoModes
                    ? capConfig.videoModes.supported.length
                    : 0;
                return (
                  <tr
                    key={cm.id}
                    className="cursor-pointer border-t transition-colors hover:bg-muted/30"
                    onClick={() => openChannelModel(cm.id)}
                  >
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-2.5">
                        <CapabilityEntityIcon capability={cm.capability} />
                        <div className="min-w-0">
                          <div className="max-w-[200px] truncate font-mono text-[13px] font-medium">
                            {cm.upstreamModelKey}
                          </div>
                          <div className="max-w-[200px] truncate text-xs text-muted-foreground">
                            <span className="font-mono">{cm.id}</span>
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="max-w-[160px] truncate text-[13px] font-medium">
                        {channel ? channel.name : t("admin.channels.common.unknownChannel")}
                      </div>
                      <div className="max-w-[160px] truncate text-xs text-muted-foreground">
                        <span className="font-mono">{cm.channelId}</span>
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex flex-wrap items-center gap-1">
                        <CapabilityBadge capability={cm.capability} />
                        <ProtocolBadge protocol={cm.protocol} compact />
                      </div>
                      <div className="mt-1 flex flex-col gap-0.5 text-xs text-muted-foreground">
                        <span>
                          {plannedProtocol
                            ? t("admin.channels.channelModels.openParamsPlanned", {
                                count: formatCount(capFields.length),
                              })
                            : t("admin.channels.channelModels.openParams", {
                                count: formatCount(capFields.length),
                              })}
                        </span>
                        {videoModeCount ? (
                          <span>
                            {t("admin.channels.channelModels.videoModesLine", {
                              count: formatCount(videoModeCount),
                            })}
                          </span>
                        ) : null}
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      <CoverageBadge coverage={coverage} />
                      <div className="mt-1 flex flex-col gap-0.5 text-xs text-muted-foreground">
                        <span>
                          {t("admin.channels.channelModels.mappedFieldsLine", {
                            count: formatCount(mappedCount),
                          })}
                        </span>
                        <span>
                          {t("admin.channels.channelModels.endpointsLine", {
                            count: formatCount(endpointCount),
                          })}
                        </span>
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      {routes.length ? (
                        <>
                          <div className="max-w-[180px] text-[13px] font-medium break-words">
                            {modelNames.length
                              ? modelNames.join("、")
                              : t("admin.channels.common.unknownModel")}
                          </div>
                          <div className="mt-0.5 text-xs text-muted-foreground">
                            {t("admin.channels.channelModels.routeRefsLine", {
                              count: formatCount(routes.length),
                            })}
                          </div>
                        </>
                      ) : (
                        <span className="text-xs text-muted-foreground">
                          {t("admin.channels.channelModels.unreferenced")}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-center">
                      <EntityStatusBadge enabled={cm.enabled} />
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="flex items-center justify-end gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2 text-xs"
                          onClick={(event) => {
                            event.stopPropagation();
                            openChannelModel(cm.id);
                          }}
                        >
                          <EditOutlined className="size-3.5" />
                          {t("admin.channels.channelModels.configure")}
                        </Button>
                        {routes.length ? (
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <span className="inline-flex cursor-not-allowed" tabIndex={0}>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon-sm"
                                  disabled
                                  className="text-muted-foreground"
                                  aria-label={String(
                                    t("admin.channels.channelModels.deleteLockedAria", {
                                      count: routes.length,
                                    }),
                                  )}
                                >
                                  <LockOutlined className="size-3.5" />
                                </Button>
                              </span>
                            </TooltipTrigger>
                            <TooltipContent>
                              {t("admin.channels.channelModels.deleteLockedTip", {
                                count: routes.length,
                              })}
                            </TooltipContent>
                          </Tooltip>
                        ) : (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            className="text-muted-foreground hover:text-destructive"
                            aria-label={String(
                              t("admin.channels.channelModels.deleteAria", {
                                key: cm.upstreamModelKey,
                              }),
                            )}
                            onClick={(event) => {
                              event.stopPropagation();
                              setActionError(null);
                              setCmDeleteTarget(cm);
                            }}
                          >
                            <DeleteOutlined className="size-3.5" />
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            ) : (
              <EmptyRow
                colSpan={7}
                icon={<DatabaseOutlined className="size-5" />}
                title={
                  cmFilterActive
                    ? String(t("admin.channels.channelModels.emptyFilteredTitle"))
                    : String(t("admin.channels.channelModels.emptyTitle"))
                }
                description={
                  cmFilterActive
                    ? String(t("admin.channels.filters.emptyFilteredDesc"))
                    : String(t("admin.channels.channelModels.emptyDesc"))
                }
                action={
                  cmFilterActive ? (
                    <Button variant="outline" size="sm" onClick={resetCmFilters}>
                      <UndoOutlined />
                      {t("admin.channels.filters.reset")}
                    </Button>
                  ) : (
                    <Button variant="outline" size="sm" onClick={() => selectStep("channels")}>
                      <DatabaseOutlined className="size-3.5" />
                      {t("admin.channels.channelModels.goChannels")}
                    </Button>
                  )
                }
              />
            )}
          </tbody>
        </table>
      </div>
    </Card>
  );

  // ── ③ 对外模型列表 ──
  const renderPublicModelsStep = () => (
    <Card className="min-w-0 gap-0 overflow-hidden py-0 shadow-none">
      <div className="flex flex-wrap items-center gap-2 border-b px-4 py-3">
        <AdminListSearchField
          value={pmSearch}
          onChange={setPmSearch}
          placeholder={String(t("admin.channels.publicModels.searchPlaceholder"))}
          ariaLabel={String(t("admin.channels.publicModels.searchAria"))}
        />
        <Select
          value={pmCapability}
          onValueChange={(value) => {
            if (value === "all" || isChannelCapability(value)) setPmCapability(value);
          }}
        >
          <SelectTrigger
            size="sm"
            className="w-[120px] text-[13px]"
            aria-label={String(t("admin.channels.filters.capabilityAria"))}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("admin.channels.filters.capabilityAll")}</SelectItem>
            {(["video", "image", "text"] as const).map((capability) => (
              <SelectItem key={capability} value={capability}>
                {capabilityLabel(t, capability)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={pmStatus}
          onValueChange={(value) => {
            if (value === "all" || value === "enabled" || value === "disabled") setPmStatus(value);
          }}
        >
          <SelectTrigger
            size="sm"
            className="w-[112px] text-[13px]"
            aria-label={String(t("admin.channels.filters.statusAria"))}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("admin.channels.filters.statusAll")}</SelectItem>
            <SelectItem value="enabled">{t("admin.channels.filters.statusEnabled")}</SelectItem>
            <SelectItem value="disabled">{t("admin.channels.filters.statusDisabled")}</SelectItem>
          </SelectContent>
        </Select>
        {pmFilterActive ? (
          <Button variant="ghost" size="sm" onClick={resetPmFilters}>
            <UndoOutlined />
            {t("admin.channels.filters.reset")}
          </Button>
        ) : null}
        <div className="ml-auto flex items-center gap-2">
          <span className="text-xs whitespace-nowrap text-muted-foreground">
            {pmFilterActive
              ? t("admin.channels.publicModels.countFiltered", {
                  filtered: formatCount(filteredPublicModels.length),
                  total: formatCount(snapshot.publicModels.length),
                })
              : t("admin.channels.publicModels.countTotal", {
                  total: formatCount(snapshot.publicModels.length),
                })}
          </span>
          <Button
            type="button"
            size="sm"
            onClick={() => {
              setActionError(null);
              setPublicSheet({ key: nextSheetKey(), mode: "create", modelId: null });
            }}
          >
            <PlusOutlined />
            {t("admin.channels.publicModels.create")}
          </Button>
        </div>
      </div>
      {actionError ? (
        <div className="border-b px-4 py-3">
          <AdminAlert className="mb-0">{actionError}</AdminAlert>
        </div>
      ) : null}
      <div className="scrollbar-ui overflow-x-auto">
        <table className="w-full min-w-[840px] text-sm">
          <thead>
            <tr className="text-xs text-muted-foreground">
              <th className="h-9 px-4 text-left font-medium">
                {t("admin.channels.publicModels.colModel")}
              </th>
              <th className="h-9 px-3 text-left font-medium">
                {t("admin.channels.publicModels.colCapability")}
              </th>
              <th className="h-9 px-3 text-left font-medium">
                {t("admin.channels.publicModels.colFrontCapability")}
              </th>
              <th className="h-9 px-3 text-left font-medium">
                {t("admin.channels.publicModels.colOptions")}
              </th>
              <th className="h-9 px-3 text-center font-medium">
                {t("admin.channels.publicModels.colStatus")}
              </th>
              <th className="h-9 px-4 text-right font-medium">
                {t("admin.channels.publicModels.colActions")}
              </th>
            </tr>
          </thead>
          <tbody>
            {filteredPublicModels.length ? (
              filteredPublicModels.map((model) => (
                <tr
                  key={model.id}
                  className="cursor-pointer border-t transition-colors hover:bg-muted/30"
                  onClick={() => {
                    setActionError(null);
                    setPublicSheet({ key: nextSheetKey(), mode: "edit", modelId: model.id });
                  }}
                >
                  <td className="px-4 py-2.5">
                    <div className="flex items-center gap-2.5">
                      <CapabilityEntityIcon capability={model.capability} />
                      <div className="min-w-0">
                        <div className="max-w-[180px] truncate text-[13px] font-medium">
                          {model.name}
                        </div>
                        <div className="max-w-[180px] truncate text-xs text-muted-foreground">
                          <span className="font-mono">{model.code}</span>
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-2.5">
                    <CapabilityBadge capability={model.capability} />
                  </td>
                  <td className="px-3 py-2.5">{renderPublicCapabilityCell(model)}</td>
                  <td className="px-3 py-2.5">{renderPublicOptionsCell(model)}</td>
                  <td className="px-3 py-2.5 text-center">
                    <EntityStatusBadge enabled={model.enabled} />
                  </td>
                  <td className="px-4 py-2.5">
                    <div className="flex items-center justify-end gap-1">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2 text-xs"
                        onClick={(event) => {
                          event.stopPropagation();
                          setActionError(null);
                          setPublicSheet({ key: nextSheetKey(), mode: "edit", modelId: model.id });
                        }}
                      >
                        <EditOutlined className="size-3.5" />
                        {t("admin.channels.common.edit")}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        className="text-muted-foreground hover:text-destructive"
                        aria-label={String(
                          t("admin.channels.publicModels.deleteAria", { name: model.name }),
                        )}
                        onClick={(event) => {
                          event.stopPropagation();
                          setActionError(null);
                          setPmDeleteTarget(model);
                        }}
                      >
                        <DeleteOutlined className="size-3.5" />
                      </Button>
                    </div>
                  </td>
                </tr>
              ))
            ) : (
              <EmptyRow
                colSpan={6}
                icon={<DatabaseOutlined className="size-5" />}
                title={
                  pmFilterActive
                    ? String(t("admin.channels.publicModels.emptyFilteredTitle"))
                    : String(t("admin.channels.publicModels.emptyTitle"))
                }
                description={
                  pmFilterActive
                    ? String(t("admin.channels.filters.emptyFilteredDesc"))
                    : String(t("admin.channels.publicModels.emptyDesc"))
                }
                action={
                  pmFilterActive ? (
                    <Button variant="outline" size="sm" onClick={resetPmFilters}>
                      <UndoOutlined />
                      {t("admin.channels.filters.reset")}
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setActionError(null);
                        setPublicSheet({ key: nextSheetKey(), mode: "create", modelId: null });
                      }}
                    >
                      <PlusOutlined className="size-3.5" />
                      {t("admin.channels.publicModels.create")}
                    </Button>
                  )
                }
              />
            )}
          </tbody>
        </table>
      </div>
    </Card>
  );

  const catalogChannel = catalogSheet ? channelById(snapshot, catalogSheet.channelId) : null;
  const publicModel = publicSheet?.modelId
    ? (snapshot.publicModels.find((item) => item.id === publicSheet.modelId) ?? null)
    : null;
  const cmDeleteContent = String(t("admin.channels.channelModels.deleteConfirmContent"));
  const pmDeleteContent = pmDeleteTarget
    ? publicModelDeleteContent(
        t,
        pmDeleteTarget.options.length,
        pmDeleteTarget.options.reduce((sum, option) => sum + option.routes.length, 0),
      )
    : "";

  return (
    <div className="min-w-0">
      {header}

      {query.isError ? (
        <AdminAlert
          title={t("admin.channels.page.staleTitle")}
          retrying={query.isFetching}
          onRetry={() => void query.refetch()}
        >
          {adminErrorMessage(query.error)}
        </AdminAlert>
      ) : null}

      <nav
        aria-label={String(t("admin.channels.steps.aria"))}
        className="mb-4 flex flex-wrap items-center gap-1.5"
      >
        {steps.map((item, index) => {
          const active = step === item.key;
          return (
            <Fragment key={item.key}>
              {index > 0 ? (
                <CaretRightOutlined
                  aria-hidden="true"
                  className="hidden size-3.5 shrink-0 text-muted-foreground/60 sm:block"
                />
              ) : null}
              <button
                type="button"
                aria-current={active ? "step" : undefined}
                onClick={() => selectStep(item.key)}
                className={cn(
                  "flex min-w-0 cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors",
                  active
                    ? "border-primary/40 bg-primary/5 text-foreground shadow-sm"
                    : "border-border bg-background text-muted-foreground hover:bg-muted/40 hover:text-foreground",
                )}
              >
                <span
                  className={cn(
                    "flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-medium",
                    active ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground",
                  )}
                >
                  {item.no}
                </span>
                <span className="min-w-0">
                  <span className="flex items-center gap-1.5 text-xs font-medium">
                    {item.label}
                    {item.count !== null ? (
                      <span className="rounded bg-muted px-1 text-[10px] font-normal text-muted-foreground tabular-nums">
                        {formatCount(item.count)}
                      </span>
                    ) : null}
                  </span>
                  <span className="block max-w-[200px] truncate text-[11px] font-normal text-muted-foreground">
                    {item.hint}
                  </span>
                </span>
              </button>
            </Fragment>
          );
        })}
      </nav>

      {step === "channels" ? renderChannelsStep() : null}
      {step === "channelModels" ? renderChannelModelsStep() : null}
      {step === "publicModels" ? renderPublicModelsStep() : null}
      {step === "preview" ? <ChannelsPreviewSection snapshot={snapshot} /> : null}

      {channelSheet && channelDraft ? (
        <ChannelSheet
          key={`channel-${channelSheet.key}`}
          open
          mode={channelSheet.mode}
          channel={
            channelSheet.channelId ? channelById(snapshot, channelSheet.channelId) : null
          }
          snapshot={snapshot}
          draft={channelDraft}
          onDraftChange={(patch) => {
            setChannelDraft((prev) => (prev ? { ...prev, ...patch } : prev));
          }}
          onOpenChange={(nextOpen) => {
            if (!nextOpen) closeChannelSheet();
          }}
          onPickModels={() => {
            if (channelSheet.channelId) openCatalogFor(channelSheet.channelId, "channel");
          }}
          onManageModels={handleManageModels}
          onCreated={handleChannelCreated}
          onSaved={refreshSnapshot}
          onDeleted={refreshSnapshot}
        />
      ) : null}

      {catalogSheet && catalogChannel ? (
        <CatalogPickerSheet
          key={`catalog-${catalogSheet.key}`}
          open
          channel={catalogChannel}
          snapshot={snapshot}
          onClose={closeCatalog}
          onApplied={closeCatalog}
          onSnapshotChanged={refreshSnapshot}
        />
      ) : null}

      {publicSheet && (publicSheet.mode === "create" || publicModel) ? (
        <PublicModelSheet
          key={`public-${publicSheet.key}`}
          open
          mode={publicSheet.mode}
          model={publicModel}
          snapshot={snapshot}
          onOpenChange={(nextOpen) => {
            if (!nextOpen) setPublicSheet(null);
          }}
          onSnapshotChanged={refreshSnapshot}
          onCreated={(created) => {
            setPublicSheet({ key: nextSheetKey(), mode: "edit", modelId: created.id });
          }}
          onOpenChannelModel={(channelModelId) => setChannelModelSheet({ key: nextSheetKey(), channelModelId })}
        />
      ) : null}

      {channelModelSheet ? (
        <ChannelModelSheet
          key={`cm-${channelModelSheet.key}`}
          open
          channelModelId={channelModelSheet.channelModelId}
          snapshot={snapshot}
          onClose={() => setChannelModelSheet(null)}
          onSaved={refreshSnapshot}
        />
      ) : null}

      {cmDeleteTarget ? (
        <ConfirmModal
          global
          open
          title={String(
            t("admin.channels.channelModels.deleteConfirmTitle", {
              key: cmDeleteTarget.upstreamModelKey,
            }),
          )}
          content={cmDeleteContent}
          okText={String(t("admin.channels.channelModels.deleteConfirmOk"))}
          confirmVariant="destructive"
          confirmLoading={deleting}
          onOk={() => void handleConfirmDeleteCm()}
          onCancel={() => {
            if (!deleting) setCmDeleteTarget(null);
          }}
        />
      ) : null}

      {pmDeleteTarget ? (
        <ConfirmModal
          global
          open
          title={String(
            t("admin.channels.publicModelSheet.deleteTitle", { name: pmDeleteTarget.name }),
          )}
          content={pmDeleteContent}
          okText={String(t("admin.channels.publicModelSheet.deleteConfirm"))}
          confirmVariant="destructive"
          confirmLoading={deleting}
          onOk={() => void handleConfirmDeletePm()}
          onCancel={() => {
            if (!deleting) setPmDeleteTarget(null);
          }}
        />
      ) : null}
    </div>
  );
}
