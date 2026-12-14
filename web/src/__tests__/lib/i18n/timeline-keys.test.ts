import { describe, expect, it } from "vitest";

import en from "@/lib/i18n/en-US.json";
import zh from "@/lib/i18n/zh-CN.json";

type Tree = { [key: string]: string | Tree };

/** 递归展开 i18n 子树为 `a.b.c` 路径，用于校验中英键集合一致且非空 */
function flatten(tree: Tree, prefix = ""): string[] {
  return Object.entries(tree).flatMap(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    return typeof value === "string" ? [path] : flatten(value, path);
  });
}

function valueAt(tree: Tree, path: string): string {
  let current: string | Tree = tree;
  for (const part of path.split(".")) {
    if (typeof current === "string") throw new Error(`unexpected leaf at ${path}`);
    current = current[part];
  }
  if (typeof current !== "string") throw new Error(`missing leaf at ${path}`);
  return current;
}

describe("timeline i18n", () => {
  it("keeps the same non-empty timeline keys in both locales", () => {
    const zhKeys = flatten(zh.timeline as Tree).sort();
    const enKeys = flatten(en.timeline as Tree).sort();

    expect(zhKeys).toEqual(enKeys);
    expect(zhKeys).toContain("export.probeFailed");
    expect(zhKeys).toContain("editor.exporting");
    expect(zhKeys).toContain("shortcuts.title");
    expect(zhKeys).toContain("inspector.multiSelected");
    expect(zhKeys).toContain("inspector.multiSelectHint");
    expect(zhKeys).toContain("tracks.detachAudio");
    expect(zhKeys).toContain("tracks.restoreSourceAudio");
    expect(zhKeys).toContain("tracks.sourceAudioDetachedBadge");
    expect(zhKeys).toContain("tracks.clipVolumeLine");
    expect(zhKeys).toContain("inspector.sourceAudio");
    expect(zhKeys).toContain("inspector.sourceAudioDetached");
    expect(zhKeys).toContain("inspector.sourceAudioUnavailable");
    expect(zhKeys).toContain("inspector.detachAudio");
    expect(zhKeys).toContain("inspector.restoreSourceAudio");
    expect(zhKeys).toContain("inspector.videoSourceAudio");
    expect(zhKeys).toContain("inspector.retime");
    expect(zhKeys).toContain("inspector.speed");
    expect(zhKeys).toContain("inspector.changePitch");
    expect(zhKeys).toContain("editError.invalid-rate");
    expect(zhKeys).toContain("editError.source-audio-conflict");
    expect(zhKeys).toContain("inspector.keyframe.toggle");
    expect(zhKeys).toContain("inspector.keyframe.outside");
    expect(zhKeys).toContain("tracks.keyframeMarker");
    expect(zhKeys).toContain("tracks.deleteKeyframes");
    expect(valueAt(zh.timeline as Tree, "export.probeFailed").trim()).not.toBe("");
    expect(valueAt(en.timeline as Tree, "export.probeFailed").trim()).not.toBe("");
    for (const key of zhKeys) {
      expect(valueAt(zh.timeline as Tree, key).trim()).not.toBe("");
      expect(valueAt(en.timeline as Tree, key).trim()).not.toBe("");
    }
  });
});
