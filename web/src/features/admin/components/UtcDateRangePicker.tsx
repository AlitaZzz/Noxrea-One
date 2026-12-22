"use client";

import { enUS } from "date-fns/locale/en-US";
import { zhCN } from "date-fns/locale/zh-CN";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { CalendarOutlined } from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

import { type AuditUtcDateRange, parseAuditUtcDate } from "../format";

interface UtcDateRangePickerProps {
  value: AuditUtcDateRange;
  onChange: (value: AuditUtcDateRange) => void;
}

/** UTC 年月日投影成本地日历日，避免负 UTC 偏移时区下高亮偏移。 */
function toLocalCalendarDate(date: Date): Date {
  return new Date(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

/** 日历本地日期 → 审计 UTC 日期文本；投影往返只保留年月日，不经过时区换算。 */
function formatCalendarDate(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function UtcDateRangePicker({ value, onChange }: UtcDateRangePickerProps) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  const fromDate = value.from ? parseAuditUtcDate(value.from) : null;
  const toDate = value.to ? parseAuditUtcDate(value.to) : null;
  const calendarFrom = fromDate ? toLocalCalendarDate(fromDate) : undefined;
  const calendarTo = toDate ? toLocalCalendarDate(toDate) : undefined;
  const selected =
    calendarFrom || calendarTo ? { from: calendarFrom, to: calendarTo } : undefined;
  const locale = i18n.language.toLowerCase().startsWith("zh") ? zhCN : enUS;
  const hasRange = fromDate !== null || toDate !== null;
  const summary =
    fromDate && toDate
      ? value.from === value.to
        ? value.from
        : `${value.from} – ${value.to}`
      : fromDate
        ? value.from
        : toDate
          ? value.to
          : t("admin.audit.rangePlaceholder");

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label={t("admin.audit.rangeFilter")}
          className="h-8 w-[240px] shrink-0 justify-start px-2.5 text-[13px] font-normal"
        >
          <span className="flex min-w-0 items-center gap-2">
            <CalendarOutlined aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
            <span className={hasRange ? "truncate" : "truncate text-muted-foreground"}>
              {summary}
            </span>
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="flex max-h-[var(--radix-popover-content-available-height)] w-auto flex-col overflow-hidden p-0"
        focusOnOpen={false}
      >
        <div className="scrollbar-ui flex min-h-0 flex-1 justify-center overflow-y-auto overscroll-contain">
          <Calendar
            mode="range"
            numberOfMonths={2}
            locale={locale}
            selected={selected}
            defaultMonth={calendarFrom ?? calendarTo}
            onSelect={(range) => {
              if (!range?.from) {
                onChange({});
                return;
              }
              onChange({
                from: formatCalendarDate(range.from),
                to: formatCalendarDate(range.to ?? range.from),
              });
            }}
          />
        </div>
        <div className="flex shrink-0 items-center justify-end gap-2 border-t px-3 py-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={!hasRange}
            onClick={() => onChange({})}
          >
            {t("admin.audit.rangeClear")}
          </Button>
          <Button type="button" size="sm" onClick={() => setOpen(false)}>
            {t("common.confirm")}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
