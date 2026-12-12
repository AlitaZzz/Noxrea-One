"use client";

import { createContext, useContext } from "react";

/**
 * 时间线内部嵌套指针会话（音量线、关键帧标记等）向轨道层报告「当前有
 * 会话占用输入」。轨道层据此同步父编辑器的 Escape 门控：会话期间 Escape
 * 只取消该会话，不清除选区或关闭编辑器。
 *
 * 这只是同一 feature 内的交互编排，不是跨模块状态；默认 no-op 让独立
 * 渲染的片段组件无需强制注入。
 */
export type TimelineSessionReporter = (active: boolean) => void;

const TimelineSessionContext = createContext<TimelineSessionReporter>(() => undefined);

export const TimelineSessionProvider = TimelineSessionContext.Provider;

export function useTimelineSessionReporter(): TimelineSessionReporter {
  return useContext(TimelineSessionContext);
}
