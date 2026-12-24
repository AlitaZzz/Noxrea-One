"use client";

import type { ComponentProps, CSSProperties } from "react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { CheckOutlined, ChevronDownIcon } from "@/components/ui/AppIcon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";

import { ModelIcon } from "./ModelIcon";

export interface ModelSelectorOption {
  /** 前台选项 id（稳定键，也是持久化与提交使用的值） */
  value: string;
  /** 前台选项名称 */
  name: string;
  description?: string;
  tags?: readonly string[];
}

export interface ModelSelectorGroup {
  /** 一级分组键（对外模型 code） */
  key: string;
  /** 一级分组显示名（对外模型名称，也用于匹配品牌图标） */
  name: string;
  options: readonly ModelSelectorOption[];
}

/** 触发器显示名：对外模型名称 + 选项名称 */
export function modelSelectorLabel(groupName: string, optionName: string): string {
  const model = groupName.trim();
  const option = optionName.trim();
  if (!option || option === model) return model;
  return `${model} · ${option}`;
}

type ModelSelectorProps = {
  groups: readonly ModelSelectorGroup[];
  value?: string;
  onValueChange: (value: string) => void;
  placeholder: string;
  ariaLabel?: string;
  side?: ComponentProps<typeof PopoverContent>["side"];
  align?: ComponentProps<typeof PopoverContent>["align"];
  className?: string;
  style?: CSSProperties;
};

/**
 * 两级模型选择器：一级为对外模型分组，二级为该模型的前台选项（名称 + 说明 + 标签）。
 * 受控值使用前台选项 id；触发器展示「对外模型名称 · 选项名称」。
 * 目录为空时禁用触发器并直接展示空态文案（规则 17：模型选择器与生成提交禁用并展示空态）。
 */
export function ModelSelector({
  groups,
  value,
  onValueChange,
  placeholder,
  ariaLabel,
  side = "bottom",
  align = "start",
  className,
  style,
}: ModelSelectorProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [activeGroupKey, setActiveGroupKey] = useState("");
  const isEmpty = groups.length === 0;

  let selectedGroup: ModelSelectorGroup | undefined;
  let selectedOption: ModelSelectorOption | undefined;
  for (const group of groups) {
    const match = group.options.find((option) => option.value === value);
    if (match) {
      selectedGroup = group;
      selectedOption = match;
      break;
    }
  }

  const activeGroup =
    groups.find((group) => group.key === activeGroupKey) ?? selectedGroup ?? groups[0];

  const handleOpenChange = (next: boolean) => {
    if (isEmpty) {
      setOpen(false);
      return;
    }
    setOpen(next);
    if (next) setActiveGroupKey(selectedGroup?.key ?? groups[0]?.key ?? "");
  };

  return (
    <Popover open={open && !isEmpty} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className={cn("max-w-[220px] justify-between gap-1 text-foreground", className)}
          aria-label={ariaLabel}
          disabled={isEmpty}
          style={style}
        >
          {!isEmpty && selectedGroup && selectedOption ? (
            <ModelIcon model={selectedGroup.name} className="size-3.5 shrink-0" />
          ) : null}
          <span className="min-w-0 truncate">
            {isEmpty
              ? t("modelConfig.emptyModels")
              : selectedGroup && selectedOption
                ? modelSelectorLabel(selectedGroup.name, selectedOption.name)
                : placeholder}
          </span>
          <ChevronDownIcon className="size-3 shrink-0" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        side={side}
        align={align}
        className="w-[min(520px,calc(100vw-2rem))] p-0"
        aria-label={ariaLabel ?? placeholder}
      >
        <div className="flex max-h-[340px] min-h-[160px]">
          <div
            role="group"
            aria-label={t("modelConfig.modelGroupsAria")}
            className="scrollbar-ui w-auto max-w-[min(280px,55%)] shrink-0 space-y-1 overflow-y-auto p-1.5"
          >
            {groups.map((group) => {
              const active = activeGroup?.key === group.key;
              const selectedInGroup = group.options.some((option) => option.value === value);
              return (
                <button
                  key={group.key}
                  type="button"
                  aria-pressed={active}
                  className={cn(
                    "flex w-full cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 text-left transition-colors",
                    active ? "bg-accent text-accent-foreground" : "hover:bg-accent hover:text-accent-foreground",
                  )}
                  onClick={() => setActiveGroupKey(group.key)}
                >
                  <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center">
                    <ModelIcon model={group.name} className="size-3.5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-medium">{group.name}</span>
                    <span className="block truncate text-[11px] text-muted-foreground">
                      {t("modelConfig.optionCount", { count: group.options.length })}
                    </span>
                  </span>
                  {selectedInGroup ? (
                    <CheckOutlined className="mt-1 size-3 shrink-0 text-primary" />
                  ) : null}
                </button>
              );
            })}
          </div>
          <Separator orientation="vertical" className="my-2 bg-border/40" />
          <div
            role="listbox"
            aria-label={activeGroup ? activeGroup.name : placeholder}
            className="scrollbar-ui min-w-0 flex-1 space-y-1 overflow-y-auto p-2"
          >
            {!activeGroup || activeGroup.options.length === 0 ? (
              <div className="px-3 py-8 text-center text-xs text-muted-foreground">
                {t("modelConfig.emptyModels")}
              </div>
            ) : (
              activeGroup.options.map((option) => {
                const selected = option.value === value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    className={cn(
                      "flex w-full cursor-pointer items-start gap-2 rounded-md border border-transparent px-2.5 py-2 text-left transition-colors",
                      selected ? "bg-accent text-accent-foreground" : "hover:bg-accent hover:text-accent-foreground",
                    )}
                    onClick={() => {
                      onValueChange(option.value);
                      setOpen(false);
                    }}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-medium">{option.name}</span>
                      {option.description ? (
                        <span className="mt-0.5 block text-[11px] leading-relaxed text-muted-foreground">
                          {option.description}
                        </span>
                      ) : null}
                      {option.tags?.length ? (
                        <span className="mt-1 flex flex-wrap gap-1">
                          {option.tags.map((tag) => (
                            <Badge
                              key={tag}
                              variant="outline"
                              className="px-1 py-0 text-[10px] font-normal text-muted-foreground"
                            >
                              {tag}
                            </Badge>
                          ))}
                        </span>
                      ) : null}
                    </span>
                    <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center text-primary">
                      {selected ? <CheckOutlined className="size-3.5" /> : null}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
