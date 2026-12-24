"use client";

import { type PointerEvent, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

import { formatCount, formatDayLabel, formatRatioPercent } from "../format";
import type { AdminOverviewRange, AdminOverviewTrendPoint } from "../types";

type AdminTrendMetric = "total" | "successRate";

interface Props {
  trend: readonly AdminOverviewTrendPoint[];
  rangeDays: AdminOverviewRange;
}

const VIEW_W = 720;
const VIEW_H = 240;
const PAD_L = 46;
const PAD_R = 14;
const PAD_T = 18;
const PAD_B = 30;
const PLOT_W = VIEW_W - PAD_L - PAD_R;
const PLOT_H = VIEW_H - PAD_T - PAD_B;
const AREA_GRADIENT_ID = "admin-trend-area-gradient";

interface HoverState {
  index: number;
  left: number;
  top: number;
  /** 悬停位置所属的数据与指标；数据或指标切换后旧悬停自动失效 */
  trend: readonly AdminOverviewTrendPoint[];
  metric: AdminTrendMetric;
}

/** 取整的「好看」上限，并保证 4 等分刻度为整数。 */
function niceMax(value: number): number {
  if (value <= 0) return 4;
  const exp = Math.floor(Math.log10(value));
  const base = 10 ** exp;
  const norm = value / base;
  const step = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10;
  return Math.max(4, Math.ceil((step * base) / 4) * 4);
}

function rateOf(point: AdminOverviewTrendPoint): number | null {
  const terminal = point.succeeded + point.failed;
  return terminal > 0 ? point.succeeded / terminal : null;
}

function xLabelIndexes(count: number): number[] {
  if (count <= 7) return Array.from({ length: count }, (_, i) => i);
  const step = Math.ceil(count / 7);
  const indexes: number[] = [];
  for (let i = 0; i < count; i += step) indexes.push(i);
  const last = count - 1;
  if (indexes[indexes.length - 1] !== last) {
    if (last - indexes[indexes.length - 1] < step * 0.6) indexes.pop();
    indexes.push(last);
  }
  return indexes;
}

/** 生成任务趋势图：任务量（面积折线）与成功率（分段折线，无终态样本的日期留空）。 */
export function AdminTrendChart({ trend, rangeDays }: Props) {
  const { t } = useTranslation();
  const [metric, setMetric] = useState<AdminTrendMetric>("total");
  const [hover, setHover] = useState<HoverState | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const count = trend.length;
  const rates = trend.map(rateOf);
  const hasTotalData = trend.some((point) => point.total > 0);
  const hasRateData = rates.some((rate) => rate !== null);
  const hasData = metric === "total" ? hasTotalData : hasRateData;

  const totalSum = trend.reduce((sum, point) => sum + point.total, 0);
  const terminalSum = trend.reduce((sum, point) => sum + point.succeeded + point.failed, 0);
  const succeededSum = trend.reduce((sum, point) => sum + point.succeeded, 0);
  const avgPerDay = count > 0 ? totalSum / count : 0;
  const overallRate = terminalSum > 0 ? succeededSum / terminalSum : null;

  const yMax = metric === "total" ? niceMax(Math.max(0, ...trend.map((point) => point.total))) : 100;
  const xAt = (index: number) =>
    PAD_L + (count <= 1 ? PLOT_W / 2 : (index / (count - 1)) * PLOT_W);
  const yAt = (value: number) =>
    PAD_T + (1 - Math.max(0, Math.min(value, yMax)) / yMax) * PLOT_H;
  const bottomY = PAD_T + PLOT_H;
  const fmtTick = (value: number) => (metric === "total" ? formatCount(Math.round(value)) : `${Math.round(value)}%`);

  const linePath = trend
    .map((point, index) => `${index === 0 ? "M" : "L"}${xAt(index).toFixed(1)} ${yAt(point.total).toFixed(1)}`)
    .join(" ");
  const areaPath =
    count > 0
      ? `${linePath} L${xAt(count - 1).toFixed(1)} ${bottomY} L${xAt(0).toFixed(1)} ${bottomY} Z`
      : "";

  const segments: Array<Array<{ x: number; y: number }>> = [];
  let currentSegment: Array<{ x: number; y: number }> = [];
  rates.forEach((rate, index) => {
    if (rate === null) {
      if (currentSegment.length > 0) segments.push(currentSegment);
      currentSegment = [];
      return;
    }
    currentSegment.push({ x: xAt(index), y: yAt(rate * 100) });
  });
  if (currentSegment.length > 0) segments.push(currentSegment);

  const rangeLabel = t(rangeDays === 7 ? "admin.overview.range7" : "admin.overview.range30");
  const desc =
    metric === "total"
      ? t("admin.overview.chart.desc", {
          range: rangeLabel,
          avg: t("admin.overview.chart.perDay", { value: formatCount(Math.round(avgPerDay * 10) / 10) }),
        })
      : t("admin.overview.chart.rateAverage", { value: formatRatioPercent(overallRate, 1) });

  const activeHover =
    hover && hover.trend === trend && hover.metric === metric && hover.index < count ? hover : null;
  const hoverPoint = activeHover ? trend[activeHover.index] : undefined;
  const hoverRate = activeHover ? rates[activeHover.index] : null;
  const hoverValueText = hoverPoint
    ? metric === "total"
      ? t("admin.overview.chart.tooltipTotal", { value: formatCount(hoverPoint.total) })
      : hoverRate === null
        ? t("admin.overview.chart.noRate")
        : t("admin.overview.chart.tooltipRate", { value: formatRatioPercent(hoverRate) })
    : "";

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const wrap = wrapRef.current;
    const svg = svgRef.current;
    if (!wrap || !svg || count === 0) return;
    const rect = svg.getBoundingClientRect();
    const wrapRect = wrap.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const svgX = ((event.clientX - rect.left) / rect.width) * VIEW_W;
    const ratio = count <= 1 ? 0 : (svgX - PAD_L) / PLOT_W;
    const index = Math.max(0, Math.min(count - 1, Math.round(ratio * (count - 1))));
    const value = metric === "total" ? trend[index].total : (rates[index] ?? 0) * 100;
    const left = rect.left - wrapRect.left + (xAt(index) / VIEW_W) * rect.width;
    const top = rect.top - wrapRect.top + (yAt(value) / VIEW_H) * rect.height - 10;
    setHover({
      index,
      left: Math.max(56, Math.min(wrapRect.width - 56, left)),
      top: Math.max(30, top),
      trend,
      metric,
    });
  };

  const hoverX = activeHover ? xAt(activeHover.index) : 0;
  const hoverY =
    activeHover && hoverPoint
      ? metric === "total"
        ? yAt(hoverPoint.total)
        : hoverRate === null
          ? null
          : yAt(hoverRate * 100)
      : null;

  return (
    <div className="flex flex-col">
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 pt-4 pb-1">
        <div className="min-w-0">
          <div className="text-sm font-medium">{t("admin.overview.chart.title")}</div>
          <div className="mt-0.5 text-xs text-muted-foreground">{desc}</div>
        </div>
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          spacing={0}
          aria-label={t("admin.overview.chart.title")}
          value={metric}
          onValueChange={(value) => {
            if (value === "total" || value === "successRate") setMetric(value);
          }}
        >
          <ToggleGroupItem value="total" className="px-2.5 text-xs">
            {t("admin.overview.chart.metricTotal")}
          </ToggleGroupItem>
          <ToggleGroupItem value="successRate" className="px-2.5 text-xs">
            {t("admin.overview.chart.metricSuccessRate")}
          </ToggleGroupItem>
        </ToggleGroup>
      </div>

      {!hasData ? (
        <div className="flex h-[248px] items-center justify-center text-[13px] text-muted-foreground">
          {t("admin.overview.chart.empty")}
        </div>
      ) : (
        <div
          ref={wrapRef}
          className="relative px-3 pt-2 pb-1"
          onPointerMove={handlePointerMove}
          onPointerLeave={() => setHover(null)}
        >
          <svg
            ref={svgRef}
            viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
            className="block h-auto w-full"
            role="img"
            aria-label={t(
              metric === "total"
                ? "admin.overview.chart.ariaTotal"
                : "admin.overview.chart.ariaSuccessRate",
            )}
          >
            <defs>
              <linearGradient id={AREA_GRADIENT_ID} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" style={{ stopColor: "var(--foreground)", stopOpacity: 0.18 }} />
                <stop offset="100%" style={{ stopColor: "var(--foreground)", stopOpacity: 0 }} />
              </linearGradient>
            </defs>

            {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
              const value = yMax * ratio;
              const y = yAt(value);
              return (
                <g key={ratio}>
                  <line
                    x1={PAD_L}
                    x2={VIEW_W - PAD_R}
                    y1={y}
                    y2={y}
                    stroke="var(--border)"
                    strokeDasharray="3 4"
                  />
                  <text
                    x={PAD_L - 8}
                    y={y + 4}
                    textAnchor="end"
                    fill="var(--muted-foreground)"
                    fontSize={11}
                  >
                    {fmtTick(value)}
                  </text>
                </g>
              );
            })}

            {metric === "total" ? (
              <>
                <path d={areaPath} fill={`url(#${AREA_GRADIENT_ID})`} />
                <path
                  d={linePath}
                  fill="none"
                  stroke="var(--foreground)"
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </>
            ) : (
              <>
                {segments.map((segment, segmentIndex) =>
                  segment.length > 1 ? (
                    <path
                      key={segmentIndex}
                      d={segment
                        .map((point, index) => `${index === 0 ? "M" : "L"}${point.x.toFixed(1)} ${point.y.toFixed(1)}`)
                        .join(" ")}
                      fill="none"
                      stroke="var(--foreground)"
                      strokeWidth={2}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  ) : null,
                )}
                {segments.flatMap((segment) =>
                  segment.map((point, pointIndex) => (
                    <circle
                      key={`${point.x}-${pointIndex}`}
                      cx={point.x}
                      cy={point.y}
                      r={2.5}
                      fill="var(--background)"
                      stroke="var(--foreground)"
                      strokeWidth={1.5}
                    />
                  )),
                )}
              </>
            )}

            {activeHover && (
              <line
                x1={hoverX}
                x2={hoverX}
                y1={PAD_T}
                y2={bottomY}
                stroke="var(--muted-foreground)"
                strokeDasharray="3 3"
              />
            )}
            {activeHover && hoverY !== null && (
              <circle
                cx={hoverX}
                cy={hoverY}
                r={4}
                fill="var(--background)"
                stroke="var(--foreground)"
                strokeWidth={2}
              />
            )}

            {xLabelIndexes(count).map((index) => (
              <text
                key={index}
                x={xAt(index)}
                y={VIEW_H - 8}
                textAnchor="middle"
                fill="var(--muted-foreground)"
                fontSize={11}
              >
                {formatDayLabel(trend[index].date)}
              </text>
            ))}
          </svg>

          {activeHover && hoverPoint && (
            <div
              className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full rounded-lg border border-border/40 bg-popover px-2.5 py-1.5 text-xs whitespace-nowrap text-popover-foreground shadow-md"
              style={{ left: activeHover.left, top: activeHover.top }}
            >
              <b className="block text-[12.5px] font-semibold">{hoverValueText}</b>
              <span className="text-muted-foreground">
                {t("admin.overview.chart.date", { date: formatDayLabel(hoverPoint.date) })}
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
