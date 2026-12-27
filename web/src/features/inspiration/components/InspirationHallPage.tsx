"use client";

import {
  INSPIRATION_MODES,
  INSPIRATION_PAGE_SIZE_DEFAULT,
  INSPIRATION_SEARCH_MAX_LENGTH,
  type InspirationMode,
  type InspirationPublicEntry,
} from "@leosa/shared/inspirations";
import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";

import { ReloadOutlined, SearchOutlined } from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupClearButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import { Skeleton } from "@/components/ui/skeleton";
import { toggleVariants } from "@/components/ui/toggle";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";

import { fetchInspirationEntries } from "../api";
import {
  coverRatioOf,
  distributeMasonry,
  INSPIRATION_COLUMN_MAX_WIDTH,
  masonryColumnCount,
  masonryColumnWidth,
  type MasonryLayoutEntry,
  type MasonrySlot,
  skeletonRatioAt,
} from "./inspiration-masonry";
import { useResultPresentation } from "./inspiration-presentation";
import { InspirationCard } from "./InspirationCard";
import { InspirationDetailDialog } from "./InspirationDetailDialog";

type MasonryCell =
  | { kind: "entry"; entry: InspirationPublicEntry; entrance: boolean }
  | { kind: "skeleton" };

/** 初始 / 筛选切换骨架的响应式网格：不依赖客户端测量，SSR 首屏列数即与最终布局一致 */
const INITIAL_SKELETON_GRID_CLASS =
  "grid grid-cols-1 min-[900px]:grid-cols-2 min-[1200px]:grid-cols-3 min-[1560px]:grid-cols-4 min-[2064px]:grid-cols-5 justify-items-center gap-4 mx-auto max-w-[2064px]";
const ALL_MODE_VALUE = "all";
const ALL_CATEGORY_VALUE = "all";
const CATEGORY_VALUE_PREFIX = "category:";
const INITIAL_SKELETON_COUNT = 8;
const NEXT_PAGE_SKELETON_COUNT = 4;
const LOAD_MORE_ROOT_MARGIN = "400px";
const CATEGORY_GAP_PX = 8;
const CATEGORY_MAX_ROWS = 2;
/** 首屏卡片入场错峰：每级间隔与最大错峰步数 */
const CARD_ENTRANCE_STAGGER_MS = 30;
const CARD_ENTRANCE_MAX_STEPS = 5;
/** 筛选结果首屏入场：网格整体淡入上移，卡片逐级错峰淡入上移；减少动态效果时禁用 */
const GRID_ENTRANCE_CLASS =
  "animate-in fade-in-0 slide-in-from-bottom-1 duration-200 ease-out fill-mode-backwards motion-reduce:animate-none";
const CARD_ENTRANCE_CLASS =
  "animate-in fade-in-0 slide-in-from-bottom-2 duration-200 ease-out fill-mode-backwards motion-reduce:animate-none";

function categoryToggleValue(name: string) {
  return `${CATEGORY_VALUE_PREFIX}${name}`;
}

interface CategoryLayout {
  visibleNames: string[];
  hiddenNames: string[];
}

function countWrappedRows(widths: number[], availableWidth: number) {
  if (widths.length === 0) return 0;
  let rows = 1;
  let rowWidth = 0;
  for (const width of widths) {
    if (rowWidth === 0) {
      rowWidth = width;
    } else if (rowWidth + CATEGORY_GAP_PX + width <= availableWidth) {
      rowWidth += CATEGORY_GAP_PX + width;
    } else {
      rows += 1;
      rowWidth = width;
    }
  }
  return rows;
}

