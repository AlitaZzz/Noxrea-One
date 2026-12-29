import type { NodeProps, NodeTypes } from "@xyflow/react";
import type { ComponentType } from "react";

import AudioNode from "@/features/canvas/nodes/AudioNode";
import DirectorNode from "@/features/canvas/nodes/DirectorNode";
import GroupNode from "@/features/canvas/nodes/GroupNode";
import ImageNode from "@/features/canvas/nodes/ImageNode";
import TextNode from "@/features/canvas/nodes/TextNode";
import TimelineNode from "@/features/canvas/nodes/TimelineNode";
import VideoNode from "@/features/canvas/nodes/VideoNode";
import NodeLodFallback from "@/features/canvas/rendering/NodeLodFallback";
import { useNodeRenderLevel } from "@/features/canvas/rendering/render-store";
import { memoCanvasNode } from "@/features/canvas/shared/memo-canvas-node";
import type { AnyNode } from "@/features/canvas/types";
import { NODE_TYPE } from "@/lib/constants";

/**
 * React Flow 节点类型注册表（稳定引用）。
 * 每个节点组件经渐进内容门控：wrapper 恒挂载；full 渲染原节点组件，
 * preview / shell 渲染轻量内容（不触达重型内容与节点专属 hooks）。
 * 媒体 preview 使用 CanvasImage 的静态低档图 / 海报，绝不挂 video / audio 元素；
 * CanvasImage 的已就绪 URL 缓存保证 full ↔ preview 切换不闪骨架。
 */
function withProgressiveContent<NodeType extends AnyNode>(
  Component: ComponentType<NodeProps<NodeType>>,
  nodeType: string,
): ComponentType<NodeProps> {
  function GatedCanvasNode(props: NodeProps) {
    const level = useNodeRenderLevel(props.id);
    if (level === "full") {
      return <Component {...(props as NodeProps<NodeType>)} />;
    }
    return (
      <NodeLodFallback
        nodeId={props.id}
        type={nodeType}
        data={props.data}
        level={level}
      />
    );
  }
  return memoCanvasNode(GatedCanvasNode as ComponentType<NodeProps>) as ComponentType<NodeProps>;
}

export const CANVAS_NODE_TYPES = {
  [NODE_TYPE.TEXT]: withProgressiveContent(TextNode, NODE_TYPE.TEXT),
  [NODE_TYPE.IMAGE]: withProgressiveContent(ImageNode, NODE_TYPE.IMAGE),
  [NODE_TYPE.VIDEO]: withProgressiveContent(VideoNode, NODE_TYPE.VIDEO),
  [NODE_TYPE.AUDIO]: withProgressiveContent(AudioNode, NODE_TYPE.AUDIO),
  [NODE_TYPE.GROUP]: withProgressiveContent(GroupNode, NODE_TYPE.GROUP),
  [NODE_TYPE.DIRECTOR]: withProgressiveContent(DirectorNode, NODE_TYPE.DIRECTOR),
  [NODE_TYPE.TIMELINE]: withProgressiveContent(TimelineNode, NODE_TYPE.TIMELINE),
} satisfies NodeTypes;
