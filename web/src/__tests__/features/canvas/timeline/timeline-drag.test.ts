// @vitest-environment jsdom

import type { DragEvent } from "react";
import { describe, expect, it } from "vitest";

import {
  endTimelineDrag,
  getTimelineDragPayload,
  readTimelineDrag,
  TIMELINE_SOURCE_DRAG_TYPE,
  TIMELINE_TEXT_DRAG_TYPE,
  writeTimelineDrag,
} from "@/features/canvas/timeline/editor/timeline-drag";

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

describe("时间线内部拖放活动会话（10.23）", () => {
  it("dragover 不读保护数据，从活动会话取素材载荷", () => {
    const transfer = new ProtectedDataTransfer();
    writeTimelineDrag(eventWith(transfer), { kind: "source", sourceId: "source-1" });

    expect(getTimelineDragPayload(eventWith(transfer))).toEqual({
      kind: "source",
      sourceId: "source-1",
    });
    expect(transfer.getDataCalls).toEqual([]);
  });

  it("默认文本使用独立类型；dragover 同样不读保护数据", () => {
    const transfer = new ProtectedDataTransfer();
    writeTimelineDrag(eventWith(transfer), { kind: "text" });

    expect(getTimelineDragPayload(eventWith(transfer))).toEqual({ kind: "text" });
    expect(transfer.getDataCalls).toEqual([]);
    expect(transfer.types).toEqual([TIMELINE_TEXT_DRAG_TYPE]);
  });

  it("drop 阶段读取真实载荷并与会话校验", () => {
    const transfer = new ProtectedDataTransfer();
    writeTimelineDrag(eventWith(transfer), { kind: "source", sourceId: "source-1" });
    transfer.setPhase("drop");

    expect(readTimelineDrag(eventWith(transfer))).toEqual({
      kind: "source",
      sourceId: "source-1",
    });
    expect(transfer.getDataCalls).toEqual([TIMELINE_SOURCE_DRAG_TYPE]);
  });

  it("载荷与会话不一致、其它 DataTransfer、会话结束均拒绝", () => {
    const transfer = new ProtectedDataTransfer();
    const other = new ProtectedDataTransfer();
    const token = writeTimelineDrag(eventWith(transfer), { kind: "source", sourceId: "source-1" });
    other.setData(TIMELINE_SOURCE_DRAG_TYPE, "source-2");
    transfer.setPhase("drop");
    other.setPhase("drop");

    expect(getTimelineDragPayload(eventWith(other))).toEqual({
      kind: "source",
      sourceId: "source-1",
    });
    expect(readTimelineDrag(eventWith(other))).toBeNull();
    endTimelineDrag(token);
    expect(getTimelineDragPayload(eventWith(transfer))).toBeNull();
    expect(readTimelineDrag(eventWith(transfer))).toBeNull();
  });

  it("非时间线载荷始终被忽略", () => {
    const transfer = new ProtectedDataTransfer();
    transfer.setData("text/plain", "source-1");

    expect(getTimelineDragPayload(eventWith(transfer))).toBeNull();
    expect(readTimelineDrag(eventWith(transfer))).toBeNull();
  });

  it("过期 token 不清理新会话", () => {
    const first = new ProtectedDataTransfer();
    const second = new ProtectedDataTransfer();
    const staleToken = writeTimelineDrag(eventWith(first), { kind: "source", sourceId: "source-1" });
    const activeToken = writeTimelineDrag(eventWith(second), { kind: "text" });

    expect(staleToken).not.toBe(activeToken);
    endTimelineDrag(staleToken);
    expect(getTimelineDragPayload(eventWith(second))).toEqual({ kind: "text" });

    endTimelineDrag(activeToken);
    expect(getTimelineDragPayload(eventWith(second))).toBeNull();
  });
});
