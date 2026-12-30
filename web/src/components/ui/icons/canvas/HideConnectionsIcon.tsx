/**
 * 隐藏连线图标（两个节点之间的连线被斜线划掉），用于画布视图控制条。
 */
import type { CSSProperties } from "react";

interface IconProps {
  className?: string;
  style?: CSSProperties;
}

export function HideConnectionsIcon({ className, style }: IconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      fill="none"
      viewBox="0 0 16 16"
      width="1em"
      height="1em"
      stroke="none"
      aria-hidden="true"
      focusable="false"
      className={className}
      style={{ display: "inline-block", verticalAlign: "-0.125em", ...style }}
    >
      <circle cx="3.5" cy="4" r="1.6" stroke="currentColor" strokeWidth={1.2} />
      <circle cx="12.5" cy="12" r="1.6" stroke="currentColor" strokeWidth={1.2} />
      <path
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth={1.2}
        d="M4.8 5.4c1.1.9 2.2 2 3.2 3.2"
      />
      <path
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth={1.2}
        d="M2.5 13.5 13.5 2.5"
      />
    </svg>
  );
}
