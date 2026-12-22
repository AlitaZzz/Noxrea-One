"use client";

import {
  INSPIRATION_MODES,
  INSPIRATION_PAGE_SIZE_DEFAULT,
  INSPIRATION_SEARCH_MAX_LENGTH,
  type InspirationMode,
  type InspirationPublicEntry,
} from "@leosa/shared/inspirations";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ComponentType, type ReactNode, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { ResolvedImage } from "@/components/media/ResolvedMedia";
import {
  ArrowLeftOutlined,
  ChevronDownIcon,
  CloseOutlined,
  LeftOutlined,
  PictureOutlined,
  ReloadOutlined,
  RightOutlined,
  SearchOutlined,
  Type,
  VideoCameraOutlined,
} from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { logout, savePreference, useCurrentUser } from "@/entities/user";
import type { AccountSettingsProps, UserMenuProps } from "@/types/user-menu";

import { fetchInspirationEntries } from "../api";
import { InspirationCard } from "./InspirationCard";
import { InspirationDetailDialog } from "./InspirationDetailDialog";

const MODE_ICON = {
  image: PictureOutlined,
  video: VideoCameraOutlined,
  text: Type,
} as const;

const CHIP_CLASS = "h-7 shrink-0 rounded-full px-2.5 text-xs";

interface InspirationHallPageProps {
  /** app 注入：用户菜单 UI（features/auth） */
  accountMenu: ComponentType<UserMenuProps>;
  /** app 注入：账号设置弹窗 UI（features/auth） */
  accountSettings: ComponentType<AccountSettingsProps>;
}

interface EmptyBlockProps {
  icon: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}

function EmptyBlock({ icon, title, description, action }: EmptyBlockProps) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed px-6 py-14 text-center">
      <div className="flex size-11 items-center justify-center rounded-full bg-muted text-muted-foreground">
        {icon}
      </div>
      <p className="text-sm font-medium text-foreground">{title}</p>
      <p className="max-w-md text-xs leading-relaxed text-muted-foreground">{description}</p>
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

