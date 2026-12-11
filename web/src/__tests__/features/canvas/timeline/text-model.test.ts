import { describe, expect, it } from "vitest";

import {
  clampTimelineTextStyle,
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
  TIMELINE_TEXT_BOX_HEIGHT_MAX,
  TIMELINE_TEXT_BOX_WIDTH_MAX,
  timelineLayout,
  type TimelineNodeData,
  type TimelineTextClip,
  type TimelineTextRangeStyle,
  type TimelineTextStyle,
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

/** v11 及更早的块级样式没有 writingMode。 */
function legacyTextStyle(overrides: Partial<TimelineTextStyle> = {}): TimelineTextStyle {
  const style = { ...createTimelineTextStyle(1080), ...overrides } as Partial<TimelineTextStyle>;
  delete style.writingMode;
  return style as TimelineTextStyle;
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

describe("时间线文本数据契约（v12）", () => {
  it("v11 文档接受文本轨与文本片段，布局与总时长包含文本", () => {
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

  it("boxHeight 接受正有限数并原样保留，缺省不写入", () => {
    const base = createEmptyTimelineData();
    const withHeight = documentWith([
      ...base.tracks,
      textTrack([textClip({ boxHeight: 320.5 })]),
    ]);
    const parsed = parseOk(withHeight);
    const clip = parsed.tracks.find((track) => track.kind === "text")!.clips[0]!;
    expect(isTextClip(clip) && clip.boxHeight).toBe(320.5);

    const auto = parseOk(documentWith([...base.tracks, textTrack([textClip()])]));
    const autoClip = auto.tracks.find((track) => track.kind === "text")!.clips[0]!;
    expect(isTextClip(autoClip) && autoClip.boxHeight).toBeUndefined();
  });

  it("拒绝非正、非有限、非数字或超过技术保护上限的 boxHeight", () => {
    const base = createEmptyTimelineData();
    for (const boxHeight of [
      0,
      -1,
      Number.POSITIVE_INFINITY,
      Number.NaN,
      "320",
      TIMELINE_TEXT_BOX_HEIGHT_MAX + 1,
    ]) {
      const data = documentWith([
        ...base.tracks,
        textTrack([{ ...textClip(), boxHeight } as unknown as TimelineTextClip]),
      ]);
      expect(parseTimelineData(data).ok).toBe(false);
    }
  });

  it("v10 文档迁移为 v12：逐字段保持且文本片段无 boxHeight；v10 携带 boxHeight 整包拒绝", () => {
    const base = createEmptyTimelineData();
    const current = documentWith([
      ...base.tracks,
      textTrack([textClip({ boxWidth: 640 })]),
    ]);
    const v10 = {
      ...documentWith([
        ...base.tracks,
        textTrack([textClip({ boxWidth: 640, style: legacyTextStyle() })]),
      ]),
      schemaVersion: 10,
    } as unknown as TimelineNodeData;
    const parsed = parseOk(v10);
    expect(parsed.schemaVersion).toBe(12);
    expect(parsed.tracks).toEqual(current.tracks);
    expect(parsed.sources).toEqual(current.sources);
    const clip = parsed.tracks.find((track) => track.kind === "text")!.clips[0]!;
    expect(isTextClip(clip) && clip.boxWidth).toBe(640);
    expect(isTextClip(clip) && clip.boxHeight).toBeUndefined();
    expect(isTextClip(clip) && clip.style.writingMode).toBe("horizontal");

    const v10WithHeight = {
      ...documentWith([
        ...base.tracks,
        textTrack([textClip({ boxHeight: 320, style: legacyTextStyle() })]),
      ]),
      schemaVersion: 10,
    } as unknown as TimelineNodeData;
    expect(parseTimelineData(v10WithHeight).ok).toBe(false);
  });

  it("v9 文档链式迁移为 v12，文本片段无盒宽/盒高；v9 携带 boxWidth 或 boxHeight 整包拒绝", () => {
    const base = createEmptyTimelineData();
    const v9 = {
      ...documentWith([...base.tracks, textTrack([textClip({ style: legacyTextStyle() })])]),
      schemaVersion: 9,
    } as unknown as TimelineNodeData;
    const parsed = parseOk(v9);
    expect(parsed.schemaVersion).toBe(12);
    const clip = parsed.tracks.find((track) => track.kind === "text")!.clips[0]!;
    expect(isTextClip(clip) && clip.boxWidth).toBeUndefined();
    expect(isTextClip(clip) && clip.boxHeight).toBeUndefined();

    for (const legacy of [
      { boxWidth: 480 },
      { boxHeight: 320 },
    ]) {
      const v9Legacy = {
        ...documentWith([
          ...base.tracks,
          textTrack([textClip({ ...legacy, style: legacyTextStyle() })]),
        ]),
        schemaVersion: 9,
      } as unknown as TimelineNodeData;
      expect(parseTimelineData(v9Legacy).ok).toBe(false);
    }
  });

  it("v11 文档迁移为 v12：补 writingMode，justify→center，verticalAlign→middle，ranges 同步归一", () => {
    const base = createEmptyTimelineData();
    const text = "标题文字";
    const legacy = textClip({
      text,
      boxWidth: 640,
      boxHeight: 320,
      style: legacyTextStyle({ textAlign: "justify" as never, verticalAlign: "top" }),
      ranges: [{ start: 0, end: 2, style: { textAlign: "justify" as never } }],
    });
    const v11 = {
      ...documentWith([...base.tracks, textTrack([legacy])]),
      schemaVersion: 11,
    } as unknown as TimelineNodeData;
    const parsed = parseOk(v11);
    expect(parsed.schemaVersion).toBe(12);
    const clip = parsed.tracks.find((track) => track.kind === "text")!.clips[0]!;
    if (!isTextClip(clip)) throw new Error("text clip");
    expect(clip.style).toMatchObject({
      writingMode: "horizontal",
      textAlign: "center",
      verticalAlign: "middle",
    });
    expect(clip.ranges).toEqual([
      { start: 0, end: 2, style: { textAlign: "center" } },
    ]);
    expect(clip.boxWidth).toBe(640);
    expect(clip.boxHeight).toBe(320);
  });

  it("v12 拒绝缺少/非法 writingMode、justify 与 ranges 的 writingMode", () => {
    const base = createEmptyTimelineData();
    const documentOf = (clip: TimelineTextClip) =>
      documentWith([...base.tracks, textTrack([clip])]);

    expect(parseTimelineData(documentOf(textClip({ style: legacyTextStyle() }))).ok).toBe(false);
    expect(parseTimelineData(documentOf(textClip({
      style: { ...createTimelineTextStyle(1080), writingMode: "sideways" as never },
    }))).ok).toBe(false);
    expect(parseTimelineData(documentOf(textClip({
      style: { ...createTimelineTextStyle(1080), textAlign: "justify" as never },
    }))).ok).toBe(false);
    expect(parseTimelineData(documentOf(textClip({
      text: "标题",
      ranges: [{ start: 0, end: 1, style: { writingMode: "vertical" } }],
    }))).ok).toBe(false);
  });

  it("v12 原样读取竖排样式与非活动轴值，写入端 clamp 按书写模式归一", () => {
    const base = createEmptyTimelineData();
    const parsed = parseOk(documentWith([
      ...base.tracks,
      textTrack([textClip({
        style: {
          ...createTimelineTextStyle(1080),
          writingMode: "vertical",
          textAlign: "left",
          verticalAlign: "bottom",
        },
      })]),
    ]));
    const clip = parsed.tracks.find((track) => track.kind === "text")!.clips[0]!;
    if (!isTextClip(clip)) throw new Error("text clip");
    expect(clip.style).toMatchObject({
      writingMode: "vertical",
      textAlign: "left",
      verticalAlign: "bottom",
    });

    expect(clampTimelineTextStyle(clip.style)).toMatchObject({
      writingMode: "vertical",
      textAlign: "center",
      verticalAlign: "bottom",
    });
    expect(clampTimelineTextStyle({
      ...createTimelineTextStyle(1080),
      verticalAlign: "top",
      textAlign: "left",
    })).toMatchObject({
      writingMode: "horizontal",
      textAlign: "left",
      verticalAlign: "middle",
    });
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
