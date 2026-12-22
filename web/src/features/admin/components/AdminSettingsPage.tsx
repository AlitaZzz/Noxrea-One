"use client";

import { ADMIN_SETTING_KEYS } from "@leosa/shared/admin";
import { formatPlainDecimal } from "@leosa/shared/numeric-text";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "next/navigation";
import { type ReactNode, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  ExclamationCircleOutlined,
  InfoCircleOutlined,
} from "@/components/ui/AppIcon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import ConfirmModal from "@/components/ui/ConfirmModal";
import { Input } from "@/components/ui/input";
import { NumberInput } from "@/components/ui/number-input";
import { PasswordInput } from "@/components/ui/password-input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAppFeedback } from "@/components/ui/use-app-feedback";
import { ApiError } from "@/lib/api/client";
import { cn } from "@/lib/utils";

import { adminApi, adminErrorMessage } from "../api";
import { parseFiniteNumber } from "../format";
import {
  ADMIN_SETTINGS_TABS,
  type AdminSettingsTabId,
  isAdminSettingsTabId,
  isValidSettingNumber,
  settingTabOf,
  settingUnitOf,
} from "../settings-meta";
import type { AdminSettingItem, AdminSettingsResponse } from "../types";
import { AdminAlert } from "./AdminAlert";
import { AdminErrorState } from "./AdminErrorState";
import { AdminPageHeader } from "./AdminPageHeader";
import { AdminRefreshButton } from "./AdminRefreshButton";

const SETTINGS_QUERY_KEY = ["admin", "settings"] as const;

const EMPTY_ITEMS: readonly AdminSettingItem[] = [];
const EMPTY_EDITS: Record<string, string> = {};
const EMPTY_KEY_SET: ReadonlySet<string> = new Set();

/** 数值草稿的有效值；非数字 / 越界 / 非整数返回 null */
function numericDraftValue(item: AdminSettingItem, draft: string): number | null {
  const value = parseFiniteNumber(draft);
  return isValidSettingNumber(value, item.numeric) ? value : null;
}

function isNumericDraftValid(item: AdminSettingItem, draft: string): boolean {
  return numericDraftValue(item, draft) !== null;
}

/**
 * 草稿相对服务端基线的待提交规范值；null 表示无需提交。
 * 数值按解析后的值比较并提交规范文本（"060" 与 "60" 相同，避免假脏标记与非常规文本入库）。
 */
function dirtyValueOf(item: AdminSettingItem, draft: string): string | null {
  // 密钥留空视为未提交（保持原值），不支持经后台清空
  if (item.secret && draft === "") return null;
  if (item.kind === "number") {
    const value = numericDraftValue(item, draft);
    if (value === null) return null;
    const baseline = parseFiniteNumber(item.value);
    return baseline !== null && value === baseline ? null : formatPlainDecimal(value);
  }
  return draft === item.value ? null : draft;
}

function isDirty(item: AdminSettingItem, draft: string): boolean {
  return dirtyValueOf(item, draft) !== null;
}

function parseTabParam(tab: string | null): AdminSettingsTabId | null {
  return tab && isAdminSettingsTabId(tab) ? tab : null;
}

function extractInvalidKeys(error: unknown): Set<string> {
  if (error instanceof ApiError && error.status === 422) {
    const keys = error.ctx?.keys;
    if (Array.isArray(keys)) {
      return new Set(keys.filter((key): key is string => typeof key === "string"));
    }
  }
  return new Set();
}

function SettingsSkeleton() {
  return (
    <div className="flex flex-col gap-4">
      <Skeleton className="h-16 w-full rounded-xl" />
      <Skeleton className="h-9 w-[520px] max-w-full rounded-lg" />
      {[0, 1].map((group) => (
        <Card key={group} className="min-w-0 gap-0 overflow-hidden py-0 shadow-none">
          <div className="border-b bg-muted/30 px-4 py-3">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="mt-1.5 h-3 w-64" />
          </div>
          <div className="flex flex-col gap-4 p-4">
            {[0, 1, 2].map((row) => (
              <div key={row} className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-col gap-1.5">
                  <Skeleton className="h-3.5 w-40" />
                  <Skeleton className="h-3 w-72" />
                </div>
                <Skeleton className="h-8 w-[236px] rounded-md" />
              </div>
            ))}
          </div>
        </Card>
      ))}
    </div>
  );
}

