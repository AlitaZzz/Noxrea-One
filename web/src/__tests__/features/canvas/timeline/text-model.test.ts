import { describe, expect, it } from "vitest";

import {
  createEmptyTimelineData,
  createTimelineClipTransform,
  createTimelineTextStyle,
  hasTextClip,
  isTextClip,
  isTrackHidden,
  normalizeTimelineText,
  normalizeTimelineTextRanges,
  parseTimelineData,
  TIMELINE_SCHEMA_VERSION,
  TIMELINE_TEXT_BOX_WIDTH_MAX,
  timelineLayout,
  type TimelineNodeData,
  type TimelineTextClip,
  type TimelineTextRangeStyle,
  type TimelineTextTrack,
} from "@/features/canvas/timeline/model";

function textClip(overrides: Partial<TimelineTextClip> = {}): TimelineTextClip {
  return {
    id: "tc-1",
    start: 0,
    duration: 5,
    text: "标题",
    style: createTimelineTextStyle(1080),
    transform: createTimelineClipTransform(),
    opacity: 1,
    blendMode: "normal",
    ...overrides,
  };
}

function textTrack(
  clips: TimelineTextClip[] = [textClip()],
  overrides: Partial<TimelineTextTrack> = {},
): TimelineTextTrack {
  return {
    id: "t-text",
    kind: "text",
    hidden: false,
    clips,
    ...overrides,
  };
}

function documentWith(tracks: TimelineNodeData["tracks"], overrides: Partial<TimelineNodeData> = {}): TimelineNodeData {
  return { ...createEmptyTimelineData(), tracks, ...overrides };
}

function parseOk(data: TimelineNodeData): TimelineNodeData {
  const parsed = parseTimelineData(data);
  if (!parsed.ok) throw new Error(`parse failed: ${parsed.reason}`);
  return parsed.data;
}

