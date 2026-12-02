/**
 * 时间线编辑器内的静态快捷键速查面板（快捷键 Spec 4）。
 *
 * 只展示映射，不提供绑定录制；修饰键由共享平台辅助函数生成，键位与
 * `resolveTimelineShortcut` 一同由测试锁定。
 */
"use client";

import { useTranslation } from "react-i18next";

import { ShortcutIcon } from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { MOD_KEY } from "@/lib/platform";

interface ShortcutRow {
  description: string;
  key: string;
}

export function TimelineShortcutsControl() {
  const { t } = useTranslation();
  const groups: Array<{ title: string; rows: ShortcutRow[] }> = [
    {
      title: t("timeline.shortcuts.group.playback"),
      rows: [
        { description: t("timeline.shortcuts.desc.playPause"), key: t("timeline.shortcuts.key.space") },
        { description: t("timeline.shortcuts.desc.playPause"), key: t("timeline.shortcuts.key.k") },
        { description: t("timeline.shortcuts.desc.frameBack"), key: t("timeline.shortcuts.key.left") },
        { description: t("timeline.shortcuts.desc.frameForward"), key: t("timeline.shortcuts.key.right") },
        { description: t("timeline.shortcuts.desc.secondBack"), key: t("timeline.shortcuts.key.j") },
        { description: t("timeline.shortcuts.desc.secondForward"), key: t("timeline.shortcuts.key.l") },
        { description: t("timeline.shortcuts.desc.start"), key: t("timeline.shortcuts.key.home") },
        { description: t("timeline.shortcuts.desc.end"), key: t("timeline.shortcuts.key.end") },
      ],
    },
    {
      title: t("timeline.shortcuts.group.edit"),
      rows: [
        { description: t("timeline.shortcuts.desc.split"), key: t("timeline.shortcuts.key.s") },
        { description: t("timeline.shortcuts.desc.cutLeft"), key: t("timeline.shortcuts.key.q") },
        { description: t("timeline.shortcuts.desc.cutRight"), key: t("timeline.shortcuts.key.w") },
        { description: t("timeline.shortcuts.desc.delete"), key: t("timeline.shortcuts.key.delete") },
        { description: t("timeline.shortcuts.desc.undo"), key: t("timeline.shortcuts.key.modZ", { mod: MOD_KEY }) },
        { description: t("timeline.shortcuts.desc.redo"), key: t("timeline.shortcuts.key.redo", { mod: MOD_KEY }) },
      ],
    },
    {
      title: t("timeline.shortcuts.group.selection"),
      rows: [
        { description: t("timeline.shortcuts.desc.selectAll"), key: t("timeline.shortcuts.key.modA", { mod: MOD_KEY }) },
        { description: t("timeline.shortcuts.desc.deselect"), key: t("timeline.shortcuts.key.escape") },
        { description: t("timeline.shortcuts.desc.modifierClick"), key: t("timeline.shortcuts.key.modClick", { mod: MOD_KEY }) },
        { description: t("timeline.shortcuts.desc.marquee"), key: t("timeline.shortcuts.key.drag") },
      ],
    },
    {
      title: t("timeline.shortcuts.group.general"),
      rows: [
        { description: t("timeline.shortcuts.desc.snap"), key: t("timeline.shortcuts.key.n") },
      ],
    },
  ];
  const label = t("timeline.shortcuts.open");

  return (
    <Popover>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={label}
            >
              <ShortcutIcon />
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom">{label}</TooltipContent>
      </Tooltip>
      <PopoverContent align="end" side="bottom" className="w-80">
        <div className="flex flex-col gap-3">
          <span className="text-sm font-medium">{t("timeline.shortcuts.title")}</span>
          <p className="text-xs text-muted-foreground">{t("timeline.editor.description")}</p>
          {groups.map((group) => (
            <section key={group.title} className="space-y-1">
              <p className="text-xs font-medium text-foreground">{group.title}</p>
              {group.rows.map((row, index) => (
                <div
                  key={`${group.title}-${row.description}-${index}`}
                  className="flex items-center justify-between gap-3 text-xs text-muted-foreground"
                >
                  <span className="min-w-0 truncate">{row.description}</span>
                  <span className="shrink-0 tabular-nums text-foreground">{row.key}</span>
                </div>
              ))}
            </section>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
