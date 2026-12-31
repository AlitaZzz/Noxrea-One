/**
 * 自定义工具栏图标（工具栏框内的滑杆），用于画布菜单与账号菜单入口。
 */
import type { CSSProperties } from "react";

interface IconProps {
  className?: string;
  style?: CSSProperties;
}

export function CustomizeToolbarIcon({ className, style }: IconProps) {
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
      <rect x="1.5" y="2.5" width="13" height="11" rx="2" stroke="currentColor" strokeWidth={1.2} />
      <path stroke="currentColor" strokeLinecap="round" strokeWidth={1.2} d="M4.2 6h7.6M4.2 10h7.6" />
      <circle cx="6.2" cy="6" r="1.25" fill="currentColor" />
      <circle cx="9.8" cy="10" r="1.25" fill="currentColor" />
    </svg>
  );
}
