/**
 * 片段两侧裁剪把手的可见部分：静止 4×20px、悬停/拖动放大到 6×24px 的圆角竖条，
 * 放大时显示 3 个握把点（时间线 canvas-timeline-node.md 10.24.6.2.5 的视觉契约）。
 *
 * 时间线选中片段与视频/音频截取面板共用同一份视觉，避免两处各自维护后走样。
 * 命中条带宽度、把手位置与拖动语义由调用方负责，这里只渲染可见条与悬停/拖动反馈
 * （悬停放大依赖调用方在命中元素上提供 `group/trim`）。
 *
 * 截取面板的轨道固定为黑色，`tone="media"` 时可见条固定白色、握把点固定深色，
 * 不随明暗主题取 primary——深色主题下与时间线观感一致，浅色主题下也不会出现
 * 黑色把手压在黑色轨道上失去对比度（web/AGENTS.md 九.2 固定背景媒体层的配色规则）。
 */

interface TrimHandleVisualProps {
  /** 正在拖动该侧：可见条放大并常显握把点 */
  active: boolean;
  /** 非键盘微调目标：整体降低不透明度（仅截取面板使用） */
  muted?: boolean;
  /** themed：随主题取 primary（时间线）；media：固定白色（黑底轨道） */
  tone?: "themed" | "media";
}

export default function TrimHandleVisual({
  active,
  muted = false,
  tone = "themed",
}: TrimHandleVisualProps) {
  const media = tone === "media";
  return (
    <span
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 transition-opacity duration-150 ease-out motion-reduce:transition-none ${muted ? "opacity-70" : ""}`}
    >
      <span
        data-trim-bar=""
        className={`pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full shadow-[0_1px_2px_#0000003d] transition-[width,height] duration-150 ease-out motion-reduce:transition-none ${
          media ? "bg-white" : "bg-primary"
        } ${active ? "h-6 w-1.5" : "h-5 w-1 group-hover/trim:h-6 group-hover/trim:w-1.5"}`}
      />
      <span
        data-trim-grip=""
        className={`pointer-events-none absolute left-1/2 top-1/2 flex h-2.5 w-0.5 -translate-x-1/2 -translate-y-1/2 flex-col justify-between transition-opacity duration-150 ease-out motion-reduce:transition-none ${
          active ? "opacity-100" : "opacity-0 group-hover/trim:opacity-100"
        }`}
      >
        <span className={`size-0.5 rounded-full ${media ? "bg-black/60" : "bg-primary-foreground"}`} />
        <span className={`size-0.5 rounded-full ${media ? "bg-black/60" : "bg-primary-foreground"}`} />
        <span className={`size-0.5 rounded-full ${media ? "bg-black/60" : "bg-primary-foreground"}`} />
      </span>
    </span>
  );
}
