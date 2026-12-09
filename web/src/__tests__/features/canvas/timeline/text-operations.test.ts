import { describe, expect, it } from "vitest";

import {
  createEmptyTimelineData,
  createTimelineTextStyle,
  parseTimelineData,
  TIMELINE_TEXT_BOX_WIDTH_MAX,
  type TimelineNodeData,
  type TimelineTextClip,
} from "@/features/canvas/timeline/model";
import {
  addTextClip,
  addTimelineTrack,
  moveClip,
  moveClipToTrack,
  moveOverlayTrack,
  removeTextTrack,
  setTextBoxWidth,
  setTextClipContent,
  setTextClipStyle,
  setTextRangeStyle,
  setTrackHidden,
  setVisualClipProperties,
  splitClip,
  type TimelineEditResult,
  trimClip,
} from "@/features/canvas/timeline/operations";
import { cachedTimelineTextLayout } from "@/features/canvas/timeline/text/text-layout";

function expectOk<T>(result: TimelineEditResult<T>): Extract<TimelineEditResult<T>, { ok: true }> {
  if (!result.ok) throw new Error(`edit failed: ${result.reason}`);
  return result;
}

function expectFail(result: TimelineEditResult<unknown>, reason: string): void {
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.reason).toBe(reason);
}

function textTrackOf(data: TimelineNodeData, trackId: string) {
  const track = data.tracks.find((candidate) => candidate.id === trackId);
  if (!track || track.kind !== "text") throw new Error("text track missing");
  return track;
}

function textClipOf(data: TimelineNodeData, trackId: string, clipId: string): TimelineTextClip {
  const clip = textTrackOf(data, trackId).clips.find((candidate) => candidate.id === clipId);
  if (!clip) throw new Error("text clip missing");
  return clip;
}

function withText(text = "abc", start = 0) {
  const result = expectOk(addTextClip(createEmptyTimelineData(), start, null, text));
  return { data: result.data, trackId: result.trackId, clipId: result.clipId };
}

function expectValid(data: TimelineNodeData): void {
  expect(parseTimelineData(data).ok).toBe(true);
}

function layoutOf(data: TimelineNodeData, clip: TimelineTextClip, boxWidth?: number) {
  return cachedTimelineTextLayout({
    text: clip.text,
    style: clip.style,
    ...(boxWidth !== undefined ? { boxWidth } : {}),
    documentWidth: data.width,
    documentHeight: data.height,
  });
}

