"use client";

import { useTranslation } from "react-i18next";

import { CloseOutlined } from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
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

function ShortcutGroupView({ group }: { group: ShortcutGroup }) {
  return (
    <section>
      <div className="mb-1.5 text-xs font-medium text-muted-foreground">{group.title}</div>
      <div className="space-y-0.5">
        {group.items.map((item, j) => (
          <div key={`${group.key}-${j}`} className="flex items-center justify-between gap-4 py-1">
            <span className="min-w-0 truncate text-[13px] text-foreground">{item.desc}</span>
            {item.keys !== null && (
              <span className="shrink-0 whitespace-nowrap font-mono text-[11px] text-muted-foreground">{item.keys}</span>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

/**
 * 画布快捷键说明（单一内容源）：右上角快捷面板与 `?` 快捷键弹窗共用，
 * 两处只保留各自布局，避免列表内容各自维护导致分叉。
 */
export function CanvasShortcutsHelp({ layout, onClose }: { layout: "popover" | "dialog"; onClose?: () => void }) {
  const { t } = useTranslation();
  const groups = useShortcutGroups();

  if (layout === "popover") {
    return (
      <div className="flex h-full w-[240px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden">
        <div className="flex shrink-0 items-center justify-between gap-2 px-4 pb-2 pt-3.5">
          <span className="text-sm font-semibold text-foreground">{t("shortcuts.title")}</span>
          {onClose && (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={t("common.close")}
              onClick={onClose}
            >
              <CloseOutlined className="size-3.5" />
            </Button>
          )}
        </div>
        <div className="scrollbar-ui min-h-0 flex-1 space-y-5 overflow-y-auto px-4 pb-4">
          {groups.map((group) => <ShortcutGroupView key={group.key} group={group} />)}
        </div>
      </div>
    );
  }

  return (
    <div className="scrollbar-ui grid max-h-[70vh] grid-cols-1 gap-x-8 gap-y-5 overflow-y-auto pr-1 sm:grid-cols-2">
      {groups.map((group) => <ShortcutGroupView key={group.key} group={group} />)}
    </div>
  );
}
