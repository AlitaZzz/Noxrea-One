"use client";

import { useTranslation } from "react-i18next";

import { modKey } from "@/lib/platform";

interface ShortcutItem {
  /** null 表示无可按快捷键的提示行（如拖放上传） */
  keys: string | null;
  desc: string;
}

interface ShortcutGroup {
  key: string;
  title: string;
  items: ShortcutItem[];
}

function useShortcutGroups(): ShortcutGroup[] {
  const { t } = useTranslation();
  return [
    {
      key: "zoom",
      title: t("shortcuts.zoom"),
      items: [
        { keys: modKey("="), desc: t("shortcuts.desc.zoomin") },
        { keys: modKey("-"), desc: t("shortcuts.desc.zoomout") },
        { keys: modKey("0"), desc: t("shortcuts.desc.reset") },
        { keys: t("shortcuts.key.scroll"), desc: t("shortcuts.desc.scroll") },
      ],
    },
    {
      key: "pan",
      title: t("shortcuts.pan"),
      items: [
        { keys: t("shortcuts.key.spaceDrag"), desc: t("shortcuts.desc.pan") },
        { keys: t("shortcuts.key.middleDrag"), desc: t("shortcuts.desc.pan") },
      ],
    },
    {
      key: "edit",
      title: t("shortcuts.edit"),
      items: [
        { keys: t("shortcuts.key.drag"), desc: t("shortcuts.desc.selectRegion") },
        { keys: modKey("A"), desc: t("shortcuts.desc.selectall") },
        { keys: t("shortcuts.key.shiftClick"), desc: t("shortcuts.desc.multiselect") },
        { keys: modKey("C"), desc: t("shortcuts.desc.copy") },
        { keys: modKey("V"), desc: t("shortcuts.desc.paste") },
        { keys: modKey("Z"), desc: t("shortcuts.desc.undo") },
        { keys: modKey("Shift+Z"), desc: t("shortcuts.desc.redo") },
        { keys: "Delete", desc: t("shortcuts.desc.delete") },
        { keys: "Escape", desc: t("shortcuts.desc.esc") },
      ],
    },
    {
      key: "group",
      title: t("shortcuts.group"),
      items: [
        { keys: modKey("G"), desc: t("shortcuts.desc.group") },
        { keys: modKey("Shift+G"), desc: t("shortcuts.desc.ungroup") },
      ],
    },
    {
      key: "other",
      title: t("shortcuts.other"),
      items: [
        { keys: modKey("M"), desc: t("shortcuts.desc.minimap") },
        { keys: "?", desc: t("shortcuts.desc.help") },
        { keys: null, desc: t("drop.upload") },
      ],
    },
  ];
}

/**
 * 画布快捷键说明（单一内容源）：工具栏 Popover 速查与页面快捷键弹窗共用，
 * 两处只保留各自布局，避免列表内容各自维护导致分叉。
 */
export function CanvasShortcutsHelp({ layout }: { layout: "popover" | "dialog" }) {
  const groups = useShortcutGroups();

  if (layout === "popover") {
    return (
      <div className="flex select-none gap-10 text-muted-foreground">
        {groups.map((group, i) => (
          <div key={group.key} className={`w-[200px] shrink-0 ${i < groups.length - 1 ? "border-r pr-10" : ""}`}>
            <div className="mb-3 text-sm font-medium">{group.title}</div>
            {group.items.map((item, j) => (
              <div key={`${group.key}-${j}`} className="flex items-center justify-between gap-3 py-2">
                {item.keys !== null && (
                  <kbd className="whitespace-nowrap rounded bg-secondary px-2.5 py-1 font-mono text-sm text-secondary-foreground">{item.keys}</kbd>
                )}
                <span className="text-right text-sm">{item.desc}</span>
              </div>
            ))}
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-3 text-foreground">
      {groups.map((group) => (
        <div key={group.key}>
          <div className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">{group.title}</div>
          <div className="grid grid-cols-2 gap-1.5 text-sm">
            {group.items.map((item, j) => (
              <div key={`${group.key}-${j}`}>
                {item.keys !== null && (
                  <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground">{item.keys}</kbd>
                )}{" "}
                {item.desc}
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