describe("时间线文本操作", () => {
  it("无文本轨时自动建轨，默认时长 5 秒并返回新片段引用", () => {
    const base = createEmptyTimelineData();
    const result = expectOk(addTextClip(base, 2, null, "标题"));
    const track = textTrackOf(result.data, result.trackId);
    expect(track.clips).toHaveLength(1);
    const clip = track.clips[0]!;
    expect(clip).toMatchObject({ start: 2, duration: 5, text: "标题" });
    expect(clip.style.fontSize).toBe(createTimelineTextStyle(result.data.height).fontSize);
    // 可视轨（含文本轨）始终排在音频轨之前。
    expect(result.data.tracks.findIndex((track) => track.id === result.trackId))
      .toBeLessThan(result.data.tracks.findIndex((track) => track.kind === "audio"));
    expectValid(result.data);
  });

  it("添加文本拒绝空文本、重叠与错误轨道类型", () => {
    const { data, trackId } = withText("abc", 0);
    expectFail(addTextClip(data, 4, trackId, "重叠"), "overlap");
    expectFail(addTextClip(data, 0, trackId, "   "), "text-empty");
    expectFail(addTextClip(data, 10, data.tracks[0].id, "视频轨"), "track-kind");
    expectFail(addTextClip(data, -1, trackId, "负时间"), "invalid-time");
  });

  it("内容替换按边界规则重定位 ranges：区间内插入扩展、起点插入后移、右边界插入继承左侧", () => {
    const { data, trackId, clipId } = withText("abc");
    const red = expectOk(setTextRangeStyle(data, trackId, clipId, 1, 3, { color: "#ff0000" }));

    // 区间内部插入（bc 之间）：区间扩展到覆盖新字符。
    const inside = expectOk(setTextClipContent(red.data, trackId, clipId, "abXc"));
    expect(textClipOf(inside.data, trackId, clipId).ranges).toEqual([
      { start: 1, end: 4, style: { color: "#ff0000" } },
    ]);

    // 区间右边界插入：新字符继承区间内样式，区间扩展。
    const atEnd = expectOk(setTextClipContent(red.data, trackId, clipId, "abcX"));
    expect(textClipOf(atEnd.data, trackId, clipId).ranges).toEqual([
      { start: 1, end: 4, style: { color: "#ff0000" } },
    ]);

    // 区间起点插入：新字符继承左侧块级样式，原区间后移。
    const atStart = expectOk(setTextClipContent(red.data, trackId, clipId, "aXbc"));
    expect(textClipOf(atStart.data, trackId, clipId).ranges).toEqual([
      { start: 2, end: 4, style: { color: "#ff0000" } },
    ]);
  });

  it("内容删除裁剪或删除整段 ranges，并拒绝空内容", () => {
    const { data, trackId, clipId } = withText("abc");
    const red = expectOk(setTextRangeStyle(data, trackId, clipId, 1, 3, { color: "#ff0000" }));
    const trimmed = expectOk(setTextClipContent(red.data, trackId, clipId, "ac"));
    expect(textClipOf(trimmed.data, trackId, clipId).ranges).toEqual([
      { start: 1, end: 2, style: { color: "#ff0000" } },
    ]);

    const removed = expectOk(setTextClipContent(red.data, trackId, clipId, "a"));
    expect(textClipOf(removed.data, trackId, clipId)).not.toHaveProperty("ranges");
    expectFail(setTextClipContent(red.data, trackId, clipId, "  "), "text-empty");
  });

  it("选区样式按边界切分、后写覆盖前写，并与块级样式归一化", () => {
    const { data, trackId, clipId } = withText("abcd");
    const red = expectOk(setTextRangeStyle(data, trackId, clipId, 1, 3, {
      color: "#ff0000",
      fontSize: 120,
    }));
    const blue = expectOk(setTextRangeStyle(red.data, trackId, clipId, 2, 4, {
      color: "#0000ff",
    }));
    // 蓝色只覆盖 color：[2,3) 同时继承红色覆盖的 fontSize，[3,4) 继承块级 fontSize。
    expect(textClipOf(blue.data, trackId, clipId).ranges).toEqual([
      { start: 1, end: 2, style: { color: "#ff0000", fontSize: 120 } },
      { start: 2, end: 3, style: { color: "#0000ff", fontSize: 120 } },
      { start: 3, end: 4, style: { color: "#0000ff" } },
    ]);

    const style = createTimelineTextStyle(blue.data.height);
    const withRedBlock = expectOk(setTextClipStyle(blue.data, trackId, clipId, {
      ...style,
      color: "#ff0000",
    }));
    const ranges = textClipOf(withRedBlock.data, trackId, clipId).ranges;
    expect(ranges?.some((range) => range.style.color === "#ff0000")).toBe(false);
    expectFail(setTextRangeStyle(blue.data, trackId, clipId, 2, 2, { color: "#000000" }), "invalid-ranges");
  });

  it("同轨移动拒绝重叠并保持片段按起点排序；跨轨只允许 text→text", () => {
    const first = expectOk(addTextClip(createEmptyTimelineData(), 0, null, "一"));
    const second = expectOk(addTextClip(first.data, 10, first.trackId, "二"));
    expectFail(moveClip(second.data, first.trackId, first.clipId, 8), "overlap");
    const moved = expectOk(moveClip(second.data, first.trackId, first.clipId, 20));
    expect(textTrackOf(moved.data, first.trackId).clips.map((clip) => clip.start)).toEqual([10, 20]);

    const added = expectOk(addTimelineTrack(moved.data, "text"));
    const otherTrackId = added.data.tracks.filter((track) => track.kind === "text")
      .find((track) => track.id !== first.trackId)!.id;
    expectFail(moveClipToTrack(added.data, first.trackId, first.clipId, {
      kind: "existing",
      trackId: otherTrackId,
      placement: {
        kind: "video",
        targetIndex: 0,
      },
    }), "track-kind");
    const cross = expectOk(moveClipToTrack(added.data, first.trackId, first.clipId, {
      kind: "existing",
      trackId: otherTrackId,
      placement: {
        kind: "text",
        start: 0,
      },
    }));
    expect(textTrackOf(cross.data, otherTrackId).clips.map((clip) => clip.id)).toEqual([first.clipId]);
  });

  it("文本裁剪按相邻片段与最短帧钳制，扩左不早于 0", () => {
    const { data, trackId, clipId } = withText("abc", 2);
    const expanded = expectOk(trimClip(data, trackId, clipId, "left", -10));
    expect(textClipOf(expanded.data, trackId, clipId)).toMatchObject({ start: 0, duration: 7 });

    // 右裁到最短一帧：按整帧量化 delta，5s - 4s26f = 1 帧。
    const shortened = expectOk(trimClip(data, trackId, clipId, "right", -(5 - 1 / 30)));
    expect(textClipOf(shortened.data, trackId, clipId)).toMatchObject({
      start: 2,
      duration: 1 / 30,
    });
    expectFail(trimClip(shortened.data, trackId, clipId, "right", -1), "too-short");
    expectValid(expanded.data);
  });

  it("分割文本片段复制内容/样式/ranges/变换并保留两侧最短帧", () => {
    const { data, trackId, clipId } = withText("abcd", 2);
    const styled = expectOk(setTextRangeStyle(data, trackId, clipId, 1, 3, { color: "#ff0000" }));
    const split = expectOk(splitClip(styled.data, trackId, clipId, 4));
    const clips = textTrackOf(split.data, trackId).clips;
    expect(clips).toHaveLength(2);
    expect(clips[0]).toMatchObject({ start: 2, duration: 2, text: "abcd" });
    expect(clips[1]).toMatchObject({ start: 4, duration: 3, text: "abcd" });
    expect(clips[0]!.id).not.toBe(clips[1]!.id);
    expect(clips[1]!.ranges).toEqual(clips[0]!.ranges);
    expect(clips[1]!.style).toEqual(clips[0]!.style);
    expect(clips[1]!.transform).toEqual(clips[0]!.transform);
    expectValid(split.data);

    expectFail(splitClip(split.data, trackId, clips[0]!.id, 2), "invalid-time");
    expectFail(splitClip(split.data, trackId, clips[0]!.id, 5), "invalid-time");
  });

  it("文本轨可隐藏、排序并删除；删除非文本轨返回 track-kind", () => {
    const { data, trackId } = withText();
    const hidden = expectOk(setTrackHidden(data, trackId, true));
    expect(textTrackOf(hidden.data, trackId).hidden).toBe(true);

    const added = expectOk(addTimelineTrack(data, "text"));
    const topTrackId = added.data.tracks.filter((track) => track.kind === "text")
      .find((track) => track.id !== trackId)!.id;
    const reordered = expectOk(moveOverlayTrack(added.data, trackId, 1));
    const visualIds = reordered.data.tracks
      .filter((track) => track.kind !== "audio" && !(track.kind === "video" && track.role === "primary"))
      .map((track) => track.id);
    expect(visualIds).toEqual([topTrackId, trackId]);

    const removed = expectOk(removeTextTrack(reordered.data, trackId));
    expect(removed.data.tracks.some((track) => track.id === trackId)).toBe(false);
    expectValid(removed.data);
    expectFail(removeTextTrack(removed.data, removed.data.tracks[0]!.id), "track-kind");
  });
});

