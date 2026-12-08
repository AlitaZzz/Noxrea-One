/**
 * useFileDrop 生产 hook 的路由测试。
 *
 * 只验证 hook 自身的落点判定与分流（文件 → 上传管道、资产 → 回调、参考拖拽忽略、
 * 空列表 / 忽略目标不触发）；文件 → 节点的网格排布由 create-nodes-from-files 的
 * 单元测试覆盖，避免在此复制生产实现。
 */
// @vitest-environment jsdom

import { act, renderHook } from "@testing-library/react";
import type { DragEvent, RefObject } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ASSET_DRAG_TYPE } from "@/entities/asset";
import {
  isCanvasDropTarget,
  useFileDrop,
} from "@/features/canvas/hooks/use-file-drop";
import {
  TIMELINE_SOURCE_DRAG_TYPE,
  TIMELINE_TEXT_DRAG_TYPE,
} from "@/features/canvas/timeline/editor/timeline-drag";

const mocks = vi.hoisted(() => ({
  createNodesFromFiles: vi.fn(),
}));

vi.mock("@/features/canvas/upload", () => ({
  createNodesFromFiles: (...args: unknown[]) => mocks.createNodesFromFiles(...args),
}));

type DataTransferLike = {
  types: string[];
  files: File[];
  dropEffect: string;
  getData: (type: string) => string;
};

function makeDataTransfer(opts: {
  types?: string[];
  files?: File[];
  data?: Record<string, string>;
} = {}): DataTransferLike {
  return {
    types: opts.types ?? [],
    files: opts.files ?? [],
    dropEffect: "none",
    getData: (type) => opts.data?.[type] ?? "",
  };
}

function makeEvent(
  dataTransfer: DataTransferLike | null,
  target: EventTarget | null = null,
  clientX = 120,
  clientY = 80,
): DragEvent {
  return {
    preventDefault: vi.fn(),
    target: target ?? { closest: () => null },
    dataTransfer,
    clientX,
    clientY,
  } as unknown as DragEvent;
}

function file(name: string, type: string): File {
  return new File(["x"], name, { type });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.createNodesFromFiles.mockResolvedValue(undefined);
});

