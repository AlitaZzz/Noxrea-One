/**
 * 生成完成提醒的偏好设置（设备级 localStorage）。
 *
 * 与主题 / 界面语言不同，提醒方式属于本设备偏好：同一账号在办公室静音、
 * 在家开声音互不影响。默认全部开启，损坏的存储回退默认值。
 */
"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";

const STORAGE_KEY = "noxrea-notification-preferences";

export interface NotificationPreferencesState {
  /** 生成完成时弹出通知；标签页在后台时改为在标题显示完成数量。 */
  generationNotice: boolean;
  /** 生成完成时播放提示音；总开关关闭时不生效。 */
  generationSound: boolean;
  setGenerationNotice: (enabled: boolean) => void;
  setGenerationSound: (enabled: boolean) => void;
}

export const useNotificationPreferences = create<NotificationPreferencesState>()(
  persist(
    (set) => ({
      generationNotice: true,
      generationSound: true,
      setGenerationNotice: (generationNotice) => set({ generationNotice }),
      setGenerationSound: (generationSound) => set({ generationSound }),
    }),
    {
      name: STORAGE_KEY,
      partialize: (state) => ({ generationNotice: state.generationNotice, generationSound: state.generationSound }),
      merge: (persisted, current) => {
        const stored = (persisted ?? {}) as Partial<NotificationPreferencesState>;
        return {
          ...current,
          generationNotice: stored.generationNotice !== false,
          generationSound: stored.generationSound !== false,
        };
      },
    },
  ),
);
