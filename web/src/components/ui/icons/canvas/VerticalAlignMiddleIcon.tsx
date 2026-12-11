/**
 * 文本垂直对齐图标：外框表示文本框，内部横条表示文本块位于框中。
 */
import type { CSSProperties } from "react";

interface IconProps {
  className?: string;
  style?: CSSProperties;
}

export function VerticalAlignMiddleIcon({ className, style }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      style={{ display: "inline-block", verticalAlign: "-0.125em", width: "1em", height: "1em", ...style }}
      aria-hidden="true"
    >
      <rect x="5" y="3" width="14" height="18" rx="2" />
      <path d="M8.5 10.5h7" />
      <path d="M8.5 14h7" />
    </svg>
  );
}

export default VerticalAlignMiddleIcon;
