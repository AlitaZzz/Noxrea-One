// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { TimelineBlendMode } from "@/features/canvas/timeline/blend-mode";
import { TIMELINE_HISTORY_LIMIT, useTimelineDraft } from "@/features/canvas/timeline/draft";
import {
  createEmptyTimelineData,
  createTimelineClipTransform,
  type TimelineAudioSource,
  type TimelineAudioTrack,
  timelineDataEquals,
  type TimelineNodeData,
  type TimelineTextClip,
  type TimelineVideoSource,
  type TimelineVideoTrack,
  type TimelineVisualClip,
} from "@/features/canvas/timeline/model";
import {
  addTextClip,
  moveClipToIndex,
  moveClipToTrack,
  setTextClipStyle,
  setVisualClipProperties,
  type TimelineEditResult,
} from "@/features/canvas/timeline/operations";

afterEach(cleanup);

const keyOf = (index: number) => `01900000-0000-7000-8000-000000000001/aa/${index.toString(16).padStart(64, "0")}`;

function videoSource(): TimelineVideoSource {
  return {
    id: "s-video",
    src: keyOf(1),
    label: "视频素材",
    kind: "video",
    duration: 10,
    hasAudio: true,
    channels: 2,
    width: 1920,
    height: 1080,
  };
}

function audioSource(): TimelineAudioSource {
  return {
    id: "s-audio",
    src: keyOf(2),
    label: "音频素材",
    kind: "audio",
    duration: 10,
    hasAudio: true,
    channels: 2,
  };
}

/** v3 夹具：主轨片段持久化绝对 start 并首尾相接，音频片段保留存储 start */
function makeTimeline(label: string): TimelineNodeData {
  const base = createEmptyTimelineData(label);
  const video = videoSource();
  const audio = audioSource();
  const videoTrack: TimelineVideoTrack = {
    id: base.tracks[0].id,
    kind: "video",
    role: "primary",
    hidden: false,
    volume: 1,
    muted: false,
    clips: [
      {
        id: "c1",
        sourceId: video.id,
        start: 0,
        in: 0,
        out: 2,
        volume: 1,
        transform: createTimelineClipTransform(),
        opacity: 1,
        blendMode: "normal",
      },
      {
        id: "c2",
        sourceId: video.id,
        start: 2,
        in: 2,
        out: 5,
        volume: 0.8,
        muted: true,
        transform: createTimelineClipTransform(),
        opacity: 1,
        blendMode: "normal",
      },
    ],
  };
  const audioTrack: TimelineAudioTrack = {
    id: base.tracks[1].id,
    kind: "audio",
    volume: 1,
    muted: false,
    clips: [{ id: "a1", sourceId: audio.id, in: 0, out: 3, start: 4, volume: 0.6 }],
  };
  return { ...base, sources: [video, audio], tracks: [videoTrack, audioTrack] };
}

function visualClips(data: TimelineNodeData): TimelineVisualClip[] {
  return data.tracks.flatMap((track) => (track.kind === "video" ? track.clips : []));
}

function visualClipIds(data: TimelineNodeData): string[] {
  return visualClips(data).map((clip) => clip.id);
}

function audioClipStarts(data: TimelineNodeData): number[] {
  return data.tracks.flatMap((track) =>
    track.kind === "audio" ? track.clips.map((clip) => clip.start) : [],
  );
}

function textClipOfDraft(
  data: TimelineNodeData,
  trackId: string,
  clipId: string,
): TimelineTextClip {
  const track = data.tracks.find((candidate) => candidate.id === trackId);
  if (!track || track.kind !== "text") throw new Error("text track missing");
  const clip = track.clips.find((candidate) => candidate.id === clipId);
  if (!clip) throw new Error("text clip missing");
  return clip;
}

function rename(data: TimelineNodeData, label: string): TimelineNodeData {
  return { ...data, label, tracks: [...data.tracks] };
}

/** 模拟主轨换位：数组顺序变化后由 reflow 重排绝对 start */
function swapVisualClips(data: TimelineNodeData): TimelineNodeData {
  return {
    ...data,
    tracks: data.tracks.map((track) => {
      if (track.kind !== "video" || track.clips.length < 2) return track;
      const [first, second] = track.clips;
      return { ...track, clips: [second, first] };
    }),
  };
}

function visualClipStarts(data: TimelineNodeData): number[] {
  return visualClips(data).map((clip) => clip.start);
}

/** 只改片段混合模式，其余视觉字段回填当前值 */
function setClipBlendMode(
  data: TimelineNodeData,
  trackId: string,
  clipId: string,
  blendMode: TimelineBlendMode,
): TimelineNodeData {
  const track = data.tracks.find((candidate) => candidate.id === trackId);
  if (!track || track.kind !== "video") throw new Error("video track missing");
  const clip = track.clips.find((candidate) => candidate.id === clipId);
  if (!clip) throw new Error("clip missing");
  const edit = setVisualClipProperties(data, [{
    trackId,
    clipId,
    transform: clip.transform,
    opacity: clip.opacity,
    blendMode,
  }]);
  if (!edit.ok) throw new Error(`blend edit failed: ${edit.reason}`);
  return edit.data;
}