describe("useFileDrop（生产 hook）", () => {
  it("拖入文件：按落点交给 createNodesFromFiles，不走资产回调", async () => {
    const screenToFlowPosition = vi.fn(() => ({ x: 10, y: 20 }));
    const onAssetDrop = vi.fn();
    const { result } = renderHook(() => useFileDrop(screenToFlowPosition, undefined, undefined, onAssetDrop));

    const files = [file("a.png", "image/png"), file("b.mp4", "video/mp4")];
    await act(async () => {
      await result.current.handleDrop(makeEvent(makeDataTransfer({ types: ["Files"], files })));
    });

    expect(screenToFlowPosition).toHaveBeenCalledWith({ x: 120, y: 80 });
    expect(mocks.createNodesFromFiles).toHaveBeenCalledWith(files, { x: 10, y: 20 });
    expect(onAssetDrop).not.toHaveBeenCalled();
  });

  it("拖入资产：解析 ASSET_DRAG_TYPE 后调用 onAssetDrop，不触发上传", async () => {
    const pos = { x: 30, y: 40 };
    const screenToFlowPosition = vi.fn(() => pos);
    const onAssetDrop = vi.fn();
    const { result } = renderHook(() => useFileDrop(screenToFlowPosition, undefined, undefined, onAssetDrop));

    const asset = { id: "asset-1", fileKey: "user/1/a.png" };
    await act(async () => {
      await result.current.handleDrop(
        makeEvent(makeDataTransfer({ types: [ASSET_DRAG_TYPE], data: { [ASSET_DRAG_TYPE]: JSON.stringify(asset) } })),
      );
    });

    expect(onAssetDrop).toHaveBeenCalledWith(asset, pos);
    expect(mocks.createNodesFromFiles).not.toHaveBeenCalled();
  });

  it("资产数据损坏 / 缺少回调：静默丢弃，不抛错也不上传", async () => {
    const { result: withoutHandler } = renderHook(() => useFileDrop((p) => p));
    await act(async () => {
      await withoutHandler.current.handleDrop(
        makeEvent(makeDataTransfer({ types: [ASSET_DRAG_TYPE], data: { [ASSET_DRAG_TYPE]: "{bad" } })),
      );
    });
    expect(mocks.createNodesFromFiles).not.toHaveBeenCalled();

    const onAssetDrop = vi.fn();
    const { result } = renderHook(() => useFileDrop((p) => p, undefined, undefined, onAssetDrop));
    await act(async () => {
      await result.current.handleDrop(
        makeEvent(makeDataTransfer({ types: [ASSET_DRAG_TYPE], data: { [ASSET_DRAG_TYPE]: "{bad" } })),
      );
    });
    expect(onAssetDrop).not.toHaveBeenCalled();
    expect(mocks.createNodesFromFiles).not.toHaveBeenCalled();
  });

  it("时间线素材拖放：画布容器不抢放置，也不触发上传", async () => {
    const { result } = renderHook(() => useFileDrop((p) => p));
    const transfer = makeDataTransfer({ types: [TIMELINE_SOURCE_DRAG_TYPE] });

    const over = makeEvent(transfer);
    act(() => { result.current.handleDragOver(over); });
    expect(over.preventDefault).not.toHaveBeenCalled();
    expect(transfer.dropEffect).toBe("none");

    await act(async () => {
      await result.current.handleDrop(makeEvent(transfer));
    });
    expect(mocks.createNodesFromFiles).not.toHaveBeenCalled();

    const start = makeEvent(transfer);
    act(() => { result.current.handleDragStart(start); });
    expect(start.preventDefault).not.toHaveBeenCalled();
  });

  it("时间线默认文本拖放：同样不抢画布放置，也不触发上传", async () => {
    const { result } = renderHook(() => useFileDrop((p) => p));
    const transfer = makeDataTransfer({ types: [TIMELINE_TEXT_DRAG_TYPE] });

    const over = makeEvent(transfer);
    act(() => { result.current.handleDragOver(over); });
    expect(over.preventDefault).not.toHaveBeenCalled();
    expect(transfer.dropEffect).toBe("none");

    await act(async () => {
      await result.current.handleDrop(makeEvent(transfer));
    });
    expect(mocks.createNodesFromFiles).not.toHaveBeenCalled();
  });

  it("参考区缩略图拖拽、空文件列表：不触发上传", async () => {
    const { result } = renderHook(() => useFileDrop((p) => p));

    await act(async () => {
      await result.current.handleDrop(
        makeEvent(makeDataTransfer({ types: ["application/x-ref-image"] })),
      );
    });
    await act(async () => {
      await result.current.handleDrop(makeEvent(makeDataTransfer({ types: ["Files"], files: [] })));
    });

    expect(mocks.createNodesFromFiles).not.toHaveBeenCalled();
  });

  it("额外忽略策略：drop 与 dragover 都不处理", async () => {
    const blocked = { closest: () => ({}) } as unknown as HTMLElement;
    const { result } = renderHook(() => useFileDrop((p) => p, (target) => target === blocked));

    await act(async () => {
      await result.current.handleDrop(makeEvent(makeDataTransfer({ types: ["Files"], files: [file("a.png", "image/png")] }), blocked));
    });
    expect(mocks.createNodesFromFiles).not.toHaveBeenCalled();

    const over = makeEvent(makeDataTransfer({ types: ["Files"], files: [file("a.png", "image/png")] }), blocked);
    act(() => { result.current.handleDragOver(over); });
    expect(over.preventDefault).not.toHaveBeenCalled();
  });

  it("dragover 分流：文件接受并显示遮罩，资产接受，参考 / 非文件拒绝但不显示遮罩", () => {
    const { result } = renderHook(() => useFileDrop((p) => p));

    const filesOver = makeEvent(makeDataTransfer({ types: ["Files"] }));
    act(() => { result.current.handleDragOver(filesOver); });
    expect(filesOver.preventDefault).toHaveBeenCalled();
    expect(filesOver.dataTransfer!.dropEffect).toBe("copy");
    expect(result.current.isFileDragging).toBe(true);

    const assetOver = makeEvent(makeDataTransfer({ types: [ASSET_DRAG_TYPE] }));
    act(() => { result.current.handleDragOver(assetOver); });
    expect(assetOver.dataTransfer!.dropEffect).toBe("copy");

    const refOver = makeEvent(makeDataTransfer({ types: ["application/x-ref-video"] }));
    act(() => { result.current.handleDragOver(refOver); });
    expect(refOver.preventDefault).toHaveBeenCalled();
    expect(refOver.dataTransfer!.dropEffect).toBe("none");
  });

  it("dragstart 只拦截浏览器原生拖拽，放行参考拖拽与资产拖拽", () => {
    const { result } = renderHook(() => useFileDrop((p) => p));

    const native = makeEvent(makeDataTransfer({ types: ["text/plain"] }));
    act(() => { result.current.handleDragStart(native); });
    expect(native.preventDefault).toHaveBeenCalled();

    const ref = makeEvent(makeDataTransfer({ types: ["application/x-ref-audio"] }));
    act(() => { result.current.handleDragStart(ref); });
    expect(ref.preventDefault).not.toHaveBeenCalled();

    const asset = makeEvent(makeDataTransfer({ types: [ASSET_DRAG_TYPE] }));
    act(() => { result.current.handleDragStart(asset); });
    expect(asset.preventDefault).not.toHaveBeenCalled();
  });
});

