/**
 * 用户菜单的跨模块契约类型。
 * 菜单 UI 归 `features/auth`；画布、项目页与管理后台通过 app 注入的 slot 消费，
 * 只依赖这里的结构性 props，不导入 auth feature。
 */
import type { ReactElement, ReactNode } from "react";

export interface UserMenuSubItem {
  key: string;
  label: ReactNode;
  icon?: ReactNode;
  extra?: ReactNode;
}

export type UserMenuItem =
  | { type: "divider"; key?: string }
  | {
      type?: never;
      key: string;
      icon?: ReactNode;
      label?: ReactNode;
      extra?: ReactNode;
      children?: UserMenuSubItem[];
      selectedChildKey?: string;
    };

export type UserMenuSide = "top" | "right" | "bottom";
export type UserMenuAlign = "start" | "end";

export interface UserMenuProps {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  trigger: ReactElement;
  /** 弹出方向：画布工具栏用 bottom，项目页头像用 bottom，后台侧栏用 right / top */
  side: UserMenuSide;
  /** 弹出对齐：画布左上角用 start，项目页右上角与后台侧栏用 end（移动端用 start） */
  align: UserMenuAlign;
  /** 浮层附加样式（如与触发器同宽） */
  contentClassName?: string;
  items: UserMenuItem[];
  onItemClick: (key: string) => void;
  onLogout: () => void;
  /** 是否在管理员会话中追加「管理后台」入口；管理后台壳内显式关闭 */
  showAdminEntry: boolean;
}

/** 账号设置弹窗 slot（由 app 注入 features/auth 的实现）。 */
export interface AccountSettingsProps {
  open: boolean;
  onClose: () => void;
}