describe("时间线文本盒宽", () => {
  it("setVisualClipProperties 写入盒宽（舍入并限制到 [1, 100000]）并可通过 null 移除", () => {
    const { data, trackId, clipId } = withText("abc");
    const clip = textClipOf(data, trackId, clipId);
    const base = {
      trackId,
      clipId,
      transform: clip.transform,
      opacity: clip.opacity,
      blendMode: clip.blendMode,
    };

    const updated = expectOk(setVisualClipProperties(data, [{ ...base, boxWidth: 640.4 }]));
    expect(textClipOf(updated.data, trackId, clipId).boxWidth).toBe(640);
    expectValid(updated.data);

    const wide = expectOk(setVisualClipProperties(updated.data, [{ ...base, boxWidth: 5000 }]));
    expect(textClipOf(wide.data, trackId, clipId).boxWidth).toBe(5000);

    const capped = expectOk(setVisualClipProperties(wide.data, [{
      ...base,
      boxWidth: TIMELINE_TEXT_BOX_WIDTH_MAX + 1,
    }]));
    expect(textClipOf(capped.data, trackId, clipId).boxWidth).toBe(TIMELINE_TEXT_BOX_WIDTH_MAX);

    const removed = expectOk(setVisualClipProperties(capped.data, [{ ...base, boxWidth: null }]));
    expect(textClipOf(removed.data, trackId, clipId)).not.toHaveProperty("boxWidth");
    expectValid(removed.data);
  });

  it("setVisualClipProperties 拒绝文本片段的非法盒宽", () => {
    const { data, trackId, clipId } = withText("abc");
    const clip = textClipOf(data, trackId, clipId);
    for (const boxWidth of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expectFail(setVisualClipProperties(data, [{
        trackId,
        clipId,
        transform: clip.transform,
        opacity: clip.opacity,
        blendMode: clip.blendMode,
        boxWidth,
      }]), "invalid-box-width");
    }
  });

  it("setTextBoxWidth 写入显式盒宽并按文本块中心补偿位置，恢复自动后位置回到原值", () => {
    const { data, trackId, clipId } = withText("标题");
    const before = textClipOf(data, trackId, clipId);
    const auto = layoutOf(data, before);
    const explicit = layoutOf(data, before, 640);
    const expectedX = before.transform.positionX
      + (auto.bitmap.x + auto.bitmap.width / 2)
      - (explicit.bitmap.x + explicit.bitmap.width / 2);

    const set = expectOk(setTextBoxWidth(data, trackId, clipId, 640));
    const after = textClipOf(set.data, trackId, clipId);
    expect(after.boxWidth).toBe(640);
    expect(after.transform.positionX).toBeCloseTo(expectedX, 9);
    expectValid(set.data);

    const reset = expectOk(setTextBoxWidth(set.data, trackId, clipId, null));
    const resetClip = textClipOf(reset.data, trackId, clipId);
    expect(resetClip).not.toHaveProperty("boxWidth");
    expect(resetClip.transform.positionX).toBeCloseTo(before.transform.positionX, 9);
    expectValid(reset.data);
  });

  it("setTextBoxWidth 在显式宽度间调整时保持块中心，并舍入/钳制到 [1, 100000]", () => {
    const { data, trackId, clipId } = withText("标题");
    const wide = expectOk(setTextBoxWidth(data, trackId, clipId, 900));
    const narrow = expectOk(setTextBoxWidth(wide.data, trackId, clipId, 300));
    const narrowClip = textClipOf(narrow.data, trackId, clipId);
    expect(narrowClip.boxWidth).toBe(300);

    const clip900 = textClipOf(wide.data, trackId, clipId);
    const layout300 = layoutOf(narrow.data, narrowClip, 300);
    const layout900 = layoutOf(narrow.data, narrowClip, 900);
    expect(narrowClip.transform.positionX).toBeCloseTo(
      clip900.transform.positionX
        + (layout900.bitmap.x + layout900.bitmap.width / 2)
        - (layout300.bitmap.x + layout300.bitmap.width / 2),
      9,
    );

    const rounded = expectOk(setTextBoxWidth(narrow.data, trackId, clipId, 640.4));
    expect(textClipOf(rounded.data, trackId, clipId).boxWidth).toBe(640);
    const tiny = expectOk(setTextBoxWidth(narrow.data, trackId, clipId, 0.4));
    expect(textClipOf(tiny.data, trackId, clipId).boxWidth).toBe(1);
    const beyondDocument = expectOk(setTextBoxWidth(narrow.data, trackId, clipId, 5000));
    expect(textClipOf(beyondDocument.data, trackId, clipId).boxWidth).toBe(5000);
    const capped = expectOk(setTextBoxWidth(
      narrow.data,
      trackId,
      clipId,
      TIMELINE_TEXT_BOX_WIDTH_MAX + 1,
    ));
    expect(textClipOf(capped.data, trackId, clipId).boxWidth).toBe(TIMELINE_TEXT_BOX_WIDTH_MAX);

    for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expectFail(setTextBoxWidth(data, trackId, clipId, bad), "invalid-box-width");
    }
  });
});
