/**
 * 删除图标：固定官方 Lucide trash（无内侧竖线）几何。
 *
 * lucide-react 1.49 起 trash 与 trash-2 已合并为带内侧竖线的同一图标，
 * 而官网展示的仍是经典无竖线样式，因此在此保留该几何，供 DeleteOutlined 使用。
 */
import type { ComponentProps } from "react";

export function TrashIcon({ className, style, ...props }: ComponentProps<"svg">) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="1em"
      height="1em"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
      style={{ display: "inline-block", verticalAlign: "-0.125em", ...style }}
      {...props}
    >
      <path d="M3 6h18" />
      <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" />
      <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
    </svg>
  );
}

export default TrashIcon;
