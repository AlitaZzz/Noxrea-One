/**
 * OpenCut classic 属性面板「混合」页签图标（Hugeicons Free: RainDropIcon）。
 * 来源：@hugeicons/core-free-icons 3.3.0（MIT）。未引入运行时依赖，只保留 SVG 几何。
 */
import type { ComponentProps } from "react";

export function RainDropIcon({ className, style, ...props }: ComponentProps<"svg">) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="1em"
      height="1em"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      aria-hidden="true"
      className={className}
      style={{ display: "inline-block", verticalAlign: "-0.125em", ...style }}
      {...props}
    >
      <path d="M3.5 13.678C3.5 9.49387 7.08079 5.35907 9.59413 2.97222C10.9591 1.67593 13.0409 1.67593 14.4059 2.97222C16.9192 5.35907 20.5 9.49387 20.5 13.678C20.5 17.7804 17.2812 22 12 22C6.71878 22 3.5 17.7804 3.5 13.678Z" />
    </svg>
  );
}

export default RainDropIcon;