/** 灵感大厅页面（/inspirations）：搜索、分面筛选、分页、卡片与详情弹窗。 */
export default function InspirationHallPage({
  accountMenu: AccountMenu,
  accountSettings: AccountSettings,
}: InspirationHallPageProps) {
  const router = useRouter();
  const { t, i18n } = useTranslation();
  const user = useCurrentUser();
  const [avatarOpen, setAvatarOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  // 本地保留选中来源的名称：来源中途被停用后仍能在筛选条中显示并取消
  const [selectedSource, setSelectedSource] = useState<{ id: string; name: string } | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [selectedMode, setSelectedMode] = useState<InspirationMode | null>(null);
  const [page, setPage] = useState(1);
  const [detailEntry, setDetailEntry] = useState<InspirationPublicEntry | null>(null);

  const numberFormatter = useMemo(
    () => new Intl.NumberFormat(i18n.language === "zh" ? "zh-CN" : "en-US"),
    [i18n.language],
  );
  const formatNumber = (value: number) => numberFormatter.format(value);

  // 搜索防抖 300ms，trim 后最多 100 字符
  useEffect(() => {
    const trimmed = searchInput.trim().slice(0, INSPIRATION_SEARCH_MAX_LENGTH);
    if (trimmed === search) return;
    const timer = window.setTimeout(() => {
      setSearch(trimmed);
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput, search]);

  const query = useQuery({
    queryKey: [
      "inspirations",
      "entries",
      {
        q: search,
        source: selectedSource?.id ?? "",
        category: selectedCategory ?? "",
        mode: selectedMode ?? "",
        page,
      },
    ],
    queryFn: ({ signal }) =>
      fetchInspirationEntries(
        {
          q: search || undefined,
          source: selectedSource?.id,
          category: selectedCategory ?? undefined,
          mode: selectedMode ?? undefined,
          page,
          pageSize: INSPIRATION_PAGE_SIZE_DEFAULT,
        },
        signal,
      ),
    placeholderData: keepPreviousData,
  });

  const data = query.data;
  const total = data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / INSPIRATION_PAGE_SIZE_DEFAULT));

  // 数据减少（如来源停用 / 条目删除）后页码回落到最后一页
  if (data && !query.isPlaceholderData && page > totalPages) {
    setPage(totalPages);
  }

  const rawSourceFacets = data?.facets.sources ?? [];
  const sourceFacets = selectedSource && !rawSourceFacets.some((facet) => facet.id === selectedSource.id)
    ? [{ id: selectedSource.id, name: selectedSource.name, count: 0 }, ...rawSourceFacets]
    : rawSourceFacets;
  const rawCategoryFacets = data?.facets.categories ?? [];
  const categoryFacets = selectedCategory && !rawCategoryFacets.some((facet) => facet.name === selectedCategory)
    ? [{ name: selectedCategory, count: 0 }, ...rawCategoryFacets]
    : rawCategoryFacets;
  const modeFacets = data?.facets.modes ?? { image: 0, video: 0, text: 0 };
  const sourceFacetTotal = sourceFacets.reduce((sum, facet) => sum + facet.count, 0);
  const categoryFacetTotal = categoryFacets.reduce((sum, facet) => sum + facet.count, 0);
  const modeFacetTotal = INSPIRATION_MODES.reduce((sum, mode) => sum + modeFacets[mode], 0);

  const hasFilters = search !== "" || selectedSource !== null || selectedCategory !== null || selectedMode !== null;
  const hasEnabledSources = rawSourceFacets.length > 0;
  const showFilters =
    hasFilters || rawSourceFacets.length > 0 || categoryFacets.length > 0 || modeFacetTotal > 0;

  const resetFilters = () => {
    setSearchInput("");
    setSearch("");
    setSelectedSource(null);
    setSelectedCategory(null);
    setSelectedMode(null);
    setPage(1);
  };

  const clearSearchInput = () => {
    setSearchInput("");
  };

  const loadErrorText = query.error instanceof Error && query.error.message
    ? query.error.message
    : String(t("inspirations.errors.loadFailed"));

  const renderContent = () => {
    if (query.isPending) {
      return (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {Array.from({ length: 8 }).map((_, index) => (
            <div key={index} className="overflow-hidden rounded-xl border bg-card">
              <Skeleton className="aspect-[4/3] w-full rounded-none" />
              <div className="space-y-2 p-3.5">
                <Skeleton className="h-3 w-1/3" />
                <Skeleton className="h-4 w-5/6" />
                <Skeleton className="h-3 w-full" />
                <Skeleton className="h-3 w-2/3" />
              </div>
            </div>
          ))}
        </div>
      );
    }

    if (query.isError && !data) {
      return (
        <EmptyBlock
          icon={<PictureOutlined className="size-5" />}
          title={String(t("inspirations.errors.loadFailed"))}
          description={loadErrorText}
          action={
            <Button type="button" variant="outline" size="sm" onClick={() => void query.refetch()}>
              <ReloadOutlined />
              {String(t("inspirations.detail.retry"))}
            </Button>
          }
        />
      );
    }

    if (!data) return null;

    if (total === 0) {
      if (hasFilters) {
        return (
          <EmptyBlock
            icon={<SearchOutlined className="size-5" />}
            title={String(t("inspirations.empty.filteredTitle"))}
            description={String(t("inspirations.empty.filteredDesc"))}
            action={
              <Button type="button" variant="outline" size="sm" onClick={resetFilters}>
                {String(t("inspirations.empty.reset"))}
              </Button>
            }
          />
        );
      }
      if (!hasEnabledSources) {
        return (
          <EmptyBlock
            icon={<PictureOutlined className="size-5" />}
            title={String(t("inspirations.empty.noSourcesTitle"))}
            description={String(t("inspirations.empty.noSourcesDesc"))}
          />
        );
      }
      return (
        <EmptyBlock
          icon={<PictureOutlined className="size-5" />}
          title={String(t("inspirations.empty.noEntriesTitle"))}
          description={String(t("inspirations.empty.noEntriesDesc"))}
        />
      );
    }

    const rangeStart = (page - 1) * INSPIRATION_PAGE_SIZE_DEFAULT + 1;
    const rangeEnd = Math.min(page * INSPIRATION_PAGE_SIZE_DEFAULT, total);

    return (
      <>
        {query.isError ? (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/40 bg-destructive/5 px-3.5 py-2.5 text-xs text-destructive">
            <span>{loadErrorText}</span>
            <Button type="button" variant="outline" size="xs" onClick={() => void query.refetch()}>
              <ReloadOutlined />
              {String(t("inspirations.detail.retry"))}
            </Button>
          </div>
        ) : null}

        <div
          className={`grid grid-cols-1 gap-4 transition-opacity sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 ${
            query.isFetching && !query.isPending ? "opacity-60" : ""
          }`}
          aria-busy={query.isFetching || undefined}
        >
          {data.items.map((entry) => (
            <InspirationCard key={entry.id} entry={entry} onOpen={setDetailEntry} />
          ))}
        </div>

        <div className="mt-6 flex flex-col gap-3 border-t pt-4 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
          <span className="tabular-nums">
            {String(
              t("inspirations.pagination.summary", {
                start: formatNumber(rangeStart),
                end: formatNumber(rangeEnd),
                total: formatNumber(total),
              }),
            )}
          </span>
          {totalPages > 1 ? (
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={page <= 1 || query.isFetching}
                onClick={() => setPage((current) => Math.max(1, current - 1))}
              >
                <LeftOutlined />
                {String(t("inspirations.pagination.prev"))}
              </Button>
              <span className="px-1 tabular-nums">
                {String(t("inspirations.pagination.page", { page, totalPages }))}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={page >= totalPages || query.isFetching}
                onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
              >
                {String(t("inspirations.pagination.next"))}
                <RightOutlined />
              </Button>
            </div>
          ) : null}
        </div>
      </>
    );
  };

  return (
    <div className="flex h-full flex-col overflow-hidden bg-background text-foreground">
      <header className="shrink-0 border-b bg-background/90 backdrop-blur supports-[backdrop-filter]:bg-background/75">
        <div className="mx-auto flex max-w-[1200px] items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-1.5">
            <Button type="button" variant="ghost" size="sm" asChild>
              <Link href="/project" className="gap-1.5">
                <ArrowLeftOutlined />
                {t("inspirations.backToProjects")}
              </Link>
            </Button>
            <span className="hidden h-4 w-px shrink-0 bg-border sm:block" aria-hidden="true" />
            <span className="hidden truncate text-sm font-medium text-muted-foreground sm:block">
              {t("inspirations.title")}
            </span>
          </div>

          <AccountMenu
            open={avatarOpen}
            onOpenChange={setAvatarOpen}
            side="bottom"
            align="end"
            showAdminEntry
            items={[
              { key: "settings", label: t("auth.accountSettings") },
              {
                key: "lang",
                label: i18n.language === "zh" ? "简体中文" : "English",
                extra: (
                  <span className="text-xs font-semibold opacity-60">
                    {i18n.language === "zh" ? "中" : "EN"}
                  </span>
                ),
              },
            ]}
            onItemClick={(key) => {
              if (key === "settings") {
                setSettingsOpen(true);
              } else if (key === "lang") {
                void savePreference("language", i18n.language === "zh" ? "en" : "zh");
              }
            }}
            onLogout={() => logout().finally(() => router.push("/login"))}
            trigger={
              <Button
                type="button"
                variant="ghost"
                aria-label={String(t("inspirations.accountMenu"))}
                className="h-auto gap-2 rounded-lg bg-popover px-2 py-1 text-foreground hover:bg-muted"
              >
                <div className="flex size-8 items-center justify-center overflow-hidden rounded-full text-xs font-bold">
                  <ResolvedImage
                    value={user?.avatarKey}
                    alt=""
                    className="h-full w-full object-cover"
                    fallback={(
                      <span className="flex size-full items-center justify-center bg-primary text-primary-foreground">
                        {(user?.username || t("auth.defaultUser"))[0].toUpperCase()}
                      </span>
                    )}
                  />
                </div>
                <span className="max-w-28 truncate text-sm font-medium text-foreground sm:max-w-none">
                  {user?.username || t("auth.defaultUser")}
                </span>
                <ChevronDownIcon className="size-3 text-muted-foreground" />
              </Button>
            }
          />
        </div>
      </header>

      <div className="scrollbar-ui min-h-0 flex-1 overflow-y-auto">
        <main className="mx-auto max-w-[1200px] px-4 py-6 sm:px-6 md:py-8">
          <div className="mb-5">
            <h1 className="text-xl font-semibold sm:text-2xl">{t("inspirations.title")}</h1>
            <p className="mt-1 text-sm text-muted-foreground">{t("inspirations.subtitle")}</p>
          </div>

          <div className="relative">
            <SearchOutlined className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="text"
              value={searchInput}
              maxLength={INSPIRATION_SEARCH_MAX_LENGTH}
              enterKeyHint="search"
              aria-label={String(t("inspirations.searchLabel"))}
              placeholder={String(t("inspirations.searchPlaceholder"))}
              onChange={(event) =>
                setSearchInput(event.target.value.slice(0, INSPIRATION_SEARCH_MAX_LENGTH))
              }
              className="h-10 pr-9 pl-9 text-sm"
            />
            {searchInput ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={String(t("inspirations.clearSearch"))}
                onClick={clearSearchInput}
                className="absolute top-1/2 right-2 -translate-y-1/2"
              >
                <CloseOutlined />
              </Button>
            ) : null}
          </div>

          {showFilters ? (
            <div className="mt-3 flex flex-col gap-2 rounded-xl border bg-card/60 p-3">
              {sourceFacets.length > 0 ? (
                <div className="flex min-w-0 items-center gap-2">
                  <span className="w-16 shrink-0 text-xs font-medium text-muted-foreground">
                    {t("inspirations.filters.sourceLabel")}
                  </span>
                  <div className="scrollbar-ui flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto pb-0.5">
                    <Button
                      type="button"
                      size="xs"
                      variant={selectedSource === null ? "default" : "outline"}
                      aria-pressed={selectedSource === null}
                      onClick={() => {
                        setSelectedSource(null);
                        setPage(1);
                      }}
                      className={CHIP_CLASS}
                    >
                      {t("inspirations.filters.all")}
                      <span className="text-[11px] tabular-nums opacity-70">
                        {formatNumber(sourceFacetTotal)}
                      </span>
                    </Button>
                    {sourceFacets.map((facet) => {
                      const active = selectedSource?.id === facet.id;
                      return (
                        <Button
                          key={facet.id}
                          type="button"
                          size="xs"
                          variant={active ? "default" : "outline"}
                          aria-pressed={active}
                          onClick={() => {
                            setSelectedSource(active ? null : { id: facet.id, name: facet.name });
                            setPage(1);
                          }}
                          className={CHIP_CLASS}
                        >
                          <span className="max-w-40 truncate">{facet.name}</span>
                          <span className="text-[11px] tabular-nums opacity-70">
                            {formatNumber(facet.count)}
                          </span>
                        </Button>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              {categoryFacets.length > 0 ? (
                <div className="flex min-w-0 items-center gap-2">
                  <span className="w-16 shrink-0 text-xs font-medium text-muted-foreground">
                    {t("inspirations.filters.categoryLabel")}
                  </span>
                  <div className="scrollbar-ui flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto pb-0.5">
                    <Button
                      type="button"
                      size="xs"
                      variant={selectedCategory === null ? "default" : "outline"}
                      aria-pressed={selectedCategory === null}
                      onClick={() => {
                        setSelectedCategory(null);
                        setPage(1);
                      }}
                      className={CHIP_CLASS}
                    >
                      {t("inspirations.filters.all")}
                      <span className="text-[11px] tabular-nums opacity-70">
                        {formatNumber(categoryFacetTotal)}
                      </span>
                    </Button>
                    {categoryFacets.map((facet) => {
                      const active = selectedCategory === facet.name;
                      return (
                        <Button
                          key={facet.name}
                          type="button"
                          size="xs"
                          variant={active ? "default" : "outline"}
                          aria-pressed={active}
                          onClick={() => {
                            setSelectedCategory(active ? null : facet.name);
                            setPage(1);
                          }}
                          className={CHIP_CLASS}
                        >
                          <span className="max-w-40 truncate">{facet.name}</span>
                          <span className="text-[11px] tabular-nums opacity-70">
                            {formatNumber(facet.count)}
                          </span>
                        </Button>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              {modeFacetTotal > 0 || selectedMode !== null ? (
                <div className="flex min-w-0 items-center gap-2">
                  <span className="w-16 shrink-0 text-xs font-medium text-muted-foreground">
                    {t("inspirations.filters.modeLabel")}
                  </span>
                  <div className="scrollbar-ui flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto pb-0.5">
                    <Button
                      type="button"
                      size="xs"
                      variant={selectedMode === null ? "default" : "outline"}
                      aria-pressed={selectedMode === null}
                      onClick={() => {
                        setSelectedMode(null);
                        setPage(1);
                      }}
                      className={CHIP_CLASS}
                    >
                      {t("inspirations.filters.all")}
                      <span className="text-[11px] tabular-nums opacity-70">
                        {formatNumber(modeFacetTotal)}
                      </span>
                    </Button>
                    {INSPIRATION_MODES.map((mode) => {
                      const active = selectedMode === mode;
                      const ModeIcon = MODE_ICON[mode];
                      return (
                        <Button
                          key={mode}
                          type="button"
                          size="xs"
                          variant={active ? "default" : "outline"}
                          aria-pressed={active}
                          onClick={() => {
                            setSelectedMode(active ? null : mode);
                            setPage(1);
                          }}
                          className={CHIP_CLASS}
                        >
                          <ModeIcon className="size-3" />
                          {t(`inspirations.modes.${mode}`)}
                          <span className="text-[11px] tabular-nums opacity-70">
                            {formatNumber(modeFacets[mode])}
                          </span>
                        </Button>
                      );
                    })}
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}

          {data ? (
            <div className="mt-4 mb-4 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              <span className="tabular-nums">
                {String(
                  t(hasFilters ? "inspirations.resultSummaryFiltered" : "inspirations.resultSummary", {
                    total: formatNumber(total),
                    sources: formatNumber(data.sourceCount),
                  }),
                )}
              </span>
              {hasFilters ? (
                <Button type="button" variant="ghost" size="xs" onClick={resetFilters}>
                  {String(t("inspirations.resetFilters"))}
                </Button>
              ) : null}
            </div>
          ) : null}

          {renderContent()}
        </main>
      </div>

      <InspirationDetailDialog entry={detailEntry} onClose={() => setDetailEntry(null)} />
      <AccountSettings open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </div>
  );
}
