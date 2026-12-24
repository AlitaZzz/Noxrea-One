/**
 * 预设目录菜单内容：按目录分组渲染「分组标题 + 图标两行条目」。
 * 图片/视频节点工具条「创作」菜单与对应生成面板「预设」菜单共用；目录已按
 * 对应预设菜单入口投影（只按 placements 过滤，不按 outputType 限制）后传入，
 * 图标按条目 iconKey 解析。列归属由目录数据的 group.column 声明（从 1 起连续
 * 列号）：同列分组纵向堆叠，列按序从左到右排；单列目录保持单列宽度。
 */
"use client";

import { useTranslation } from "react-i18next";

import { promptTemplateIconOf } from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";

import { localizeText, type PromptTemplateCatalog } from "./prompt-presets";

interface Props {
  catalog: PromptTemplateCatalog | undefined;
  onSelect: (presetId: string) => void;
}

export default function PresetMenuContent({ catalog, onSelect }: Props) {
  const { i18n } = useTranslation();
  const groups = (catalog?.groups ?? []).filter((group) =>
    (catalog?.entries ?? []).some((entry) => entry.group === group.id)
  );
  const entries = catalog?.entries ?? [];
  const columnNumbers = [...new Set(groups.map((group) => group.column))].sort((a, b) => a - b);
  const columns = columnNumbers.map((column) => groups.filter((group) => group.column === column));
  return (
    <div className="flex gap-1.5">
      {columns.map((column) => (
        <div key={column.map((group) => group.id).join("|")} className={columns.length > 1 ? "w-56" : "w-72"}>
          {column.map((group) => (
            <div key={group.id}>
              <div className="px-3 pb-0.5 pt-1.5 text-[11px] text-muted-foreground">{localizeText(group.label, i18n.language)}</div>
              {entries
                .filter((entry) => entry.group === group.id)
                .map((entry) => {
                  const Icon = promptTemplateIconOf(entry.iconKey);
                  return (
                    <Button key={entry.id} type="button" variant="ghost" size="sm" className="h-auto w-full justify-start whitespace-normal rounded-md px-3 py-1.5 text-left font-normal hover:bg-accent hover:text-accent-foreground dark:hover:bg-accent" onClick={() => onSelect(entry.id)}>
                      <span className="flex min-w-0 items-center gap-2">
                        <Icon className="size-4 shrink-0" />
                        <span className="flex min-w-0 flex-col leading-tight">
                          <span>{localizeText(entry.label, i18n.language)}</span>
                          <span className="break-words text-[11px] text-muted-foreground">{localizeText(entry.description, i18n.language)}</span>
                        </span>
                      </span>
                    </Button>
                  );
                })}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
