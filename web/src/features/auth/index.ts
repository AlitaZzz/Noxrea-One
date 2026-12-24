/**
 * Auth feature 公开 API barrel。
 * 用户状态与命令归 `entities/user`；本模块提供登录弹窗、用户菜单与账户设置 UI。
 */

// ── 组件 ──
export { default as LoginModal } from "./components/LoginModal";
export { default as SettingsModal } from "./components/SettingsModal";
export { UserMenuPopover } from "./components/UserMenuPopover";
