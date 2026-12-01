/**
 * 视频片段块内的客户端胶片层（规则 10.15.3.4 / 10.15.12）。
 *
 * 订阅的唯一依据是观察器给出的相交状态：没有 IntersectionObserver 时没有相交知识，
 * 不订阅也不渲染 tile，避免钉死缓存。相交片段离开观察范围时退订并卸载 tile；
 * 缺块的槽位按 10.15.12 渲染同几何的逐块封面回退，真实 tile 就绪后原位替换，
 * 不露出单张连续海报。
 *
 * 导出挂起时停止观察、退订并保留已挂载 tile 可见；新解码由运行时冻结统一阻断，
 * 缺块槽位同样以逐块回退填充。恢复后必须等观察器给出新的相交回调，不沿用旧状态。
 *
 * 内层按「订阅代次 + 显示块宽 + 有效 DPR」作为 key：正式订阅的裁剪切点或有效 DPR
 * 变化时整层重挂载，旧 `<img>` 与非引用先随卸载移除，再由新订阅取块，避免旧代画面或
 * URL 串代；只读预览代次保持稳定，拖动中逐帧变化只换几何，不重挂载。原始
 * `devicePixelRatio` 在钳制范围内变化时有效 DPR 不变，不重挂载。
 *
 * 可视裁剪拖动按当前预览 `in/out` 与宽度渲染完整窗口：只读缓存命中块直接显示，
 * 缺失槽位逐块封面回退，不平移基线订阅层（10.15.3.2.4）。
 *
 * 海报地址由片段块解析并经 props 传入：本组件只消费同一地址渲染回退块，
 * 不另取 `?w=`、不新增解码、缓存或服务端请求；地址未就绪或加载失败时不渲染
 * 回退块，只留片段底色与角标。胶片计划缺失时按传入的源宽高比（会话显示尺寸
 * 缓存或探针海报固有宽高）生成临时逐块计划（10.15.12.3）。
 */
"use client";

import { type RefObject, useEffect, useRef, useState } from "react";

import type { FilmstripPlan, PosterStripPlan } from "./filmstrip";
import {
  FILMSTRIP_ROOT_MARGIN,
  FILMSTRIP_ZOOM_DEBOUNCE_MS,
  normalizeFilmstripDpr,
  planPosterStrip,
} from "./filmstrip";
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
  /** 片段块已解析的视频海报地址：缺块槽位的逐块封面回退（10.15.12）；未就绪/失败为 null */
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
  clipWidth: number;
  dpr: number;
  cacheOnly: boolean;
  initialSnapshot: boolean;
  visible: boolean;
  /** 导出挂起期间保留 tile DOM 且继续显示；相交退出仍由外层卸载整层。 */
  keepMounted: boolean;
  /** 视频海报地址：无解码 URL 的槽位渲染同几何回退块（10.15.12） */
  posterUrl: string | null;
  posterReloadToken: number;
  posterSize: { width: number; height: number } | null;
}

interface FilmstripTilesState {
  plan: FilmstripPlan | null;
  urls: ReadonlyMap<number, string>;
}

