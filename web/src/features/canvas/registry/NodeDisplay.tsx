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

/**
 * 根据节点类型获取中性图标组件元素（继承 currentColor，由使用方控制颜色）。
 * 所有图标统一以 SVG `width/height="1em"` 属性声明默认尺寸（不写内联 width/height），
 * 因此外层 CSS（如菜单 `[&_svg]:size-4`）可以一致地控制全部节点图标尺寸。
 */
export function getNodeTypeIcon(type: string) {
  const definition = getNodeDefinition(type);
  const Icon = (definition && NODE_ICONS[definition.iconKey]) || PictureOutlined;
  return <Icon style={{ fontSize: 18 }} />;
}