describe("useFileDrop 落点 DOM 判定（只接受画布容器内的落点）", () => {
  function setupWithContainer() {
    const container = document.createElement("div");
    const inner = document.createElement("div");
    // 模拟经 Portal 挂到画布容器之外的覆盖浮层（全屏模态、媒体预览、节点检查器等）
    const overlay = document.createElement("div");
    container.append(inner);
    document.body.append(container, overlay);
    const containerRef = { current: container } as RefObject<HTMLElement | null>;
    const screenToFlowPosition = vi.fn(() => ({ x: 1, y: 2 }));
    const { result } = renderHook(() => useFileDrop(screenToFlowPosition, undefined, containerRef));
    return { result, inner, overlay };
  }

  it("落点在画布容器内：drop 建节点，dragover 显示遮罩", async () => {
    const { result, inner } = setupWithContainer();

    const over = makeEvent(makeDataTransfer({ types: ["Files"] }), inner);
    act(() => { result.current.handleDragOver(over); });
    expect(over.preventDefault).toHaveBeenCalled();
    expect(result.current.isFileDragging).toBe(true);

    await act(async () => {
      await result.current.handleDrop(
        makeEvent(makeDataTransfer({ types: ["Files"], files: [file("a.png", "image/png")] }), inner),
      );
    });
    expect(mocks.createNodesFromFiles).toHaveBeenCalledTimes(1);
  });

  it("落点在 Portal 浮层（容器外）：drop 不建节点，dragover 不显示遮罩", async () => {
    const { result, overlay } = setupWithContainer();

    await act(async () => {
      await result.current.handleDrop(
        makeEvent(makeDataTransfer({ types: ["Files"], files: [file("a.png", "image/png")] }), overlay),
      );
    });
    expect(mocks.createNodesFromFiles).not.toHaveBeenCalled();

    const over = makeEvent(makeDataTransfer({ types: ["Files"] }), overlay);
    act(() => { result.current.handleDragOver(over); });
    expect(over.preventDefault).not.toHaveBeenCalled();
    expect(result.current.isFileDragging).toBe(false);
  });

  it("拖入资产卡片到容器内落点：走资产回调，不受落点判定影响", async () => {
    const container = document.createElement("div");
    const inner = document.createElement("div");
    container.append(inner);
    document.body.append(container);
    const containerRef = { current: container } as RefObject<HTMLElement | null>;
    const screenToFlowPosition = vi.fn(() => ({ x: 5, y: 6 }));
    const onAssetDrop = vi.fn();
    const { result } = renderHook(() =>
      useFileDrop(screenToFlowPosition, undefined, containerRef, onAssetDrop),
    );

    const asset = { id: "asset-1", fileKey: "user/1/a.png" };
    await act(async () => {
      await result.current.handleDrop(
        makeEvent(
          makeDataTransfer({ types: [ASSET_DRAG_TYPE], data: { [ASSET_DRAG_TYPE]: JSON.stringify(asset) } }),
          inner,
        ),
      );
    });

    expect(onAssetDrop).toHaveBeenCalledWith(asset, { x: 5, y: 6 });
    expect(mocks.createNodesFromFiles).not.toHaveBeenCalled();
  });
});

describe("isCanvasDropTarget", () => {
  it("容器自身与后代为真，容器外与非元素目标为假，空容器退化为真", () => {
    const container = document.createElement("div");
    const child = document.createElement("div");
    container.append(child);

    expect(isCanvasDropTarget(container, container)).toBe(true);
    expect(isCanvasDropTarget(container, child)).toBe(true);
    expect(isCanvasDropTarget(container, document.createElement("div"))).toBe(false);
    // 无容器时无法判定，退化为接受
    expect(isCanvasDropTarget(null, child)).toBe(true);
    // 非元素目标（无法做 DOM 落点判定）按不在画布落点处理
    expect(isCanvasDropTarget(container, {} as unknown as HTMLElement)).toBe(false);
  });
});
