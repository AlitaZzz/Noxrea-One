/**
 * 节点定义驱动的展示出口（图标 / 展示顺序）——取代 NodeTypeDisplayMeta。
 * 图标库只允许在 components/ui 外部出口中直接使用；此文件只做 type → icon 映射。
 */
import {
  GroupIcon,
  PartitionOutlined,
  PictureOutlined,
  TextIcon,
  TimelineFilmIcon,
  VideoCameraOutlined,
  WaveIcon,
} from "@/components/ui/AppIcon";

import { getNodeDefinition, listNodeDefinitions } from "./node-registry";

const NODE_ICONS: Record<string, typeof TextIcon> = {
  text: TextIcon,
  image: PictureOutlined,
  video: VideoCameraOutlined,
  director: PartitionOutlined,
  group: GroupIcon,
  audio: WaveIcon,
  timeline: TimelineFilmIcon,
};

/** 节点类型在侧边栏中的显示顺序（由节点定义 displayOrder 派生） */
export const NODE_TYPE_ORDER: readonly string[] = listNodeDefinitions().map((definition) => definition.type);

/** 根据节点类型获取中性图标组件元素（继承 currentColor，由使用方控制颜色） */
export function getNodeTypeIcon(type: string) {
  const definition = getNodeDefinition(type);
  const Icon = (definition && NODE_ICONS[definition.iconKey]) || PictureOutlined;
  return <Icon style={{ fontSize: 18 }} />;
}
