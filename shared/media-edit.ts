/**
 * 媒体编辑前后端共享约束。
 * 服务端路由校验与前端面板/截取逻辑共用同一份边界，避免两端各自维护常量。
 */

/** 音频变速倍率范围（保留音调） */
export const AUDIO_SPEED_MIN = 0.1;
export const AUDIO_SPEED_MAX = 4;

/** 片段时间区间下限（秒）：短于此视为误操作 */
export const CLIP_MIN_DURATION_S = 0.5;

/**
 * 服务端同步截取请求的区间上限（秒）。
 * 这是服务端同步请求的封顶兜底；前端时间线轨道允许截取整条源素材，不施加该上限。
 */
export const CLIP_SERVER_MAX_DURATION_S = 600;