describe("useTimelineDraft", () => {
  it("初始草稿为深拷贝，与节点数据不共享引用", () => {
    const nodeData = makeTimeline("初始");
    const { result } = renderHook(() => useTimelineDraft(nodeData));
    expect(result.current.data.label).toBe("初始");
    expect(result.current.data).not.toBe(nodeData);
    expect(result.current.data.tracks[0]).not.toBe(nodeData.tracks[0]);
    expect(visualClips(result.current.data)[0]).not.toBe(visualClips(nodeData)[0]);
    // v3 夹具：主轨片段持久化 start，音频片段保留存储 start
    expect(visualClipIds(result.current.data)).toEqual(["c1", "c2"]);
    expect(visualClipStarts(result.current.data)).toEqual([0, 2]);
    expect(audioClipStarts(result.current.data)).toEqual([4]);
  });

  it("commit 生成新引用并保留上一版本快照，不原地修改", () => {
    const nodeData = makeTimeline("初始");
    const snapshot = structuredClone(nodeData);
    const { result } = renderHook(() => useTimelineDraft(nodeData));
    const before = result.current.data;
    act(() => result.current.commit(swapVisualClips));
    expect(result.current.data).not.toBe(before);
    expect(visualClipIds(result.current.data)).toEqual(["c2", "c1"]);
    expect(visualClipIds(before)).toEqual(["c1", "c2"]);
    expect(audioClipStarts(result.current.data)).toEqual([4]);
    expect(result.current.data.tracks[0]).not.toBe(before.tracks[0]);
    expect(result.current.data.tracks[1]).toBe(before.tracks[1]);
    expect(nodeData).toEqual(snapshot);
  });

  it("可视换位作为一步历史：撤销一次恢复原顺序，音频 start 不变", () => {
    const initial = makeTimeline("初始");
    const trackId = initial.tracks[0].id;
    const { result } = renderHook(() => useTimelineDraft(initial));
    const before = result.current.data;

    act(() => {
      result.current.commit((current) => {
        const moved = moveClipToIndex(current, trackId, "c1", 1);
        if (!moved.ok) throw new Error(`move failed: ${moved.reason}`);
        return moved.data;
      });
    });

    expect(visualClipIds(result.current.data)).toEqual(["c2", "c1"]);
    expect(audioClipStarts(result.current.data)).toEqual([4]);
    expect(result.current.canUndo).toBe(true);

    act(() => result.current.undo());
    expect(result.current.data).toBe(before);
    expect(visualClipIds(result.current.data)).toEqual(["c1", "c2"]);
    expect(result.current.canUndo).toBe(false);
  });

  it("书写模式切换交换盒尺寸并作为一步历史", () => {
    const added = addTextClip(makeTimeline("文本"), 0, null, "abc");
    if (!added.ok) throw new Error(`add text failed: ${added.reason}`);
    const addedClip = textClipOfDraft(added.data, added.trackId, added.clipId);
    const sized = setVisualClipProperties(added.data, [{
      trackId: added.trackId,
      clipId: added.clipId,
      transform: addedClip.transform,
      opacity: addedClip.opacity,
      blendMode: addedClip.blendMode,
      boxWidth: 50,
    }]);
    if (!sized.ok) throw new Error(`size failed: ${sized.reason}`);

    const { result } = renderHook(() => useTimelineDraft(sized.data));
    const before = result.current.data;

    act(() => {
      result.current.commit((current) => {
        const clip = textClipOfDraft(current, added.trackId, added.clipId);
        const updated = setTextClipStyle(current, added.trackId, added.clipId, {
          ...clip.style,
          writingMode: "vertical",
          textAlign: "center",
          verticalAlign: "middle",
        });
        if (!updated.ok) throw new Error(`style failed: ${updated.reason}`);
        return updated.data;
      });
    });

    const committed = textClipOfDraft(result.current.data, added.trackId, added.clipId);
    expect(committed.style.writingMode).toBe("vertical");
    expect(committed.boxHeight).toBe(50);
    expect(committed).not.toHaveProperty("boxWidth");

    act(() => result.current.undo());
    expect(result.current.data).toBe(before);
    expect(result.current.canUndo).toBe(false);

    act(() => result.current.redo());
    const redone = textClipOfDraft(result.current.data, added.trackId, added.clipId);
    expect(redone.style.writingMode).toBe("vertical");
    expect(redone.boxHeight).toBe(50);
    expect(redone).not.toHaveProperty("boxWidth");
  });

  it("撤销/重做恢复历史快照引用，timelineDataEquals 判定稳定", () => {
    const initial = makeTimeline("初始");
    const { result } = renderHook(() => useTimelineDraft(initial));
    const before = result.current.data;
    act(() => result.current.commit(swapVisualClips));
    const after = result.current.data;

    expect(timelineDataEquals(after, before)).toBe(false);
    act(() => result.current.undo());
    expect(result.current.data).toBe(before);
    expect(timelineDataEquals(result.current.data, initial)).toBe(true);
    expect(result.current.canRedo).toBe(true);

    act(() => result.current.redo());
    expect(result.current.data).toBe(after);
    expect(timelineDataEquals(result.current.data, after)).toBe(true);
  });

  it("无变化的 commit 不产生历史", () => {
    const { result } = renderHook(() => useTimelineDraft(makeTimeline("初始")));
    const before = result.current.data;
    // 结构相同的全新引用由 timelineDataEquals 判定为未修改
    act(() => result.current.commit((current) => structuredClone(current)));
    expect(result.current.data).toBe(before);
    expect(result.current.canUndo).toBe(false);
  });

  it("混合模式选择只产生一步历史：重复同值不入栈，撤销/重做保留模式", () => {
    const initial = makeTimeline("混合模式");
    const trackId = initial.tracks[0].id;
    const { result } = renderHook(() => useTimelineDraft(initial));

    act(() => result.current.commit(
      (current) => setClipBlendMode(current, trackId, "c1", "screen"),
    ));
    expect(visualClips(result.current.data)[0]!.blendMode).toBe("screen");
    expect(result.current.canUndo).toBe(true);
    const afterFirst = result.current.data;

    // 相同模式重复选择：更新后的文档与当前草稿深比较相等，不新增历史步骤。
    act(() => result.current.commit(
      (current) => setClipBlendMode(current, trackId, "c1", "screen"),
    ));
    expect(result.current.data).toBe(afterFirst);
    expect(result.current.canUndo).toBe(true);

    // 若重复提交错误地入栈，第一次撤销会回到 screen 而不是 normal。
    act(() => result.current.undo());
    expect(visualClips(result.current.data)[0]!.blendMode).toBe("normal");
    expect(result.current.canUndo).toBe(false);

    act(() => result.current.redo());
    expect(visualClips(result.current.data)[0]!.blendMode).toBe("screen");
    expect(result.current.canRedo).toBe(false);
  });

  it("同一 tick 内连续 commitWithResult：后一次读取前一次的提交结果并各自进入历史", () => {
    const { result } = renderHook(() => useTimelineDraft(makeTimeline("初始")));

    let firstLabel = "";
    let secondLabel = "";
    act(() => {
      firstLabel = result.current.commitWithResult((current) => {
        const data = rename(current, "A");
        return { data, result: data.label };
      });
      secondLabel = result.current.commitWithResult((current) => {
        // 第二次提交必须看到第一次的结果，而不是渲染前捕获的旧文档
        expect(current.label).toBe("A");
        const data = rename(current, "A+B");
        return { data, result: data.label };
      });
    });

    expect(firstLabel).toBe("A");
    expect(secondLabel).toBe("A+B");
    expect(result.current.data.label).toBe("A+B");
    act(() => result.current.undo());
    expect(result.current.data.label).toBe("A");
    act(() => result.current.undo());
    expect(result.current.data.label).toBe("初始");
    expect(result.current.canUndo).toBe(false);
  });

  it("commitWithResult 的无变化提交返回结果但不写历史", () => {
    const { result } = renderHook(() => useTimelineDraft(makeTimeline("初始")));
    const before = result.current.data;

    const outcome = result.current.commitWithResult((current) => ({
      data: current,
      result: "rejected" as const,
    }));

    expect(outcome).toBe("rejected");
    expect(result.current.data).toBe(before);
    expect(result.current.canUndo).toBe(false);
  });

  it("publish 提交同步内容相等的预览引用且不增加历史", () => {
    const initial = makeTimeline("初始");
    const { result } = renderHook(() => useTimelineDraft(initial));
    act(() => result.current.commit((current) => rename(current, "已编辑")));
    const beforePublish = result.current.data;

    // 拖动预览文档与当前草稿结构相等：仍需把同一结果引用发布为当前草稿，
    // 让父级与引擎看到同一文档；该发布不产生新的撤销步骤。
    act(() => {
      result.current.commitWithResult(
        (current) => ({ data: structuredClone(current), result: undefined }),
        true,
      );
    });
    expect(result.current.data).not.toBe(beforePublish);
    expect(timelineDataEquals(result.current.data, beforePublish)).toBe(true);
    expect(result.current.canUndo).toBe(true);

    act(() => result.current.undo());
    expect(result.current.data.label).toBe("初始");
    expect(result.current.canUndo).toBe(false);
  });

  it("getSnapshot 同步反映已发布但尚未渲染的提交", () => {
    const { result } = renderHook(() => useTimelineDraft(makeTimeline("初始")));
    const rendered = result.current;

    act(() => {
      rendered.commit((current) => rename(current, "A"));
      expect(rendered.data.label).toBe("初始");
      expect(rendered.getData().label).toBe("A");
      expect(rendered.getSnapshot().data).toBe(rendered.getData());
      expect(rendered.getSnapshot().canUndo).toBe(true);
    });
  });

  it("自动写回只在合法提交与撤销/重做后触发", () => {
    const { result } = renderHook(() => useTimelineDraft(makeTimeline("自动写回")));
    const autoCommit = vi.fn();
    act(() => result.current.setAutoCommit(autoCommit));

    act(() => result.current.commit((current) => rename(current, "A")));
    expect(autoCommit).toHaveBeenCalledTimes(1);
    expect(autoCommit.mock.calls[0][0]).toBe(result.current.data);

    act(() => result.current.undo());
    expect(autoCommit).toHaveBeenCalledTimes(2);
    act(() => result.current.redo());
    expect(autoCommit).toHaveBeenCalledTimes(3);

    act(() => result.current.setAutoCommit(null));
    act(() => result.current.commit((current) => rename(current, "B")));
    expect(autoCommit).toHaveBeenCalledTimes(3);
  });

  it("本地历史最多保留 50 步", () => {
    const { result } = renderHook(() => useTimelineDraft(makeTimeline("0")));
    for (let index = 1; index <= 60; index += 1) {
      act(() => result.current.commit((current) => rename(current, String(index))));
    }
    for (let index = 0; index < TIMELINE_HISTORY_LIMIT; index += 1) {
      expect(result.current.canUndo).toBe(true);
      act(() => result.current.undo());
    }
    expect(result.current.canUndo).toBe(false);
    expect(result.current.data.label).toBe("10");
  });
});

