/**
 * 全局常量集中定义。
 * 包含节点类型枚举、资产分类等运行时常量，视口与缩放默认值、
 * 历史栈上限、各类节点默认 / 最小尺寸、布局间距以及自定义事件名 EventNames。
 *
 * 注意：本文件承载所有「运行时常量 / 函数」，类型定义请放在 lib/types/*。
 */
// 这些纯类型下沉在 lib/types/*，避免 lib 层反向依赖 features（架构分层约束）
import type { AssetType } from "@/lib/types/assets";
import type { ViewportState } from "@/lib/types/canvas";
import type {
  TaskBinding,
  UploadState,
} from "@/lib/types/canvas";

// Viewport
export const DEFAULT_VIEWPORT: ViewportState = { x: 0, y: 0, zoom: 1 };
export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 5;

// Media seek margin
/** seek 精度容差（s）：末尾钳制（seekVideo / clipSeek / 抽帧）、循环入点判定
    共用同一值——循环判定容差必须 ≥ 末尾钳制余量，否则出点附近会来回折跳 */
export const SEEK_MARGIN_S = 0.05;

// History
export const HISTORY_MAX_SIZE = 50;

// 生成任务状态对账：服务端单次查询的 taskId 数量上限，客户端按此分批
export const TASK_STATUS_BATCH_SIZE = 100;

// Node sizing
/** 媒体节点默认宽度（px），同时是 16:9 内容区口径的基准长边 */
export const DEFAULT_NODE_WIDTH = 600;
/** 媒体节点默认内容区高度（px）：16:9（600 × 9/16 ≈ 338），不含标题栏。
 *  仅作媒体自然尺寸的兜底值（元数据加载失败时），不直接用作节点框高度 */
export const DEFAULT_NODE_CONTENT_HEIGHT = Math.round((DEFAULT_NODE_WIDTH * 9) / 16);
/** 视频节点自然尺寸兜底（元数据加载失败时）：16:9 口径，与上传管道共用 */
export const VIDEO_FALLBACK_WIDTH = 1280;
export const VIDEO_FALLBACK_HEIGHT = Math.round((VIDEO_FALLBACK_WIDTH * 9) / 16);
// 节点标题栏统一高度（px），所有节点共用，避免内联写死
export const NODE_TITLE_HEIGHT = 28;
/** 媒体节点默认整体高度（px）：内容区 + 标题栏，与 computeNodeSize 口径一致。
 *  创建空节点 / 清空回退 / 面板选比例 / 生成落地四处统一，避免节点尺寸跳变 */
export const DEFAULT_NODE_HEIGHT = DEFAULT_NODE_CONTENT_HEIGHT + NODE_TITLE_HEIGHT;

// 文本节点：无媒体内容区压缩问题，保持 16:9 内容区口径（不含标题栏补偿），不跟随媒体节点
export const TEXT_NODE_DEFAULT_WIDTH = DEFAULT_NODE_WIDTH;
export const TEXT_NODE_DEFAULT_HEIGHT = DEFAULT_NODE_CONTENT_HEIGHT;
export const TEXT_NODE_MIN_WIDTH = DEFAULT_NODE_WIDTH;
export const TEXT_NODE_MIN_HEIGHT = DEFAULT_NODE_CONTENT_HEIGHT;

export const DIRECTOR_NODE_DEFAULT_WIDTH = 350;
export const DIRECTOR_NODE_DEFAULT_HEIGHT = 400;

// Group node
export const GROUP_NODE_PADDING = 40;
/** 组 body 顶部内缩：标题带 + body 内边距。编组创建、refit 与组内布局共用。 */
export const GROUP_BODY_TOP_INSET = NODE_TITLE_HEIGHT + GROUP_NODE_PADDING;
export const GROUP_NODE_MIN_WIDTH = 200;
export const GROUP_NODE_MIN_HEIGHT = 120;

// 布局节点间距 & 磁吸边对边间距
export const LAYOUT_GAP = 60;

// 组内布局（宫格 / 水平 / 垂直 / 智能）
/** 组成员之间的净间距，同时是智能布局的列内行距（dagre nodesep）与尾列行距。
 *  不复用 LAYOUT_GAP：该常量同时被吸附与画布整理使用，改它会连带改变画布级行为 */
export const GROUP_LAYOUT_GAP = 60;
/** 智能布局的列间距（dagre ranksep）与尾列横向偏移 */
export const GROUP_LAYOUT_COLUMN_GAP = 120;