function computeCategoryLayout(
  categories: string[],
  categoryWidths: number[],
  moreWidth: number,
  availableWidth: number,
  selected: string | null,
): CategoryLayout {
  const allIndices = categories.map((_, index) => index);
  const widthsOf = (indices: number[]) => indices.map((index) => categoryWidths[index]);
  if (countWrappedRows(widthsOf(allIndices), availableWidth) <= CATEGORY_MAX_ROWS) {
    return { visibleNames: categories, hiddenNames: [] };
  }

  let prefixCount = 0;
  for (let count = categories.length - 1; count >= 0; count -= 1) {
    if (
      countWrappedRows([...widthsOf(allIndices.slice(0, count)), moreWidth], availableWidth) <=
      CATEGORY_MAX_ROWS
    ) {
      prefixCount = count;
      break;
    }
  }

  let visibleIndices = allIndices.slice(0, prefixCount);
  const selectedIndex = selected ? categories.indexOf(selected) : -1;
  if (selectedIndex >= 0 && !visibleIndices.includes(selectedIndex)) {
    let candidate = [...visibleIndices];
    let placed = false;
    while (candidate.length > 0) {
      const withSelected = [...candidate, selectedIndex];
      if (
        countWrappedRows([...widthsOf(withSelected), moreWidth], availableWidth) <=
        CATEGORY_MAX_ROWS
      ) {
        visibleIndices = withSelected;
        placed = true;
        break;
      }
      candidate = candidate.slice(0, -1);
    }
    if (!placed) visibleIndices = [selectedIndex];
  }

  const visibleSet = new Set(visibleIndices);
  return {
    visibleNames: visibleIndices.map((index) => categories[index]),
    hiddenNames: categories.filter((_, index) => !visibleSet.has(index)),
  };
}

interface CategoryChipBarProps {
  categories: string[];
  selected: string | null;
  allLabel: string;
  moreLabel: string;
  ariaLabel: string;
  className?: string;
  onSelectedChange: (category: string | null) => void;
}

