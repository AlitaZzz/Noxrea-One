/**
 * 时间线图标：两侧表示轨道/片段边界，中间竖线表示时间刻度或播放头。
 * 采用用户选定的 48×48 几何，渲染时跟随字号缩放到 1em。
 */
import type { SVGProps } from "react";
import { useId } from "react";

type IconProps = Omit<SVGProps<SVGSVGElement>, "children">;

export function TimelineFilmIcon({ className, style, ...props }: IconProps) {
  const maskId = useId();

  return (
    <svg
      data-icon="timeline-film"
      // 留出与其它 16 / 24 viewBox 图标一致的视觉内边距，避免满幅绘制显得过大
      viewBox="-4 -4 56 56"
      fill="none"
      focusable="false"
      aria-hidden="true"
      {...props}
      className={className}
      width="1em"
      height="1em"
      style={{
        display: "inline-block",
        verticalAlign: "-0.125em",
        ...style,
      }}
    >
      <defs>
        <mask id={maskId}>
          <g fill="none">
            <path fill="#555" d="M43 9v30h-9v-8h9V17h-9V9zM5 17V9h9v8zv14h9v8H5z" />
            <path
              stroke="#fff"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={4}
              d="M43 17V9h-9m9 8v14m0-14h-9M5 17V9h9m-9 8v14m0-14h9M5 31v8h9m-9-8h9m29 0v8h-9m9-8h-9m0-22v8m0-8h-4m4 30v-8m0 8h-4M14 9v8m0-8h4m-4 30v-8m0 8h4m-4-22h4m16 0h-4m4 14h-4m-16 0h4"
            />
            <path
              stroke="#fff"
              strokeLinecap="round"
              strokeWidth={4}
              d="M24 7v4m0 6v4m0 6v4m0 6v4"
            />
          </g>
        </mask>
      </defs>
      <path fill="currentColor" d="M0 0h48v48H0z" mask={`url(#${maskId})`} />
    </svg>
  );
}
