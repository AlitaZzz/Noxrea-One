"use client";

import { type ComponentType, type ImgHTMLAttributes, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { ExclamationCircleOutlined, PictureOutlined, ReloadOutlined } from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useCanvasImage } from "@/features/canvas/hooks/use-canvas-image";
import { useCanvasImageLod } from "@/features/canvas/hooks/use-canvas-image-lod";
import { imageLoadWeight } from "@/features/canvas/shared/image-lod";
import type { ImagePlacement } from "@/features/canvas/shared/image-visibility";
import { EXPIRY_SKEW_MS } from "@/lib/file-access";
import { fileRefUrl } from "@/lib/file-url";
import { onSessionChange } from "@/lib/session-lifecycle";
import { useFileAccessUrl } from "@/lib/use-file-access-url";
import { cn } from "@/lib/utils";

/**
 * 最近一次已就绪图片 URL（按 nodeId + 逻辑 src 缓存，有界 LRU）。
 * 渐进挂载卸载节点外壳后重新挂载（shell → preview / full）时，CanvasImage 可先渲染
 * 上次已就绪的旧图（浏览器 HTTP 缓存命中），再由分辨率 LOD 换档，避免骨架闪现。
 */
const LAST_READY_IMAGE_LIMIT = 500;
/** 已就绪 URL 缓存 TTL（无寿命的外部 / stream 地址按最近使用滑动；签名地址走绝对过期） */
const READY_IMAGE_CACHE_TTL_MS = 15 * 60 * 1000;
interface ReadyImageCacheEntry {
  url: string;
  savedAt: number;
  /** 该访问 URL 对应的逻辑显示档位（displayUrl），用于区分换档失败与同档位重签失败 */
  displayUrl?: string;
  /** 访问描述给出的绝对过期时间（毫秒）；无寿命地址按 savedAt + TTL 滑动 */
  expiresAt?: number;
}
const lastReadyImageUrls = new Map<string, ReadyImageCacheEntry>();
// 账号切换 / 登出：清空跨会话的已就绪 URL（签名地址与本地预览均属于旧会话）
onSessionChange(() => {
  lastReadyImageUrls.clear();
});
function readyImageCacheKey(nodeId: string, src: string): string {
  return `${nodeId}\u0000${src}`;
}
/** 签名 URL 绝对过期判定（留安全余量）；无 expiresAt 的地址没有寿命约束 */
function isSignedUrlFresh(expiresAt: number | undefined, now: number = Date.now()): boolean {
  return expiresAt === undefined || now < expiresAt - EXPIRY_SKEW_MS;
}
function isReadyCacheEntryFresh(entry: ReadyImageCacheEntry, now: number): boolean {
  if (entry.expiresAt !== undefined) {
    // 签名 URL 按访问描述给出的绝对过期时间判定，留安全余量；
    // 清理时刷新 savedAt 不会延长签名寿命
    return isSignedUrlFresh(entry.expiresAt, now);
  }
  return now - entry.savedAt <= READY_IMAGE_CACHE_TTL_MS;
}
function readCachedImageUrl(
  nodeId: string,
  src: string,
): { url: string; displayUrl: string | undefined; expiresAt: number | undefined } | null {
  const key = readyImageCacheKey(nodeId, src);
  const entry = lastReadyImageUrls.get(key);
  if (!entry) return null;
  if (!isReadyCacheEntryFresh(entry, Date.now())) return null;
  // 读取保持无副作用（可能在渲染期调用）：MRU 触碰与过期清理留给写入 / 刷新路径
  return { url: entry.url, displayUrl: entry.displayUrl, expiresAt: entry.expiresAt };
}
function rememberReadyImageUrl(
  nodeId: string,
  src: string,
  url: string,
  displayUrl: string | undefined,
  expiresAtMs: number | undefined,
): void {
  const key = readyImageCacheKey(nodeId, src);
  lastReadyImageUrls.delete(key);
  lastReadyImageUrls.set(key, {
    url,
    savedAt: Date.now(),
    ...(displayUrl !== undefined ? { displayUrl } : {}),
    ...(expiresAtMs !== undefined ? { expiresAt: expiresAtMs } : {}),
  });
  if (lastReadyImageUrls.size > LAST_READY_IMAGE_LIMIT) {
    const oldest = lastReadyImageUrls.keys().next().value;
    if (oldest !== undefined) lastReadyImageUrls.delete(oldest);
  }
}

