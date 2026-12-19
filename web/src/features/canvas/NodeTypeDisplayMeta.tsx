/**
 * 节点类型的展示元数据（display meta）。
 * 集中定义各节点类型的 i18n 文案 key、面板排序、语义色与图标工厂函数。
 *
 * 语义色统一引用 lib/constants 的 NODE_TYPE_COLOR（小地图与节点 handle 同源），
 * 避免历史上 TYPE_COLORS 与 NODE_TYPE_COLOR 并存的双数据源问题。
 */
import { PartitionOutlined, PictureOutlined, VideoCameraOutlined } from "@/components/ui/AppIcon";
import { GroupIcon } from "@/components/ui/AppIcon";
import { TextIcon } from "@/components/ui/AppIcon";
import { TimelineFilmIcon } from "@/components/ui/AppIcon";
import { WaveIcon } from "@/components/ui/AppIcon";
import { NODE_TYPE, NODE_TYPE_COLOR } from "@/lib/constants";

/** 节点类型 -> i18n key 映射 */
export const NODE_TYPE_I18N: Record<string, string> = {
  [NODE_TYPE.DIRECTOR]: "node.director",
  [NODE_TYPE.IMAGE]: "node.image",
  [NODE_TYPE.VIDEO]: "node.video",
  [NODE_TYPE.TEXT]: "node.text",
  [NODE_TYPE.GROUP]: "node.group",
  [NODE_TYPE.AUDIO]: "node.audio",
  [NODE_TYPE.TIMELINE]: "node.timeline",
};

/**
 * 语义 kind -> i18n key 映射：NODE_TYPE 常量为 `${kind}-node` 形态，
 * Agent 工具参数等位置以 kind 表达节点类型，与画布元素面板共用同一套 node.* 文案。
 */
export const NODE_KIND_I18N: Record<string, string> = Object.fromEntries(
  Object.entries(NODE_TYPE_I18N).map(([type, key]) => [type.replace(/-node$/, ""), key]),
);

/** 节点类型在侧边栏中的显示顺序 */
export const NODE_TYPE_ORDER = [
  NODE_TYPE.DIRECTOR,
  NODE_TYPE.IMAGE,
  NODE_TYPE.VIDEO,
  NODE_TYPE.TEXT,
  NODE_TYPE.AUDIO,
  NODE_TYPE.TIMELINE,
  NODE_TYPE.GROUP,
];

/** 根据节点类型获取语义色（取自单一数据源 NODE_TYPE_COLOR） */
export function getNodeTypeColor(type: string): string {
  return NODE_TYPE_COLOR[type] || "var(--muted-foreground)";
}

/** 根据节点类型获取图标组件 */
export function getNodeTypeIcon(type: string) {
  const color = getNodeTypeColor(type);
  const s = { fontSize: 18, color };
  switch (type) {
    case NODE_TYPE.TEXT:     return <TextIcon style={s} />;
    case NODE_TYPE.IMAGE:    return <PictureOutlined style={s} />;
    case NODE_TYPE.VIDEO:    return <VideoCameraOutlined style={s} />;
    case NODE_TYPE.DIRECTOR: return <PartitionOutlined style={s} />;
    case NODE_TYPE.GROUP:    return <GroupIcon style={s} />;
    case NODE_TYPE.AUDIO:    return <WaveIcon style={s} />;
    case NODE_TYPE.TIMELINE: return <TimelineFilmIcon style={s} />;
    default:                 return <PictureOutlined style={s} />;
  }
}