/**
 * 选区智能布局的计算上限（布局单元数）。超过后只禁用智能布局，
 * 宫格 / 水平 / 垂直不受影响（它们不使用 dagre）。
 *
 * 2026-11-14 实测（Node vitest，合成 200×120 单元，5 次中位数）：
 * 129 单元链 22ms / 菱形 31ms；180 单元菱形 46ms；200 单元菱形 51ms，
 * 开始越过 50ms 长任务边界。取 180 作为实测安全上限。
 * 与 TIDY_MAX_ANIMATED_NODES 语义不同：这是纯计算阈值，不是动画阈值。
 */
export const SELECTION_LAYOUT_SMART_MAX_UNITS = 180;

/** 吸附总开关默认值（store、项目恢复与拖动会话初值共用） */
export const DEFAULT_SNAP_ENABLED = true;
/** 网格吸附默认步长（store 初始值与拖动会话初值共用） */
export const DEFAULT_SNAP_GRID_SIZE = 20;

// 画布整理（tidy）
/** 单行目标宽度（px），超出即换行 */
export const TIDY_MAX_ROW_WIDTH = 1600;
/** 整理位移动画时长（ms） */
export const TIDY_ANIMATION_DURATION = 300;
/** 超过该节点数直接落位不播动画，避免每帧 setNodes 掉帧 */
export const TIDY_MAX_ANIMATED_NODES = 80;

// Audio node (fixed size, ~0.7x of image default, no resize)
export const AUDIO_NODE_WIDTH = 420;
export const AUDIO_NODE_HEIGHT = 237;

// Timeline node (fixed-size card, editor is a full-screen modal)
export const TIMELINE_NODE_WIDTH = 480;
export const TIMELINE_NODE_HEIGHT = 300;

// Image/video thumbnail display (short side max pixels)
/** 节点显示尺寸上限（长边约束，px） */
export const NODE_DISPLAY_MAX = 600;

// ── 节点类型枚举（自 lib/types/canvas.ts 迁移，types 目录应保持纯类型） ──
export const NODE_TYPE = {
  TEXT: "text-node",
  IMAGE: "image-node",
  VIDEO: "video-node",
  AUDIO: "audio-node",
  DIRECTOR: "director-node",
  GROUP: "group-node",
  TIMELINE: "timeline-node",
} as const;

// ── 资产分类（自 lib/types/assets.ts 迁移） ──
export const ASSET_CATEGORIES: { key: AssetType | "all"; labelKey: string }[] = [
  { key: "all", labelKey: "asset.cat.all" },
  { key: "character", labelKey: "asset.cat.character" },
  { key: "scene", labelKey: "asset.cat.scene" },
  { key: "object", labelKey: "asset.cat.object" },
  { key: "style", labelKey: "asset.cat.style" },
  { key: "audio", labelKey: "asset.cat.audio" },
  { key: "other", labelKey: "asset.cat.other" },
];

// ── 任务绑定 / 上传状态常量（自 lib/types/nodes.ts 迁移） ──

/** 是否处于生成/处理中——由 taskBinding.status 推导，不再有独立 generating 字段 */
export function isGenerating(binding: TaskBinding | undefined): boolean {
  return binding?.status === "pending" || binding?.status === "processing";
}

export const UPLOAD_KEY = "upload" as const;

/** 初始上传状态 */
export const EMPTY_UPLOAD_STATE: UploadState = { uploading: false, version: 0 };

// ── Node colors（原 node-colors.ts，合并至此） ──
// 节点类型对应的语义色，用于类型图标与 handle 着色（小地图不再按类型区分颜色）。
// 取值属于「分类色板」：与青柠主题同屏和谐（明度接近、饱和度克制），
// 但彼此色相拉开，保证一眼能区分类型。
// 文本节点直接复用品牌青柠，因为它是画布里最常出现的类型。
export const NODE_TYPE_COLOR: Record<string, string> = {
  [NODE_TYPE.TEXT]: "#c7f43d",
  [NODE_TYPE.IMAGE]: "#4ade80",
  [NODE_TYPE.VIDEO]: "#38bdf8",
  [NODE_TYPE.AUDIO]: "#ffb020",
  [NODE_TYPE.GROUP]: "#a78bfa",
  [NODE_TYPE.DIRECTOR]: "#a78bfa",
  [NODE_TYPE.TIMELINE]: "#f472b6",
};

