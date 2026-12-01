/**
 * 时间线胶片图标：带片孔的胶片条，用于时间线节点、类型列表与入口按钮。
 * 采用 Lucide `film` 的 24×24 几何（2px 描边），渲染时跟随字号缩放到 1em。
 */
import type { SVGProps } from "react";

type IconProps = Omit<SVGProps<SVGSVGElement>, "children">;

export function TimelineFilmIcon({ className, style, ...props }: IconProps) {
  return (
    <svg
      data-icon="timeline-film"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      focusable="false"
      aria-hidden="true"
      {...props}
      className={className}
      style={{
        display: "inline-block",
        verticalAlign: "-0.125em",
        width: "1em",
        height: "1em",
        ...style,
      }}
    >
      <rect width="18" height="18" x="3" y="3" rx="2" />
      <path d="M7 3v18" />
      <path d="M3 7.5h4" />
      <path d="M3 12h18" />
      <path d="M3 16.5h4" />
      <path d="M17 3v18" />
      <path d="M17 7.5h4" />
      <path d="M17 16.5h4" />
    </svg>
  );
}

export default TimelineFilmIcon;
