import { describe, expect, it } from "vitest";

import {
  createEmptyTimelineData,
  createTimelineTextStyle,
  parseTimelineData,
  TIMELINE_TEXT_BOX_HEIGHT_MAX,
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

function layoutOf(
  data: TimelineNodeData,
  clip: TimelineTextClip,
  boxWidth?: number,
  boxHeight?: number,
) {
  return cachedTimelineTextLayout({
    text: clip.text,
    style: clip.style,
    ...(boxWidth !== undefined ? { boxWidth } : {}),
    ...(boxHeight !== undefined ? { boxHeight } : {}),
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

  it("分割文本片段复制内容/样式/ranges/盒尺寸/变换并保留两侧最短帧", () => {
    const { data, trackId, clipId } = withText("abcd", 2);
    const clip = textClipOf(data, trackId, clipId);
    const sized = expectOk(setVisualClipProperties(data, [{
      trackId,
      clipId,
      transform: clip.transform,
      opacity: clip.opacity,
      blendMode: clip.blendMode,
      boxWidth: 640,
      boxHeight: 320,
    }]));
    const styled = expectOk(setTextRangeStyle(sized.data, trackId, clipId, 1, 3, { color: "#ff0000" }));
    const split = expectOk(splitClip(styled.data, trackId, clipId, 4));
    const clips = textTrackOf(split.data, trackId).clips;
    expect(clips).toHaveLength(2);
    expect(clips[0]).toMatchObject({ start: 2, duration: 2, text: "abcd" });
    expect(clips[1]).toMatchObject({ start: 4, duration: 3, text: "abcd" });
    expect(clips[0]!.id).not.toBe(clips[1]!.id);
    expect(clips[1]!.ranges).toEqual(clips[0]!.ranges);
    expect(clips[1]!.style).toEqual(clips[0]!.style);
    expect(clips[1]!.boxWidth).toBe(640);
    expect(clips[1]!.boxHeight).toBe(320);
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
});

describe("时间线文本盒高", () => {
  it("setVisualClipProperties 写入盒高（舍入并限制到 [1, 100000]）并可通过 null 移除", () => {
    const { data, trackId, clipId } = withText("abc");
    const clip = textClipOf(data, trackId, clipId);
    const base = {
      trackId,
      clipId,
      transform: clip.transform,
      opacity: clip.opacity,
      blendMode: clip.blendMode,
    };
    const autoLayout = layoutOf(data, clip);

    const updated = expectOk(setVisualClipProperties(data, [{ ...base, boxHeight: 320.4 }]));
    expect(textClipOf(updated.data, trackId, clipId).boxHeight).toBe(320);
    const explicitLayout = layoutOf(
      updated.data,
      textClipOf(updated.data, trackId, clipId),
      undefined,
      320,
    );
    expect(explicitLayout.bitmap.height).toBeGreaterThan(autoLayout.bitmap.height);
    expectValid(updated.data);

    const capped = expectOk(setVisualClipProperties(updated.data, [{
      ...base,
      boxHeight: TIMELINE_TEXT_BOX_HEIGHT_MAX + 1,
    }]));
    expect(textClipOf(capped.data, trackId, clipId).boxHeight).toBe(TIMELINE_TEXT_BOX_HEIGHT_MAX);

    const removed = expectOk(setVisualClipProperties(capped.data, [{ ...base, boxHeight: null }]));
    expect(textClipOf(removed.data, trackId, clipId)).not.toHaveProperty("boxHeight");
    expectValid(removed.data);
  });

  it("双击复位对应的提交同时清空盒宽与盒高，且不改动 transform", () => {
    const { data, trackId, clipId } = withText("abc");
    const clip = textClipOf(data, trackId, clipId);
    const sized = expectOk(setVisualClipProperties(data, [{
      trackId,
      clipId,
      transform: clip.transform,
      opacity: clip.opacity,
      blendMode: clip.blendMode,
      boxWidth: 640,
      boxHeight: 320,
    }]));
    const reset = expectOk(setVisualClipProperties(sized.data, [{
      trackId,
      clipId,
      transform: clip.transform,
      opacity: clip.opacity,
      blendMode: clip.blendMode,
      boxWidth: null,
      boxHeight: null,
    }]));
    const resetClip = textClipOf(reset.data, trackId, clipId);
    expect(resetClip).not.toHaveProperty("boxWidth");
    expect(resetClip).not.toHaveProperty("boxHeight");
    expect(resetClip.transform).toEqual(clip.transform);
    expectValid(reset.data);
  });

  it("setVisualClipProperties 拒绝文本片段的非法盒高", () => {
    const { data, trackId, clipId } = withText("abc");
    const clip = textClipOf(data, trackId, clipId);
    for (const boxHeight of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expectFail(setVisualClipProperties(data, [{
        trackId,
        clipId,
        transform: clip.transform,
        opacity: clip.opacity,
        blendMode: clip.blendMode,
        boxHeight,
      }]), "invalid-box-height");
    }
  });
});

describe("时间线文本书写模式盒尺寸换算", () => {
  function withBoxSizes(
    data: TimelineNodeData,
    trackId: string,
    clipId: string,
    boxWidth?: number,
    boxHeight?: number,
  ): TimelineNodeData {
    const clip = textClipOf(data, trackId, clipId);
    return expectOk(setVisualClipProperties(data, [{
      trackId,
      clipId,
      transform: clip.transform,
      opacity: clip.opacity,
      blendMode: clip.blendMode,
      ...(boxWidth === undefined ? {} : { boxWidth }),
      ...(boxHeight === undefined ? {} : { boxHeight }),
    }])).data;
  }

  function withWritingMode(
    data: TimelineNodeData,
    trackId: string,
    clipId: string,
    writingMode: "horizontal" | "vertical",
  ): TimelineNodeData {
    const clip = textClipOf(data, trackId, clipId);
    return expectOk(setTextClipStyle(data, trackId, clipId, {
      ...clip.style,
      writingMode,
      textAlign: "center",
      verticalAlign: "middle",
    })).data;
  }

  it("横排仅显式盒宽切到竖排后变为显式盒高，自动字段保持缺省", () => {
    const { data, trackId, clipId } = withText("abc");
    const sized = withBoxSizes(data, trackId, clipId, 50);
    const before = textClipOf(sized, trackId, clipId);

    const vertical = withWritingMode(sized, trackId, clipId, "vertical");
    const next = textClipOf(vertical, trackId, clipId);
    expect(next.style.writingMode).toBe("vertical");
    expect(next.boxHeight).toBe(50);
    expect(next).not.toHaveProperty("boxWidth");
    expect(next.transform).toEqual(before.transform);
    expectValid(vertical);

    const horizontal = withWritingMode(vertical, trackId, clipId, "horizontal");
    const restored = textClipOf(horizontal, trackId, clipId);
    expect(restored.boxWidth).toBe(50);
    expect(restored).not.toHaveProperty("boxHeight");
    expectValid(horizontal);
  });

  it("仅显式块轴尺寸切到竖排后移到新块轴", () => {
    const { data, trackId, clipId } = withText("abc");
    const sized = withBoxSizes(data, trackId, clipId, undefined, 80);

    const vertical = withWritingMode(sized, trackId, clipId, "vertical");
    const next = textClipOf(vertical, trackId, clipId);
    expect(next.boxWidth).toBe(80);
    expect(next).not.toHaveProperty("boxHeight");
    expectValid(vertical);
  });

  it("双边显式盒尺寸互换，来回切换恢复原值", () => {
    const { data, trackId, clipId } = withText("abc");
    const sized = withBoxSizes(data, trackId, clipId, 50, 80);

    const vertical = withWritingMode(sized, trackId, clipId, "vertical");
    const next = textClipOf(vertical, trackId, clipId);
    expect(next.boxWidth).toBe(80);
    expect(next.boxHeight).toBe(50);
    expectValid(vertical);

    const horizontal = withWritingMode(vertical, trackId, clipId, "horizontal");
    const restored = textClipOf(horizontal, trackId, clipId);
    expect(restored.boxWidth).toBe(50);
    expect(restored.boxHeight).toBe(80);
    expectValid(horizontal);
  });

  it("双边自动切到竖排后仍不写盒字段", () => {
    const { data, trackId, clipId } = withText("abc");

    const vertical = withWritingMode(data, trackId, clipId, "vertical");
    const next = textClipOf(vertical, trackId, clipId);
    expect(next).not.toHaveProperty("boxWidth");
    expect(next).not.toHaveProperty("boxHeight");
    expectValid(vertical);
  });

  it("同书写模式内切换对齐不交换盒尺寸", () => {
    const { data, trackId, clipId } = withText("abc");
    const sized = withBoxSizes(data, trackId, clipId, 50, 80);
    const clip = textClipOf(sized, trackId, clipId);

    const aligned = expectOk(setTextClipStyle(sized, trackId, clipId, {
      ...clip.style,
      textAlign: "left",
    }));
    const next = textClipOf(aligned.data, trackId, clipId);
    expect(next.boxWidth).toBe(50);
    expect(next.boxHeight).toBe(80);
    expect(next.style.textAlign).toBe("left");
    expectValid(aligned.data);
  });

  it("样式重置改变书写模式时同样交换盒尺寸", () => {
    const { data, trackId, clipId } = withText("abc");
    const sized = withBoxSizes(data, trackId, clipId, 50);
    const vertical = withWritingMode(sized, trackId, clipId, "vertical");
    expect(textClipOf(vertical, trackId, clipId).boxHeight).toBe(50);

    const reset = expectOk(setTextClipStyle(
      vertical,
      trackId,
      clipId,
      createTimelineTextStyle(vertical.height),
    ));
    const next = textClipOf(reset.data, trackId, clipId);
    expect(next.style.writingMode).toBe("horizontal");
    expect(next.boxWidth).toBe(50);
    expect(next).not.toHaveProperty("boxHeight");
    expectValid(reset.data);
  });
});
