// @vitest-environment jsdom

import type { DragEvent } from "react";
import { describe, expect, it } from "vitest";

import {
  endTimelineSourceDrag,
  getTimelineDragSourceId,
  readTimelineSourceDrag,
  TIMELINE_SOURCE_DRAG_TYPE,
  writeTimelineSourceDrag,
} from "@/features/canvas/timeline/editor/source-drag";

class ProtectedDataTransfer {
  readonly types: string[] = [];
  effectAllowed = "none";
  dropEffect = "none";
  private phase: "dragover" | "drop" = "dragover";
  private readonly values = new Map<string, string>();
  readonly getDataCalls: string[] = [];

  setData(type: string, value: string): void {
    if (!this.types.includes(type)) this.types.push(type);
    this.values.set(type, value);
  }

  getData(type: string): string {
    this.getDataCalls.push(type);
    // 浏览器保护模式：dragover 阶段自定义格式不可读。
    return this.phase === "drop" ? (this.values.get(type) ?? "") : "";
  }

  setPhase(phase: "dragover" | "drop"): void {
    this.phase = phase;
  }
}

function eventWith(transfer: ProtectedDataTransfer): DragEvent {
  return { dataTransfer: transfer } as unknown as DragEvent;
}

describe("时间线素材拖放活动会话（10.23）", () => {
  it("dragover 不读保护数据，从活动会话取同源 sourceId", () => {
    const transfer = new ProtectedDataTransfer();
    writeTimelineSourceDrag(eventWith(transfer), "source-1");

    expect(getTimelineDragSourceId(eventWith(transfer))).toBe("source-1");
    expect(transfer.getDataCalls).toEqual([]);
  });

  it("drop 阶段读取真实载荷并与会话校验", () => {
    const transfer = new ProtectedDataTransfer();
    writeTimelineSourceDrag(eventWith(transfer), "source-1");
    transfer.setPhase("drop");

    expect(readTimelineSourceDrag(eventWith(transfer))).toBe("source-1");
    expect(transfer.getDataCalls).toEqual([TIMELINE_SOURCE_DRAG_TYPE]);
  });

  it("载荷与会话不一致、其它 DataTransfer、会话结束均拒绝", () => {
    const transfer = new ProtectedDataTransfer();
    const other = new ProtectedDataTransfer();
    const token = writeTimelineSourceDrag(eventWith(transfer), "source-1");
    other.setData(TIMELINE_SOURCE_DRAG_TYPE, "source-2");
    transfer.setPhase("drop");
    other.setPhase("drop");

    expect(getTimelineDragSourceId(eventWith(other))).toBe("source-1");
    expect(readTimelineSourceDrag(eventWith(other))).toBeNull();
    endTimelineSourceDrag(token);
    expect(getTimelineDragSourceId(eventWith(transfer))).toBeNull();
    expect(readTimelineSourceDrag(eventWith(transfer))).toBeNull();
  });

  it("非时间线载荷始终被忽略", () => {
    const transfer = new ProtectedDataTransfer();
    transfer.setData("text/plain", "source-1");

    expect(getTimelineDragSourceId(eventWith(transfer))).toBeNull();
    expect(readTimelineSourceDrag(eventWith(transfer))).toBeNull();
  });

  it("过期 token 不清理新会话", () => {
    const first = new ProtectedDataTransfer();
    const second = new ProtectedDataTransfer();
    const staleToken = writeTimelineSourceDrag(eventWith(first), "source-1");
    const activeToken = writeTimelineSourceDrag(eventWith(second), "source-2");

    expect(staleToken).not.toBe(activeToken);
    endTimelineSourceDrag(staleToken);
    expect(getTimelineDragSourceId(eventWith(second))).toBe("source-2");

    endTimelineSourceDrag(activeToken);
    expect(getTimelineDragSourceId(eventWith(second))).toBeNull();
  });
});
