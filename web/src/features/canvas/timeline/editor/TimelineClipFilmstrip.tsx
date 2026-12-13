/**
 * 视频片段块内的客户端胶片层（规则 10.15.3.4 / 10.15.12 / 10.15.13）。
 *
 * 订阅的唯一依据是观察器给出的相交状态：没有 IntersectionObserver 时没有相交知识，
 * 不订阅也不渲染 tile，避免钉死缓存。相交片段离开观察范围时退订并卸载 tile；
 * 缺块的槽位按 10.15.12 渲染同几何的逐块回退，真实 tile 就绪后原位替换，
 * 不露出单张连续海报。
 *
 * 显示计划按实时 `clipWidth` 同步生成（10.15.13.1），解码订阅仍按 150ms 防抖后的
 * 宽度重订。纯缩放且解码尺寸不变时保留已有槽位的 DOM 与已显示 URL，只在尾部增删
 * 槽位；已显示 URL 按槽位 index 保留到新解码计划交付同槽位块时原位替换。裁剪切点、
 * 有效 DPR 或解码尺寸（含 63 块密度下限）变化构成新代次，旧代 URL 不跨代复用。
 *
 * 解码计划只覆盖滚动视口内的窗口：以片段容器与滚动泳道的矩形计算可视区间，
 * 外扩 256px（与观察器 rootMargin 一致）并按 1024px 网格量化；滚动/缩放跨网格时
 * 重新订阅，离屏块不登记解码。没有布局尺寸时退回整段计划。
 *
 * 缺块回退来源按 10.15.12.2：优先复用当前已解码块中按 index 最近者（并列取左侧），
 * 没有已解码块时才使用片段海报 URL；二者都不可用时不渲染。回退块只复用既有 URL，
 * 不新增请求、不挂 `onError`、不写缓存键。
 *
 * 导出挂起时停止观察、退订并保留已挂载 tile 可见；新解码由运行时冻结统一阻断，
 * 缺块槽位同样以逐块回退填充。恢复后必须等观察器给出新的相交回调，不沿用旧状态。
 *
 * 可预览裁剪（cacheOnly）按当前预览 `in/out` 与宽度渲染完整窗口：只读缓存命中块
 * 直接显示，缺失槽位逐块回退，不平移基线订阅层（10.15.3.2.4）；该模式没有正式
 * 订阅，槽位 key 不带代次，拖动中逐帧变化只换几何，不重挂载。
 *
 * 海报地址由片段块解析并经 props 传入：本组件只消费同一地址渲染回退块，
 * 不另取 `?w=`、不新增解码、缓存或服务端请求；地址未就绪或加载失败时不渲染
 * 回退块，只留片段底色与角标。胶片计划缺失时按传入的源宽高比（会话显示尺寸
 * 缓存或探针海报固有宽高）生成临时逐块计划（10.15.12.3）。
 */
"use client";

import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import type { PageSpriteStatus } from "../source/proxy-status-page";
import type { FilmstripPlan, FilmstripSpriteFrame, PosterStripPlan } from "./filmstrip";
import {
  FILMSTRIP_ROOT_MARGIN,
  FILMSTRIP_ZOOM_DEBOUNCE_MS,
  filmstripPlanGeometry,
  filmstripSpriteCellGeometry,
  filmstripSpriteEligible,
  normalizeFilmstripDpr,
  planPosterStrip,
} from "./filmstrip";
import {
  type FilmstripSprite,
  useFilmstripDecodeSource,
  useFilmstripProxySources,
  useFilmstripSprite,
} from "./filmstrip-proxy-source";
import { useFilmstripRuntime } from "./filmstrip-runtime";

