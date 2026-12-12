/**
 * 媒体截取面板的轨道尺寸契约。
 *
 * 帧序列、视频片段与音频片段三个面板共用同一条宽度；轨道容器宽度必须是
 * `FRAME_TRACK_WIDTH + 24px`（左右各 12px 边距）。用 px 而非 rem，避免两侧
 * 坐标系随根字号漂移。单格显示宽度由 `useVideoPreviews` 按实际格数推导。
 */

/** 轨道内容区宽度（px，不含左右 12px 边距） */
export const FRAME_TRACK_WIDTH = 1000;

/** 轨道高（px）——与面板的 h-14 对齐，用于把单格等比缩放进轨道 */
export const FRAME_TRACK_HEIGHT = 56;