/** 分类标签条：「全部」位于首列，其余分类在右侧折行最多两行，超出项收进「更多」菜单。 */
function CategoryChipBar({
  categories,
  selected,
  allLabel,
  moreLabel,
  ariaLabel,
  className,
  onSelectedChange,
}: CategoryChipBarProps) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const measureRef = useRef<HTMLDivElement | null>(null);
  const [categoryLayout, setCategoryLayout] = useState<CategoryLayout>(() => ({
    visibleNames: categories,
    hiddenNames: [],
  }));

  const recalcLayout = useCallback(() => {
    const list = listRef.current;
    const measure = measureRef.current;
    const fallback: CategoryLayout = { visibleNames: categories, hiddenNames: [] };
    if (!list || !measure || categories.length === 0) {
      setCategoryLayout((previous) =>
        previous.visibleNames === categories && previous.hiddenNames.length === 0
          ? previous
          : fallback,
      );
      return;
    }

    const categoryWidths = Array.from(
      measure.querySelectorAll<HTMLElement>('[data-measure="category"]'),
      (element) => element.getBoundingClientRect().width,
    );
    const moreWidth =
      measure.querySelector<HTMLElement>('[data-measure="more"]')?.getBoundingClientRect().width ??
      0;
    const availableWidth = list.clientWidth;
    const canMeasure =
      availableWidth > 0 &&
      categoryWidths.length === categories.length &&
      categoryWidths.every((width) => width > 0) &&
      moreWidth > 0;
    const next = canMeasure
      ? computeCategoryLayout(categories, categoryWidths, moreWidth, availableWidth, selected)
      : fallback;
    setCategoryLayout((previous) =>
      previous.visibleNames.length === next.visibleNames.length &&
      previous.hiddenNames.length === next.hiddenNames.length &&
      previous.visibleNames.every((name, index) => name === next.visibleNames[index]) &&
      previous.hiddenNames.every((name, index) => name === next.hiddenNames[index])
        ? previous
        : next,
    );
  }, [categories, selected]);

  useLayoutEffect(() => {
    recalcLayout();
    const list = listRef.current;
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(recalcLayout);
    if (list) observer?.observe(list);
    window.addEventListener("resize", recalcLayout);
    let cancelled = false;
    const fonts = typeof document === "undefined" ? undefined : document.fonts;
    void fonts?.ready.then(() => {
      if (!cancelled) recalcLayout();
    });
    return () => {
      cancelled = true;
      observer?.disconnect();
      window.removeEventListener("resize", recalcLayout);
    };
  }, [recalcLayout, allLabel, moreLabel]);

  const value =
    selected === null ? ALL_CATEGORY_VALUE : categoryToggleValue(selected);

  const handleValueChange = (nextValue: string) => {
    if (!nextValue || nextValue === ALL_CATEGORY_VALUE) {
      onSelectedChange(null);
      return;
    }
    if (nextValue.startsWith(CATEGORY_VALUE_PREFIX)) {
      onSelectedChange(nextValue.slice(CATEGORY_VALUE_PREFIX.length));
    }
  };

  const visibleNames = categoryLayout.visibleNames.filter((name) => categories.includes(name));
  const hiddenNames = categoryLayout.hiddenNames.filter((name) => categories.includes(name));

  return (
    <div className={cn("relative w-full min-w-0", className)}>
      <ToggleGroup
        type="single"
        variant="chip"
        spacing={2}
        value={value}
        onValueChange={handleValueChange}
        aria-label={ariaLabel}
        className="grid w-full grid-cols-[auto_minmax(0,1fr)] items-start"
      >
        <ToggleGroupItem value={ALL_CATEGORY_VALUE}>{allLabel}</ToggleGroupItem>
        <div ref={listRef} className="flex min-w-0 flex-wrap items-center gap-2">
          {visibleNames.map((name) => (
            <ToggleGroupItem key={name} value={categoryToggleValue(name)}>
              <span className="max-w-40 truncate">{name}</span>
            </ToggleGroupItem>
          ))}
          {hiddenNames.length > 0 ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="default"
                  className="rounded-lg px-3.5 text-muted-foreground"
                >
                  {moreLabel}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                {hiddenNames.map((name) => (
                  <DropdownMenuItem key={name} onSelect={() => onSelectedChange(name)}>
                    <span className="max-w-60 truncate">{name}</span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </div>
      </ToggleGroup>
      <div
        ref={measureRef}
        aria-hidden="true"
        className="pointer-events-none invisible absolute left-0 top-0 h-0 w-0 overflow-hidden"
      >
        <div className="flex w-max flex-nowrap gap-2">
          {categories.map((name) => (
            <span
              key={name}
              data-measure="category"
              className={cn(toggleVariants({ variant: "chip", size: "default" }), "shrink-0")}
            >
              <span className="max-w-40 truncate">{name}</span>
            </span>
          ))}
          <span
            data-measure="more"
            className={cn(
              toggleVariants({ variant: "chip", size: "default" }),
              "shrink-0 border border-transparent",
            )}
          >
            {moreLabel}
          </span>
        </div>
      </div>
    </div>
  );
}

interface EmptyBlockProps {
  title: string;
  description?: string;
  action?: ReactNode;
}

function EmptyBlock({ title, description, action }: EmptyBlockProps) {
  return (
    <div className="flex flex-col items-center justify-center gap-4 px-6 py-16 text-center">
      <div className="space-y-1.5">
        <p className="text-sm text-muted-foreground">{title}</p>
        {description ? (
          <p className="mx-auto max-w-md text-xs leading-relaxed text-muted-foreground">
            {description}
          </p>
        ) : null}
      </div>
      {action ? <div>{action}</div> : null}
    </div>
  );
}

function CardSkeleton({ ratio, className }: { ratio: number; className?: string }) {
  return (
    <div aria-hidden="true" className={cn("w-full", className)}>
      <Skeleton className="w-full rounded-xl" style={{ aspectRatio: ratio }} />
    </div>
  );
}

function InitialSkeletonGrid() {
  return (
    <div
      className={cn(
        INITIAL_SKELETON_GRID_CLASS,
        "animate-in fade-in-0 duration-200 motion-reduce:animate-none",
      )}
    >
      {Array.from({ length: INITIAL_SKELETON_COUNT }, (_, index) => (
        <CardSkeleton
          key={`initial-skeleton-${index}`}
          ratio={skeletonRatioAt(index)}
          className="max-w-[400px]"
        />
      ))}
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
  const filterSignature = JSON.stringify([search, selectedCategory, selectedMode]);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const [masonry, setMasonry] = useState(() => ({
    columnCount: 1,
    columnWidth: INSPIRATION_COLUMN_MAX_WIDTH,
  }));

  // 列数按视口断点、列宽按内容容器实测宽度；无布局宽度（如测试环境）退化为单列 400px
  useLayoutEffect(() => {
    const content = contentRef.current;
    if (!content) return;
    const measure = () => {
      const containerWidth = content.clientWidth;
      const next =
        containerWidth > 0
          ? (() => {
              const columnCount = masonryColumnCount(window.innerWidth);
              return {
                columnCount,
                columnWidth: masonryColumnWidth(containerWidth, columnCount),
              };
            })()
          : { columnCount: 1, columnWidth: INSPIRATION_COLUMN_MAX_WIDTH };
      setMasonry((previous) =>
        previous.columnCount === next.columnCount &&
        Math.abs(previous.columnWidth - next.columnWidth) < 0.5
          ? previous
          : next,
      );
    };
    measure();
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(content);
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);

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
    // 筛选切换请求未返回时保留上一份响应，分类选项与选中态不塌缩；内容区按呈现模型保留旧结果并淡化，延迟后显示骨架
    placeholderData: keepPreviousData,
    getNextPageParam: (lastPage) =>
      lastPage.page * lastPage.pageSize < lastPage.total ? lastPage.page + 1 : undefined,
  });

  const pages = query.data?.pages;
  const firstPage = pages?.[0];
  const firstPageEntryIds = useMemo(
    () => firstPage?.items.map((item) => item.id) ?? [],
    [firstPage],
  );
  const items = useMemo(() => pages?.flatMap((page) => page.items) ?? [], [pages]);
  const presentation = useResultPresentation({
    signature: filterSignature,
    isPending: query.isPending,
    isPlaceholderData: query.isPlaceholderData,
    isFetching: query.isFetching,
    isFetchingNextPage: query.isFetchingNextPage,
    hasData: pages !== undefined,
    hasRetainedEntries: items.length > 0,
    firstPageEntryIds,
  });
  const total = pages?.[0]?.total ?? 0;
  const hasEnabledSources = (pages?.[0]?.facets.sources.length ?? 0) > 0;
  // 仅把真实分类（计数 > 0）视为可用分类；服务端回显的 0 计数选中项由下方选中分类回落补齐
  const responseCategoryNames = useMemo(
    () =>
      pages?.[0]?.facets.categories
        .filter((facet) => facet.count > 0)
        .map((facet) => facet.name) ?? [],
    [pages],
  );
  // 已加载响应显示当前分类在所选类型下不存在时，清除分类筛选回到「全部」。
  // 使用渲染期条件更新（React 支持的派生状态调整），避免先提交无效选中态或额外特效请求。
  const selectedCategoryUnavailable =
    selectedCategory !== null &&
    selectedMode !== null &&
    pages?.[0] !== undefined &&
    !query.isPlaceholderData &&
    !responseCategoryNames.includes(selectedCategory);
  if (selectedCategoryUnavailable) {
    setSelectedCategory(null);
  }
  const categoryNames = useMemo(() => {
    if (selectedCategory && !responseCategoryNames.includes(selectedCategory)) {
      return [selectedCategory, ...responseCategoryNames];
    }
    return responseCategoryNames;
  }, [responseCategoryNames, selectedCategory]);
  const modeFacetTotal = INSPIRATION_MODES.reduce(
    (sum, mode) => sum + (pages?.[0]?.facets.modes[mode] ?? 0),
    0,
  );

  const masonryColumns = useMemo(() => {
    const entries: MasonryLayoutEntry<MasonryCell>[] = items.map((entry) => ({
      key: entry.id,
      ratio: coverRatioOf(entry),
      item: {
        kind: "entry",
        entry,
        entrance: presentation.entranceEntryIds.has(entry.id),
      },
    }));
    if (query.isFetchingNextPage) {
      for (let index = 0; index < NEXT_PAGE_SKELETON_COUNT; index += 1) {
        entries.push({
          key: `next-skeleton-${index}`,
          ratio: skeletonRatioAt(index),
          item: { kind: "skeleton" },
        });
      }
    }
    return distributeMasonry(entries, masonry.columnCount, masonry.columnWidth);
  }, [
    items,
    presentation.entranceEntryIds,
    query.isFetchingNextPage,
    masonry.columnCount,
    masonry.columnWidth,
  ]);

  const hasFilters =
    search !== "" || selectedCategory !== null || selectedMode !== null;
  const showFilters =
    query.isPending ||
    hasFilters ||
    hasEnabledSources ||
    categoryNames.length > 0 ||
    modeFacetTotal > 0;

  const resetFilters = () => {
    setSearchInput("");
    setSearch("");
    setSelectedCategory(null);
    setSelectedMode(null);
  };

  const triggerSearch = () => {
    setSearch(searchInput.trim().slice(0, INSPIRATION_SEARCH_MAX_LENGTH));
  };

  const handleModeValueChange = (value: string) => {
    if (!value || value === ALL_MODE_VALUE) {
      setSelectedMode(null);
      return;
    }
    const nextMode = INSPIRATION_MODES.find((mode) => mode === value) ?? null;
    setSelectedMode(nextMode);
    // 当前响应（未处于占位数据）能给出该分类各类型的计数；目标类型计数为 0 说明该类型没有这个分类，原子清除分类避免请求无效组合
    if (
      nextMode &&
      selectedCategory &&
      pages?.[0] &&
      !query.isPending &&
      !query.isPlaceholderData &&
      pages[0].facets.modes[nextMode] === 0
    ) {
      setSelectedCategory(null);
    }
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

  const renderMasonry = (
    columns: MasonrySlot<MasonryCell>[][],
    options: {
      /** 切换占位：淡化旧结果并禁止交互 */
      switching?: boolean;
      /** 已落定结果的后台刷新：淡化提示 */
      refreshing?: boolean;
      busy?: boolean;
    } = {},
  ) => (
    // 入场类只属于已呈现结果集：网格始终携带，按入场令牌作 key 重挂载才重播动画；
    // 占位 / 刷新只叠加淡化类，避免同类结果集切换视图时增删入场类导致动画重播
    <div
      key={presentation.entranceToken}
      className={cn(
        "mx-auto grid w-full max-w-[2064px] items-start gap-4 transition-opacity duration-200 motion-reduce:transition-none",
        GRID_ENTRANCE_CLASS,
        options.switching && "pointer-events-none opacity-40",
        options.refreshing && "opacity-60",
      )}
      style={{
        gridTemplateColumns: `repeat(${masonry.columnCount}, minmax(0, ${INSPIRATION_COLUMN_MAX_WIDTH}px))`,
        justifyContent: "center",
      }}
      aria-busy={options.busy || undefined}
    >
      {columns.map((column, columnIndex) => (
        <div key={columnIndex} className="flex min-w-0 flex-col gap-4">
          {column.map((slot, slotIndex) => {
            if (slot.item.kind === "skeleton") {
              return <CardSkeleton key={slot.key} ratio={slot.ratio} />;
            }
            return (
              <div
                key={slot.key}
                className={cn("w-full", slot.item.entrance && CARD_ENTRANCE_CLASS)}
                style={
                  slot.item.entrance
                    ? {
                        animationDelay: `${Math.min(slotIndex, CARD_ENTRANCE_MAX_STEPS) * CARD_ENTRANCE_STAGGER_MS}ms`,
                      }
                    : undefined
                }
              >
                <InspirationCard entry={slot.item.entry} onOpen={setDetailEntry} />
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );

  const renderContent = () => {
    const { view } = presentation;
    if (view.kind === "initial-skeleton") {
      return <InitialSkeletonGrid />;
    }

    if (view.kind === "switching") {
      if (view.showSkeleton) {
        return <InitialSkeletonGrid />;
      }
      // 与已落定分支保持同构（Fragment + 同 key 网格），占位期间复用旧网格 DOM，不重播入场动画
      return <>{renderMasonry(masonryColumns, { switching: true, busy: true })}</>;
    }

    if (query.isError && !pages) {
      return (
        <EmptyBlock
          title={String(t("inspirations.errors.loadFailed"))}
          description={loadErrorText}
          action={
            <Button
              type="button"
              variant="secondary"
              size="default"
              onClick={() => void query.refetch()}
            >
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
            title={String(t("inspirations.empty.filteredTitle"))}
            action={
              <Button
                type="button"
                variant="secondary"
                size="default"
                className="px-4"
                onClick={resetFilters}
              >
                {String(t("inspirations.empty.reset"))}
              </Button>
            }
          />
        );
      }
      if (!hasEnabledSources) {
        return (
          <EmptyBlock
            title={String(t("inspirations.empty.noSourcesTitle"))}
            description={String(t("inspirations.empty.noSourcesDesc"))}
          />
        );
      }
      return (
        <EmptyBlock
          title={String(t("inspirations.empty.noEntriesTitle"))}
          description={String(t("inspirations.empty.noEntriesDesc"))}
        />
      );
    }

    return (
      <>
        {renderMasonry(masonryColumns, {
          refreshing: view.refreshing,
          busy: query.isFetchingNextPage,
        })}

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
    <>
      <div className="text-foreground">
        <h1 className="text-2xl font-semibold tracking-tight">{t("inspirations.title")}</h1>
        <p className="mt-1.5 text-sm text-muted-foreground">{t("inspirations.subtitle")}</p>

        {showFilters ? (
          // 工具条：移动端按 DOM 顺序三行（类型 / 分类 / 搜索）；桌面用网格重排为两行（第一行类型 + 右置搜索，第二行通栏分类）
          <div className="mt-6 grid grid-cols-1 gap-3 md:grid-cols-[auto_minmax(0,1fr)] md:items-center">
            <ToggleGroup
              type="single"
              variant="chip"
              spacing={2}
              value={selectedMode ?? ALL_MODE_VALUE}
              onValueChange={handleModeValueChange}
              aria-label={String(t("inspirations.filters.modeAriaLabel"))}
              className="w-fit max-w-full md:col-start-1 md:row-start-1"
            >
              <ToggleGroupItem value={ALL_MODE_VALUE}>
                {t("inspirations.filters.all")}
              </ToggleGroupItem>
              {INSPIRATION_MODES.map((mode) => (
                <ToggleGroupItem key={mode} value={mode}>
                  {t(`inspirations.modes.${mode}`)}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>

            <CategoryChipBar
              categories={categoryNames}
              selected={selectedCategory}
              allLabel={String(t("inspirations.filters.all"))}
              moreLabel={String(t("common.more"))}
              ariaLabel={String(t("inspirations.filters.categoryAriaLabel"))}
              className="md:col-span-2 md:row-start-2"
              onSelectedChange={setSelectedCategory}
            />

            <InputGroup className="md:col-start-2 md:row-start-1 md:w-64 md:justify-self-end">
              <InputGroupAddon align="inline-start">
                <SearchOutlined />
              </InputGroupAddon>
              <InputGroupInput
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
              />
              <InputGroupAddon align="inline-end" className="gap-0.5 py-0">
                {searchInput ? (
                  <InputGroupClearButton
                    onClear={() => {
                      setSearchInput("");
                      setSearch("");
                    }}
                  />
                ) : null}
                <InputGroupButton
                  type="button"
                  variant="secondary"
                  size="xs"
                  className="h-7 px-2.5"
                  onClick={triggerSearch}
                >
                  {String(t("inspirations.searchButton"))}
                </InputGroupButton>
              </InputGroupAddon>
            </InputGroup>
          </div>
        ) : null}

        <div ref={contentRef} className="mt-6">{renderContent()}</div>
      </div>

      <InspirationDetailDialog entry={detailEntry} onClose={() => setDetailEntry(null)} />
    </>
  );
}