export interface TimelineClipFilmstripProps {
  src: string;
  clipIn: number;
  clipOut: number;
  clipWidth: number;
  /** 时间线横向滚动泳道：IntersectionObserver root */
  scrollRoot: RefObject<HTMLDivElement | null>;
  /** 导出挂起：停止观察并退订；已有 tile 元素保留且继续显示 */
  suspended: boolean;
  /**
   * 只绑定已缓存胶片块（换位浮层、裁剪预览）：缺失块逐块回退，不新起解码（10.15.3.2.4）。
   */
  cacheOnly?: boolean;
  /**
   * 换位浮层首帧同步快照：已缓存块不经观察器回调直接渲染；后续仍由观察器
   * 决定相交状态，首次非相交回调不得卸载快照块。
   */
  initialSnapshot?: boolean;
  /** 片段块已解析的视频海报地址：缺块槽位的逐块回退（10.15.12）；未就绪/失败为 null */
  posterUrl?: string | null;
  /** 海报重挂令牌：同一地址重试时强制回退块重新加载（10.15.12.5） */
  posterReloadToken?: number;
  /** 胶片计划缺失时临时逐块计划的源宽高比：会话显示尺寸缓存或探针 `onLoad` 读出的海报固有宽高（10.15.12.3） */
  posterSize?: { width: number; height: number } | null;
}

interface FilmstripTilesProps {
  src: string;
  clipIn: number;
  clipOut: number;
  /** 实时显示宽度：显示计划立即按它排块（10.15.13.1） */
  clipWidth: number;
  /** 防抖后的订阅宽度：解码计划只按它重订（10.15.13.2） */
  requestWidth: number;
  dpr: number;
  cacheOnly: boolean;
  initialSnapshot: boolean;
  visible: boolean;
  /** 编辑源已结算且存在：否则不得建立解码订阅，只显示海报占位 */
  subscriptionEnabled: boolean;
  /** 源解码失败上报：标记代理失败并显示占位，不回退原源 */
  onSourceFailed: (src: string) => void;
  /** 片段内可视窗口（CSS px，左闭右开）：只规划窗口相交块；缺省规划整个片段 */
  visibleStart?: number;
  visibleEnd?: number;
  /** 导出挂起期间保留 tile DOM 且继续显示；相交退出仍由外层卸载整层。 */
  keepMounted: boolean;
  /** 视频海报地址：无解码 URL 的槽位渲染同几何回退块（10.15.12） */
  posterUrl: string | null;
  posterReloadToken: number;
  posterSize: { width: number; height: number } | null;
  /** 统一雪碧图（描述 + 已加载图像）；基础层内容来源 */
  sprite: FilmstripSprite | null;
  spriteStatus: PageSpriteStatus;
  /** 内容来源统计（雪碧图 / 解码回退及原因） */
  onSourceMode: (mode: "sprite" | "decode", fallback?: "pending" | "failed" | "loading" | "density") => void;
}

interface FilmstripTilesState {
  /** 已交付 URL 所属解码计划的代次；null 表示尚未收到计划 */
  generation: string | null;
  /** 槽位 index → 已交付 blob URL；按 index 保留以穿越纯缩放（10.15.13.3） */
  urls: ReadonlyMap<number, string>;
}

const EMPTY_URLS: ReadonlyMap<number, string> = new Map();

interface BorrowedCachedTiles {
  readonly urls: ReadonlyMap<number, string>;
  readonly keys: readonly string[];
}

const EMPTY_BORROWED: BorrowedCachedTiles = { urls: EMPTY_URLS, keys: [] };

/** 可视窗口外扩：与观察器 rootMargin 一致，接近视口时提前规划 */
const FILMSTRIP_WINDOW_MARGIN_PX = 256;
/** 窗口按固定网格量化：滚动只在跨网格时重排计划 */
const FILMSTRIP_WINDOW_QUANTUM_PX = 1024;

/** 片段内可视窗口（CSS px，左闭右开） */
interface FilmstripVisibleWindow {
  start: number;
  end: number;
}

function sameUrls(
  left: ReadonlyMap<number, string>,
  right: ReadonlyMap<number, string>,
): boolean {
  if (left.size !== right.size) return false;
  for (const [tick, url] of left) {
    if (right.get(tick) !== url) return false;
  }
  return true;
}

function planBase(src: string, clipIn: number, clipOut: number, dpr: number): string {
  return `${src}|${clipIn}|${clipOut}|${dpr}`;
}

/**
 * 计划代次：`src`/`in`/`out`/有效 DPR + 显示块宽 + 解码尺寸（10.15.13.3）。
 * 临时海报计划缺解码尺寸时按同一公式推导，同宽高比时与精确计划同代次。
 */