describe("跨轨移动的一步历史（10.24.4）", () => {
  function withSecondVideoTrack(data: TimelineNodeData): TimelineNodeData {
    const track: TimelineVideoTrack = {
      id: "v2",
      kind: "video",
      role: "overlay",
      hidden: false,
      volume: 1,
      muted: false,
      clips: [],
    };
    const primaryIndex = data.tracks.findIndex((candidate) => candidate.kind === "video" && candidate.role === "primary");
    const tracks = [...data.tracks];
    tracks.splice(primaryIndex + 1, 0, track);
    return { ...data, tracks };
  }

  it("成功跨轨提交只产生一步历史，撤销/重做恢复", () => {
    const initial = withSecondVideoTrack(makeTimeline("跨轨"));
    const { result } = renderHook(() => useTimelineDraft(initial));
    const sourceTrackId = initial.tracks[0].id;

    let outcome: TimelineEditResult | null = null;
    act(() => {
      outcome = result.current.commitWithResult<TimelineEditResult>((current) => {
        const edit = moveClipToTrack(current, sourceTrackId, "c1", {
          kind: "existing",
          trackId: "v2",
          placement: {
            kind: "video",
            targetIndex: 0,
          },
        });
        return { data: edit.ok ? edit.data : current, result: edit };
      });
    });
    expect(outcome).toMatchObject({ ok: true });
    expect(visualClipIds(result.current.data)).toEqual(["c2", "c1"]);
    expect(result.current.canUndo).toBe(true);

    act(() => result.current.undo());
    expect(visualClipIds(result.current.data)).toEqual(["c1", "c2"]);
    expect(result.current.canUndo).toBe(false);

    act(() => result.current.redo());
    expect(visualClipIds(result.current.data)).toEqual(["c2", "c1"]);
  });

  it("被拒绝的跨轨提交零历史、零脏标记", () => {
    const initial = withSecondVideoTrack(makeTimeline("跨轨拒绝"));
    const { result } = renderHook(() => useTimelineDraft(initial));
    const sourceTrackId = initial.tracks[0].id;
    const before = result.current.data;

    let outcome: TimelineEditResult | null = null;
    act(() => {
      outcome = result.current.commitWithResult<TimelineEditResult>((current) => {
        // 非法落点：placement 类型与视频轨不符，moveClipToTrack 拒绝，草稿保持不变
        const edit = moveClipToTrack(current, sourceTrackId, "c1", {
          kind: "existing",
          trackId: "v2",
          placement: {
            kind: "audio",
            start: 0,
          },
        });
        return { data: edit.ok ? edit.data : current, result: edit };
      });
    });

    expect(outcome).toMatchObject({ ok: false, reason: "invalid-time" });
    expect(result.current.data).toBe(before);
    expect(result.current.canUndo).toBe(false);
  });
});