interface SettingRowProps {
  item: AdminSettingItem;
  draft: string;
  invalid: boolean;
  disabled: boolean;
  onChange: (value: string) => void;
}

function SettingRow({ item, draft, invalid, disabled, onChange }: SettingRowProps) {
  const { t } = useTranslation();
  const label = t(`admin.settings.fields.${item.key}.label`, { defaultValue: item.key });
  const desc = t(`admin.settings.fields.${item.key}.desc`, { defaultValue: "" });
  const dirty = isDirty(item, draft);
  const numericDraftInvalid = item.kind === "number" && !isNumericDraftValid(item, draft);
  const showInvalid = invalid || numericDraftInvalid;
  const errorId = `setting-${item.key}-error`;
  const errorProps = showInvalid
    ? { "aria-invalid": true, "aria-describedby": errorId }
    : { "aria-invalid": undefined, "aria-describedby": undefined };
  const unit = settingUnitOf(item.key);
  const unitLabel = unit ? t(`admin.settings.units.${unit}`) : null;

  const defaultText = (() => {
    if (item.secret) return null;
    if (item.kind === "boolean") {
      return item.default === "true" ? t("admin.settings.on") : t("admin.settings.off");
    }
    if (item.kind === "enum") {
      return t(`admin.settings.enumOptions.${item.default}`, { defaultValue: item.default });
    }
    return item.default === "" ? t("admin.settings.empty") : item.default;
  })();

  let control: ReactNode;
  if (item.secret) {
    control = (
      <PasswordInput
        autoComplete="new-password"
        spellCheck={false}
        value={draft}
        disabled={disabled}
        placeholder={
          item.configured
            ? t("admin.settings.secretConfiguredPlaceholder")
            : t("admin.settings.secretUnconfiguredPlaceholder")
        }
        aria-label={label}
        {...errorProps}
        className="h-8 w-full text-[13px] md:w-[236px]"
        inputClassName="h-8 text-[13px]"
        showLabel={t("auth.login.showPassword")}
        hideLabel={t("auth.login.hidePassword")}
        onChange={(event) => onChange(event.target.value)}
      />
    );
  } else if (item.kind === "boolean") {
    control = (
      <div className="flex items-center justify-end gap-2">
        <span className="text-xs text-muted-foreground">
          {draft === "true" ? t("admin.settings.on") : t("admin.settings.off")}
        </span>
        <Switch
          checked={draft === "true"}
          disabled={disabled}
          aria-label={label}
          {...errorProps}
          onCheckedChange={(checked) => onChange(checked ? "true" : "false")}
        />
      </div>
    );
  } else if (item.kind === "enum") {
    const options = [...(item.options ?? [])];
    if (draft !== "" && !options.includes(draft)) options.unshift(draft);
    control = (
      <Select value={draft} disabled={disabled} onValueChange={onChange}>
        <SelectTrigger
          size="sm"
          className="w-full text-[13px] md:w-[236px]"
          aria-label={label}
          {...errorProps}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option} value={option} className="text-[13px]">
              {t(`admin.settings.enumOptions.${option}`, { defaultValue: option })}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  } else if (item.kind === "number") {
    control = (
      <NumberInput
        value={parseFiniteNumber(draft)}
        min={item.numeric?.min}
        max={item.numeric?.max}
        precision={item.numeric?.integer ? 0 : undefined}
        validate={(value) => isValidSettingNumber(value, item.numeric)}
        controls={false}
        disabled={disabled}
        aria-label={label}
        {...errorProps}
        suffix={unitLabel ?? undefined}
        className="h-8 w-full [&>input]:h-8 [&>input]:text-[13px] [&>input]:tabular-nums"
        onDraftChange={onChange}
        onPressEnter={(event) => event.currentTarget.blur()}
        formatValue={formatPlainDecimal}
        onCommit={(next) => {
          // 非法或空草稿在失焦时回到当前基线值，避免保留无法保存的输入
          onChange(next === null ? item.value : formatPlainDecimal(next));
        }}
        onDraftCancel={() => onChange(item.value)}
      />
    );
  } else {
    control = (
      <Input
        type="text"
        spellCheck={false}
        value={draft}
        disabled={disabled}
        aria-label={label}
        {...errorProps}
        className="h-8 w-full text-[13px] md:w-[236px]"
        onChange={(event) => onChange(event.target.value)}
      />
    );
  }

  return (
    <div
      className={cn(
        "grid gap-2 px-4 py-3.5 md:grid-cols-[minmax(0,1fr)_236px] md:items-center md:gap-6",
        showInvalid && "bg-destructive/5",
      )}
    >
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[13px] font-medium">{label}</span>
          {dirty && (
            <span className="rounded-md bg-primary/10 px-1.5 text-[10px] leading-4 font-medium text-primary">
              {t("admin.settings.dirtyTag")}
            </span>
          )}
          {item.secret && item.configured && (
            <Badge variant="outline">{t("admin.settings.secretConfigured")}</Badge>
          )}
          {showInvalid && (
            <span
              id={errorId}
              role="alert"
              className="inline-flex items-center gap-1 text-[11px] font-medium text-destructive"
            >
              <ExclamationCircleOutlined className="size-3.5" />
              {t("admin.settings.invalidValue")}
            </span>
          )}
        </div>
        <div className="mt-0.5 font-mono text-[11px] break-all text-muted-foreground">{item.key}</div>
        {desc && <div className="mt-1 text-xs leading-relaxed text-muted-foreground">{desc}</div>}
        <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground">
          <span
            className={
              item.apply === "restart" ? "font-medium text-amber-600 dark:text-amber-400" : undefined
            }
          >
            {t(item.apply === "restart" ? "admin.settings.applyRestart" : "admin.settings.applyHot")}
          </span>
          {defaultText !== null && (
            <span className="break-all">
              {t("admin.settings.defaultLabel", { value: defaultText })}
            </span>
          )}
        </div>
      </div>
      <div className="flex min-w-0 md:justify-end">{control}</div>
    </div>
  );
}

