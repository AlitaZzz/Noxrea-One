/**
 * 资产库查询 Hook。
 * 资产弹窗与画布抽屉共用同一条查询链路，避免两处各自维护搜索、筛选、分页和竞态规则。
 * 根目录规则：无搜索且无分类筛选时只展示文件夹；有搜索或筛选时跨全部资产查询。
 * 切换条件时不主动清空 listState：新首页到达前，渲染层直接沿用上一份列表作为占位，
 * 因此条件切换的第一帧（effect 尚未执行）也不会闪空态。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { ASSET_PAGE_SIZE } from "./constants";
import { useAssetLibraryVersion } from "./selectors";
import { encodeAssetCursor, fetchAssetPage } from "./store";
import type { AssetItem, AssetScope, AssetType } from "./types";

/** 资产库查询条件；categories 为空数组表示“全部类型”。 */
interface AssetLibraryQuery {
  scope: AssetScope;
  folderId: string | null;
  search: string;
  categories: AssetType[];
}

/** 本地同步允许修改的展示字段；成员或筛选归属变化仍需走 removeItems 补页。 */
export type AssetItemPatch = Partial<Pick<AssetItem, "name" | "tags" | "prompt" | "type">>;

/** Hook 返回的列表状态与操作；调用方通过 patchItems / removeItems 做服务端写入后的本地同步。 */
export interface AssetLibraryState {
  items: AssetItem[];
  totalCount: number;
  loading: boolean;
  loadingMore: boolean;
  loadError: boolean;
  hasMore: boolean;
  reload: () => void;
  loadMore: () => void;
  /** 按失败阶段重试：分页失败重拉下一页，首页或补页失败重拉首页。 */
  retry: () => void;
  /** 实际生效的搜索词：输入经防抖，清空立即生效。渲染层据此与查询保持同一信号。 */
  appliedSearch: string;
  /** 删除成功后的本地同步：剔除列表项与计数，随后立即补页填满当前窗口。 */
  removeItems: (ids: string[]) => Promise<void>;
  /** 字段更新成功后的本地同步：只补丁当前查询窗口内的匹配项。 */
  patchItems: (ids: string[], patch: AssetItemPatch) => void;
}

interface Options extends AssetLibraryQuery {
  /** 弹窗、抽屉关闭时暂停请求；重新打开后自动恢复。 */
  enabled: boolean;
}

/** 内部列表状态；key 表示这份数据来自哪一个查询条件。 */
interface AssetListState {
  key: string;
  items: AssetItem[];
  totalCount: number;
  /** 取下一页的 keyset 游标；null 表示已到末页。 */
  nextCursor: string | null;
}

const SEARCH_DEBOUNCE_MS = 300;

function cancelAssetRequest(
  versionRef: { current: number },
  requestAbortRef: { current: AbortController | null },
): void {
  requestAbortRef.current?.abort();
  requestAbortRef.current = null;
  versionRef.current += 1;
}

function isCurrentAssetRequest(
  controller: AbortController,
  version: number,
  versionRef: { current: number },
): boolean {
  return !controller.signal.aborted && version === versionRef.current;
}