function planGeneration(
  base: string,
  plan: FilmstripPlan | PosterStripPlan,
  dpr: number,
): string {
  const exact = "decodeWidth" in plan;
  return `${base}|${filmstripPlanGeometry({
    displayTileWidth: plan.displayTileWidth,
    tileHeight: plan.tileHeight,
    dpr,
    decodeWidth: exact ? plan.decodeWidth : undefined,
    decodeHeight: exact ? plan.decodeHeight : undefined,
  })}`;
}

/** 解码计划 tick → 槽位 index 映射；同一 tick 的多个槽位共享同一 URL */
function urlsByIndex(
  plan: FilmstripPlan,
  urls: ReadonlyMap<number, string>,
): Map<number, string> {
  const byIndex = new Map<number, string>();
  for (const tile of plan.tiles) {
    const url = urls.get(tile.tick);
    if (url) byIndex.set(tile.index, url);
  }
  return byIndex;
}

/** 最近已解码块：按槽位 index 绝对差，并列取较小 index（左侧） */
function nearestUrl(
  urls: ReadonlyMap<number, string>,
  index: number,
  displayedIndices: ReadonlySet<number>,
): string | undefined {
  let bestIndex = -1;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const candidateIndex of urls.keys()) {
    if (candidateIndex === index || !displayedIndices.has(candidateIndex)) continue;
    const distance = Math.abs(candidateIndex - index);
    if (distance < bestDistance || (distance === bestDistance && candidateIndex < bestIndex)) {
      bestIndex = candidateIndex;
      bestDistance = distance;
    }
  }
  return bestIndex >= 0 ? urls.get(bestIndex) : undefined;
}

