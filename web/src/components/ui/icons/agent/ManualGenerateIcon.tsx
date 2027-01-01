/**
 * 手动生成方式图标（指针 + 星芒）。
 * 按项目 Lucide 图标规范绘制：24 网格、2px 描边、圆角端点。
 */
import type { CSSProperties } from "react";

interface IconProps {
  className?: string;
  style?: CSSProperties;
}

export function ManualGenerateIcon({ className, style }: IconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="1em"
      height="1em"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      style={{ display: "inline-block", verticalAlign: "-0.125em", ...style }}
      aria-hidden="true"
    >
      <path d="M8.5 3L10.15 6.85L14 8.5L10.15 10.15L8.5 14L6.85 10.15L3 8.5L6.85 6.85Z" />
      <path d="M12 12L20.64 15.6L16.87 16.87L15.6 20.64Z" />
    </svg>
  );
}
