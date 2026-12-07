/**
 * OpenCut classic 属性面板「变换」页签图标（Hugeicons Free: ArrowExpandIcon）。
 * 来源：@hugeicons/core-free-icons 3.3.0（MIT）。未引入运行时依赖，只保留 SVG 几何。
 */
import type { ComponentProps } from "react";

export function ArrowExpandIcon({ className, style, ...props }: ComponentProps<"svg">) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="1em"
      height="1em"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
      style={{ display: "inline-block", verticalAlign: "-0.125em", ...style }}
      {...props}
    >
      <path d="M8.00001 3.09779C8.00001 3.09779 4.03375 2.74194 3.38784 3.38785C2.74192 4.03375 3.09784 8 3.09784 8" />
      <path d="M8.00001 20.9022C8.00001 20.9022 4.03375 21.2581 3.38784 20.6122C2.74192 19.9662 3.09784 16 3.09784 16" />
      <path d="M16 3.09779C16 3.09779 19.9663 2.74194 20.6122 3.38785C21.2581 4.03375 20.9022 8 20.9022 8" />
      <path d="M16 20.9022C16 20.9022 19.9663 21.2581 20.6122 20.6122C21.2581 19.9662 20.9022 16 20.9022 16" />
      <path d="M14.0107 9.99847L20.0625 3.94678" />
      <path d="M9.99696 14.0024L3.63966 20.3807" />
      <path d="M9.99732 10.0024L3.84571 3.85889" />
      <path d="M13.9795 14.0024L20.5279 20.4983" />
    </svg>
  );
}

export default ArrowExpandIcon;