describe("时间线文本数据契约（v10）", () => {
  it("v10 文档接受文本轨与文本片段，布局与总时长包含文本", () => {
    const clip = textClip({ start: 2, duration: 5 });
    const data = documentWith([
      ...createEmptyTimelineData().tracks,
      textTrack([clip]),
    ]);
    const parsed = parseOk(data);
    expect(parsed.schemaVersion).toBe(TIMELINE_SCHEMA_VERSION);
    const text = parsed.tracks.find((track) => track.kind === "text");
    expect(text).toBeDefined();
    expect(isTextClip(text!.clips[0]!)).toBe(true);
    expect(hasTextClip(parsed)).toBe(true);

    const layout = timelineLayout(parsed);
    const trackLayout = layout.tracks.find((track) => track.kind === "text");
    expect(trackLayout).toMatchObject({
      trackIndex: parsed.tracks.findIndex((track) => track.kind === "text"),
      durationTicks: 7 * 120_000,
    });
    expect(trackLayout!.clips[0]).toMatchObject({
      startTick: 2 * 120_000,
      endTick: 7 * 120_000,
    });
    expect(layout.durationTicks).toBe(7 * 120_000);
  });

  it("boxWidth 接受正有限数并原样保留，缺省不写入", () => {
    const base = createEmptyTimelineData();
    const withWidth = documentWith([
      ...base.tracks,
      textTrack([textClip({ boxWidth: 640.4 })]),
    ]);
    const parsed = parseOk(withWidth);
    const clip = parsed.tracks.find((track) => track.kind === "text")!.clips[0]!;
    expect(isTextClip(clip) && clip.boxWidth).toBe(640.4);

    const auto = parseOk(documentWith([...base.tracks, textTrack([textClip()])]));
    const autoClip = auto.tracks.find((track) => track.kind === "text")!.clips[0]!;
    expect(isTextClip(autoClip) && autoClip.boxWidth).toBeUndefined();
  });

  it("拒绝非正、非有限、非数字或超过技术保护上限的 boxWidth", () => {
    const base = createEmptyTimelineData();
    for (const boxWidth of [
      0,
      -1,
      Number.POSITIVE_INFINITY,
      Number.NaN,
      "640",
      TIMELINE_TEXT_BOX_WIDTH_MAX + 1,
    ]) {
      const data = documentWith([
        ...base.tracks,
        textTrack([{ ...textClip(), boxWidth } as unknown as TimelineTextClip]),
      ]);
      expect(parseTimelineData(data).ok).toBe(false);
    }
  });

  it("v9 文档迁移为 v10，文本片段无 boxWidth；v9 携带 boxWidth 整包拒绝", () => {
    const base = createEmptyTimelineData();
    const v9 = {
      ...documentWith([...base.tracks, textTrack([textClip()])]),
      schemaVersion: 9,
    } as unknown as TimelineNodeData;
    const parsed = parseOk(v9);
    expect(parsed.schemaVersion).toBe(10);
    const clip = parsed.tracks.find((track) => track.kind === "text")!.clips[0]!;
    expect(isTextClip(clip) && clip.boxWidth).toBeUndefined();

    const v9WithWidth = {
      ...documentWith([...base.tracks, textTrack([textClip({ boxWidth: 480 })])]),
      schemaVersion: 9,
    } as unknown as TimelineNodeData;
    expect(parseTimelineData(v9WithWidth).ok).toBe(false);
  });

  it("文本轨隐藏状态参与解析与隐藏判断", () => {
    const data = documentWith([
      ...createEmptyTimelineData().tracks,
      textTrack([textClip()], { hidden: true }),
    ]);
    const parsed = parseOk(data);
    const track = parsed.tracks.find((candidate) => candidate.kind === "text")!;
    expect(isTrackHidden(track)).toBe(true);
  });

  it("拒绝携带素材字段、变速字段或非 tick 时间的文本片段", () => {
    const base = createEmptyTimelineData();
    const cases: Array<Record<string, unknown>> = [
      { ...textClip(), sourceId: "s-1" },
      { ...textClip(), in: 0, out: 5 },
      { ...textClip(), retime: { rate: 2 } },
      { ...textClip(), volume: 0 },
      // 1/7 秒无法换算为整数 tick；0.001、1/60 等值按 120000 tick/秒恰好对齐，不能作为反例。
      { ...textClip(), start: 1 / 7 },
      { ...textClip(), duration: 1 / 7 },
    ];
    for (const bad of cases) {
      const data = documentWith([...base.tracks, textTrack([bad as TimelineTextClip])]);
      expect(parseTimelineData(data).ok).toBe(false);
    }
  });

  it("拒绝空文本、未规范化文本与超长文本", () => {
    const base = createEmptyTimelineData();
    for (const text of ["", "   ", "a\r\nb", "a b", "a\n"]) {
      const data = documentWith([
        ...base.tracks,
        textTrack([textClip({ text })]),
      ]);
      expect(parseTimelineData(data).ok).toBe(false);
    }
  });

  it("拒绝同轨重叠、未知字体与文本轨音量字段", () => {
    const base = createEmptyTimelineData();
    const overlap = documentWith([
      ...base.tracks,
      textTrack([
        textClip({ id: "tc-1", start: 0, duration: 5 }),
        textClip({ id: "tc-2", start: 4, duration: 5 }),
      ]),
    ]);
    expect(parseTimelineData(overlap).ok).toBe(false);

    const unknownFont = documentWith([
      ...base.tracks,
      textTrack([textClip({
        style: { ...createTimelineTextStyle(1080), fontFamily: "comic-sans" as never },
      })]),
    ]);
    expect(parseTimelineData(unknownFont).ok).toBe(false);

    const withVolume = documentWith([
      ...base.tracks,
      { ...textTrack(), volume: 1 } as unknown as TimelineTextTrack,
    ]);
    expect(parseTimelineData(withVolume).ok).toBe(false);
  });

  it("ranges 接受合法区间，拒绝越界、重叠与代理对内部边界", () => {
    const base = createEmptyTimelineData();
    const valid = documentWith([
      ...base.tracks,
      textTrack([textClip({
        text: "abcd",
        ranges: [{ start: 1, end: 3, style: { color: "#ff0000" } }],
      })]),
    ]);
    const parsed = parseOk(valid);
    const clip = parsed.tracks.find((track) => track.kind === "text")!.clips[0]!;
    expect(isTextClip(clip) && clip.ranges).toEqual([
      { start: 1, end: 3, style: { color: "#ff0000" } },
    ]);

    for (const ranges of [
      [{ start: 0, end: 5, style: { color: "#ff0000" } }],
      [{ start: 2, end: 4, style: { color: "#ff0000" } }, { start: 3, end: 4, style: { color: "#00ff00" } }],
      [{ start: 1, end: 1, style: { color: "#ff0000" } }],
      [{ start: -1, end: 2, style: { color: "#ff0000" } }],
      [{ start: 0, end: 2, style: { fontFamily: "missing" } }],
    ]) {
      const data = documentWith([
        ...base.tracks,
        textTrack([textClip({ text: "abcd", ranges: ranges as TimelineTextRangeStyle[] })]),
      ]);
      expect(parseTimelineData(data).ok).toBe(false);
    }

    const surrogate = documentWith([
      ...base.tracks,
      textTrack([textClip({
        text: "😀a",
        ranges: [{ start: 1, end: 3, style: { color: "#ff0000" } }],
      })]),
    ]);
    expect(parseTimelineData(surrogate).ok).toBe(false);
  });

  it("选区样式归一化合并相邻同值、删除与块级样式相同的覆盖并收拢代理对边界", () => {
    const style = createTimelineTextStyle(1080);
    const merged = normalizeTimelineTextRanges("abcd", style, [
      { start: 0, end: 2, style: { color: "#ff0000" } },
      { start: 2, end: 3, style: { color: "#ff0000" } },
      { start: 3, end: 4, style: { color: style.color } },
    ]);
    expect(merged).toEqual([{ start: 0, end: 3, style: { color: "#ff0000" } }]);

    const snapped = normalizeTimelineTextRanges("😀a", style, [
      { start: 1, end: 3, style: { color: "#ff0000" } },
    ]);
    expect(snapped).toEqual([{ start: 2, end: 3, style: { color: "#ff0000" } }]);
  });

  it("文本规范化幂等：CRLF/NBSP 转 LF/空格并去掉尾随换行", () => {
    const normalized = normalizeTimelineText("a\r\nb c\n\n");
    expect(normalized).toBe("a\nb c");
    expect(normalizeTimelineText(normalized)).toBe(normalized);
  });
});