export function useAssetLibrary({ enabled, scope, folderId, search, categories }: Options): AssetLibraryState {
  const [listState, setListState] = useState<AssetListState>({ key: "", items: [], totalCount: 0, nextCursor: null });
  const [loadingMoreKey, setLoadingMoreKey] = useState<string | null>(null);
  /** 最近一次请求失败的条件、阶段及刷新令牌；retry 自增令牌后旧错误自动失效。 */
  const [errorState, setErrorState] = useState<{
    key: string;
    token: number;
    phase: "initial" | "more" | "refill";
  } | null>(null);
  const [refreshToken, setRefreshToken] = useState(0);
  const [debouncedSearch, setDebouncedSearch] = useState(search);

  const versionRef = useRef(0);
  const requestAbortRef = useRef<AbortController | null>(null);
  const listStateRef = useRef(listState);
  const categoriesKey = useMemo(() => [...categories].sort().join(","), [categories]);
  const stableCategories = useMemo<AssetType[]>(
    () => (categoriesKey ? categoriesKey.split(",") as AssetType[] : []),
    [categoriesKey],
  );
  // 生效搜索词：清空瞬间即取新值（不等防抖），输入时仍沿用防抖值。
  // 清空分支在渲染期同步 state（React 官方的 props 派生 state 模式，立即生效）；
  // 若放进 effect 同步 setState 会触发级联渲染（set-state-in-effect 规则禁止）。
  const [prevSearch, setPrevSearch] = useState(search);
  if (prevSearch !== search) {
    setPrevSearch(search);
    if (!search.trim()) setDebouncedSearch(search);
  }
  const appliedSearch = search.trim() ? debouncedSearch : "";
  const isRootBrowse = folderId === null && !appliedSearch.trim() && categories.length === 0;
  const queryKey = useMemo(
    () => [scope, folderId ?? "root", appliedSearch, categoriesKey].join("\u0000"),
    [categoriesKey, folderId, scope, appliedSearch],
  );
  const requestArgs = useMemo(
    () => ({
      scope,
      folderId: folderId ?? undefined,
      search: appliedSearch,
      category: stableCategories.length > 0 ? stableCategories : "all",
    }),
    [folderId, scope, appliedSearch, stableCategories],
  );

  // 搜索输入先防抖再进入 query key；输入期间沿用旧结果，不打断浏览。
  // 清空已在渲染期同步生效，这里只负责输入方向的防抖。
  useEffect(() => {
    if (!search.trim()) return;
    const timer = setTimeout(() => setDebouncedSearch(search), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [search]);

  // 镜像最新列表供查询 effect 在 query key 变化时读取（该 effect 不把 listState 列入依赖）。
  useEffect(() => {
    listStateRef.current = listState;
  }, [listState]);

  /** 更新当前 query key 的列表字段；条件已变化时丢弃本地更新，避免污染另一个查询。 */
  const patchItems = useCallback((ids: string[], patch: AssetItemPatch) => {
    if (ids.length === 0) return;
    const idSet = new Set(ids);
    setListState((state) => {
      if (state.key !== queryKey) return state;
      return {
        ...state,
        items: state.items.map((item) => (idSet.has(item.id) ? { ...item, ...patch } : item)),
      };
    });
  }, [queryKey]);

  // 条件变化即请求；搜索已在进入 query key 前完成防抖，这里不再二次延迟。
  useEffect(() => {
    cancelAssetRequest(versionRef, requestAbortRef);
    if (!enabled) {
      return;
    }

    if (isRootBrowse) {
      // 根目录只展示文件夹：清空资产列表，避免离开根目录后旧文件夹内容被当作占位闪现。
      if (listStateRef.current.key !== queryKey || listStateRef.current.items.length > 0) {
        setListState({ key: queryKey, items: [], totalCount: 0, nextCursor: null });
      }
      return;
    }

    const version = ++versionRef.current;
    const controller = new AbortController();
    requestAbortRef.current = controller;

    void fetchAssetPage(requestArgs, null, ASSET_PAGE_SIZE, controller.signal)
      .then((result) => {
        if (!isCurrentAssetRequest(controller, version, versionRef)) return;
        setErrorState(null);
        setListState({ key: queryKey, items: result.items, totalCount: result.total, nextCursor: result.nextCursor });
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        if (!isCurrentAssetRequest(controller, version, versionRef)) return;
        setErrorState({ key: queryKey, token: refreshToken, phase: "initial" });
      })
      .finally(() => {
        if (requestAbortRef.current === controller) requestAbortRef.current = null;
      });
    return () => controller.abort();
  }, [enabled, isRootBrowse, queryKey, refreshToken, requestArgs]);

  /** 追加下一页；游标由服务端返回，keyset 顺序稳定，无需客户端去重或补拉。 */
  const loadMore = useCallback(() => {
    if (
      !enabled ||
      isRootBrowse ||
      listState.key !== queryKey ||
      requestAbortRef.current !== null ||
      loadingMoreKey === queryKey ||
      listState.nextCursor === null
    ) {
      return;
    }
    cancelAssetRequest(versionRef, requestAbortRef);
    const version = ++versionRef.current;
    const controller = new AbortController();
    requestAbortRef.current = controller;
    setLoadingMoreKey(queryKey);

    const cursor = listState.nextCursor;
    void fetchAssetPage(requestArgs, cursor, ASSET_PAGE_SIZE, controller.signal)
      .then((result) => {
        if (!isCurrentAssetRequest(controller, version, versionRef)) return;
        setErrorState(null);
        setListState((state) => {
          if (state.key !== queryKey || state.nextCursor !== cursor) return state;
          return {
            ...state,
            items: [...state.items, ...result.items],
            totalCount: result.total,
            nextCursor: result.nextCursor,
          };
        });
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        if (isCurrentAssetRequest(controller, version, versionRef)) {
          setErrorState({ key: queryKey, token: refreshToken, phase: "more" });
        }
      })
      .finally(() => {
        if (requestAbortRef.current === controller) requestAbortRef.current = null;
        setLoadingMoreKey((current) => (current === queryKey ? null : current));
      });
  }, [enabled, isRootBrowse, listState, loadingMoreKey, queryKey, refreshToken, requestArgs]);

  const reload = useCallback(() => setRefreshToken((token) => token + 1), []);

  // 资产条目在视图外变更（画布收藏 / 取消收藏等）时失效重拉当前视图。
  // 版本由资产实体统一维护：关闭期间只记账，重开时 enabled 的查询链路自然取最新数据。
  // 版本变化按渲染期派生状态处理（与上方搜索清空同一模式）：同步记账并递增刷新令牌，
  // 避免在 effect 内同步 setState 触发级联渲染。
  const libraryVersion = useAssetLibraryVersion();
  const [seenLibraryVersion, setSeenLibraryVersion] = useState(libraryVersion);
  if (libraryVersion !== seenLibraryVersion) {
    setSeenLibraryVersion(libraryVersion);
    if (enabled) setRefreshToken((token) => token + 1);
  }

  /**
   * 删除后的本地同步：先乐观剔除并本地递减总数，再用「当前窗口最后一条」作为游标
   * 向后补拉被删掉的条数，让网格保持满页。keyset 游标在增删后仍然稳定，
   * 补拉结果天然不与现有窗口重叠。整个窗口被删空时退化为重拉首页。
   * 不使用服务端 counters.total：那是全库总数，与当前筛选/文件夹视图无关。
   */
  const removeItems = useCallback(async (ids: string[]) => {
    if (listState.key !== queryKey) return;
    const idSet = new Set(ids);
    const removedInView = listState.items.filter((item) => idSet.has(item.id)).length;
    if (removedInView === 0) return;

    const remaining = listState.items.filter((item) => !idSet.has(item.id));
    const nextTotal = Math.max(0, listState.totalCount - removedInView);
    const previousCursor = listState.nextCursor;
    // The local deletion supersedes any in-flight page request. Abort it before
    // refilling so an older response cannot consume bandwidth or race the new window.
    cancelAssetRequest(versionRef, requestAbortRef);
    setListState({ key: queryKey, items: remaining, totalCount: nextTotal, nextCursor: previousCursor });

    // 游标为 null（原本就到末页）且剩余数量已等于总数，没有可补的内容。
    if (remaining.length >= nextTotal) return;

    const version = ++versionRef.current;
    const controller = new AbortController();
    requestAbortRef.current = controller;
    try {
      // 窗口删空：没有可用锚点，重拉首页。
      // 否则以剩余窗口最后一条为锚点，向后补回被删的条数。
      const anchor = remaining.length > 0 ? encodeAssetCursor(remaining[remaining.length - 1]) : null;
      const result = anchor
        ? await fetchAssetPage(requestArgs, anchor, removedInView, controller.signal)
        : await fetchAssetPage(requestArgs, null, ASSET_PAGE_SIZE, controller.signal);
      if (!isCurrentAssetRequest(controller, version, versionRef)) return;
      setErrorState(null);
      setListState((state) => {
        if (state.key !== queryKey) return state;
        const known = new Set(state.items.map((item) => item.id));
        const appended = result.items.filter((item) => !known.has(item.id));
        // 补页结果完整决定下一页游标；null 表示服务端已经确认到达末页。
        return {
          ...state,
          items: [...state.items, ...appended],
          totalCount: nextTotal,
          nextCursor: result.nextCursor,
        };
      });
    } catch {
      if (isCurrentAssetRequest(controller, version, versionRef)) {
        setErrorState({ key: queryKey, token: refreshToken, phase: "refill" });
      }
    } finally {
      if (requestAbortRef.current === controller) requestAbortRef.current = null;
    }
  }, [listState, queryKey, requestArgs, refreshToken]);

  const retry = useCallback(() => {
    const failedPhase = errorState?.key === queryKey && errorState.token === refreshToken
      ? errorState.phase
      : null;
    if (failedPhase === "more" && listState.key === queryKey) loadMore();
    else reload();
  }, [errorState, listState.key, queryKey, refreshToken, loadMore, reload]);

  // 新首页到达前 listState 仍是上一份结果，直接沿用展示；key 不匹配时只当占位，
  // hasMore 等交互状态仍只认当前 key。这样条件切换的第一帧也不会闪空态。
  const isQueryable = enabled && !isRootBrowse;
  const mismatched = listState.key !== queryKey;
  const failedCurrent = errorState?.key === queryKey && errorState.token === refreshToken;
  // 条件已变但当前 key 尚无归属结果即视为加载中（含查询 effect 执行前的那一帧）；
  // 当前 key 请求失败后解除，转入错误/重试态。
  const visibleLoading = isQueryable && mismatched && !failedCurrent;
  const visibleLoadingMore = isQueryable && loadingMoreKey === queryKey;
  // 失败时保留已有列表；AssetGrid 会在列表底部显示重试入口，首页无列表时显示整页重试态。
  const visibleLoadError = isQueryable && failedCurrent;
  const visibleItems = isQueryable ? listState.items : [];
  const visibleTotalCount = isQueryable ? listState.totalCount : 0;
  // A failed next-page request must stop the sentinel from immediately issuing
  // the same request again while the user is deciding whether to retry.
  const visibleHasMore = !mismatched && !failedCurrent && listState.nextCursor !== null;

  return {
    items: visibleItems,
    totalCount: visibleTotalCount,
    loading: visibleLoading,
    loadingMore: visibleLoadingMore,
    loadError: visibleLoadError,
    hasMore: visibleHasMore,
    reload,
    loadMore,
    retry,
    appliedSearch,
    removeItems,
    patchItems,
  };
}
