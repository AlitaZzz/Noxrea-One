/**
 * 全局生成完成提醒（挂在 (app) 布局，跨画布 / 项目页 / 灵感页存活）。
 *
 * - 订阅 generation-completion-tracker 的成功事件，600ms 内合并同批，只提示一声、一条通知；
 * - 页面可见：弹出通知（缩略图 / 画布名 / 提示词摘要，单条复用既有成功标题）；
 * - 标签页后台：播放提示音并在标题上累加「(N) 生成完成 ·」，回到标签页恢复标题并补一条汇总通知；
 * - 离开画布后：定时对长时间未被观察的运行中任务调用 batch-status 低频查询终态；
 * - 偏好开关（设备级）在每次 flush 时读取：总开关关闭时不提醒，提示音单独可关。
 */
"use client";

import { useEffect, useRef } from "react";

import { ResolvedImage } from "@/components/media/ResolvedMedia";
import { useAppFeedback } from "@/components/ui/use-app-feedback";
import { useProjects } from "@/entities/project";
import { generationApi, type TaskStatusEvent } from "@/features/canvas/api/generation-api";
import {
  type GenerationNoticeTask,
  observeTerminalGenerationTask,
  staleActiveGenerationTaskIds,
  subscribeGenerationTaskSuccess,
  touchActiveGenerationTasks,
} from "@/features/canvas/notifications/generation-completion-tracker";
import i18n from "@/lib/i18n/config";
import { useNotificationPreferences } from "@/lib/notification-preferences";
import { installNotificationAudioUnlock, playNotificationSound } from "@/lib/notification-sound";
import { remindHiddenTab } from "@/lib/tab-attention";

/** 同一批（多图、多节点同时完成）在这个窗口内合并成一条通知、一声提示音。 */
const FLUSH_DELAY_MS = 600;
/** 画布监控停止刷新后，全局提醒继续低频查询仍运行中的任务。 */
const WATCH_INTERVAL_MS = 10_000;
const WATCH_STALE_MS = 12_000;
const WATCH_MAX_AGE_MS = 3 * 60 * 60 * 1000;
const WATCH_LIMIT = 8;

const SINGLE_SUCCESS_KEYS = {
  image: "generation.imageSuccess",
  video: "generation.videoSuccess",
  text: "generation.textSuccess",
} as const;

function promptExcerpt(prompt: string, maxLength = 48): string {
  const text = prompt.replace(/\s+/g, " ").trim();
  return text.length > maxLength ? `${text.slice(0, maxLength)}…` : text;
}

function GenerationNoticeBody({
  thumbnailKey,
  canvasTitle,
  prompt,
}: {
  thumbnailKey: string | null;
  canvasTitle: string;
  prompt: string;
}) {
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      {thumbnailKey ? (
        <ResolvedImage
          value={thumbnailKey}
          width={96}
          alt=""
          className="h-11 w-11 shrink-0 rounded-md object-cover"
          fallback={null}
        />
      ) : null}
      <span className="grid min-w-0 gap-0.5">
        {canvasTitle ? <strong className="truncate font-medium text-foreground">{canvasTitle}</strong> : null}
        {prompt ? <span className="truncate">{prompt}</span> : null}
      </span>
    </span>
  );
}

export default function GenerationSuccessNotifier() {
  const { notification } = useAppFeedback();
  const projects = useProjects();
  const notificationRef = useRef(notification);
  const projectsRef = useRef(projects);
  useEffect(() => {
    notificationRef.current = notification;
  }, [notification]);
  useEffect(() => {
    projectsRef.current = projects;
  }, [projects]);

  useEffect(() => {
    installNotificationAudioUnlock();

    let buffer: GenerationNoticeTask[] = [];
    let awayTasks: GenerationNoticeTask[] = [];
    let flushTimer: ReturnType<typeof setTimeout> | undefined;
    let disposed = false;

    const show = (tasks: GenerationNoticeTask[], away: boolean) => {
      const first = tasks[0];
      if (!first) return;
      const projectIds = new Set(tasks.map((task) => task.projectId ?? ""));
      const singleProjectId = projectIds.size === 1 ? (first.projectId ?? "") : "";
      const project = singleProjectId ? projectsRef.current.find((item) => item.id === singleProjectId) : undefined;
      const canvasTitle = project ? project.name.trim() || i18n.t("project.untitled") : "";
      const title = tasks.length > 1
        ? i18n.t(away ? "notifications.awayDone" : "notifications.batchDone", { count: tasks.length })
        : i18n.t(SINGLE_SUCCESS_KEYS[first.kind]);
      const excerpt = tasks.length === 1 ? promptExcerpt(first.prompt) : "";
      const hasBody = Boolean(first.thumbnailKey || canvasTitle || excerpt);
      notificationRef.current.success({
        key: `generation-success:${first.taskId}`,
        title,
        description: hasBody
          ? <GenerationNoticeBody thumbnailKey={first.thumbnailKey} canvasTitle={canvasTitle} prompt={excerpt} />
          : undefined,
        placement: "bottomRight",
        duration: 6,
      });
    };

    const flush = () => {
      flushTimer = undefined;
      const tasks = buffer;
      buffer = [];
      const preferences = useNotificationPreferences.getState();
      if (!tasks.length || !preferences.generationNotice) return;
      if (preferences.generationSound) playNotificationSound();
      if (remindHiddenTab(tasks.length, i18n.t("notifications.tabTitle"))) {
        awayTasks.push(...tasks);
        return;
      }
      show(tasks, false);
    };

    const unsubscribe = subscribeGenerationTaskSuccess((task) => {
      buffer.push(task);
      flushTimer ??= setTimeout(flush, FLUSH_DELAY_MS);
    });

    // 后台期间的完成只出声 + 标题计数；回到页面时补一条汇总通知，用户才看得到内容。
    const showAwayTasks = () => {
      if (document.visibilityState !== "visible" || !awayTasks.length) return;
      const tasks = awayTasks;
      awayTasks = [];
      if (useNotificationPreferences.getState().generationNotice) show(tasks, true);
    };
    document.addEventListener("visibilitychange", showAwayTasks);

    const watch = window.setInterval(() => {
      const ids = staleActiveGenerationTaskIds(WATCH_STALE_MS, WATCH_MAX_AGE_MS, WATCH_LIMIT);
      if (!ids.length) return;
      void generationApi
        .fetchTasksStatus(ids)
        .then((events: TaskStatusEvent[]) => {
          if (disposed) return;
          for (const evt of events ?? []) observeTerminalGenerationTask(evt);
          touchActiveGenerationTasks(ids);
        })
        .catch(() => {
          // 网络不可达：保留运行中记录，下一周期再查
        });
    }, WATCH_INTERVAL_MS);

    return () => {
      disposed = true;
      unsubscribe();
      if (flushTimer) clearTimeout(flushTimer);
      window.clearInterval(watch);
      document.removeEventListener("visibilitychange", showAwayTasks);
    };
  }, []);

  return null;
}
