/**
 * 时间线分割图标：中间留空的双轨片段，用于工具栏的分割命令。
 * 用户提供的 16×16 填充矢量，颜色跟随 currentColor。
 */
import type { SVGProps } from "react";

type IconProps = Omit<SVGProps<SVGSVGElement>, "children">;

export function TimelineSplitIcon({ className, style, ...props }: IconProps) {
  return (
    <svg
      data-icon="timeline-split"
      viewBox="0 0 16 16"
      fill="none"
      color="currentColor"
      focusable="false"
      aria-hidden="true"
      {...props}
      className={className}
      style={{ display: "inline-block", verticalAlign: "-0.125em", width: "1em", height: "1em", ...style }}
    >
      <g fill="currentColor" transform="translate(2.667 2.667)">
        <path d="M2.31771 0C3.23813 0.0000634775 3.98438 0.746231 3.98438 1.66667V9.45443C3.98438 10.3749 3.23813 11.121 2.31771 11.1211H0.666667C0.298477 11.1211 0 10.8226 0 10.4544C0.000144272 10.0864 0.298566 9.78776 0.666667 9.78776H2.31771C2.50175 9.7877 2.65104 9.63848 2.65104 9.45443V1.66667C2.65104 1.48261 2.50175 1.3334 2.31771 1.33333H0.666667C0.298477 1.33333 0 1.03486 0 0.666667C0 0.298477 0.298477 0 0.666667 0H2.31771Z" />
        <path d="M9.3776 0C9.74579 0 10.0443 0.298477 10.0443 0.666667C10.0443 1.03486 9.74579 1.33333 9.3776 1.33333H7.72656C7.54252 1.3334 7.39323 1.48261 7.39323 1.66667V9.45443C7.39323 9.63848 7.54252 9.7877 7.72656 9.78776H9.3776C9.74571 9.78776 10.0441 10.0864 10.0443 10.4544C10.0443 10.8226 9.74579 11.1211 9.3776 11.1211H7.72656C6.80614 11.121 6.0599 10.3749 6.0599 9.45443V1.66667C6.0599 0.746231 6.80614 0.0000634775 7.72656 0H9.3776Z" />
      </g>
    </svg>
  );
}

export default TimelineSplitIcon;