function FilmstripTiles({
  src,
  clipIn,
  clipOut,
  clipWidth,
  dpr,
  cacheOnly,
  initialSnapshot,
  visible,
  keepMounted,
  posterUrl,
  posterReloadToken,
  posterSize,
}: FilmstripTilesProps) {
  const runtime = useFilmstripRuntime();
  const previewOnly = cacheOnly && !initialSnapshot;
  const currentState = (): FilmstripTilesState => {
    if (!runtime) return { plan: null, urls: new Map() };
    // 预览态与可见的正式挂载都允许从缓存播种：裁剪提交/取消会按新代次重挂内层，
    // 若运行时已有同几何缓存块，首帧直接沿用，不能退回逐块海报造成松手闪动。
    // 离屏正式挂载仍不消费缓存，避免绑定可能已释放的 blob URL。
    if (!(cacheOnly || initialSnapshot || visible)) return { plan: null, urls: new Map() };
    const plan = runtime.cachedPlan({ src, clipIn, clipOut, clipWidth, dpr, cacheOnly });
    return { plan, urls: plan ? runtime.cachedTiles(plan, src) : new Map() };
  };
  const [state, setState] = useState<FilmstripTilesState>(currentState);
  const activeState = previewOnly ? currentState() : state;
  const { plan, urls } = activeState;

  useEffect(() => {
    // 只读预览直接消费缓存，不建立正式订阅；否则拖动中会多出一条按预览几何
    // 取块的解码订阅，与 10.15.3.2.4 的“只读复用”语义相悖。
    if (previewOnly || !runtime || !visible) return;
    return runtime.subscribe({
      src, clipIn, clipOut, clipWidth, dpr, cacheOnly,
      onPlan: (nextPlan) => setState((current) => ({ ...current, plan: nextPlan })),
      onTile: (tick, url) => {
        setState((current) => {
          if (current.urls.get(tick) === url) return current;
          const nextUrls = new Map(current.urls);
          nextUrls.set(tick, url);
          return { ...current, urls: nextUrls };
        });
      },
    });
  }, [previewOnly, runtime, visible, src, clipIn, clipOut, clipWidth, dpr, cacheOnly]);

  // 胶片计划缺失（未订阅、不可解码、尺寸未知或无可用帧）且需要呈现时，按海报宽高比
  // 生成临时逐块计划：全部槽位渲染封面回退块，元数据就绪后切换到胶片计划（10.15.12.3）
  const tempPlan: PosterStripPlan | null =
    plan == null && (visible || keepMounted)
      ? planPosterStrip({
          clipWidth,
          clipOut,
          sourceWidth: posterSize?.width,
          sourceHeight: posterSize?.height,
        })
      : null;

  if (plan) {
    // 只有订阅生效（可见或导出挂起保留）才绑定真实解码块；离屏不渲染可能已释放的
    // blob URL，缺块槽位按回退块填充（10.15.12.4）
    const showTiles = visible || keepMounted;
    return (
      <>
        {plan.tiles.map((tile) => {
          const tileUrl = showTiles ? urls.get(tile.tick) : undefined;
          const tileSrc = tileUrl ?? posterUrl;
          if (!tileSrc) return null;
          return (
            // 胶片块是逐块解出的 blob URL，next/image 无法提供优化
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={
                tileUrl
                  ? `${tile.index}-${tile.tick}`
                  : `${tile.index}-fallback-${posterReloadToken}`
              }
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

  if (!tempPlan) return null;

  // 临时逐块计划：所有槽位渲染海报回退块，与真实 tile 同几何
  return (
    <>
      {tempPlan.tiles.map((tile) => {
        if (!posterUrl) return null;
        return (
          // 回退块是纯装饰副本：与真实 tile 同几何、共享同一海报地址，不挂 onError
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={`${tile.index}-fallback-${posterReloadToken}`}
            src={posterUrl}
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

  // 只读预览不创建正式订阅，内部只保留一份临时计划；视觉几何直接采用当前 props。
  // 正式订阅仍按「裁剪切点 + 显示块宽 + 有效 DPR」换代，防抖逻辑只作用于缩放。
  const trimKey = `${src}|${clipIn}|${clipOut}`;
  const trimDprKey = `${trimKey}|${dpr}`;
  const [settled, setSettled] = useState({ trimDprKey, width: clipWidth });
  const trimDprChanged = settled.trimDprKey !== trimDprKey;
  if (trimDprChanged) setSettled({ trimDprKey, width: clipWidth });
  const requestWidth = trimDprChanged ? clipWidth : settled.width;
  const previewOnlyOuter = cacheOnly && !initialSnapshot;
  const outerGenerationKey = `${src}|${clipIn}|${clipOut}|${dpr}`;
  const requestKey = previewOnlyOuter
    ? `preview|${src}|${dpr}`
    : `${outerGenerationKey}|${requestWidth}`;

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
  const visible = !suspended && (cacheOnly || visibility === "visible");

  return (
    <div
      ref={containerRef}
      data-timeline-filmstrip="true"
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden"
    >
      <FilmstripTiles
        key={requestKey}
        src={src}
        clipIn={clipIn}
        clipOut={clipOut}
        clipWidth={previewOnlyOuter ? clipWidth : requestWidth}
        dpr={dpr}
        cacheOnly={cacheOnly}
        initialSnapshot={initialSnapshot}
        visible={visible}
        keepMounted={suspended}
        posterUrl={posterUrl}
        posterReloadToken={posterReloadToken}
        posterSize={posterSize}
      />
    </div>
  );
}
