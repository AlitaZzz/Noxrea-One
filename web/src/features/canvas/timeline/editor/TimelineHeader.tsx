/**
 * 时间线编辑器顶栏：返回/关闭、只读标题与导出。
 *
 * 撤销/重做与片段命令位于时间线工具栏（规则 10.8.3）；标题在编辑器内只读，
 * 重命名入口为节点卡片标题（规则 10.9.1）；画幅预设位于传输条右格（10.17.1）。
 * 导出期间顶栏锁定关闭，只保留取消导出（规则 6.11）。
 */
"use client";

import { useTranslation } from "react-i18next";

import { CloseOutlined } from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type {
  TimelineExportProbeResult,
  TimelineExportSettings,
  TimelineExportSupport,
} from "@/features/canvas/timeline/export/plan";

import { TIMELINE_HEADER_HEIGHT } from "./geometry";
import {
  TimelineExportControl,
  type TimelineExportSupportStatus,
} from "./TimelineExportControl";
import { TimelineShortcutsControl } from "./TimelineShortcutsControl";

export interface TimelineHeaderProps {
  title: string;
  onClose: () => void;
  exporting: boolean;
  exportProgress: number;
  canExport: boolean;
  /** 导出禁用原因；启用时为 null。用于按钮可访问名称与 Tooltip（规则 6.12 / 5.11） */
  exportDisabledReason: string | null;
  exportSupport: TimelineExportSupport;
  /** 能力探测状态（10.25 三态 + supported）：导出设置弹层按状态显示内容 */
  exportStatus: TimelineExportSupportStatus;
  /** 当前合成时长（秒），用于导出设置中的预计大小 */
  exportDuration: number;
  probeExportSettings: (settings: TimelineExportSettings) => Promise<TimelineExportProbeResult>;
  onExport: (settings: TimelineExportSettings) => void;
  onCancelExport: () => void;
}

export function TimelineHeader(props: TimelineHeaderProps) {
  const { t } = useTranslation();
  const rawTitle = props.title.trim();
  const title = rawTitle || t("timeline.editor.untitled");
  const titleClassName = "max-w-56 shrink-0 truncate text-sm font-medium text-foreground";

  return (
    <header
      // 移除标题输入后按 Dialog 的 data-autofocus 机制接收初始焦点，
      // 打开即可用 Space 播放；不覆写 onOpenAutoFocus（web/AGENTS.md 八.6）
      data-autofocus
      tabIndex={-1}
      className="flex shrink-0 items-center gap-3 bg-background px-3 outline-none"
      style={{ height: TIMELINE_HEADER_HEIGHT }}
    >
      {rawTitle ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <span className={titleClassName}>{title}</span>
          </TooltipTrigger>
          <TooltipContent side="bottom">{title}</TooltipContent>
        </Tooltip>
      ) : (
        // 空标题回退为默认文案，不提供悬停提示（规则 10.19）
        <span className={titleClassName}>{title}</span>
      )}

      <div className="ml-auto flex items-center gap-2">
        {!props.exporting && <TimelineShortcutsControl />}
        {/* 导出中隐藏但保持挂载：设置属于本次编辑器挂载（10.34.2.7）；导出期间隐藏且导出后保留（10.34.4.7） */}
        <div hidden={props.exporting}>
          <TimelineExportControl
            disabled={!props.canExport}
            disabledReason={props.exportDisabledReason}
            support={props.exportSupport}
            status={props.exportStatus}
            duration={props.exportDuration}
            probeSettings={props.probeExportSettings}
            onExport={props.onExport}
          />
        </div>
        {props.exporting && (
          <Button type="button" variant="outline" size="sm" onClick={props.onCancelExport}>
            {t("timeline.editor.cancelExport")} {Math.round(props.exportProgress)}%
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={props.onClose}
          disabled={props.exporting}
          aria-label={t("timeline.editor.close")}
        >
          <CloseOutlined />
        </Button>
      </div>
    </header>
  );
}
