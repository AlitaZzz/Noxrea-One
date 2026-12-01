/**
 * 素材候选：把当前画布中的视频/音频/图片节点投影为可加入时间线的条目。
 *
 * 只接受严格受管存储 key（外链、blob:、data:、/api/files/ 派生地址一律不出现），
 * 节点 naturalWidth/naturalHeight 仅用于展示，不作为时间线权威尺寸（规则 2.2/3.5）。
 */
import { storageKeyOf } from "@noxrea/shared/url";

import type { AnyNode } from "@/features/canvas/types";
import { NODE_TYPE } from "@/lib/constants";

export interface TimelineSourceCandidate {
  nodeId: string;
  kind: "video" | "audio" | "image";
  src: string;
  label: string;
}

function fallbackLabel(src: string): string {
  const name = src.split("/").pop() ?? src;
  return name.replace(/\.[^.]+$/, "") || name;
}

/** 按画布节点顺序收集；同一 key 只保留第一个，调用方再按素材箱去重 */
export function collectTimelineSourceCandidates(
  nodes: readonly AnyNode[],
): TimelineSourceCandidate[] {
  const seen = new Set<string>();
  const candidates: TimelineSourceCandidate[] = [];
  for (const node of nodes) {
    let kind: TimelineSourceCandidate["kind"] | null = null;
    if (node.type === NODE_TYPE.VIDEO) kind = "video";
    else if (node.type === NODE_TYPE.AUDIO) kind = "audio";
    else if (node.type === NODE_TYPE.IMAGE) kind = "image";
    if (!kind) continue;
    const data = node.data as { src?: string; label?: string };
    const src = storageKeyOf(data.src);
    if (!src || seen.has(src)) continue;
    seen.add(src);
    candidates.push({
      nodeId: node.id,
      kind,
      src,
      label: data.label?.trim() || fallbackLabel(src),
    });
  }
  return candidates;
}
