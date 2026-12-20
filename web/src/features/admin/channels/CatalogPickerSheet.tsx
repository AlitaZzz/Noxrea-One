"use client";

import {
  CATALOG_BULK_CONFIRM_THRESHOLD,
  type ChannelCapability,
  type ChannelRecord,
  type ChannelsSnapshot,
  executionTemplateLabel,
  isChannelCapability,
  normalizeProtocolId,
  protocolsForCapability,
  routesOfChannelModel,
} from "@leosa/shared/channels";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import {
  CheckOutlined,
  LockOutlined,
  PlusOutlined,
  ReloadOutlined,
} from "@/components/ui/AppIcon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import ConfirmModal from "@/components/ui/ConfirmModal";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useAppFeedback } from "@/components/ui/use-app-feedback";
import { cn } from "@/lib/utils";

import { adminApi, adminErrorMessage } from "../api";
import { AdminListSearchField } from "../components/AdminListSearchField";
import { formatCount, formatIsoDateTime } from "../format";
import {
  type CatalogPickerItem,
  catalogPickerItems,
  type CatalogPickerState,
  catalogPickerVisibleItems,
  channelModelsOfChannel,
  newCatalogPickerState,
  refreshAfterWriteConflict,
} from "./channels-drafts";
import {
  CAPABILITIES,
  capabilityLabel,
  protocolOptionLabel,
} from "./channels-meta";
import {
  CapabilityBadge,
  FieldLabel,
  FormHint,
  InfoNote,
  SheetErrorSlot,
} from "./ChannelsUi";

export interface CatalogPickerAppliedSummary {
  added: number;
  removed: number;
}

export interface CatalogPickerSheetProps {
  open: boolean;
  channel: ChannelRecord;
  snapshot: ChannelsSnapshot;
  onClose: () => void;
  onApplied: (summary: CatalogPickerAppliedSummary) => void;
  onSnapshotChanged: () => Promise<void>;
}