interface SettingsGroupBlock {
  /** 分组 id；未知键（服务端新增而前端未登记）为 null */
  groupId: string | null;
  items: AdminSettingItem[];
}

function buildTabGroups(
  items: readonly AdminSettingItem[],
  tabId: AdminSettingsTabId,
): SettingsGroupBlock[] {
  const tabDef = ADMIN_SETTINGS_TABS.find((tab) => tab.id === tabId);
  const blocks: SettingsGroupBlock[] = [];
  const covered = new Set<string>();
  if (tabDef) {
    for (const group of tabDef.groups) {
      const groupItems = items.filter((item) => group.keys.includes(item.key));
      if (groupItems.length > 0) {
        blocks.push({ groupId: group.id, items: groupItems });
        for (const item of groupItems) covered.add(item.key);
      }
    }
  }
  const leftovers = items.filter(
    (item) => !covered.has(item.key) && settingTabOf(item.key) === tabId,
  );
  if (leftovers.length > 0) blocks.push({ groupId: null, items: leftovers });
  return blocks;
}

export function AdminSettingsPage() {
  const { t } = useTranslation();
  const { message, notification } = useAppFeedback();
  const queryClient = useQueryClient();
  const searchParams = useSearchParams();

  const query = useQuery({
    queryKey: SETTINGS_QUERY_KEY,
    queryFn: ({ signal }) => adminApi.getSettings(signal),
    // 后台重拉会重置未保存草稿：窗口焦点 / 断线重连不自动刷新
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const data = query.data;
  // 每次服务端数据更新（首次加载 / 显式重载 / 保存后的乐观更新与刷新）都会推进该修订号；
  // 草稿与无效标记绑定修订号，修订号变化时自然回到服务端基线，无需 effect 同步状态
  const dataRevision = query.dataUpdatedAt;

  // 深链 ?tab=storage：从路由 search params 初始化（软导航渲染期 window.location 尚未提交）
  const [activeTab, setActiveTab] = useState<AdminSettingsTabId>(
    () => parseTabParam(searchParams.get("tab")) ?? "auth",
  );
  const [saving, setSaving] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [saveLocked, setSaveLocked] = useState(false);
  const [reloadConfirmOpen, setReloadConfirmOpen] = useState(false);
  const [backendConfirmOpen, setBackendConfirmOpen] = useState(false);
  const [editState, setEditState] = useState<{
    revision: number;
    values: Record<string, string>;
  }>({ revision: -1, values: EMPTY_EDITS });
  const [invalidState, setInvalidState] = useState<{
    revision: number;
    keys: ReadonlySet<string>;
  }>({ revision: -1, keys: EMPTY_KEY_SET });

  const edits = editState.revision === dataRevision ? editState.values : EMPTY_EDITS;
  const invalidKeys = invalidState.revision === dataRevision ? invalidState.keys : EMPTY_KEY_SET;
  const items = data?.items ?? EMPTY_ITEMS;

  const itemsByKey = useMemo(
    () => new Map(items.map((item) => [item.key, item])),
    [items],
  );

  const draftOf = (item: AdminSettingItem): string => edits[item.key] ?? item.value;

  const dirtyChanges = useMemo(() => {
    const changes: Record<string, string> = {};
    for (const item of items) {
      const draft = edits[item.key] ?? item.value;
      const next = dirtyValueOf(item, draft);
      if (next === null) continue;
      changes[item.key] = next;
    }
    return changes;
  }, [items, edits]);
  // 数值草稿不合法时不允许保存（无效草稿本身不计入 dirtyChanges）
  const hasInvalidDrafts = useMemo(
    () =>
      items.some((item) => {
        if (item.kind !== "number") return false;
        const draft = edits[item.key] ?? item.value;
        return !isNumericDraftValid(item, draft);
      }),
    [items, edits],
  );
  const dirtyKeys = Object.keys(dirtyChanges);
  const dirtyCount = dirtyKeys.length;
  const restartDirtyCount = dirtyKeys.filter(
    (key) => itemsByKey.get(key)?.apply === "restart",
  ).length;
  const hasRestartDirty = restartDirtyCount > 0;

  const tabCounts = useMemo(() => {
    const counts: Record<AdminSettingsTabId, number> = {
      auth: 0,
      network: 0,
      upload: 0,
      media: 0,
      worker: 0,
      storage: 0,
      other: 0,
    };
    for (const item of items) counts[settingTabOf(item.key)] += 1;
    return counts;
  }, [items]);

  const visibleTabs = ADMIN_SETTINGS_TABS.filter(
    (tab) => tab.id !== "other" || tabCounts.other > 0,
  );
  // 深链 ?tab=other 但当前没有未知键时，other 页签不显示：回退到默认页签，避免空白内容区
  const activeTabVisible = visibleTabs.some((tab) => tab.id === activeTab);
  const displayedTab: AdminSettingsTabId = activeTabVisible ? activeTab : "auth";
  const activeGroups = useMemo(
    () => buildTabGroups(items, displayedTab),
    [items, displayedTab],
  );

  const handleDraftChange = (key: string, value: string) => {
    setEditState((prev) => ({
      revision: dataRevision,
      values: { ...(prev.revision === dataRevision ? prev.values : EMPTY_EDITS), [key]: value },
    }));
    setInvalidState((prev) => {
      if (prev.revision !== dataRevision || !prev.keys.has(key)) return prev;
      const next = new Set(prev.keys);
      next.delete(key);
      return { revision: dataRevision, keys: next };
    });
  };

  const handleTabChange = (value: string) => {
    if (!isAdminSettingsTabId(value)) return;
    setActiveTab(value);
    const url = new URL(window.location.href);
    url.searchParams.set("tab", value);
    window.history.replaceState(
      window.history.state,
      "",
      `${url.pathname}${url.search}${url.hash}`,
    );
  };

  const reloadFromServer = async (showToast: boolean) => {
    if (reloading || saving) return;
    setReloading(true);
    try {
      const result = await query.refetch();
      if (result.isError) {
        notification.error({
          title: t("admin.errors.loadFailed"),
          description: adminErrorMessage(result.error),
        });
      } else {
        setSaveLocked(false);
        if (showToast) message.success(t("admin.settings.reloaded"));
      }
    } finally {
      setReloading(false);
    }
  };

  const busy = saving || reloading;

  const handleReloadClick = () => {
    if (busy) return;
    if (dirtyCount > 0) {
      setReloadConfirmOpen(true);
      return;
    }
    void reloadFromServer(true);
  };

  const handleUndo = () => {
    if (busy) return;
    setEditState({ revision: dataRevision, values: EMPTY_EDITS });
    setInvalidState({ revision: dataRevision, keys: EMPTY_KEY_SET });
    message.success(t("admin.settings.undoSuccess"));
  };

  const submitSave = async (changes: Record<string, string>) => {
    if (busy || Object.keys(changes).length === 0) return;
    setSaving(true);
    try {
      const result = await adminApi.saveSettings(changes);
      // 乐观更新缓存，随后以服务端重新拉取结果为准
      queryClient.setQueryData<AdminSettingsResponse>(SETTINGS_QUERY_KEY, (prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          items: prev.items.map((item) => {
            if (!result.saved.includes(item.key)) return item;
            const value = changes[item.key] ?? item.value;
            return { ...item, value, configured: value !== "" };
          }),
        };
      });
      // 乐观更新推进修订号：草稿与无效标记随之回到新基线
      setEditState({ revision: dataRevision, values: EMPTY_EDITS });
      setInvalidState({ revision: dataRevision, keys: EMPTY_KEY_SET });
      if (result.restartRequired) {
        const restartCount = result.saved.filter(
          (key) => itemsByKey.get(key)?.apply === "restart",
        ).length;
        notification.warning({
          title: t("admin.settings.savedRestartTitle", { count: result.saved.length }),
          description: t("admin.settings.savedRestartDescription", { restartCount }),
        });
      } else {
        message.success(t("admin.settings.savedHot", { count: result.saved.length }));
      }
      const refreshed = await query.refetch();
      setSaveLocked(refreshed.isError);
    } catch (error) {
      setInvalidState({ revision: dataRevision, keys: extractInvalidKeys(error) });
      notification.error({
        title: t("admin.settings.saveRejected"),
        description: adminErrorMessage(error),
      });
      if (error instanceof ApiError && error.status === 422) {
        // 校验拒绝：保留草稿并标记无效键，用户修正后可再次保存
        return;
      }
      // 结果未知（网络 / 5xx 等）：锁定保存，以重新载入服务端设置为准确认现状
      const refreshed = await query.refetch();
      setSaveLocked(refreshed.isError);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveClick = () => {
    if (dirtyCount === 0 || busy || saveLocked || hasInvalidDrafts) return;
    if (dirtyChanges[ADMIN_SETTING_KEYS.storageBackend] !== undefined) {
      setBackendConfirmOpen(true);
      return;
    }
    void submitSave(dirtyChanges);
  };

  const handleConfirmBackendSave = () => {
    if (busy) return;
    const changes = dirtyChanges;
    setBackendConfirmOpen(false);
    void submitSave(changes);
  };

  const controlsDisabled = busy;

  return (
    <div>
      <AdminPageHeader
        title={t("admin.settings.title")}
        description={
          data
            ? t("admin.settings.description", { count: data.items.length })
            : t("admin.settings.descriptionBase")
        }
        actions={
          <AdminRefreshButton
            label={t(reloading ? "admin.settings.reloading" : "admin.settings.reload")}
            busy={reloading}
            disabled={!data || saving || reloading}
            onClick={handleReloadClick}
          />
        }
      />

      {query.isPending ? (
        <SettingsSkeleton />
      ) : query.isError && !data ? (
        <AdminErrorState
          error={query.error}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      ) : data ? (
        <>
          {query.isError && (
            <AdminAlert
              retrying={reloading}
              onRetry={() => {
                if (!busy) void reloadFromServer(true);
              }}
            >
              {adminErrorMessage(query.error)}
            </AdminAlert>
          )}

          <div className="mb-4 flex items-start gap-2.5 rounded-xl border bg-muted/30 px-4 py-3 text-xs leading-relaxed">
            <InfoCircleOutlined className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0">
              <div className="font-medium">{t("admin.settings.infoTitle")}</div>
              <div className="mt-0.5 text-muted-foreground">
                {t("admin.settings.infoBody", {
                  restartCount: data.restartCount,
                  hotCount: data.hotCount,
                })}
              </div>
            </div>
          </div>

          <Tabs value={displayedTab} onValueChange={handleTabChange}>
            <div className="scrollbar-ui overflow-x-auto overflow-y-hidden">
              <TabsList aria-label={t("admin.settings.tabsLabel")} className="max-w-full">
                {visibleTabs.map((tab) => (
                  <TabsTrigger
                    key={tab.id}
                    value={tab.id}
                    className="flex-none px-3 text-[13px]"
                  >
                    {t(`admin.settings.tabs.${tab.id}.label`)}
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {tabCounts[tab.id]}
                    </span>
                  </TabsTrigger>
                ))}
              </TabsList>
            </div>

            <TabsContent value={displayedTab} className="mt-1 flex flex-col gap-4">
              {activeGroups.map((block) => {
                const groupId = block.groupId;
                const headingKey = groupId ? `admin.settings.groups.${groupId}` : null;
                const title = headingKey
                  ? t(`${headingKey}.title`, { defaultValue: t("admin.settings.tabs.other.label") })
                  : t("admin.settings.tabs.other.label");
                const desc = headingKey ? t(`${headingKey}.desc`, { defaultValue: "" }) : "";
                return (
                  <Card
                    key={groupId ?? "other"}
                    className="min-w-0 gap-0 overflow-hidden py-0 shadow-none"
                  >
                    <div className="border-b bg-muted/30 px-4 py-3">
                      <div className="text-[13px] font-semibold">{title}</div>
                      {desc && <div className="mt-0.5 text-xs text-muted-foreground">{desc}</div>}
                    </div>
                    <div className="divide-y">
                      {block.items.map((item) => (
                        <SettingRow
                          key={item.key}
                          item={item}
                          draft={draftOf(item)}
                          invalid={invalidKeys.has(item.key)}
                          disabled={controlsDisabled}
                          onChange={(value) => handleDraftChange(item.key, value)}
                        />
                      ))}
                    </div>
                  </Card>
                );
              })}
            </TabsContent>
          </Tabs>

          {dirtyCount > 0 && (
            <div className="sticky bottom-3 z-20 mt-4">
              <div className="flex flex-wrap items-center gap-3 rounded-xl border bg-background/95 px-4 py-3 shadow-lg backdrop-blur supports-[backdrop-filter]:bg-background/85">
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-medium">
                    {t("admin.settings.dirtyCount", { count: dirtyCount })}
                  </div>
                  <div
                    className={cn(
                      "mt-0.5 text-xs",
                      saveLocked
                        ? "text-destructive"
                        : hasRestartDirty
                          ? "text-amber-600 dark:text-amber-400"
                          : "text-muted-foreground",
                    )}
                  >
                    {saveLocked
                      ? t("admin.settings.lockedHint")
                      : hasInvalidDrafts
                        ? t("admin.settings.saveBarInvalidHint")
                        : hasRestartDirty
                          ? t("admin.settings.saveBarRestartHint", { count: restartDirtyCount })
                          : t("admin.settings.saveBarHotHint")}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Button variant="ghost" size="sm" disabled={busy} onClick={handleUndo}>
                    {t("admin.settings.undo")}
                  </Button>
                  <Button
                    size="sm"
                    disabled={busy || saveLocked || hasInvalidDrafts}
                    loading={saving}
                    onClick={handleSaveClick}
                  >
                    {t("admin.settings.save")}
                  </Button>
                </div>
              </div>
            </div>
          )}

          <ConfirmModal
            open={reloadConfirmOpen}
            title={t("admin.settings.reloadConfirmTitle")}
            content={t("admin.settings.reloadConfirmContent")}
            okText={t("admin.settings.reloadConfirm")}
            confirmVariant="destructive"
            onOk={() => {
              setReloadConfirmOpen(false);
              void reloadFromServer(true);
            }}
            onCancel={() => setReloadConfirmOpen(false)}
          />

          <ConfirmModal
            open={backendConfirmOpen}
            title={t("admin.settings.backendConfirmTitle")}
            content={t("admin.settings.backendConfirmContent")}
            okText={t("admin.settings.backendConfirm")}
            onOk={handleConfirmBackendSave}
            onCancel={() => setBackendConfirmOpen(false)}
          />
        </>
      ) : null}
    </div>
  );
}