function FilmstripTiles({
  src,
  clipIn,
  clipOut,
  clipWidth,
  requestWidth,
  dpr,
  cacheOnly,
  initialSnapshot,
  visible,
  subscriptionEnabled,
  onSourceFailed,
  visibleStart,
  visibleEnd,
  keepMounted,
  posterUrl,
  posterReloadToken,
  posterSize,
  sprite,
  spriteStatus,
  onSourceMode,
}: FilmstripTilesProps) {
  const runtime = useFilmstripRuntime();
  const previewOnly = cacheOnly && !initialSnapshot;
  const showTiles = visible || keepMounted;
  const base = planBase(src, clipIn, clipOut, dpr);

  const decodePlanRef = useRef<FilmstripPlan | null>(null);
  const [state, setState] = useState<FilmstripTilesState>(() => {
    // 首次挂载即可呈现的片段（相交、导出保留、只读预览或浮层快照）先记下计划代次，
    // 离屏/挂起后仍能以逐块回退渲染最后计划的槽位；没有相交知识时不在此处隐式订阅。
    if (!(visible || keepMounted || previewOnly) || !runtime) {
      return { generation: null, urls: new Map() };
    }
    const seedPlan =
      runtime.cachedPlan({
        src,
        clipIn,
        clipOut,
        clipWidth,
        dpr,
        cacheOnly,
        visibleStart,
        visibleEnd,
      })
      ?? planPosterStrip({
        clipWidth,
        clipOut,
        sourceWidth: posterSize?.width,
        sourceHeight: posterSize?.height,
      });
    return {
      generation: seedPlan == null ? null : planGeneration(base, seedPlan, dpr),
      urls: new Map(),
    };
  });

  // 没有观察器知识且从未收到过计划时不渲染任何块（10.15.3.3.3）；曾经收到过计划的
  // 离屏片段保留最后计划的逐块回退，直到重新相交后按新计划订阅。
  const canRender = visible || keepMounted || previewOnly || state.generation != null;
  // 可视窗口按实时宽度坐标系测量；解码计划按防抖后的宽度生成，必须把窗口
  // 换算到同一坐标系，缩放防抖窗口期也不会取到错位的块（10.15.13.2）。
  const windowScale = clipWidth > 0 ? requestWidth / clipWidth : 1;
  const requestWindowStart = visibleStart == null ? undefined : visibleStart * windowScale;
  const requestWindowEnd = visibleEnd == null ? undefined : visibleEnd * windowScale;
  // 显示计划始终按实时宽度生成；解码计划按防抖后的宽度生成。`onPlan` 只更新
  // 解码代次与已交付 URL，不替换显示计划（10.15.13.1）。
  const requestPlan =
    canRender && runtime
      ? runtime.cachedPlan({
          src,
          clipIn,
          clipOut,
          clipWidth: requestWidth,
          dpr,
          cacheOnly,
          visibleStart: requestWindowStart,
          visibleEnd: requestWindowEnd,
        })
      : null;
  const livePlan =
    canRender && runtime
      ? runtime.cachedPlan({
          src,
          clipIn,
          clipOut,
          clipWidth,
          dpr,
          cacheOnly,
          visibleStart,
          visibleEnd,
        })
      : null;
  // 胶片计划缺失（未订阅、不可解码、尺寸未知或无可用帧）且需要呈现时，按海报宽高比
  // 生成临时逐块计划：全部槽位渲染回退块，元数据就绪后切换到胶片计划（10.15.12.3）。
  const tempPlan: PosterStripPlan | null =
    (visible || keepMounted || previewOnly) && livePlan == null
      ? planPosterStrip({
          clipWidth,
          clipOut,
          sourceWidth: posterSize?.width,
          sourceHeight: posterSize?.height,
        })
      : null;
  const displayPlan: FilmstripPlan | PosterStripPlan | null = livePlan ?? tempPlan;
  const displayGeneration =
    displayPlan == null ? null : planGeneration(base, displayPlan, dpr);

  // 雪碧图基础层判据（规则 3.2 / 3.3）：命中时覆盖整段胶片，代理解码订阅关闭；
  // 未命中（未就绪、读取失败、时间/空间密度不足）回退既有解码路径。
  const spriteFrame: FilmstripSpriteFrame | null = sprite
    ? {
        count: sprite.descriptor.count,
        cellWidth: sprite.descriptor.cellWidth,
        cellHeight: sprite.descriptor.cellHeight,
        columns: sprite.descriptor.columns,
        rows: sprite.descriptor.rows,
        duration: sprite.descriptor.duration,
      }
    : null;
  // 命中只在真实解码计划（含采样 tick）上判定；临时海报计划没有时间映射，不使用雪碧图。
  const clipDuration = clipOut - clipIn;
  const spriteEligible =
    livePlan != null &&
    spriteFrame != null &&
    filmstripSpriteEligible({
      displayTileWidth: livePlan.displayTileWidth,
      tileHeight: livePlan.tileHeight,
      dpr,
      pixelsPerSecond: clipDuration > 0 ? clipWidth / clipDuration : 0,
      sprite: spriteFrame,
    });

  useEffect(() => {
    // 雪碧图命中时关闭代理解码订阅：概览/中低缩放不再读取代理字节。
    if (previewOnly || !runtime || !visible || !subscriptionEnabled || spriteEligible) return;
    return runtime.subscribe({
      src,
      clipIn,
      clipOut,
      clipWidth: requestWidth,
      dpr,
      cacheOnly,
      visibleStart: requestWindowStart,
      visibleEnd: requestWindowEnd,
      onSourceFailed,
      onPlan: (nextPlan) => {
        decodePlanRef.current = nextPlan;
        const nextGeneration = planGeneration(
          planBase(src, clipIn, clipOut, dpr),
          nextPlan,
          dpr,
        );
        setState((current) => ({
          generation: nextGeneration,
          // 换代时旧 URL 不跨代复用；同代次重订保留已显示 URL（10.15.13.3）
          urls: current.generation === nextGeneration ? current.urls : new Map(),
        }));
      },
      onTile: (tick, url) => {
        const plan = decodePlanRef.current;
        if (!plan) return;
        const indices: number[] = [];
        for (const tile of plan.tiles) {
          if (tile.tick === tick) indices.push(tile.index);
        }
        if (indices.length === 0) return;
        setState((current) => {
          let changed = false;
          const nextUrls = new Map(current.urls);
          for (const index of indices) {
            if (nextUrls.get(index) === url) continue;
            nextUrls.set(index, url);
            changed = true;
          }
          return changed ? { ...current, urls: nextUrls } : current;
        });
      },
    });
  }, [
    previewOnly,
    runtime,
    visible,
    subscriptionEnabled,
    spriteEligible,
    onSourceFailed,
    src,
    clipIn,
    clipOut,
    requestWidth,
    dpr,
    cacheOnly,
    requestWindowStart,
    requestWindowEnd,
  ]);

  // 内容来源统计（规则 9.1/9.3）：可见片段每次模式/原因变化记一次。
  const hasDisplayPlan = displayPlan != null;
  const spriteFallbackReason: "pending" | "failed" | "loading" | "density" =
    sprite != null
      ? "density"
      : spriteStatus === "pending"
        ? "pending"
        : spriteStatus === "failed"
          ? "failed"
          : "loading";
  useEffect(() => {
    if (!showTiles || !hasDisplayPlan) return;
    if (spriteEligible) {
      onSourceMode("sprite");
      return;
    }
    onSourceMode("decode", spriteFallbackReason);
  }, [showTiles, hasDisplayPlan, spriteEligible, spriteFallbackReason, onSourceMode]);

  // 缓存快照持有引用：只读预览与合并快照没有正式订阅，若直接消费
  // `cachedTiles` 的裸 URL，LRU 可在 `<img>` 加载前关闭条目并 revoke。
  // 快照随渲染刷新（发现其他片段新缓存的块），替换/卸载时交还上一份引用。
  const [borrowed, setBorrowed] = useState<BorrowedCachedTiles>(EMPTY_BORROWED);
  const borrowedRef = useRef<BorrowedCachedTiles>(EMPTY_BORROWED);
  useLayoutEffect(() => {
    if (!runtime) return;
    // 雪碧图命中时整段不再消费解码块，交还缓存引用让 LRU 可以淘汰。
    const next = showTiles && requestPlan != null && !spriteEligible
      ? runtime.borrowCachedTiles(requestPlan, src)
      : EMPTY_BORROWED;
    if (sameUrls(next.urls, borrowedRef.current.urls)) {
      if (next.keys.length > 0) runtime.releaseCachedTiles(next.keys);
      return;
    }
    runtime.releaseCachedTiles(borrowedRef.current.keys);
    borrowedRef.current = next;
    setBorrowed(next);
  }, [runtime, requestPlan, showTiles, src, spriteEligible]);
  useEffect(() => () => {
    runtime?.releaseCachedTiles(borrowedRef.current.keys);
    borrowedRef.current = EMPTY_BORROWED;
  }, [runtime]);

  if (!displayPlan) return null;

  // 已交付 URL 只在计划代次与显示代次一致时可见；纯缩放同代次时按 index 保留。
  const deliveredUrls =
    !previewOnly && state.generation != null && state.generation === displayGeneration
      ? state.urls
      : EMPTY_URLS;
  // 解码计划（防抖宽度）与显示计划同代次时，使用持有引用的缓存快照；
  // 只读预览没有正式订阅，缓存就是它唯一的块来源。
  const cachedByIndex =
    showTiles && requestPlan != null && planGeneration(base, requestPlan, dpr) === displayGeneration
      ? urlsByIndex(requestPlan, borrowed.urls)
      : null;
  let displayUrls: ReadonlyMap<number, string> = deliveredUrls;
  if (cachedByIndex && cachedByIndex.size > 0) {
    const merged = new Map(cachedByIndex);
    for (const [index, url] of deliveredUrls) merged.set(index, url);
    displayUrls = merged;
  }
  const displayedIndices = new Set<number>();
  for (const tile of displayPlan.tiles) displayedIndices.add(tile.index);
  // 雪碧图槽位采样 tick（仅解码计划有）；命中时按最近格渲染基础层。
  const tickByIndex = livePlan
    ? new Map(livePlan.tiles.map((tile) => [tile.index, tile.tick] as const))
    : null;
  const spriteUrl = spriteEligible ? sprite?.url ?? null : null;

  return (
    <>
      {displayPlan.tiles.map((tile) => {
        const spriteTick = spriteUrl != null ? tickByIndex?.get(tile.index) : undefined;
        if (spriteUrl != null && spriteFrame != null && spriteTick != null) {
          const cell = filmstripSpriteCellGeometry({
            tick: spriteTick,
            tileWidth: tile.width,
            tileHeight: displayPlan.tileHeight,
            sprite: spriteFrame,
          });
          return (
            <div
              key={`sprite|${tile.index}`}
              className="absolute top-0 h-full overflow-hidden"
              style={{ left: tile.left, width: tile.width }}
            >
              <div
                className="absolute"
                style={{
                  left: cell.left,
                  top: cell.top,
                  width: cell.width,
                  height: cell.height,
                  backgroundImage: `url("${spriteUrl}")`,
                  backgroundRepeat: "no-repeat",
                  backgroundSize: `${cell.backgroundWidth}px ${cell.backgroundHeight}px`,
                  backgroundPosition: `${cell.backgroundX}px ${cell.backgroundY}px`,
                }}
              />
            </div>
          );
        }
        const tileUrl = showTiles ? displayUrls.get(tile.index) : undefined;
        const nearest =
          tileUrl == null && showTiles
            ? nearestUrl(displayUrls, tile.index, displayedIndices)
            : undefined;
        const tileSrc = tileUrl ?? nearest ?? posterUrl;
        if (!tileSrc) return null;
        const kind = tileUrl != null ? "tile" : nearest != null ? "nearest" : "poster";
        // 正式挂载的 key 带代次：换代时整层重挂并卸载旧代块；纯缩放同代次时
        // key 不变，已有 `<img>` 与 URL 原位保留（10.15.13.3）。预览态没有订阅
        // 代次，key 只按槽位，拖动中不重挂。
        const key = previewOnly
          ? `${tile.index}|${kind}${kind === "poster" ? `-${posterReloadToken}` : ""}`
          : `${displayGeneration}|${tile.index}|${kind}${
              kind === "poster" ? `-${posterReloadToken}` : ""
            }`;
        return (
          // 胶片块是逐块解出的 blob URL，next/image 无法提供优化
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={key}
            src={tileSrc}
            alt=""
            draggable={false}
            decoding="async"
            className="absolute top-0 h-full object-cover"
            style={{ left: tile.left, width: tile.width }}
          />
        );
      })}
    </>
  );
}

