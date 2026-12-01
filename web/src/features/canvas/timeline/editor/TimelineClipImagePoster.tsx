/**
 * 图片片段海报（规则 10.15.3.5）：解析地址的唯一持有者，同时渲染海报元素与重复海报条。
 *
 * 图片没有源时间采样：所有块共享海报的同一解析地址（同一 `?w=` 档位），按视频胶片
 * 相同的块几何从片段左边缘平铺；两端由片段容器裁剪。不引入解码、缓存、观察器或
 * 会话状态，DPR 变化也不需要重排（纯 CSS 缩放）。
 *
 * 失败沿用 `ResolvedImage` 的解析/重试语义，且只由海报元素驱动：海报是该 Hook 实例
 * 唯一的错误来源，条上的块是纯装饰副本（不挂 `onError`）——多块同时失败只会把
 * 一次重试记账成多次，属错误路径重复。地址不可用时海报与条一起隐藏。
 */
"use client";

import { useResolvedMedia } from "@/components/media/ResolvedMedia";

import { planPosterStrip } from "./filmstrip";

export interface TimelineClipImagePosterProps {
  /** 片段源（逻辑引用值或外部地址） */
  src: string;
  /** 片段块海报的 `?w=` 档位：片段宽 `clamp(32, 160, round(clipWidth))` */
  posterWidth: number;
  /** 片段内容宽度（CSS px） */
  clipWidth: number;
  /** 图片片段时长（`clip.out`；图片片段 `in ≡ 0`） */
  clipOut: number;
  sourceWidth: number;
  sourceHeight: number;
}

export function TimelineClipImagePoster({
  src,
  posterWidth,
  clipWidth,
  clipOut,
  sourceWidth,
  sourceHeight,
}: TimelineClipImagePosterProps) {
  const { url, reloadToken, handleError } = useResolvedMedia(src, posterWidth);
  const plan = planPosterStrip({ clipWidth, clipOut, sourceWidth, sourceHeight });
  if (!url) return null;
  return (
    <>
      {/* 媒体地址是解析后的动态/外部 URL，缩放由文件服务的 ?w= 参数负责，不走 next/image */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        // 同一签名窗口重试可能得到相同地址：按重挂令牌强制重新加载
        key={reloadToken}
        src={url}
        alt=""
        draggable={false}
        className="absolute inset-0 size-full object-cover"
        onError={handleError}
      />
      {plan && (
        <div
          data-timeline-poster-strip="true"
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 overflow-hidden"
        >
          {plan.tiles.map((tile) => (
            // 块共用海报的解析地址，next/image 无法提供额外优化；装饰副本不挂
            // onError，失败重试只由海报元素驱动
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={`${tile.index}-${reloadToken}`}
              src={url}
              alt=""
              draggable={false}
              decoding="async"
              className="absolute top-0 h-full object-cover"
              style={{ left: tile.left, width: tile.width }}
            />
          ))}
        </div>
      )}
    </>
  );
}