/** 选择上游模型抽屉：从上游目录批量加入 / 移出渠道模型，按能力选择加入协议。 */
export function CatalogPickerSheet({
  open,
  channel,
  snapshot,
  onClose,
  onApplied,
  onSnapshotChanged,
}: CatalogPickerSheetProps) {
  const { t } = useTranslation();
  const { message } = useAppFeedback();
  const [picker, setPicker] = useState<CatalogPickerState>(() => newCatalogPickerState(channel));
  const [manualInput, setManualInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [applying, setApplying] = useState(false);
  const [bulkConfirmKeys, setBulkConfirmKeys] = useState<string[] | null>(null);

  const busy = refreshing || applying;
  const existingCms = channelModelsOfChannel(snapshot, channel.id);
  const existingByKey = new Map(existingCms.map((cm) => [cm.upstreamModelKey, cm]));
  const items = catalogPickerItems(picker, existingCms);
  const visible = catalogPickerVisibleItems(picker, items);
  const itemByKey = new Map(items.map((item) => [item.key, item]));
  const unreleasedCount = items.filter((item) => !item.existingCm).length;
  const referencedCount = (cmId: string) => routesOfChannelModel(snapshot, cmId).length;

  const removableSet = new Set(
    existingCms.filter((cm) => referencedCount(cm.id) === 0).map((cm) => cm.upstreamModelKey),
  );
  const addCount = picker.selected.filter((key) => !existingByKey.has(key)).length;
  const removeCount = picker.removed.filter((key) => removableSet.has(key)).length;
  const totalChanges = addCount + removeCount;

  const candidates = visible.filter((item) => !item.existingCm).map((item) => item.key);
  const toAddKeys = candidates.filter((key) => !picker.selected.includes(key));
  const selectAllDisabled = candidates.length === 0 || busy;
  const selectAllLabel =
    candidates.length === 0
      ? String(t("admin.channels.catalogPicker.selectAll"))
      : toAddKeys.length
        ? String(t("admin.channels.catalogPicker.selectAllCount", { count: toAddKeys.length }))
        : String(t("admin.channels.catalogPicker.deselectAll"));

  const changeParts: string[] = [];
  if (addCount) changeParts.push(String(t("admin.channels.catalogPicker.willAdd", { count: addCount })));
  if (removeCount) {
    changeParts.push(String(t("admin.channels.catalogPicker.willRemove", { count: removeCount })));
  }
  const statusText = changeParts.length
    ? `${changeParts.join(" · ")} · ${String(t("admin.channels.catalogPicker.currentCount", { count: existingCms.length }))}`
    : String(t("admin.channels.catalogPicker.statusIdle", { count: existingCms.length }));

  const confirmLabel =
    addCount && removeCount
      ? String(t("admin.channels.catalogPicker.confirmBoth", { add: addCount, remove: removeCount }))
      : removeCount
        ? String(t("admin.channels.catalogPicker.confirmRemove", { count: removeCount }))
        : addCount
          ? String(t("admin.channels.catalogPicker.confirmAddCount", { count: addCount }))
          : String(t("admin.channels.catalogPicker.confirmAdd"));

  const toggleItem = (item: CatalogPickerItem, checked: boolean) => {
    if (busy) return;
    setError(null);
    if (item.existingCm) {
      if (referencedCount(item.existingCm.id) > 0) return;
      setPicker((prev) => ({
        ...prev,
        removed: checked
          ? prev.removed.filter((key) => key !== item.key)
          : prev.removed.includes(item.key)
            ? prev.removed
            : [...prev.removed, item.key],
      }));
      return;
    }
    setPicker((prev) => ({
      ...prev,
      selected: checked
        ? prev.selected.includes(item.key)
          ? prev.selected
          : [...prev.selected, item.key]
        : prev.selected.filter((key) => key !== item.key),
    }));
  };

  const commitBulkAdd = (keys: string[]) => {
    setPicker((prev) => ({
      ...prev,
      selected: [...prev.selected, ...keys.filter((key) => !prev.selected.includes(key))],
    }));
  };

  const handleSelectAll = () => {
    if (selectAllDisabled) return;
    if (!toAddKeys.length) {
      setPicker((prev) => ({
        ...prev,
        selected: prev.selected.filter((key) => !candidates.includes(key)),
      }));
      return;
    }
    if (toAddKeys.length > CATALOG_BULK_CONFIRM_THRESHOLD) {
      setBulkConfirmKeys(toAddKeys);
      return;
    }
    commitBulkAdd(toAddKeys);
  };

  const handleRefresh = async () => {
    if (busy) return;
    setRefreshing(true);
    setError(null);
    try {
      const result = await adminApi.refreshChannelCatalog(channel.id);
      const catalog = result.catalog.map((item) => ({ ...item }));
      setPicker((prev) => {
        const available = new Set([...catalog.map((item) => item.key), ...prev.manual.map((item) => item.key)]);
        return {
          ...prev,
          catalog,
          syncedAt: result.catalogSyncedAt,
          selected: prev.selected.filter((key) => available.has(key)),
        };
      });
      await onSnapshotChanged();
      message.success(
        String(t("admin.channels.messages.catalogRefreshed", { count: formatCount(catalog.length) })),
      );
    } catch (err) {
      setError(adminErrorMessage(err));
    } finally {
      setRefreshing(false);
    }
  };

  const handleManualAdd = () => {
    if (busy) return;
    const key = manualInput.trim();
    if (!key) {
      message.error(String(t("admin.channels.catalogPicker.manualEmpty")));
      return;
    }
    if (existingByKey.has(key)) {
      message.error(String(t("admin.channels.catalogPicker.manualExisting")));
      return;
    }
    if (picker.catalog.some((item) => item.key === key)) {
      message.error(String(t("admin.channels.catalogPicker.manualInCatalog")));
      return;
    }
    if (picker.manual.some((item) => item.key === key) || picker.selected.includes(key)) {
      message.error(String(t("admin.channels.catalogPicker.manualDuplicate")));
      return;
    }
    const nextPicker: CatalogPickerState = {
      ...picker,
      manual: [...picker.manual, { key, capability: picker.manualCapability }],
      selected: [...picker.selected, key],
    };
    const stillVisible = catalogPickerVisibleItems(
      nextPicker,
      catalogPickerItems(nextPicker, existingCms),
    ).some((item) => item.key === key);
    setPicker(
      stillVisible
        ? nextPicker
        : { ...nextPicker, search: "", capability: "all", view: "all" },
    );
    setManualInput("");
    message.success(String(t("admin.channels.catalogPicker.manualAdded", { key })));
  };

  const handleApply = async () => {
    if (busy) return;
    const add = picker.selected
      .filter((key) => !existingByKey.has(key))
      .map((key) => ({
        key,
        capability: itemByKey.get(key)?.capability ?? ("image" as ChannelCapability),
      }));
    const remove = existingCms
      .filter((cm) => picker.removed.includes(cm.upstreamModelKey) && referencedCount(cm.id) === 0)
      .map((cm) => cm.id);
    if (!add.length && !remove.length) {
      onClose();
      return;
    }
    setApplying(true);
    setError(null);
    try {
      const result = await adminApi.applyCatalogSelection(channel.id, {
        protocols: picker.protocols,
        add,
        remove,
      });
      await onSnapshotChanged();
      const parts: string[] = [];
      if (result.added.length) {
        parts.push(String(t("admin.channels.messages.catalogAdded", { count: result.added.length })));
      }
      if (result.removedIds.length) {
        parts.push(String(t("admin.channels.messages.catalogRemoved", { count: result.removedIds.length })));
      }
      const text =
        parts.join("，") + (result.added.length ? String(t("admin.channels.messages.catalogAddedHint")) : "");
      message.success(text);
      onApplied({ added: result.added.length, removed: result.removedIds.length });
    } catch (err) {
      setError(adminErrorMessage(err));
      await refreshAfterWriteConflict(err, onSnapshotChanged);
    } finally {
      setApplying(false);
    }
  };

  const hasFilter = Boolean(picker.search.trim()) || picker.capability !== "all" || picker.view !== "all";
  const emptyText = hasFilter
    ? String(t("admin.channels.catalogPicker.emptyFiltered"))
    : String(t("admin.channels.catalogPicker.empty"));

  return (
    <>
      <Sheet
        open={open}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && busy) return;
          if (!nextOpen) onClose();
        }}
      >
        <SheetContent side="right" width="min(720px, 100vw)" className="gap-0 p-0">
          <SheetHeader className="gap-1 border-b px-5 py-4 pr-12">
            <SheetTitle className="text-base">{t("admin.channels.catalogPicker.title")}</SheetTitle>
            <SheetDescription className="text-xs">
              <span>{channel.name}</span> · {t("admin.channels.catalogPicker.desc")}
            </SheetDescription>
          </SheetHeader>

          <SheetErrorSlot error={error} />

          <div className="scrollbar-ui scrollbar-ui-stable min-h-0 flex-1 overflow-y-auto px-5 py-4">
            <InfoNote className="mb-3">{t("admin.channels.catalogPicker.info")}</InfoNote>

            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="grid min-w-[260px] flex-1 gap-2 sm:grid-cols-3">
                {CAPABILITIES.map((capability) => {
                  const label = String(
                    t("admin.channels.catalogPicker.protocolLabel", {
                      capability: capabilityLabel(t, capability),
                    }),
                  );
                  const current = normalizeProtocolId(picker.protocols[capability], capability);
                  return (
                    <div key={capability} className="min-w-0">
                      <FieldLabel htmlFor={`catalog-protocol-${capability}`} className="text-[11px]">
                        {label}
                      </FieldLabel>
                      <Select
                        value={current}
                        disabled={busy}
                        onValueChange={(value) =>
                          setPicker((prev) => ({
                            ...prev,
                            protocols: {
                              ...prev.protocols,
                              [capability]: normalizeProtocolId(value, capability),
                            },
                          }))
                        }
                      >
                        <SelectTrigger
                          id={`catalog-protocol-${capability}`}
                          size="sm"
                          className="w-full text-xs"
                          aria-label={label}
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {protocolsForCapability(capability).map((protocol) => (
                            <SelectItem key={protocol.id} value={protocol.id}>
                              {protocolOptionLabel(t, protocol)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  );
                })}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-muted-foreground">
                  {t("admin.channels.catalogPicker.syncLine", {
                    count: formatCount(picker.catalog.length),
                    syncedAt: formatIsoDateTime(
                      picker.syncedAt,
                      String(t("admin.channels.channelSheet.neverSynced")),
                    ),
                  })}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  loading={refreshing}
                  disabled={busy}
                  onClick={() => void handleRefresh()}
                >
                  {!refreshing && <ReloadOutlined className="size-3.5" />}
                  {t("admin.channels.catalogPicker.refresh")}
                </Button>
              </div>
            </div>
            <FormHint className="mt-2">{t("admin.channels.catalogPicker.protocolHint")}</FormHint>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <AdminListSearchField
                value={picker.search}
                onChange={(value) => setPicker((prev) => ({ ...prev, search: value }))}
                placeholder={String(t("admin.channels.catalogPicker.searchPlaceholder"))}
                ariaLabel={String(t("admin.channels.catalogPicker.searchAria"))}
              />
              <Select
                value={picker.capability}
                onValueChange={(value) =>
                  setPicker((prev) => ({
                    ...prev,
                    capability: isChannelCapability(value) ? value : "all",
                  }))
                }
              >
                <SelectTrigger
                  size="sm"
                  className="w-[120px] text-xs"
                  aria-label={String(t("admin.channels.catalogPicker.capabilityFilterAria"))}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t("admin.channels.catalogPicker.capabilityAll")}</SelectItem>
                  {CAPABILITIES.map((capability) => (
                    <SelectItem key={capability} value={capability}>
                      {capabilityLabel(t, capability)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select
                value={picker.view}
                onValueChange={(value) =>
                  setPicker((prev) => ({
                    ...prev,
                    view: value === "unreleased" || value === "released" ? value : "all",
                  }))
                }
              >
                <SelectTrigger
                  size="sm"
                  className="w-[150px] text-xs"
                  aria-label={String(t("admin.channels.catalogPicker.viewFilterAria"))}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">
                    {t("admin.channels.catalogPicker.viewAll", { count: items.length })}
                  </SelectItem>
                  <SelectItem value="unreleased">
                    {t("admin.channels.catalogPicker.viewUnreleased", { count: unreleasedCount })}
                  </SelectItem>
                  <SelectItem value="released">
                    {t("admin.channels.catalogPicker.viewReleased", { count: existingCms.length })}
                  </SelectItem>
                </SelectContent>
              </Select>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={selectAllDisabled}
                onClick={handleSelectAll}
              >
                {selectAllLabel}
              </Button>
              <div className="ml-auto text-xs text-muted-foreground">
                {t("admin.channels.catalogPicker.shown", {
                  shown: formatCount(visible.length),
                  total: formatCount(items.length),
                })}
              </div>
            </div>

            <div className="mt-3 divide-y rounded-lg border">
              {visible.length ? (
                visible.map((item) => {
                  const cm = item.existingCm;
                  const isExisting = cm !== null;
                  const referenced = cm ? referencedCount(cm.id) : 0;
                  const locked = isExisting && referenced > 0;
                  const pendingRemove = isExisting && picker.removed.includes(item.key);
                  const checked = isExisting ? !pendingRemove : picker.selected.includes(item.key);
                  const checkboxId = `catalog-item-${item.key}`;
                  const metaText = isExisting
                    ? locked
                      ? String(t("admin.channels.catalogPicker.metaLocked", { count: referenced }))
                      : String(t("admin.channels.catalogPicker.metaExisting"))
                    : String(
                        t("admin.channels.catalogPicker.metaTemplate", {
                          template: executionTemplateLabel(
                            picker.protocols[item.capability],
                            item.capability,
                            item.key,
                          ),
                        }),
                      );
                  return (
                    <div
                      key={item.key}
                      className={cn(
                        "flex items-center gap-2.5 px-3 py-2.5 transition-colors",
                        locked ? "opacity-75" : "hover:bg-muted/30",
                        pendingRemove && "bg-amber-500/5",
                        !isExisting && checked && "bg-sky-500/5",
                      )}
                    >
                      <Checkbox
                        id={checkboxId}
                        checked={checked}
                        disabled={locked || busy}
                        aria-label={`${String(t("admin.channels.catalogPicker.selectAria"))} ${item.key}`}
                        onCheckedChange={(next) => toggleItem(item, next === true)}
                      />
                      <label
                        htmlFor={checkboxId}
                        className={cn("min-w-0 flex-1", locked || busy ? "cursor-default" : "cursor-pointer")}
                      >
                        <div className="font-mono text-xs break-all">{item.key}</div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                          <CapabilityBadge capability={item.capability} />
                          {item.offCatalog ? (
                            <Badge variant="outline" className="font-normal">
                              {t("admin.channels.catalogPicker.offCatalog")}
                            </Badge>
                          ) : item.manual ? (
                            <Badge variant="outline" className="font-normal">
                              {t("admin.channels.catalogPicker.manualBadge")}
                            </Badge>
                          ) : null}
                          <span>{metaText}</span>
                        </div>
                      </label>
                      {isExisting ? (
                        pendingRemove ? (
                          <Badge className="border border-amber-500/35 bg-amber-500/10 font-normal text-amber-700 dark:text-amber-300">
                            {t("admin.channels.catalogPicker.statePendingRemove")}
                          </Badge>
                        ) : (
                          <Badge variant="secondary" className="gap-0.5 font-normal text-muted-foreground">
                            {locked ? <LockOutlined className="size-3" /> : <CheckOutlined className="size-3" />}
                            {t("admin.channels.catalogPicker.stateExisting")}
                          </Badge>
                        )
                      ) : checked ? (
                        <Badge className="border border-sky-500/30 bg-sky-500/10 font-normal text-sky-700 dark:text-sky-300">
                          {t("admin.channels.catalogPicker.statePendingAdd")}
                        </Badge>
                      ) : (
                        <Badge variant="outline" className="font-normal text-muted-foreground">
                          {t("admin.channels.catalogPicker.stateNone")}
                        </Badge>
                      )}
                    </div>
                  );
                })
              ) : (
                <div className="px-3 py-8 text-center text-xs text-muted-foreground">{emptyText}</div>
              )}
            </div>

            <div className="mt-3 rounded-lg border p-3">
              <div className="grid items-end gap-2 sm:grid-cols-[minmax(0,1fr)_120px_auto]">
                <div className="min-w-0">
                  <FieldLabel htmlFor="catalog-manual-input" className="text-[11px]">
                    {t("admin.channels.catalogPicker.manualLabel")}
                  </FieldLabel>
                  <Input
                    id="catalog-manual-input"
                    type="text"
                    className="h-8 font-mono text-xs"
                    value={manualInput}
                    placeholder={String(t("admin.channels.catalogPicker.manualPlaceholder"))}
                    autoComplete="off"
                    onChange={(event) => setManualInput(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                      event.preventDefault();
                      handleManualAdd();
                    }}
                  />
                </div>
                <div className="min-w-0">
                  <FieldLabel htmlFor="catalog-manual-capability" className="text-[11px]">
                    {t("admin.channels.catalogPicker.manualCapabilityLabel")}
                  </FieldLabel>
                  <Select
                    value={picker.manualCapability}
                    onValueChange={(value) =>
                      setPicker((prev) => ({
                        ...prev,
                        manualCapability: isChannelCapability(value) ? value : "image",
                      }))
                    }
                  >
                    <SelectTrigger
                      id="catalog-manual-capability"
                      size="sm"
                      className="w-full text-xs"
                      aria-label={String(t("admin.channels.catalogPicker.manualCapabilityLabel"))}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {CAPABILITIES.map((capability) => (
                        <SelectItem key={capability} value={capability}>
                          {capabilityLabel(t, capability)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={handleManualAdd}
                >
                  <PlusOutlined className="size-3.5" />
                  {t("admin.channels.catalogPicker.manualAddButton")}
                </Button>
              </div>
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t px-5 py-3">
            <span className="min-w-0 flex-1 text-xs text-muted-foreground">{statusText}</span>
            <div className="flex items-center gap-2">
              <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
                {t("common.cancel")}
              </Button>
              <Button
                type="button"
                loading={applying}
                disabled={busy || totalChanges === 0}
                onClick={() => void handleApply()}
              >
                {!applying && (addCount ? <PlusOutlined className="size-3.5" /> : <CheckOutlined className="size-3.5" />)}
                {confirmLabel}
              </Button>
            </div>
          </div>
        </SheetContent>
      </Sheet>

      <ConfirmModal
        global
        open={bulkConfirmKeys !== null}
        title={String(t("admin.channels.catalogPicker.bulkTitle", { count: bulkConfirmKeys?.length ?? 0 }))}
        content={String(t("admin.channels.catalogPicker.bulkContent"))}
        okText={String(t("admin.channels.catalogPicker.bulkConfirm", { count: bulkConfirmKeys?.length ?? 0 }))}
        onOk={() => {
          if (bulkConfirmKeys) commitBulkAdd(bulkConfirmKeys);
          setBulkConfirmKeys(null);
        }}
        onCancel={() => setBulkConfirmKeys(null)}
      />
    </>
  );
}
