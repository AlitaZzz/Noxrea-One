"use client";

import {
  INSPIRATION_MODES,
  INSPIRATION_PAGE_SIZE_DEFAULT,
  INSPIRATION_SEARCH_MAX_LENGTH,
  type InspirationMode,
  type InspirationPublicEntry,
} from "@leosa/shared/inspirations";
import { useInfiniteQuery } from "@tanstack/react-query";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  CloseOutlined,
  PictureOutlined,
  ReloadOutlined,
  SearchOutlined,
} from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

import { fetchInspirationEntries } from "../api";
import { InspirationCard } from "./InspirationCard";
import { InspirationDetailDialog } from "./InspirationDetailDialog";

const GRID_CLASS =
  "grid grid-cols-1 min-[900px]:grid-cols-2 min-[1200px]:grid-cols-3 min-[1560px]:grid-cols-4 min-[2064px]:grid-cols-5 justify-items-center gap-4 mx-auto max-w-[2064px]";
const CHIP_CLASS = "h-7 shrink-0 rounded-full px-2.5 text-xs";
const INITIAL_SKELETON_COUNT = 8;
const NEXT_PAGE_SKELETON_COUNT = 4;
const LOAD_MORE_ROOT_MARGIN = "400px";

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

function CardSkeleton() {
  return (
    <div
      className="flex h-[290px] w-full max-w-[400px] flex-col overflow-hidden rounded-xl border border-transparent bg-card"
      aria-hidden="true"
    >
      <Skeleton className="h-[246px] w-full shrink-0 rounded-none" />
      <div className="flex h-[44px] shrink-0 items-center gap-2 px-3">
        <Skeleton className="h-3.5 flex-1" />
        <Skeleton className="h-3 w-12" />
      </div>
    </div>
  );
}

