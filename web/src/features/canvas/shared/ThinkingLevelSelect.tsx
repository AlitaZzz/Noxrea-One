"use client";

import { useTranslation } from "react-i18next";

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

interface Props {
  levels: readonly string[];
  value: string;
  onChange: (value: string) => void;
  ariaLabel?: string;
  className?: string;
}

/** 文本思考档位选择器：默认（auto）+ 模型支持档位；不支持 / 仅单档时不渲染。 */
export function ThinkingLevelSelect({ levels, value, onChange, ariaLabel, className }: Props) {
  const { t } = useTranslation();
  if (levels.length <= 1) return null;
  const effective = value === "auto" || levels.includes(value) ? value : "auto";
  return (
    <Select value={effective} onValueChange={onChange}>
      <SelectTrigger
        size="sm"
        className={className ?? "h-7 w-auto min-w-[96px] text-xs"}
        aria-label={ariaLabel ?? String(t("thinking.selectAria"))}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="auto">{t("thinking.auto")}</SelectItem>
        {levels.map((level) => (
          <SelectItem key={level} value={level}>
            {t(`thinking.levels.${level}`)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
