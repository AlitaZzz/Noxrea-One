/**
 * 左切图标：播放头左侧被删除、右侧保留。用于时间线工具栏的播放头左切命令。
 * 用户提供的 16×16 填充矢量，颜色跟随 currentColor。
 */
import type { SVGProps } from "react";

type IconProps = Omit<SVGProps<SVGSVGElement>, "children">;

export function ClipCutLeftIcon({ className, style, ...props }: IconProps) {
  return (
    <svg
      data-icon="timeline-cut-left"
      viewBox="0 0 16 16"
      fill="none"
      color="currentColor"
      focusable="false"
      aria-hidden="true"
      {...props}
      className={className}
      style={{ display: "inline-block", verticalAlign: "-0.125em", width: "1em", height: "1em", ...style }}
    >
      <g fill="currentColor" transform="translate(12.7113 2.6667) scale(-1 1)">
        <path d="M2.31771 0C3.23813 0.0000634775 3.98438 0.746231 3.98438 1.66667V9.45443C3.98438 10.3749 3.23813 11.121 2.31771 11.1211H0.666667C0.298477 11.1211 0 10.8226 0 10.4544C0.000144272 10.0864 0.298566 9.78776 0.666667 9.78776H2.31771C2.50175 9.7877 2.65104 9.63848 2.65104 9.45443V1.66667C2.65104 1.48261 2.50175 1.3334 2.31771 1.33333H0.666667C0.298477 1.33333 0 1.03486 0 0.666667C0 0.298477 0.298477 0 0.666667 0H2.31771Z" />
        <path d="M9.3776 9.78776C9.74579 9.78776 10.0443 10.0862 10.0443 10.4544C10.0443 10.8226 9.74579 11.1211 9.3776 11.1211H8.71484V9.78776H9.3776Z" />
        <path d="M7.39323 7.39583V8.61914H6.0599V7.39583H7.39323Z" />
        <path d="M7.39323 4.94922V6.17253H6.0599V4.94922H7.39323Z" />
        <path d="M7.39323 2.50195V3.72526H6.0599V2.50195H7.39323Z" />
        <path d="M9.3776 0C9.74579 0 10.0443 0.298477 10.0443 0.666667C10.0443 1.03486 9.74579 1.33333 9.3776 1.33333H8.71484V0H9.3776Z" />
        <path clipRule="evenodd" d="M6.05599 1.33333H7.38932V0C6.653 0.0000634767 6.05599 0.596993 6.05599 1.33333Z" fillRule="evenodd" />
        <path clipRule="evenodd" d="M6.0599 9.78776H7.39323V11.1211C6.6569 11.121 6.0599 10.5241 6.0599 9.78776Z" fillRule="evenodd" />
      </g>
    </svg>
  );
}

export default ClipCutLeftIcon;