/**
 * 卸载 / 换结果时刷新缓存时间戳：仅当缓存仍是同一份结果时刷新，避免旧实例的
 * 清理覆盖另一个已写入更新结果的实例；缓存已被淘汰 / 替换时不再写回。
 */
function refreshReadyImageCacheEntry(
  nodeId: string,
  src: string,
  url: string,
  displayUrl: string | undefined,
  expiresAtMs: number | undefined,
): void {
  const key = readyImageCacheKey(nodeId, src);
  const entry = lastReadyImageUrls.get(key);
  if (!entry) return;
  if (
    entry.url !== url ||
    entry.displayUrl !== displayUrl ||
    entry.expiresAt !== expiresAtMs
  ) {
    return;
  }
  const now = Date.now();
  if (!isReadyCacheEntryFresh(entry, now)) {
    // 已过期条目不得借卸载清理续命；直接移除，重挂走正常加载
    lastReadyImageUrls.delete(key);
    return;
  }
  lastReadyImageUrls.delete(key);
  lastReadyImageUrls.set(key, { ...entry, savedAt: now });
}

type Props = Omit<ImgHTMLAttributes<HTMLImageElement>, "src" | "loading"> & {
  nodeId: string;
  /** 引用值：存储 key 或外部 URL / data: / blob: 预览；URL 在此派生（渲染期唯一入口） */
  src: string;
  placement?: ImagePlacement;
  /** 加载中/失败占位图标：图片场景默认 PictureOutlined，视频海报等场景可覆盖 */
  placeholderIcon?: ComponentType<{ className?: string }>;
  /** 已知媒体宽高比（宽/高，>0 时生效）：骨架渲染为按比例定形的居中块，未知时满铺 */
  aspect?: number;
  /** 启用分辨率 LOD（specs/canvas/canvas-media-resolution-lod.md）；默认关闭，视频海报等已带 `w` 的调用点保持原样 */
  lod?: boolean;
  /** 已知自然宽度：LOD 取档超过它时回退原图 */
  naturalWidth?: number;
};

type BodyProps = Omit<Props, "src" | "lod" | "naturalWidth"> & {
  /** 逻辑引用（用于 stale 判定，档位变化不改变它） */
  src: string;
  /** 当前应请求的显示 URL；undefined = 尚未测量/首档未定，不发起请求（与 useCanvasImage 同一哨兵） */
  displayUrl: string | undefined;
  /** 中止在途 job（缩小时降档），不影响已就绪的旧图 */
  suspend?: boolean;
};

/**
 * 图片加载 + 展示：调度器探测同一 URL，ready 后由 <img> 命中 HTTP 缓存。
 * 换档时新 URL 就绪前保留上一张已就绪图（stale-while-revalidate），逻辑源变化才回骨架。
 */