/** 灵感大厅页面（/inspirations）：紧凑筛选带、轻量卡片与向下滚动懒加载。 */
export default function InspirationHallPage() {
  const { t } = useTranslation();

  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [selectedMode, setSelectedMode] = useState<InspirationMode | null>(null);
  const [detailEntry, setDetailEntry] = useState<InspirationPublicEntry | null>(null);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);

  // 搜索防抖 300ms，trim 后最多 100 字符
  useEffect(() => {
    const trimmed = searchInput.trim().slice(0, INSPIRATION_SEARCH_MAX_LENGTH);
    if (trimmed === search) return;
    const timer = window.setTimeout(() => setSearch(trimmed), 300);
    return () => window.clearTimeout(timer);
  }, [searchInput, search]);

  const query = useInfiniteQuery({
    queryKey: [
      "inspirations",
      "entries",
      { q: search, category: selectedCategory ?? "", mode: selectedMode ?? "" },
    ],
    initialPageParam: 1,
    queryFn: ({ pageParam, signal }) =>
      fetchInspirationEntries(
        {
          q: search || undefined,
          category: selectedCategory ?? undefined,
          mode: selectedMode ?? undefined,
          page: pageParam,
          pageSize: INSPIRATION_PAGE_SIZE_DEFAULT,
        },
        signal,
      ),
    getNextPageParam: (lastPage) =>
      lastPage.page * lastPage.pageSize < lastPage.total ? lastPage.page + 1 : undefined,
  });

  const pages = query.data?.pages;
  const items = useMemo(() => pages?.flatMap((page) => page.items) ?? [], [pages]);
  const total = pages?.[0]?.total ?? 0;
  const hasEnabledSources = (pages?.[0]?.facets.sources.length ?? 0) > 0;
  const rawCategoryFacets = pages?.[0]?.facets.categories ?? [];
  const categoryFacets = selectedCategory && !rawCategoryFacets.some((facet) => facet.name === selectedCategory)
    ? [{ name: selectedCategory, count: 0 }, ...rawCategoryFacets]
    : rawCategoryFacets;
  const modeFacetTotal = INSPIRATION_MODES.reduce(
    (sum, mode) => sum + (pages?.[0]?.facets.modes[mode] ?? 0),
    0,
  );

  const hasFilters =
    search !== "" || selectedCategory !== null || selectedMode !== null;
  const showFilters =
    hasFilters || hasEnabledSources || categoryFacets.length > 0 || modeFacetTotal > 0;

  const resetFilters = () => {
    setSearchInput("");
    setSearch("");
    setSelectedCategory(null);
    setSelectedMode(null);
  };

  const triggerSearch = () => {
    setSearch(searchInput.trim().slice(0, INSPIRATION_SEARCH_MAX_LENGTH));
  };

  const loadErrorText =
    query.error instanceof Error && query.error.message
      ? query.error.message
      : String(t("inspirations.errors.loadFailed"));

  const canLoadMore = query.hasNextPage && !query.isFetchingNextPage && !query.isError;
  const fetchNextPage = query.fetchNextPage;

  useEffect(() => {
    const target = loadMoreRef.current;
    if (!canLoadMore || !target || typeof IntersectionObserver === "undefined") return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          void fetchNextPage();
        }
      },
      { rootMargin: LOAD_MORE_ROOT_MARGIN },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [canLoadMore, fetchNextPage]);

  const renderContent = () => {
    if (query.isPending) {
      return (
        <div className={GRID_CLASS}>
          {Array.from({ length: INITIAL_SKELETON_COUNT }).map((_, index) => (
            <CardSkeleton key={index} />
          ))}
        </div>
      );
    }

    if (query.isError && !pages) {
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

    if (!pages) return null;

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

    return (
      <>
        <div
          className={cn(GRID_CLASS, query.isFetching && !query.isFetchingNextPage && "opacity-60")}
          aria-busy={query.isFetchingNextPage || undefined}
        >
          {items.map((entry) => (
            <InspirationCard key={entry.id} entry={entry} onOpen={setDetailEntry} />
          ))}
          {query.isFetchingNextPage
            ? Array.from({ length: NEXT_PAGE_SKELETON_COUNT }).map((_, index) => (
                <CardSkeleton key={`skeleton-${index}`} />
              ))
            : null}
        </div>

        <div ref={loadMoreRef} className="h-4" aria-hidden="true" />

        {query.isFetchNextPageError ? (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/40 bg-destructive/5 px-3.5 py-2.5 text-xs text-destructive">
            <span>{loadErrorText}</span>
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() => void query.fetchNextPage()}
            >
              <ReloadOutlined />
              {String(t("inspirations.detail.retry"))}
            </Button>
          </div>
        ) : null}

        {!query.hasNextPage ? (
          <p className="mt-6 text-center text-xs text-muted-foreground">
            {String(t("inspirations.listEnd"))}
          </p>
        ) : null}
      </>
    );
  };

  return (
    <div className="flex h-full flex-col overflow-hidden bg-background text-foreground">
      <div className="scrollbar-ui min-h-0 flex-1 overflow-y-auto">
        <main className="mx-auto max-w-[2064px] px-4 py-6 sm:px-6 md:py-8">
          <h1 className="text-2xl font-semibold tracking-tight">{t("inspirations.title")}</h1>
          <p className="mt-1.5 text-sm text-muted-foreground">{t("inspirations.subtitle")}</p>

          {showFilters ? (
            <div className="mt-6 flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-end gap-2">
                <span className="text-xs font-medium text-muted-foreground">
                  {t("inspirations.filters.modeLabel")}
                </span>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="xs"
                    variant={selectedMode === null ? "default" : "outline"}
                    aria-pressed={selectedMode === null}
                    onClick={() => setSelectedMode(null)}
                    className={CHIP_CLASS}
                  >
                    {t("inspirations.filters.all")}
                  </Button>
                  {INSPIRATION_MODES.map((mode) => {
                    const active = selectedMode === mode;
                    return (
                      <Button
                        key={mode}
                        type="button"
                        size="xs"
                        variant={active ? "default" : "outline"}
                        aria-pressed={active}
                        onClick={() => setSelectedMode(active ? null : mode)}
                        className={CHIP_CLASS}
                      >
                        {t(`inspirations.modes.${mode}`)}
                      </Button>
                    );
                  })}
                </div>
              </div>

              <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="scrollbar-ui scrollbar-ui-hidden flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto">
                  <Button
                    type="button"
                    size="xs"
                    variant={selectedCategory === null ? "default" : "outline"}
                    aria-pressed={selectedCategory === null}
                    onClick={() => setSelectedCategory(null)}
                    className={CHIP_CLASS}
                  >
                    {t("inspirations.filters.all")}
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
                        onClick={() => setSelectedCategory(active ? null : facet.name)}
                        className={CHIP_CLASS}
                      >
                        <span className="max-w-40 truncate">{facet.name}</span>
                      </Button>
                    );
                  })}
                </div>

                <div className="relative flex h-9 w-full shrink-0 items-center sm:w-72">
                  <SearchOutlined className="pointer-events-none absolute left-3 size-4 text-muted-foreground" />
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
                    onKeyDown={(event) => {
                      if (event.key === "Enter") triggerSearch();
                    }}
                    className="h-9 pr-[5.25rem] pl-9 text-sm"
                  />
                  <div className="absolute right-1.5 flex items-center gap-1">
                    {searchInput ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        aria-label={String(t("inspirations.clearSearch"))}
                        onClick={() => {
                          setSearchInput("");
                          setSearch("");
                        }}
                      >
                        <CloseOutlined />
                      </Button>
                    ) : null}
                    <Button type="button" variant="secondary" size="xs" onClick={triggerSearch}>
                      {t("inspirations.searchButton")}
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          ) : null}

          {hasFilters ? (
            <div className="mt-4 flex justify-end">
              <Button type="button" variant="ghost" size="xs" onClick={resetFilters}>
                {String(t("inspirations.resetFilters"))}
              </Button>
            </div>
          ) : null}

          <div className="mt-6">{renderContent()}</div>
        </main>
      </div>

      <InspirationDetailDialog entry={detailEntry} onClose={() => setDetailEntry(null)} />
    </div>
  );
}