export function TimelineClipFilmstrip({
  src,
  clipIn,
  clipOut,
  clipWidth,
  scrollRoot,
  suspended,
  cacheOnly: cacheOnlyProp = false,
  initialSnapshot = false,
  posterUrl = null,
  posterReloadToken = 0,
  posterSize = null,
}: TimelineClipFilmstripProps) {
  const runtime = useFilmstripRuntime();
  const proxySources = useFilmstripProxySources();
  const decodeSource = useFilmstripDecodeSource(src, cacheOnlyProp);
  const containerRef = useRef<HTMLDivElement | null>(null);
  // 浮层首帧快照不经观察回调直接绑定缓存；普通只读预览仍只消费观察器确认可见的块。
  const [initialSnapshotActive] = useState(initialSnapshot);
  const cacheOnly = cacheOnlyProp;
  // unknown = 没有观察器给出的相交知识：普通片段不订阅、不钉住缓存。
  // 浮层首帧快照是显式例外，直接以 visible 起步；恢复时仍回到 unknown。
  const [visibility, setVisibility] = useState<"unknown" | "hidden" | "visible">(
    initialSnapshotActive ? "visible" : "unknown",
  );
  const [dpr, setDpr] = useState(() =>
    typeof window === "undefined" ? 1 : normalizeFilmstripDpr(window.devicePixelRatio || 1),
  );

  // 可视窗口：只规划与滚动视口相交的胶片块。50min 片段宽 72,000px，整段
  // 63 块会在打开时解码大量离屏帧；打开阶段只应读取可见缩略图。只读缓存
  // 没有采样，无需窗口。
  const [visibleWindow, setVisibleWindow] = useState<FilmstripVisibleWindow | null>(null);
  // 窗口只在有运行时、观察器确认相交时有效。失去条件时在渲染期丢弃窗口：
  // 重新相交必须先由布局 effect 测得新窗口，不得沿用滚动前的位置登记解码。
  const windowEligible = !cacheOnly && visibility === "visible" && runtime != null;
  const [windowEligibleBefore, setWindowEligibleBefore] = useState(windowEligible);
  if (windowEligibleBefore !== windowEligible) {
    setWindowEligibleBefore(windowEligible);
    setVisibleWindow(null);
  }
  useLayoutEffect(() => {
    // 只为观察器确认相交的片段挂滚动监听：窗口只在即将订阅时才需要，
    // 离屏片段不参与每个滚动帧的矩形测量。没有运行时就没有订阅，窗口
    // 测量没有消费方，同样不挂监听。
    if (!windowEligible) return;
    const node = containerRef.current;
    if (!node) return;
    let frame = 0;
    const update = (): void => {
      frame = 0;
      const clip = node.getBoundingClientRect();
      if (!(clip.width > 0)) {
        // 没有布局尺寸（未渲染或轨道折叠）时无法测量窗口：退回整段计划
        setVisibleWindow((current) =>
          current && current.start === 0 && current.end === 0
            ? current
            : { start: 0, end: 0 },
        );
        return;
      }
      const root = scrollRoot.current?.getBoundingClientRect() ?? null;
      const viewLeft = root ? root.left : 0;
      const viewRight = root ? root.right : window.innerWidth;
      const rawStart = Math.max(0, viewLeft - clip.left - FILMSTRIP_WINDOW_MARGIN_PX);
      // 窗口至少保留 1px，避免右边界与起点重合得到空区间
      const rawEnd = Math.max(
        rawStart + 1,
        Math.min(clip.width, viewRight - clip.left + FILMSTRIP_WINDOW_MARGIN_PX),
      );
      const start =
        Math.max(0, Math.floor(rawStart / FILMSTRIP_WINDOW_QUANTUM_PX))
        * FILMSTRIP_WINDOW_QUANTUM_PX;
      const end =
        Math.ceil(rawEnd / FILMSTRIP_WINDOW_QUANTUM_PX) * FILMSTRIP_WINDOW_QUANTUM_PX;
      setVisibleWindow((current) =>
        current && current.start === start && current.end === end
          ? current
          : { start, end },
      );
    };
    const schedule = (): void => {
      if (frame === 0) frame = window.requestAnimationFrame(update);
    };
    // 滚动不冒泡：在捕获阶段监听文档上所有滚动容器；滚动与缩放都会改变窗口
    update();
    document.addEventListener("scroll", schedule, { capture: true, passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      if (frame !== 0) window.cancelAnimationFrame(frame);
      document.removeEventListener("scroll", schedule, true);
      window.removeEventListener("resize", schedule);
    };
  }, [clipWidth, scrollRoot, suspended, windowEligible]);

  // 导出挂起清掉过期的相交知识：retroactive 地复位，恢复后等新回调；
  // 期间停止观察，不产生新的相交事件。
  const [wasSuspended, setWasSuspended] = useState(suspended);
  if (wasSuspended !== suspended) {
    setWasSuspended(suspended);
    if (suspended) {
      // 只读预览没有正式订阅，导出挂起只停止观察，不丢当前可见状态。
      if (!cacheOnly) setVisibility("unknown");
    }
  }

  // 正式订阅仍按「裁剪切点 + 有效 DPR」立即换代，缩放宽度按 150ms 防抖；
  // 显示计划不等待防抖，直接使用实时 clipWidth（10.15.13.1/2）。
  const trimKey = `${src}|${clipIn}|${clipOut}`;
  const trimDprKey = `${trimKey}|${dpr}`;
  const [settled, setSettled] = useState({ trimDprKey, width: clipWidth });
  const trimDprChanged = settled.trimDprKey !== trimDprKey;
  if (trimDprChanged) setSettled({ trimDprKey, width: clipWidth });
  const requestWidth = trimDprChanged ? clipWidth : settled.width;
  const previewOnlyOuter = cacheOnly && !initialSnapshot;

  useEffect(() => {
    if (cacheOnly || settled.trimDprKey !== trimDprKey || settled.width === clipWidth) return;
    const timer = window.setTimeout(
      () => setSettled({ trimDprKey, width: clipWidth }),
      FILMSTRIP_ZOOM_DEBOUNCE_MS,
    );
    return () => window.clearTimeout(timer);
  }, [cacheOnly, clipWidth, settled.trimDprKey, settled.width, trimDprKey]);

  // 有效 DPR 变化立即换代；matchMedia 仍按原始 DPR 监听，change 后重新读取并归一化
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    let query: MediaQueryList | null = null;
    const attach = (): void => {
      query?.removeEventListener("change", onChange);
      query = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
      query.addEventListener("change", onChange);
    };
    function onChange(): void {
      setDpr(normalizeFilmstripDpr(window.devicePixelRatio || 1));
      attach();
    }
    attach();
    return () => query?.removeEventListener("change", onChange);
  }, []);

  // 相交状态只来自观察器；没有观察器就没有相交知识，不采用任何隐式默认值。
  useEffect(() => {
    const node = containerRef.current;
    if (!node || suspended || typeof IntersectionObserver === "undefined") return;
    let active = true;
    const observer = new IntersectionObserver(
      (entries, source) => {
        // 观察器断开后仍可能排队送达旧回调；挂起/重挂期间不得用过期状态复活订阅。
        if (!active || source !== observer) return;
        // 只观察自身一个节点；一批回调可能累积该节点的多条状态记录，
        // 以最后一条为准，避免较早的 true 把已离屏片段永久留在订阅态。
        // 快照的同步首帧不因观察器 false 回调而被卸载。
        const latest = entries[entries.length - 1];
        if (!latest) return;
        setVisibility((current) =>
          latest.isIntersecting || (initialSnapshotActive && current === "visible")
            ? "visible"
            : "hidden",
        );
      },
      { root: scrollRoot.current ?? null, rootMargin: FILMSTRIP_ROOT_MARGIN },
    );
    observer.observe(node);
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [cacheOnly, initialSnapshotActive, scrollRoot, suspended]);

  // 只读预览由调用方为当前可见片段显式发起；观察器只决定正式订阅的可见性。
  // 窗口测量完成前不订阅：首帧不得用整段计划登记 63 块解码（10.15.3.3）。
  // 没有运行时就没有订阅，窗口无从消费（也不测量）：相交即呈现逐块回退。
  const visible = !suspended
    && (cacheOnly || (visibility === "visible" && (runtime == null || visibleWindow != null)));

  // 雪碧图只对相交片段加载（规则 5.1/5.2）：只读预览与浮层快照只复用已加载图像，
  // 不发起新读取；页面隐藏由图像缓存层暂停并丢弃迟到结果（规则 5.4）。
  const spriteSelection = useFilmstripSprite(
    src,
    !cacheOnly && !initialSnapshotActive && !suspended && visibility === "visible",
  );
  const noteSourceMode = useCallback(
    (mode: "sprite" | "decode", fallback?: "pending" | "failed" | "loading" | "density") => {
      if (!proxySources) return;
      proxySources.noteFilmstripSource(mode);
      if (mode === "decode" && fallback) proxySources.noteSpriteFallback(fallback);
    },
    [proxySources],
  );

  // 代理状态查询只由可见普通片段驱动；只读缓存（换位浮层、裁剪预览）不发起请求。
  // 声明顺序在订阅持有之前：初次状态查询先于“源被占用”开始，等待窗口才能看到它。
  const proxyRequestActive =
    proxySources != null
    && runtime != null
    && !cacheOnly
    && !suspended
    && visibility === "visible";
  useEffect(() => {
    if (!proxySources || !proxyRequestActive) return;
    return proxySources.retainRequest(src);
  }, [proxySources, src, proxyRequestActive]);
  return (
    <div
      ref={containerRef}
      data-timeline-filmstrip="true"
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden"
    >
      <FilmstripTiles
        // 未就绪/失败时没有解码源：用空键生成海报占位计划，订阅同时关闭。
        src={decodeSource.src ?? ""}
        clipIn={clipIn}
        clipOut={clipOut}
        clipWidth={clipWidth}
        requestWidth={previewOnlyOuter ? clipWidth : requestWidth}
        dpr={dpr}
        cacheOnly={cacheOnly}
        initialSnapshot={initialSnapshot}
        visible={visible}
        subscriptionEnabled={decodeSource.settled && decodeSource.src !== null}
        onSourceFailed={decodeSource.reportSourceFailure}
        visibleStart={visibleWindow?.start}
        visibleEnd={visibleWindow?.end}
        keepMounted={suspended}
        posterUrl={posterUrl}
        posterReloadToken={posterReloadToken}
        posterSize={posterSize}
        sprite={spriteSelection.sprite}
        spriteStatus={spriteSelection.status}
        onSourceMode={noteSourceMode}
      />
    </div>
  );
}