function CanvasImageBody({ nodeId, src, displayUrl, suspend = false, placement = {}, alt = "", className, style, placeholderIcon: PlaceholderIcon, aspect, ...props }: BodyProps) {
  const { t } = useTranslation();
  // 逻辑 URL → 最终访问地址（S3 签名直连 / local 流式）；调度器与 <img> 都消费解析结果
  const {
    url: accessUrl,
    failed: accessFailed,
    refresh: refreshAccess,
    retrySigned,
    expiresAt: accessExpiresAt,
  } = useFileAccessUrl(displayUrl);
  // 访问描述的 expiresAt 是 Unix 秒；缓存 / stale 统一用毫秒
  const accessExpiresAtMs = accessExpiresAt !== undefined ? accessExpiresAt * 1000 : undefined;
  const { result, retry } = useCanvasImage(nodeId, accessUrl, placement, {
    // 显示 URL 未就绪（未测量/首档未定）时没有可称重的地址：按最轻档计，
    // 此时也不会申请调度任务，重量只在真正加载时生效
    weight: displayUrl === undefined ? 1 : imageLoadWeight(displayUrl),
    suspend,
  });
  // 访问地址到期：状态按「逻辑源 + expiresAt」记账，避免不同来源恰好同一秒过期时
  // 互相命中旧失败 / 过期状态（新来源自动恢复新鲜）
  const accessKey =
    accessExpiresAtMs === undefined
      ? null
      : `${displayUrl ?? ""}\u0000${accessExpiresAtMs}`;
  const [expiredAccessKey, setExpiredAccessKey] = useState<string | null>(null);
  const [expiryRetryFailedKey, setExpiryRetryFailedKey] = useState<string | null>(null);
  const accessFresh = accessKey === null || expiredAccessKey !== accessKey;
  const expiryFailed = accessKey !== null && expiryRetryFailedKey === accessKey;

  // signed URL 403/404（过期、时钟或 bucket 策略）：跳过缓存重新描述一次再重试；
  // 仍失败进入现有失败态，不无限重试（specs/storage/storage-signed-direct-delivery.md 规则 3.6）。
  // stream / 外部 URL 重试同一地址不会改变结果，直接进入失败态。
  useEffect(() => {
    if (result?.status !== "failed" || !accessUrl) return;
    void retrySigned().then((refreshed) => {
      // 地址已换：useCanvasImage 会为新鲜地址新建 lease 并自行加载，重试旧 job
      // 只会再探一次过期地址；只有同一签名窗口（地址未变）才需要重试该 job
      if (refreshed !== null && refreshed === accessUrl) retry();
    });
  }, [result, accessUrl, retrySigned, retry]);

  // 逻辑源与显示 URL 分离：档位变化只换显示 URL，节点数据永远保存原始引用。
  // stale 在等待新档位（pending）期间保留旧图；新档位失败且旧图来自另一个档位时也保留
  // （规则 6.3）；同一 URL 由 ready 转 failed 是真实失败，必须显示失败态。
  // 比较对象必须是访问地址：stale.url 与 accessUrl 同域，displayUrl 是逻辑 URL（signed 下永不相等）。
  // 渲染期同步（React 官方「依据 props 调整 state」写法）：新档位就绪与本次渲染
  // 同批提交，不会出现「已 ready 但还渲染旧骨架」的中间帧
  const [stale, setStale] = useState<{
    src: string;
    displayUrl: string | undefined;
    url: string;
    expiresAt?: number;
  } | null>(() => {
    const cached = readCachedImageUrl(nodeId, src);
    return cached
      ? {
          src,
          displayUrl: cached.displayUrl,
          url: cached.url,
          ...(cached.expiresAt !== undefined ? { expiresAt: cached.expiresAt } : {}),
        }
      : null;
  });
  const cachedForSrc = readCachedImageUrl(nodeId, src);
  if (result?.status === "ready") {
    // 当前已就绪结果优先于缓存（缓存可能仍是上一档位 / 上一逻辑源）
    if (
      stale === null ||
      stale.src !== src ||
      stale.displayUrl !== displayUrl ||
      stale.url !== result.url ||
      stale.expiresAt !== accessExpiresAtMs
    ) {
      setStale({
        src,
        displayUrl,
        url: result.url,
        ...(accessExpiresAtMs !== undefined ? { expiresAt: accessExpiresAtMs } : {}),
      });
    }
  } else if (cachedForSrc) {
    if (
      stale === null ||
      stale.src !== src ||
      stale.displayUrl !== cachedForSrc.displayUrl ||
      stale.url !== cachedForSrc.url ||
      stale.expiresAt !== cachedForSrc.expiresAt
    ) {
      setStale({
        src,
        displayUrl: cachedForSrc.displayUrl,
        url: cachedForSrc.url,
        ...(cachedForSrc.expiresAt !== undefined ? { expiresAt: cachedForSrc.expiresAt } : {}),
      });
    }
  } else if (stale !== null && stale.src !== src) {
    setStale(null);
  }
  useEffect(() => {
    if (result?.status !== "ready") return;
    rememberReadyImageUrl(nodeId, src, result.url, displayUrl, accessExpiresAtMs);
    // 卸载 / 换结果时刷新无寿命缓存的时间戳：长期展示的图片在卸载后重挂仍能命中缓存；
    // 签名 URL 的绝对过期时间来自访问描述，刷新 savedAt 不会延长其寿命
    return () => {
      refreshReadyImageCacheEntry(nodeId, src, result.url, displayUrl, accessExpiresAtMs);
    };
  }, [nodeId, src, result, displayUrl, accessExpiresAtMs]);
  // 访问地址到期主动失效（含已就绪结果）：到点标记过期并触发一次重签 / 重新描述
  useEffect(() => {
    if (accessExpiresAtMs === undefined || accessKey === null) return;
    const expiresAt = accessExpiresAtMs;
    const key = accessKey;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const markExpired = () => {
      if (!cancelled) setExpiredAccessKey(key);
    };
    const arm = () => {
      if (cancelled) return;
      // 就绪地址按实际 expiresAt 失效（安全余量只用于缓存 / 主动刷新调度）；
      // 提前 60s 隐藏仍有效的图片会与主动刷新竞态并造成无谓失败
      const remaining = expiresAt - Date.now();
      if (remaining <= 0) {
        timer = setTimeout(markExpired, 0);
        return;
      }
      timer = setTimeout(() => {
        if (cancelled) return;
        if (expiresAt - Date.now() <= 0) markExpired();
        else arm();
      }, Math.min(remaining, 2_147_483_647));
    };
    arm();
    return () => {
      cancelled = true;
      if (timer !== null) clearTimeout(timer);
    };
  }, [accessExpiresAtMs, accessKey]);
  useEffect(() => {
    if (accessFresh || accessKey === null || accessExpiresAtMs === undefined) return;
    if (expiryRetryFailedKey === accessKey) return;
    const key = accessKey;
    let cancelled = false;
    void retrySigned().then((refreshed) => {
      if (cancelled) return;
      if (refreshed === null || refreshed === accessUrl) {
        setExpiryRetryFailedKey(key);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [accessFresh, accessKey, accessExpiresAtMs, expiryRetryFailedKey, retrySigned, accessUrl]);
  // 到期主动清掉 stale，避免已过期签名旧图停留在已挂载 DOM 上
  useEffect(() => {
    if (!stale?.expiresAt) return;
    const expiresAt = stale.expiresAt;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const arm = () => {
      if (cancelled) return;
      const remaining = expiresAt - EXPIRY_SKEW_MS - Date.now();
      if (remaining <= 0) return;
      // 浏览器 setTimeout 超过 32 位上限会立即触发：超长寿命分段重排直到到期
      timer = setTimeout(() => {
        if (cancelled) return;
        if (expiresAt - EXPIRY_SKEW_MS - Date.now() <= 0) {
          setStale((current) => (current === stale ? null : current));
          return;
        }
        arm();
      }, Math.min(remaining, 2_147_483_647));
    };
    arm();
    return () => {
      cancelled = true;
      if (timer !== null) clearTimeout(timer);
    };
  }, [stale]);
  const liveStale = stale && stale.src === src && isSignedUrlFresh(stale.expiresAt) ? stale : null;
  const staleUrl = liveStale?.url ?? null;
  // 档位切换按逻辑 displayUrl 判定：同一档位重新签名的 URL 失败仍是真实失败，
  // 不能用旧签名 URL 掩盖失败态；只有换档失败才保留上一张已就绪旧图。
  const staleFallbackUrl =
    liveStale && liveStale.displayUrl !== displayUrl ? liveStale.url : null;

  const Icon = PlaceholderIcon ?? PictureOutlined;
  // 档位切换（displayUrl 变化）时访问描述解析失败属于新档位失败，按规则 6.3 / 6.5
  // 继续展示上一档旧图；同档位解析失败 / 明确加载失败才是真实失败态。
  const crossTierStale = liveStale && liveStale.displayUrl !== displayUrl ? liveStale : null;
  const accessFailureCoveredByStale = accessFailed && crossTierStale !== null;
  const resultReady = result?.status === "ready" && accessFresh;
  const failed =
    (accessFailed && !accessFailureCoveredByStale) ||
    result?.status === "failed" ||
    expiryFailed;
  const readyUrl = accessFailureCoveredByStale
    ? crossTierStale.url
    : accessFailed
      ? null
      : resultReady
        ? result!.url
        : result?.status === "failed"
          ? staleFallbackUrl
          : staleUrl;
  if (readyUrl) return <img {...props} className={className} style={style} src={readyUrl} alt={alt} decoding="async" />;
  return (
    <span className={cn("absolute inset-0 flex items-center justify-center gap-2 bg-card text-muted-foreground", className)} style={style} role={failed ? "group" : "img"} aria-label={alt} data-image-status={result?.status ?? "pending"}>
      {failed ? (
        <>
          <ExclamationCircleOutlined className="size-6 text-destructive" />
          <Tooltip><TooltipTrigger asChild>
            <Button type="button" size="icon-sm" variant="secondary" className="nodrag nopan" aria-label={t("media.retry")} onClick={(event) => { event.stopPropagation(); if (accessFailed || expiryFailed) void refreshAccess(); else retry(); }}>
              <ReloadOutlined />
            </Button>
          </TooltipTrigger><TooltipContent>{t("media.retry")}</TooltipContent></Tooltip>
        </>
      ) : (
        // pending 占位：延迟 150ms 淡入（缓存命中瞬时加载时骨架与图标不会闪现）。
        // fill-mode 必须是 backwards：both 会让淡入动画以 fill-forwards 常驻，每个待加载
        // 节点因此保留一个合成层（90 节点实测多 90 层）。
        // 骨架用 animate-none 覆盖 Skeleton 默认的 pulse：每个待加载节点的无限 opacity
        // 动画会额外带出约 3 个合成层（90 节点实测 280 层），低缩放全节点可见时拖动
        // 画布明显掉帧；静态骨架 + 内容类型图标已足够表达加载态。
        // 已知媒体宽高比时渲染按比例定形的居中块（容器查询单位做完美 contain，
        // 加载完成时与 object-contain 图片边界吻合），未知时满铺；内容类型图标居中叠加
        <span className="animate-in fade-in delay-150 fill-mode-backwards absolute inset-0 flex items-center justify-center" style={{ containerType: "size" }}>
          {aspect && aspect > 0 ? (
            <Skeleton className="animate-none" style={{ width: `min(100cqw, ${aspect * 100}cqh)`, aspectRatio: `${aspect}` }} />
          ) : (
            <Skeleton className="animate-none absolute inset-0 rounded-none" />
          )}
          <Icon className="absolute inset-0 m-auto size-6" />
        </span>
      )}
    </span>
  );
}

/** LOD 分支：需要 React Flow store 读取节点测量尺寸，只有显式开启时才挂载 */
function LodCanvasImage({ nodeId, src, placement, aspect, naturalWidth, ...rest }: Props) {
  const { url, suspend } = useCanvasImageLod({ nodeId, src, placement, aspect, naturalWidth });
  return <CanvasImageBody {...rest} nodeId={nodeId} src={src} placement={placement} aspect={aspect} displayUrl={url} suspend={suspend} />;
}

export default function CanvasImage({ lod = false, naturalWidth, ...props }: Props) {
  // 账号切换 / 登出：整棵图片子树重挂，丢弃旧会话的 ready / stale 与调度结果
  // （托管 URL 的访问缓存由解析层清理，模块级已就绪缓存同步清空；非托管 URL 也随重挂失效）
  const [sessionEpoch, setSessionEpoch] = useState(0);
  useEffect(() => onSessionChange(() => setSessionEpoch((epoch) => epoch + 1)), []);
  // 非 LOD 路径不触碰 React Flow store（视频海报、上传预览等可在 Provider 外渲染）
  if (!lod) {
    return <CanvasImageBody key={sessionEpoch} {...props} displayUrl={fileRefUrl(props.src)} />;
  }
  return <LodCanvasImage key={sessionEpoch} {...props} naturalWidth={naturalWidth} />;
}