// ── 连接轨道（Handle）与连线端点 ──
// 连接轨道悬浮于节点边缘外侧：宽 RAIL_WIDTH（组内成员按组边界夹窄，见
// canvas-derived 轨道投影）、高 min(节点高, 80px)（globals.css），
// 圆点（直径 RAIL_DOT）静止于贴节点边缘的偏移位（RAIL_REST_OFFSET），hover 时
// 在 ±RAIL_FOLLOW_LIMIT 屏幕像素内二维跟随鼠标——纯视觉反馈，连线锚点恒为
// 节点边缘垂直正中（参考 open-ai-canvas：按鼠标落点比例取 Y 会让多线沿边散开，
// 视觉上像节点长出很多“伪端口”）。见 controls/ConnectionSideRail.tsx 与 globals.css。
// React Flow 的连线端点落在轨道上而非节点边缘，需要按方位把端点向节点方向收回：
//   - 已建立连线：getHandlePosition(center=false) → 轨道外侧边缘 → 收回 轨道宽
//   - 拖拽预览线：getHandlePosition(center=true)  → 轨道中心      → 收回 半轨道宽
export const RAIL_WIDTH = 80;
export const RAIL_DOT = 20;
export const RAIL_FOLLOW_LIMIT = 30;
export const RAIL_REST_OFFSET = 25;
/** 轨道在节点层叠上下文内的固定 z 值：高于节点内一切覆盖层（最高为
 *  BusyOverlay 的 z-30），保证处理中/上传中/展开态下边缘连线始终可用；
 *  与节点间的层叠无关（那由 React Flow 的节点级 zIndex 决定）。 */
export const RAIL_Z_INDEX = 40;
/** 圆点静止位与节点边缘的净距（轨道中心离边缘 RAIL_WIDTH/2，圆点从中心向
 *  边缘偏 RAIL_REST_OFFSET，净距为二者之差）。轨道因组边界夹窄时，静止偏移
 *  随中心前移等量收缩以保持此净距不变（见 use-rail-dot-follow） */
export const RAIL_DOT_EDGE_GAP = RAIL_WIDTH / 2 - RAIL_REST_OFFSET;

/** 拖线吸附半径（React Flow connectionRadius）。判定取「指针到 Handle 中心」
 *  的距离，而轨道中心悬在节点边缘外半个轨道宽（40px）——半径只需以轨道中心
 *  为原点盖住可见圆点（直径 RAIL_DOT）加余量即可。此前取轨道外接圆半径
 *  （~57px）导致磁吸最远及边缘外 ~97px，组与成员轨道中心仅隔
 *  GROUP_NODE_PADDING=40，两个吸附圈几乎完全重叠、恒抢错目标。 */
export const RAIL_CONNECT_RADIUS = 30;

function insetBy(
  position: string | undefined,
  x: number,
  y: number,
  outerOffset: number,
  innerOffset = outerOffset
): { x: number; y: number } {
  switch (position) {
    case "left":
      return { x: x + outerOffset, y };
    case "top":
      return { x, y: y + outerOffset };
    case "right":
      return { x: x - innerOffset, y };
    case "bottom":
      return { x, y: y - innerOffset };
    default:
      return { x, y };
  }
}

/** 已建立连线（Edge）的端点：基准为轨道外侧边缘，收回 轨道宽 */
export const insetEdgeAnchor = (position: string | undefined, x: number, y: number) =>
  insetBy(position, x, y, RAIL_WIDTH);

/** 拖拽预览线的端点：基准为轨道中心，收回 半轨道宽 */
export const insetHandleCenter = (position: string | undefined, x: number, y: number) =>
  insetBy(position, x, y, RAIL_WIDTH / 2);

/** 未知节点类型的兜底色：直接用品牌青柠，避免再出现第二种强调色 */
export const DEFAULT_NODE_COLOR = "#c7f43d";

/**
 * 连线（管道）本体色：主题前景色，用 CSS 变量以跟随明暗主题。
 * 与即梦一致：连线继承文本主色（暗色近白、亮色近黑），以 16% 不透明度绘制。
 * 已建立连线（常态与强调态）与拖拽/待创建预览共用该色——本体只有一种外观，
 * 强调与「正在连线」只叠加 EDGE_FLOW_COLOR 流光，不改变本体。
 * 与流光色分离是刻意的——底线若与流光同色，
 * 流光的水滴形状会被淹没看不出来。
 * 连线不画箭头：方向由流光水滴的朝向表达（未选中时无流光，靠节点布局与句柄方位判断）。
 * 连线与预览的视觉常量统一定义在此；主题色不写入项目数据。
 */
