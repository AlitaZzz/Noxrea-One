import { describe, expect, it } from "vitest";

import { collectTimelineSourceCandidates } from "@/features/canvas/timeline/editor/source-candidates";
import type { AnyNode } from "@/features/canvas/types";
import { NODE_TYPE } from "@/lib/constants";

const keyOf = (index: number, ext = "") =>
  `01900000-0000-7000-8000-000000000001/aa/${index.toString(16).padStart(64, "0")}${ext}`;

function node(id: string, type: string, data: Record<string, unknown>): AnyNode {
  return {
    id,
    type,
    position: { x: 0, y: 0 },
    data,
  } as unknown as AnyNode;
}

describe("collectTimelineSourceCandidates", () => {
  it("只收集严格存储 key 的视频/音频/图片节点", () => {
    const nodes = [
      node("v1", NODE_TYPE.VIDEO, { src: keyOf(1, ".mp4"), label: "视频" }),
      node("a1", NODE_TYPE.AUDIO, { src: keyOf(2, ".mp3") }),
      node("i1", NODE_TYPE.IMAGE, { src: keyOf(3, ".png"), label: " 图片 " }),
      node("ext", NODE_TYPE.IMAGE, { src: "https://example.com/a.png" }),
      node("api", NODE_TYPE.VIDEO, { src: "/api/files/01900000-0000-7000-8000-000000000001/aa/deadbeef" }),
      node("none", NODE_TYPE.VIDEO, {}),
      node("text", NODE_TYPE.TEXT, { src: keyOf(9) }),
      node("timeline", NODE_TYPE.TIMELINE, { src: keyOf(10) }),
    ];
    expect(collectTimelineSourceCandidates(nodes)).toEqual([
      { nodeId: "v1", kind: "video", src: keyOf(1, ".mp4"), label: "视频" },
      // 无 label 时取 key 文件名并去掉扩展名
      {
        nodeId: "a1",
        kind: "audio",
        src: keyOf(2, ".mp3"),
        label: keyOf(2).split("/").pop(),
      },
      { nodeId: "i1", kind: "image", src: keyOf(3, ".png"), label: "图片" },
    ]);
  });

  it("同一存储 key 只保留首个节点", () => {
    const src = keyOf(1, ".mp4");
    const nodes = [
      node("v1", NODE_TYPE.VIDEO, { src }),
      node("v2", NODE_TYPE.VIDEO, { src }),
      node("i1", NODE_TYPE.IMAGE, { src }),
    ];
    expect(collectTimelineSourceCandidates(nodes)).toHaveLength(1);
    expect(collectTimelineSourceCandidates(nodes)[0].nodeId).toBe("v1");
  });
});
