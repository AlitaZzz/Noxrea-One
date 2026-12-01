// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { TIMELINE_HISTORY_LIMIT, useTimelineDraft } from "@/features/canvas/timeline/draft";
import {
  createEmptyTimelineData,
  type TimelineAudioSource,
  type TimelineAudioTrack,
  timelineDataEquals,
  type TimelineNodeData,
  type TimelineVideoSource,
  type TimelineVideoTrack,
  type TimelineVisualClip,
} from "@/features/canvas/timeline/model";
import {
  moveClipToIndex,
  moveClipToTrack,
  setClipMuted,
  type TimelineEditResult,
} from "@/features/canvas/timeline/operations";

afterEach(cleanup);

const keyOf = (index: number) => `1/aa/${index.toString(16).padStart(64, "0")}`;

function videoSource(): TimelineVideoSource {
  return {
    id: "s-video",
    src: keyOf(1),
    label: "视频素材",
    kind: "video",
    duration: 10,
    hasAudio: true,
    channels: 2,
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
    volume: 1,
    muted: false,
    clips: [
      { id: "c1", sourceId: video.id, start: 0, in: 0, out: 2, volume: 1 },
      { id: "c2", sourceId: video.id, start: 2, in: 2, out: 5, volume: 0.8, muted: true },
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
    expect(result.current.dirty).toBe(false);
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
    expect(result.current.dirty).toBe(true);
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
    expect(result.current.dirty).toBe(true);

    act(() => result.current.undo());
    expect(result.current.data).toBe(before);
    expect(visualClipIds(result.current.data)).toEqual(["c1", "c2"]);
    expect(result.current.canUndo).toBe(false);
    expect(result.current.dirty).toBe(false);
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
    expect(result.current.dirty).toBe(false);
    expect(result.current.canRedo).toBe(true);

    act(() => result.current.redo());
    expect(result.current.data).toBe(after);
    expect(timelineDataEquals(result.current.data, after)).toBe(true);
    expect(result.current.dirty).toBe(true);
  });

  it("无变化的 commit 不产生历史", () => {
    const { result } = renderHook(() => useTimelineDraft(makeTimeline("初始")));
    const before = result.current.data;
    // 结构相同的全新引用由 timelineDataEquals 判定为未修改
    act(() => result.current.commit((current) => structuredClone(current)));
    expect(result.current.data).toBe(before);
    expect(result.current.canUndo).toBe(false);
    expect(result.current.dirty).toBe(false);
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
    expect(result.current.dirty).toBe(false);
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

  it("getSnapshot 同步反映已发布但尚未渲染的提交与脏状态", () => {
    const { result } = renderHook(() => useTimelineDraft(makeTimeline("初始")));
    const rendered = result.current;

    act(() => {
      rendered.commit((current) => rename(current, "A"));
      // 渲染值仍是上一次投影；同步快照必须已是提交后的草稿
      expect(rendered.data.label).toBe("初始");
      expect(rendered.getData().label).toBe("A");
      expect(rendered.getSnapshot().data).toBe(rendered.getData());
      expect(rendered.getSnapshot().dirty).toBe(true);

      rendered.markSaved();
      expect(rendered.getSnapshot().data.label).toBe("A");
      expect(rendered.getSnapshot().dirty).toBe(false);
    });

    expect(result.current.data.label).toBe("A");
    expect(result.current.dirty).toBe(false);
  });

  it("静音再取消回到初始业务状态：muted:false 与缺省等价，不产生脏状态", () => {
    const initial = makeTimeline("初始");
    const trackId = initial.tracks[0].id;
    const { result } = renderHook(() => useTimelineDraft(initial));
    const setMuted = (current: TimelineNodeData, muted: boolean): TimelineNodeData => {
      const next = setClipMuted(current, trackId, "c1", muted);
      if (!next.ok) throw new Error(`setClipMuted failed: ${next.reason}`);
      return next.data;
    };

    act(() => result.current.commit((current) => setMuted(current, true)));
    expect(result.current.dirty).toBe(true);

    // 取消静音写入 muted:false：与基线的缺省表示同一业务状态，不能继续判脏
    act(() => result.current.commit((current) => setMuted(current, false)));
    expect(result.current.dirty).toBe(false);
  });

  it("markSaved 前移脏基线并清空本地历史，不改当前草稿", () => {
    const { result } = renderHook(() => useTimelineDraft(makeTimeline("初始")));
    act(() => result.current.commit(swapVisualClips));
    const before = result.current.data;
    act(() => result.current.markSaved());
    expect(result.current.data).toBe(before);
    expect(visualClipIds(result.current.data)).toEqual(["c2", "c1"]);
    expect(result.current.dirty).toBe(false);
    expect(result.current.canUndo).toBe(false);
    expect(result.current.canRedo).toBe(false);
    act(() => result.current.commit((current) => rename(current, "B")));
    expect(result.current.dirty).toBe(true);
    expect(result.current.canUndo).toBe(true);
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
        const edit = moveClipToTrack(current, sourceTrackId, "c1", "v2", {
          kind: "video",
          targetIndex: 0,
        });
        return { data: edit.ok ? edit.data : current, result: edit };
      });
    });
    expect(outcome).toMatchObject({ ok: true });
    expect(visualClipIds(result.current.data)).toEqual(["c2", "c1"]);
    expect(result.current.dirty).toBe(true);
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
        const edit = moveClipToTrack(current, sourceTrackId, "c1", "v2", {
          kind: "audio",
          start: 0,
        });
        return { data: edit.ok ? edit.data : current, result: edit };
      });
    });

    expect(outcome).toMatchObject({ ok: false, reason: "invalid-time" });
    expect(result.current.data).toBe(before);
    expect(result.current.canUndo).toBe(false);
    expect(result.current.dirty).toBe(false);
  });
});