export const EDGE_BASE_COLOR = "var(--foreground)";
/**
 * 连线（含拖拽/待创建预览）的屏幕不透明度，所有状态共用。
 * 与即梦常态连线一致（16%）：全不透明的连线在暗色画布上过重，
 * 会让连线变成视觉噪音；强调与预览保持该不透明度，只叠加流光。
 */
export const EDGE_BASE_OPACITY = 0.16;
/**
 * 连线本体在屏幕上的目标宽度（CSS 像素）。
 * 连线 SVG 位于被 viewport CSS transform 缩放的容器内，`non-scaling-stroke`
 * 不会抵消 HTML 祖先的缩放（Chrome 实测）；画布按 1/zoom 把该值换算成世界
 * 坐标写入 CSS 变量，所有连线本体统一读取，缩放时保持 1 屏幕像素。
 */
export const EDGE_BASE_STROKE_WIDTH = 1;
export const EDGE_BASE_STROKE_WIDTH_VAR_NAME = "--canvas-edge-base-stroke-width";
export const EDGE_BASE_STROKE_WIDTH_VAR = `var(${EDGE_BASE_STROKE_WIDTH_VAR_NAME}, ${EDGE_BASE_STROKE_WIDTH}px)`;
/**
 * 连线本体（已建立连线、拖拽预览、待创建预览）共用的 SVG 样式。
 * 三个调用点统一读取，避免同一组属性在多处独立维护。
 */
export const EDGE_BASE_STYLE = {
  stroke: EDGE_BASE_COLOR,
  strokeWidth: EDGE_BASE_STROKE_WIDTH_VAR,
  opacity: EDGE_BASE_OPACITY,
} as const;
/** 节点之间连线上的动态流光色，固定使用品牌青柠以保持画布语义一致。 */
export const EDGE_FLOW_COLOR = "#c7f43d";

// ── 节点连接规则 ──
// 连接规则区分「输入」与「输出」两个方向：
//   • 输出规则：从某节点右侧 source Handle 拖出时，可创建的目标节点类型。
//   • 输入规则：从某节点左侧 target Handle 拉入时，可接受的来源节点类型。
// 规则（依据产品定义）：
//   文本节点 输入 → 文本、音频、图片、视频    输出 → 文本、音频、图片、视频
//   图片节点 输入 → 文本、图片               输出 → 文本、图片、视频
//   视频节点 输入 → 文本、图片、音频、视频    输出 → 文本、视频
//   音频节点 输入 → 文本、音频               输出 → 文本、音频、视频
export const VALID_CONNECTION_OUTPUTS: Record<string, readonly string[]> = {
  [NODE_TYPE.TEXT]:  [NODE_TYPE.TEXT, NODE_TYPE.AUDIO, NODE_TYPE.IMAGE, NODE_TYPE.VIDEO],
  [NODE_TYPE.IMAGE]: [NODE_TYPE.TEXT, NODE_TYPE.IMAGE, NODE_TYPE.VIDEO],
  [NODE_TYPE.VIDEO]: [NODE_TYPE.TEXT, NODE_TYPE.VIDEO],
  [NODE_TYPE.AUDIO]: [NODE_TYPE.TEXT, NODE_TYPE.AUDIO, NODE_TYPE.VIDEO],
};

export const VALID_CONNECTION_INPUTS: Record<string, readonly string[]> = {
  [NODE_TYPE.TEXT]:  [NODE_TYPE.TEXT, NODE_TYPE.AUDIO, NODE_TYPE.IMAGE, NODE_TYPE.VIDEO],
  [NODE_TYPE.IMAGE]: [NODE_TYPE.TEXT, NODE_TYPE.IMAGE],
  [NODE_TYPE.VIDEO]: [NODE_TYPE.TEXT, NODE_TYPE.IMAGE, NODE_TYPE.AUDIO, NODE_TYPE.VIDEO],
  [NODE_TYPE.AUDIO]: [NODE_TYPE.TEXT, NODE_TYPE.AUDIO],
};

/**
 * 判断从 sourceType 到 targetType 的连接是否合法。
 * @param sourceType 连接起点（source Handle 所在）节点类型
 * @param targetType 连接终点（target Handle 所在）节点类型
 */
