"use client";

import { enUS } from "date-fns/locale/en-US";
import { zhCN } from "date-fns/locale/zh-CN";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { CalendarOutlined } from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

import { formatAuditUtcInput, parseAuditUtcInput } from "../format";

interface UtcDateTimePickerProps {
  value: string;
  onChange: (value: string) => void;
  label: string;
  placeholder?: string;
}

export function UtcDateTimePicker({
  value,
  onChange,
  label,
  placeholder,
}: UtcDateTimePickerProps) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  const selected = parseAuditUtcInput(value);
  const locale = i18n.language.toLowerCase().startsWith("zh") ? zhCN : enUS;
  // Calendar 按浏览器本地日历日比较；UTC 文本必须投影成同年月日，避免 UTC-8 等时区高亮前一天。
  const calendarDate = selected
    ? new Date(selected.getUTCFullYear(), selected.getUTCMonth(), selected.getUTCDate())
    : undefined;
  const invalid = value !== "" && selected === null;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label={label}
          className="h-8 w-[190px] shrink-0 justify-start px-2.5 text-[13px] font-normal"
        >
          <span className="flex items-center gap-2">
            <CalendarOutlined aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
            <span className={selected ? "truncate" : invalid ? "truncate text-destructive" : "truncate text-muted-foreground"}>
              {selected ? formatAuditUtcInput(selected) : invalid ? value : (placeholder ?? "—")}
            </span>
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto p-0" focusOnOpen={false}>
        <div className="flex flex-col gap-3">
          <Calendar
            mode="single"
            locale={locale}
            selected={calendarDate}
            defaultMonth={calendarDate}
            onSelect={(date) => {
              if (!date) return;
              const next = new Date(
                Date.UTC(date.getFullYear(), date.getMonth(), date.getDate(), selected?.getUTCHours() ?? 0, selected?.getUTCMinutes() ?? 0),
              );
              onChange(formatAuditUtcInput(next));
            }}
          />
          <div className="flex items-center gap-2 border-t px-3 py-2">
            {invalid && (
              <span role="alert" className="text-[11px] text-destructive">
                {t("admin.audit.invalidDate")}
              </span>
            )}
            <Input
              type="text"
              inputMode="numeric"
              value={value}
              placeholder="YYYY-MM-DD HH:mm"
              aria-label={label}
              aria-invalid={invalid}
              maxLength={16}
              onChange={(event) => onChange(event.target.value)}
              className="h-8 w-[160px] font-mono text-[12px]"
            />
            <Button type="button" size="sm" onClick={() => setOpen(false)}>
              {t("common.confirm")}
            </Button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