export function canConnect(sourceType: string | undefined, targetType: string | undefined): boolean {
  if (!sourceType || !targetType) return false;
  return VALID_CONNECTION_OUTPUTS[sourceType]?.includes(targetType) ?? false;
}

/** 判断从某节点输入框（target）可以接受的目标节点类型是否合法 */
export function canConnectToInput(inputType: string | undefined, sourceType: string | undefined): boolean {
  if (!inputType || !sourceType) return false;
  return VALID_CONNECTION_INPUTS[inputType]?.includes(sourceType) ?? false;
}

export function getNodeColor(type: string | undefined): string {
  if (!type) return DEFAULT_NODE_COLOR;
  return NODE_TYPE_COLOR[type] ?? DEFAULT_NODE_COLOR;
}

// ── 分组节点配色 ──
// 分组节点的可选配色，用于视觉归类。每个色项提供色板描边色与表面叠色；
// 组表面 = 不透明组底色 --canvas-group-bg + 16% 叠色（对齐即梦
// canvas-node-background-default / canvas-group-color-fill，见
// getGroupSurfaceBackground）。data.color 仅存储 key，便于后续统一调整色板。
export interface GroupColorPreset {
  /** 色板描边 / 勾选色 */
  border: string;
  /** 组表面叠色（原始色相）；default 无叠色 */
  tint?: string;
}

export const GROUP_COLOR_KEYS = [
  "default", "brown", "blue", "green", "yellow", "orange", "red", "purple", "pink", "cyan",
] as const;

export type GroupColorKey = (typeof GROUP_COLOR_KEYS)[number];

export const GROUP_COLORS: Record<GroupColorKey, GroupColorPreset> = {
  default: { border: "rgba(255,255,255,0.10)" },
  brown:   { border: "rgba(150,100,60,0.55)",  tint: "#96643c" },
  blue:    { border: "rgba(22,119,255,0.55)",  tint: "#1677ff" },
  green:   { border: "rgba(52,199,89,0.55)",   tint: "#34c759" },
  yellow:  { border: "rgba(250,219,20,0.55)",  tint: "#fadb14" },
  orange:  { border: "rgba(255,149,0,0.55)",   tint: "#ff9500" },
  red:     { border: "rgba(255,59,48,0.55)",   tint: "#ff3b30" },
  purple:  { border: "rgba(114,46,209,0.55)",  tint: "#722ed1" },
  pink:    { border: "rgba(235,47,150,0.55)",  tint: "#eb2f96" },
  cyan:    { border: "rgba(48,213,200,0.55)",  tint: "#30d5c8" },
};

export const DEFAULT_GROUP_COLOR_KEY: GroupColorKey = "default";

export function getGroupColor(key?: string): GroupColorPreset {
  return GROUP_COLORS[(key as GroupColorKey)] ?? GROUP_COLORS[DEFAULT_GROUP_COLOR_KEY];
}

/** 组表面叠色比例：对齐即梦 --opacity-canvas-group-color-fill（16%）。 */
const GROUP_SURFACE_TINT_PERCENT = 16;

/**
 * 组节点表面背景：不透明组底色 + 可选的 16% 配色叠层。
 *
 * 对齐即梦 canvas-node-background-default / canvas-group-color-fill：
 * 组表面必须不透明，画布点阵与下层内容不能透出；彩色组也以不透明底色打底，
 * 只在表面叠加色相。明暗色值由 globals.css 的 --canvas-group-bg 提供。
 */
export function getGroupSurfaceBackground(key?: string): string {
  const preset = getGroupColor(key);
  return preset.tint
    ? `color-mix(in srgb, ${preset.tint} ${GROUP_SURFACE_TINT_PERCENT}%, var(--canvas-group-bg))`
    : "var(--canvas-group-bg)";
}

// ── 画布自定义事件名（原 event-names.ts，合并至此） ──
// 仅承载「跨组件命令」类事件（节点操作 / 成组取消成组）；节点数据写入已
// 拆除事件总线，由节点组件直调 store.updateNodeVisual 单写通道。
export const EventNames = {
  /** 节点操作（来自 NodeToolbar，由节点组件处理） */
  CANVAS_NODE_ACTION: "canvas:node-action",
  /** 编组 */
  CANVAS_GROUP_NODES: "canvas:group-nodes",
  /** 取消编组 */
  CANVAS_UNGROUP_NODES: "canvas:ungroup-nodes",
} as const;

export type EventName = (typeof EventNames)[keyof typeof EventNames];
