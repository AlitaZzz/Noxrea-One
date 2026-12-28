/**
 * 撤销/重做历史行为测试。
 *
 * 约定（与 canvas-store 的自动压栈一致）："改动前压栈"——所有改动之前
 * 把当前状态快照 push 进 undoStack。因此栈顶 = 最近一次改动前的状态
 * = undo 要恢复的目标。
 *
 * - undo(current)：弹出并返回栈顶（弹出即应用）；current 是撤销瞬间的
 *   现场快照，存入 redoStack，redo 用它回到撤销前。
 * - redo(current)：弹出并返回 redoStack 栈顶；current 存回 undoStack，
 *   保证 redo 之后还能再 undo。
 * - 不变量：undoStack ++ [现场] ++ reverse(redoStack) 构成完整时间线。
 *
 * 注：真实代码中 useAddNode → addNodes 走自动压栈（改动前），拖拽只在
 * onNodeDragStart 压一次。测试里为避免 300ms throttle 的时间不确定性，
 * 历史压栈全部显式调用 store.push，canvas-store 的写操作用 skipHistory。
 */

import type { Edge } from "@xyflow/react";
import { beforeEach,describe, expect, it, vi } from "vitest";

import { buildNodeIndex, nodeAbsolutePosition } from "@/features/canvas/shared/group-bounds";
import { replaceDocumentFromLocalRecord } from "@/features/canvas/stores/canvas-document-store";
import {
  beginSessionHistoryBatch,
  endSessionHistoryBatch,
  isNodeInUiState,
  NODE_UI_STATE_KEYS,
  takeCanvasSnapshot,
  TIMELINE_SYNC_HISTORY_SCOPE,
  useCanvasStore,
  withHistoryBatch,
} from "@/features/canvas/stores/canvas-store";
import { useHistoryStore } from "@/features/canvas/stores/history-store";
import type { AnyNode, ImageNodeData } from "@/features/canvas/types";
import type { HistorySnapshot } from "@/features/canvas/types";
import { useUploadProgressStore } from "@/features/canvas/upload/upload-progress-store";
import { NODE_TYPE } from "@/lib/constants";

function makeSnapshot(nodesCount: number, label = "", edges: Record<string, unknown>[] = []): HistorySnapshot {
  const nodes = Array.from({ length: nodesCount }, (_, i) => ({
    id: `n${i}`, position: { x: i * 100, y: i * 50 },
    data: { label: `${label || "node"} ${i}` },
  }));
  return {
    nodes,
    edges,
    viewport: { x: 0, y: 0, zoom: 1 },
    minimapVisible: true,
    snapEnabled: false,
  } as HistorySnapshot;
}

/** 组成员：position 为组内相对坐标，parentId 指向组 */
function member(id: string, groupId?: string): AnyNode {
  return {
    id, type: "text-node",
    position: { x: 0, y: 0 },
    data: { label: id },
    parentId: groupId,
  } as unknown as AnyNode;
}

function group(id: string): AnyNode {
  return {
    id, type: NODE_TYPE.GROUP,
    position: { x: 0, y: 0 },
    data: { label: id },
    style: { width: 200, height: 120 },
  } as unknown as AnyNode;
}

function topLevel(id: string): AnyNode {
  return {
    id, type: "text-node",
    position: { x: 0, y: 0 },
    data: { label: id },
  } as unknown as AnyNode;
}

beforeEach(() => {
  useHistoryStore.getState().clear();
  useCanvasStore.setState({ nodes: [], edges: [] });
  useUploadProgressStore.getState().clearAll();
});

describe("undo：弹出即应用（栈顶 = 最近一次改动前的状态）", () => {
  it("undo 返回的正是压入的栈顶对象本身", () => {
    const store = useHistoryStore.getState();
    const before = makeSnapshot(0, "before_change");
    store.push(before);                    // 改动前压栈
    const live = makeSnapshot(1, "live"); // 改动后的现场

    const restored = store.undo(live);
    expect(restored).toBe(before);         // 引用相等：弹出的就是应用的
    expect(useHistoryStore.getState().undoStack.length).toBe(0);
    // 现场快照进了 redoStack（不是被弹出的旧快照）
    const redo = useHistoryStore.getState().redoStack;
    expect(redo.length).toBe(1);
    expect(redo[0]).toBe(live);
  });

  it("空栈 undo 返回 null，且不向 redoStack 写入任何东西", () => {
    const store = useHistoryStore.getState();
    expect(store.undo(makeSnapshot(1, "live"))).toBeNull();
    expect(useHistoryStore.getState().redoStack.length).toBe(0);
  });

  it("空栈 redo 返回 null，且不向 undoStack 写入任何东西", () => {
    const store = useHistoryStore.getState();
    expect(store.redo(makeSnapshot(1, "live"))).toBeNull();
    expect(useHistoryStore.getState().undoStack.length).toBe(0);
  });

  it("新改动（push）清空 redoStack", () => {
    const store = useHistoryStore.getState();
    store.push(makeSnapshot(0));
    store.undo(makeSnapshot(1));
    expect(useHistoryStore.getState().redoStack.length).toBe(1);
    store.push(makeSnapshot(2));
    expect(useHistoryStore.getState().redoStack.length).toBe(0);
  });
});

describe("回归锁定：历史上的两个偏移症状", () => {
  it("连线 → 删边 → 一次 Ctrl+Z 恢复这条边（本次修复的核心场景）", () => {
    const store = useHistoryStore.getState();
    const edge = { id: "e1", source: "n0", target: "n1" };

    const beforeConnect = makeSnapshot(2, "no_edge");          // 连线前：无边
    store.push(beforeConnect);                                  // handleConnect → setEdges 自动压栈
    const beforeDelete = makeSnapshot(2, "with_edge", [edge]);  // 删除前：有边
    store.push(beforeDelete);                                   // removeEdges 自动压栈
    const liveAfterDelete = makeSnapshot(2, "deleted");         // 现场：边已删

    // 一次撤销必须恢复这条边
    const step1 = store.undo(liveAfterDelete);
    expect(step1).toBe(beforeDelete);
    expect(step1!.edges.length).toBe(1);
    expect(step1!.edges[0].id).toBe("e1");

    // 重做回到"边已删"的现场
    const redone = store.redo(step1!);
    expect(redone).toBe(liveAfterDelete);
    expect(redone!.edges.length).toBe(0);
  });

  it("创建 → 拖拽 → 第一次撤销只回退拖拽（节点在原位置），第二次才回退创建", () => {
    const store = useHistoryStore.getState();

    const beforeAdd = makeSnapshot(0, "empty");     // 创建前压栈（addNodes 自动）
    store.push(beforeAdd);
    const beforeDrag: HistorySnapshot = {            // 拖拽开始压栈（onNodeDragStart，只压一次）
      ...makeSnapshot(1, "at_origin"),
      nodes: [{ id: "n0", position: { x: 100, y: 200 }, data: { label: "a" } }],
    } as HistorySnapshot;
    store.push(beforeDrag);
    const liveAfterDrag: HistorySnapshot = {         // 现场：已拖到新位置
      ...makeSnapshot(1, "moved"),
      nodes: [{ id: "n0", position: { x: 500, y: 200 }, data: { label: "a" } }],
    } as HistorySnapshot;

    // 第一次撤销：节点还在，位置回到拖拽前 —— 不允许"整个节点消失"
    const step1 = store.undo(liveAfterDrag);
    expect(step1).toBe(beforeDrag);
    expect(step1!.nodes.length).toBe(1);
    expect(step1!.nodes[0].position.x).toBe(100);

    // 第二次撤销：回退创建，画布为空
    const step2 = store.undo(step1!);
    expect(step2).toBe(beforeAdd);
    expect(step2!.nodes.length).toBe(0);

    // 两次重做完整回到最新状态
    expect(store.redo(step2!)).toBe(beforeDrag);
    expect(store.redo(beforeDrag)).toBe(liveAfterDrag);
    expect(useHistoryStore.getState().redoStack.length).toBe(0);
  });
});

describe("撤销 ↔ 重做完整回环（不丢数据、不错位）", () => {
  it("多步撤销后逐步重做，每一步都精确复原，最终回到撤销前现场", () => {
    const store = useHistoryStore.getState();
    // 时间线：S0 → S1 → S2 → live(S3)，每次改动前压栈
    const s0 = makeSnapshot(0, "s0");
    const s1 = makeSnapshot(1, "s1");
    const s2 = makeSnapshot(2, "s2");
    const s3 = makeSnapshot(3, "s3-live");
    store.push(s0);
    store.push(s1);
    store.push(s2);

    // 连续撤销到底
    expect(store.undo(s3)).toBe(s2);
    expect(store.undo(s2)).toBe(s1);
    expect(store.undo(s1)).toBe(s0);
    expect(useHistoryStore.getState().undoStack.length).toBe(0);
    expect(useHistoryStore.getState().redoStack.length).toBe(3);

    // 连续重做到底：逐步回放，最终 = 撤销前现场 s3
    expect(store.redo(s0)).toBe(s1);
    expect(store.redo(s1)).toBe(s2);
    expect(store.redo(s2)).toBe(s3);
    expect(useHistoryStore.getState().redoStack.length).toBe(0);
    // undoStack 完整复原，还能继续撤销
    expect(useHistoryStore.getState().undoStack.length).toBe(3);
    expect(store.undo(s3)).toBe(s2);
  });

  it("集成：上传图片改 data.src → 撤销回旧值 → 重做回新值（走真实快照与应用流程）", () => {
    const historyStore = useHistoryStore.getState();
    const canvasStore = useCanvasStore.getState();

    const node = {
      id: "img1", type: "image-node",
      position: { x: 100, y: 200 },
      data: { src: "old_url", label: "test" },
      style: { width: 480, height: 360 },
    };
    useCanvasStore.setState({ nodes: [node as unknown as AnyNode] });

    // 上传写入 src 前：改动前压栈（生产中由 updateNodeData 自动完成）
    historyStore.push(takeCanvasSnapshot());
    canvasStore.updateNodeData("img1", { src: "new_url" }, undefined, { skipHistory: true });
    expect((useCanvasStore.getState().nodes[0].data as ImageNodeData).src).toBe("new_url");

    // Ctrl+Z：捕获现场 → 弹出目标 → 按键盘 handler 的方式应用
    const liveBeforeUndo = takeCanvasSnapshot();
    const snapshot = historyStore.undo(liveBeforeUndo);
    expect(snapshot).not.toBeNull();
    const s = useCanvasStore.getState();
    s.setNodes(snapshot!.nodes.map((n) => ({ ...n, selected: false })));
    s.setEdges(snapshot!.edges.map((e) => ({ ...e, selected: false })), { skipHistory: true });

    const restored = useCanvasStore.getState().nodes[0];
    expect((restored.data as ImageNodeData).src).toBe("old_url");   // src 彻底回退
    expect(restored.data.label).toBe("test");
    expect(restored.position.x).toBe(100);

    // Ctrl+Y：回到撤销前的现场（src = new_url）
    const next = historyStore.redo(takeCanvasSnapshot());
    expect(next).toBe(liveBeforeUndo);
    const st = useCanvasStore.getState();
    st.setNodes(next!.nodes.map((n) => ({ ...n, selected: false })));
    st.setEdges(next!.edges.map((e) => ({ ...e, selected: false })), { skipHistory: true });
    expect((useCanvasStore.getState().nodes[0].data as ImageNodeData).src).toBe("new_url");
  });
});

describe("异步上传竞态", () => {
  it("版本标记机制阻止过期回调覆盖撤销结果", async () => {
    const historyStore = useHistoryStore.getState();
    const canvasStore = useCanvasStore.getState();

    // 节点已存在（src 为空、无版本标记），此前的创建操作压过一条"节点干净"快照
    const cleanNode = {
      id: "img1", type: "image-node",
      position: { x: 100, y: 200 },
      data: { src: "", label: "test" },
      style: { width: 480, height: 360 },
    };
    useCanvasStore.setState({ nodes: [cleanNode as unknown as AnyNode] });
    historyStore.push(takeCanvasSnapshot()); // 模拟"下一次改动前"的压栈（快照里节点是干净的）

    // 上传开始：写入版本标记（内部状态，skipHistory，与生产一致）
    const uploadVersion = 1001;
    canvasStore.updateNodeData("img1", { upload: { uploading: false, version: uploadVersion } }, undefined, { skipHistory: true });
    expect((useCanvasStore.getState().nodes[0].data as ImageNodeData).upload?.version).toBe(1001);

    // 构造飞行中的上传
    let resolveUpload: (value: string) => void;
    const uploadPromise = new Promise<string>((r) => { resolveUpload = r; });
    const uploadTask = (async () => {
      const imgUrl = await uploadPromise;
      // === 模拟 img.onload 回调 ===
      const store = useCanvasStore.getState();
      const currentNode = store.nodes.find((n) => n.id === "img1");
      if (!currentNode) return;                                       // 节点不存在则丢弃
      if ((currentNode.data as ImageNodeData).upload?.version !== uploadVersion) return;  // 版本不匹配则丢弃
      canvasStore.updateNodeData("img1",
        { ...currentNode.data, src: imgUrl, label: "uploaded" },
        { width: 300, height: 200 },
      );
    })();

    // 上传完成前用户按了 Ctrl+Z：恢复到干净快照（无 _uploadVersion）
    const snap = historyStore.undo(takeCanvasSnapshot());
    const st = useCanvasStore.getState();
    st.setNodes(snap!.nodes.map((n) => ({ ...n, selected: false })));
    st.setEdges(snap!.edges.map((e) => ({ ...e, selected: false })), { skipHistory: true });
    expect((useCanvasStore.getState().nodes[0].data as ImageNodeData).src).toBe("");
    expect((useCanvasStore.getState().nodes[0].data as ImageNodeData).upload?.version).toBeUndefined();

    // 网络响应到达：回调应被版本标记阻挡
    resolveUpload!("http://example.com/new_uploaded.png");
    await uploadTask;

    const final = useCanvasStore.getState().nodes[0];
    expect((final.data as ImageNodeData).src).toBe("");
    expect(final.data.label).toBe("test");
    expect((final.data as ImageNodeData).upload?.version).toBeUndefined();
  });
});

describe("节点组件本地 state 同步", () => {
  it("撤销后 data.src 从非空变空字符串时本地 state 应同步清空", () => {
    // 模拟 ImageNode/VideoNode 中 useEffect 的条件：
    // 修复前：if (data.src && data.src !== src) setSrc(data.src);
    // 修复后：if (data.src !== src) setSrc(data.src || "");
    const oldSrc: string = "new_url";  // 当前的本地 state
    const newDataSrc: string = "";     // 撤销后 store 中的 data.src
    let syncedSrc = oldSrc;

    // 修复前的条件：不同步，src 卡在旧值
    if (newDataSrc && newDataSrc !== oldSrc) syncedSrc = newDataSrc;
    expect(syncedSrc).toBe("new_url");

    syncedSrc = oldSrc;

    // 修复后的条件：正确同步为空
    if (newDataSrc !== oldSrc) syncedSrc = newDataSrc || "";
    expect(syncedSrc).toBe("");
  });
});

describe("删除节点时同步清空节点级 UI 态", () => {
  // 残留 id 本身无害（uid 会话内永不复用），但撤销会以同一 id 复活节点：
  // 不清空的话，Ctrl+Z 回来的节点会带着展开/标注/裁剪/编辑/选帧模式。
  // 时间线是唯一例外：宿主需要观察到节点消失，才能按规则 7.7 提示并关闭。
  function makeImageNode(id: string): AnyNode {
    return {
      id, type: "image-node",
      position: { x: 0, y: 0 },
      data: { src: "a.png", label: id },
    } as unknown as AnyNode;
  }

  beforeEach(() => {
    useCanvasStore.setState({
      multiExpandedNodeId: null,
      annotatingNodeId: null,
      croppingNodeId: null,
      editingTextNodeId: null,
      frameCaptureNodeId: null,
      timelineNodeId: null,
    });
  });

  it("删除正展开的图片节点后展开态清空（撤销复活时不再带着展开态）", () => {
    useCanvasStore.setState({ nodes: [makeImageNode("img1")], multiExpandedNodeId: "img1" });

    useCanvasStore.getState().removeNodes(["img1"], { skipHistory: true });

    expect(useCanvasStore.getState().nodes).toHaveLength(0);
    expect(useCanvasStore.getState().multiExpandedNodeId).toBeNull();
  });

  it("删除标注/裁剪/文本编辑/选帧的目标节点时对应模式一并清空", () => {
    useCanvasStore.setState({
      nodes: [makeImageNode("n1"), makeImageNode("n2"), makeImageNode("n3"), makeImageNode("n4")],
      annotatingNodeId: "n1",
      croppingNodeId: "n2",
      editingTextNodeId: "n3",
      frameCaptureNodeId: "n4",
    });

    useCanvasStore.getState().removeNodes(["n1", "n2", "n3", "n4"], { skipHistory: true });

    const s = useCanvasStore.getState();
    expect(s.annotatingNodeId).toBeNull();
    expect(s.croppingNodeId).toBeNull();
    expect(s.editingTextNodeId).toBeNull();
    expect(s.frameCaptureNodeId).toBeNull();
  });

  it("删除时间线节点时保留 timelineNodeId，供宿主观察到删除后再提示关闭", () => {
    useCanvasStore.setState({
      nodes: [makeImageNode("tl")],
      timelineNodeId: "tl",
      croppingNodeId: "tl",
    });

    useCanvasStore.getState().removeNodes(["tl"], { skipHistory: true });

    const s = useCanvasStore.getState();
    expect(s.nodes).toHaveLength(0);
    // 同一批原子更新里清空会让 TimelineEditorHost 直接卸载，7.7 提示路径永远不会执行
    expect(s.timelineNodeId).toBe("tl");
    // 其余编辑态仍随节点删除同步清空
    expect(s.croppingNodeId).toBeNull();
  });

  it("删除无关节点不影响其他节点挂载的 UI 态", () => {
    useCanvasStore.setState({
      nodes: [makeImageNode("keep"), makeImageNode("doomed")],
      multiExpandedNodeId: "keep",
      annotatingNodeId: "keep",
    });

    useCanvasStore.getState().removeNodes(["doomed"], { skipHistory: true });

    const s = useCanvasStore.getState();
    expect(s.nodes.map((n) => n.id)).toEqual(["keep"]);
    expect(s.multiExpandedNodeId).toBe("keep");
    expect(s.annotatingNodeId).toBe("keep");
  });
});

describe("removeNodes 级联：空组即删与删组连带成员（容器型）", () => {
  it("删除组的最后一个成员时组一并删除（空组即删）", () => {
    useCanvasStore.setState({ nodes: [group("g"), member("a", "g")] });

    useCanvasStore.getState().removeNodes(["a"], { skipHistory: true });

    expect(useCanvasStore.getState().nodes.map((n) => n.id)).toEqual([]);
  });

  it("只删部分成员时组保留", () => {
    useCanvasStore.setState({
      nodes: [group("g"), member("a", "g"), member("b", "g")],
    });

    useCanvasStore.getState().removeNodes(["a"], { skipHistory: true });

    expect(useCanvasStore.getState().nodes.map((n) => n.id)).toEqual(["g", "b"]);
  });

  it("删除组节点连带全部成员（容器型：成员与壳同去，保留内容走取消编组）", () => {
    useCanvasStore.setState({
      nodes: [group("g"), member("a", "g"), member("b", "g")],
    });

    useCanvasStore.getState().removeNodes(["g"], { skipHistory: true });

    expect(useCanvasStore.getState().nodes.map((n) => n.id)).toEqual([]);
  });

  it("删组连带成员的连线一并清理（成员不再是孤立悬挂边）", () => {
    useCanvasStore.setState({
      nodes: [group("g"), member("a", "g"), member("b", "g")],
      edges: [
        { id: "e1", source: "a", target: "b" } as unknown as Edge,
        { id: "e2", source: "b", target: "outside" } as unknown as Edge,
      ],
    });

    useCanvasStore.getState().removeNodes(["g"], { skipHistory: true });

    expect(useCanvasStore.getState().edges).toEqual([]);
  });

  it("删除组 + 其全部成员：不存在空壳组，也不误伤其他组", () => {
    useCanvasStore.setState({
      nodes: [
        group("g1"), member("a", "g1"),
        group("g2"), member("b", "g2"),
      ],
    });

    useCanvasStore.getState().removeNodes(["g1", "a"], { skipHistory: true });

    expect(useCanvasStore.getState().nodes.map((n) => n.id)).toEqual(["g2", "b"]);
  });

  it("成员同时在删除清单与组级联路径下只删一次（集合幂等）", () => {
    useCanvasStore.setState({
      nodes: [group("g"), member("a", "g"), member("b", "g")],
    });

    useCanvasStore.getState().removeNodes(["g", "a"], { skipHistory: true });

    expect(useCanvasStore.getState().nodes.map((n) => n.id)).toEqual([]);
  });

  it("撤销快照完整回放级联删除前的现场（组与成员一起复活）", () => {
    useCanvasStore.setState({ nodes: [group("g"), member("a", "g")] });
    const before = takeCanvasSnapshot();
    useHistoryStore.getState().push(before);

    useCanvasStore.getState().removeNodes(["a"], { skipHistory: true });
    expect(useCanvasStore.getState().nodes).toHaveLength(0);

    const restored = useHistoryStore.getState().undo(takeCanvasSnapshot());
    expect(restored).toBe(before);
    expect(restored!.nodes.map((n: AnyNode) => n.id)).toEqual(["g", "a"]);
  });

  it("restoreFromProject 保持空组即删的不变量，有成员的组保留", () => {
    useCanvasStore.getState().restoreFromProject("p1", {
      nodes: [
        group("empty"),
        group("kept"),
        member("a", "kept"),
      ],
    });

    const nodes = useCanvasStore.getState().nodes;
    expect(nodes.map((n) => n.id)).toEqual(["kept", "a"]);
    expect(useCanvasStore.getState().viewportSyncCount).toBeGreaterThan(0);
  });

  it("restoreFromProject 丢弃未解决上传占位并剥离保留节点的 upload 瞬时态", () => {
    const uploading = {
      id: "up",
      type: "video-node",
      position: { x: 0, y: 0 },
      data: {
        label: "up",
        src: "",
        upload: { uploading: true, version: 1, previewUrl: "blob:http://localhost/up" },
      },
    } as unknown as AnyNode;
    const failed = {
      id: "failed",
      type: "image-node",
      position: { x: 0, y: 0 },
      data: {
        label: "failed",
        src: "",
        upload: { uploading: false, version: 2, error: { category: "unknown", message: "x", retryable: true } },
      },
    } as unknown as AnyNode;
    const replacing = {
      id: "rep",
      type: "image-node",
      position: { x: 0, y: 0 },
      data: {
        label: "rep",
        src: "u/hash/file.png",
        upload: { uploading: true, version: 3, previewUrl: "blob:http://localhost/rep" },
      },
    } as unknown as AnyNode;

    useCanvasStore.getState().restoreFromProject("p1", {
      nodes: [uploading, failed, replacing],
      edges: [
        { id: "e1", source: "rep", target: "up" },
        { id: "e2", source: "rep", target: "failed" },
        { id: "e3", source: "up", target: "rep" },
      ],
    });

    const loaded = useCanvasStore.getState();
    expect(loaded.nodes.map((n) => n.id)).toEqual(["rep"]);
    expect(loaded.nodes[0].data).toEqual({ label: "rep", src: "u/hash/file.png" });
    expect(loaded.edges).toEqual([]);
  });

  it("restoreFromProject 保留 parentId、成员相对坐标及连线，重复加载不改变位置", () => {
    const groupNode = { ...group("g"), position: { x: 10000, y: -3000 } };
    const child = { ...member("child", "g"), position: { x: 40, y: 60 } };
    const data = {
      nodes: [groupNode, child, member("top")],
      edges: [{ id: "e1", type: "deletable", source: "child", target: "top" }],
    };
    const original = structuredClone(data);

    for (let i = 0; i < 2; i++) {
      useCanvasStore.getState().restoreFromProject("p1", data);

      const loaded = useCanvasStore.getState();
      expect(loaded.nodes).toEqual(original.nodes);
      expect(loaded.edges).toEqual(original.edges);
      expect(nodeAbsolutePosition(loaded.nodes[1], buildNodeIndex(loaded.nodes))).toEqual({ x: 10040, y: -2940 });
      expect(loaded.nodes[1].data).not.toBe(child.data);
    }
    expect(data).toEqual(original);
  });

  it("restoreFromProject 拒绝重复节点 ID，避免静默破坏边和父子关系", () => {
    const duplicate = { id: "i-duplicate", position: { x: 0, y: 0 }, data: { label: "copy" } } as unknown as AnyNode;
    expect(() => useCanvasStore.getState().restoreFromProject("p1", {
      nodes: [
        { ...duplicate, data: { label: "first" } } as AnyNode,
        duplicate,
      ],
      edges: [{ id: "e1", source: "i-duplicate", target: "i-duplicate" }],
    })).toThrow('duplicate node id "i-duplicate"');
    expect(useCanvasStore.getState().nodes).toHaveLength(0);
  });

  it("restoreFromProject 真正切换项目时清空全部编辑态宿主", () => {
    useCanvasStore.getState().restoreFromProject("owner-a", { nodes: [] });
    useCanvasStore.setState({
      timelineNodeId: "tl",
      croppingNodeId: "n1",
      multiExpandedNodeId: "n2",
    });

    useCanvasStore.getState().restoreFromProject("owner-b", { nodes: [] });

    const s = useCanvasStore.getState();
    for (const key of NODE_UI_STATE_KEYS) expect(s[key]).toBeNull();
    // 时间线宿主不得带着旧文档的节点 id 误报「节点已删除」
    expect(s.timelineNodeId).toBeNull();
    expect(s.timelineSyncState).toEqual({ status: "unknown", nodeId: null });
  });

  it("时间线宿主被关闭或被其他编辑态挤出时同步状态一并失效", () => {
    const store = useCanvasStore.getState();
    store.setTimelineNodeId("tl");
    store.setTimelineSyncState({ status: "synced", nodeId: "tl" });
    store.setTimelineNodeId(null);
    expect(useCanvasStore.getState().timelineSyncState)
      .toEqual({ status: "unknown", nodeId: null });

    store.setTimelineNodeId("tl");
    store.setTimelineSyncState({ status: "unsynced", nodeId: "tl" });
    store.setCroppingNodeId("crop");
    expect(useCanvasStore.getState().timelineNodeId).toBeNull();
    expect(useCanvasStore.getState().timelineSyncState)
      .toEqual({ status: "unknown", nodeId: null });
  });

  it("restoreFromProject 同项目恢复保留编辑态，不冲掉加载在途的过期态", () => {
    useCanvasStore.getState().restoreFromProject("owner-a", { nodes: [] });
    useCanvasStore.setState({ timelineNodeId: "tl", croppingNodeId: "n1" });

    useCanvasStore.getState().restoreFromProject("owner-a", { nodes: [] });

    const s = useCanvasStore.getState();
    expect(s.timelineNodeId).toBe("tl");
    expect(s.croppingNodeId).toBe("n1");
  });

  it("replaceDocumentFromLocalRecord 替换整份文档时清空节点编辑态宿主", () => {
    useCanvasStore.getState().restoreFromProject("owner-a", { nodes: [] });
    useCanvasStore.setState({
      timelineNodeId: "tl",
      croppingNodeId: "n1",
      timelineSyncState: { status: "synced", nodeId: "tl" },
    });

    expect(replaceDocumentFromLocalRecord("owner-a", { nodes: [] })).toBe(true);

    const s = useCanvasStore.getState();
    for (const key of NODE_UI_STATE_KEYS) expect(s[key]).toBeNull();
    expect(s.timelineSyncState).toEqual({ status: "unknown", nodeId: null });
  });

  it("运行时写入口拒绝重复节点 ID，避免把非法状态交给 React Flow", () => {
    const node = { id: "n1", position: { x: 0, y: 0 }, data: { label: "node" } } as AnyNode;
    useCanvasStore.getState().setNodes([node]);

    expect(() => useCanvasStore.getState().setNodes([{ ...node }, { ...node }])).toThrow(
      'duplicate node id "n1"',
    );
    expect(() => useCanvasStore.getState().addNodes([{ ...node }])).toThrow(
      'duplicate node id "n1"',
    );
    expect(useCanvasStore.getState().nodes).toHaveLength(1);
    expect(useHistoryStore.getState().undoStack).toHaveLength(0);
  });

  it("删除组时清理成员的运行时上传进度", () => {
    const groupNode = group("g");
    const child = member("child", "g");
    useCanvasStore.setState({ nodes: [groupNode, child] });
    useUploadProgressStore.getState().begin("child", 1);

    useCanvasStore.getState().removeNodes(["g"], { skipHistory: true });

    expect(useUploadProgressStore.getState().byNodeId.has("child")).toBe(false);
  });
});

describe("节点级编辑态全局互斥（store 收口）", () => {
  beforeEach(() => {
    useCanvasStore.setState({
      multiExpandedNodeId: null,
      annotatingNodeId: null,
      croppingNodeId: null,
      editingTextNodeId: null,
      frameCaptureNodeId: null,
      clipCaptureNodeId: null,
      audioClipNodeId: null,
      lightingNodeId: null,
      angleEditorNodeId: null,
    });
  });

  it("激活任一编辑态时自动清空其余编辑态", () => {
    useCanvasStore.setState({ annotatingNodeId: "n1", frameCaptureNodeId: "n1", multiExpandedNodeId: "n2" });

    useCanvasStore.getState().setCroppingNodeId("n1");

    const s = useCanvasStore.getState();
    expect(s.croppingNodeId).toBe("n1");
    expect(s.annotatingNodeId).toBeNull();
    expect(s.frameCaptureNodeId).toBeNull();
    expect(s.multiExpandedNodeId).toBeNull();
  });

  it("置 null 只清自身，不误关其他编辑态", () => {
    useCanvasStore.setState({ croppingNodeId: null, lightingNodeId: "n1" });

    useCanvasStore.getState().setCroppingNodeId(null);

    expect(useCanvasStore.getState().croppingNodeId).toBeNull();
    expect(useCanvasStore.getState().lightingNodeId).toBe("n1");
  });

  it("closeForeignNodeEditors(nodeId) 只清不属于该节点的编辑态", () => {
    useCanvasStore.setState({
      annotatingNodeId: "n1",
      croppingNodeId: "n2",
      lightingNodeId: "n1",
      multiExpandedNodeId: "n2",
    });

    useCanvasStore.getState().closeForeignNodeEditors("n1");

    const s = useCanvasStore.getState();
    expect(s.annotatingNodeId).toBe("n1");
    expect(s.lightingNodeId).toBe("n1");
    expect(s.croppingNodeId).toBeNull();
    expect(s.multiExpandedNodeId).toBeNull();
  });

  it("closeForeignNodeEditors(null) 全部关闭", () => {
    useCanvasStore.setState({
      annotatingNodeId: "n1",
      frameCaptureNodeId: "n2",
      editingTextNodeId: "n3",
    });

    useCanvasStore.getState().closeForeignNodeEditors(null);

    const s = useCanvasStore.getState();
    expect(s.annotatingNodeId).toBeNull();
    expect(s.frameCaptureNodeId).toBeNull();
    expect(s.editingTextNodeId).toBeNull();
  });
});

describe("isNodeInUiState（11 态清单单源）", () => {
  const emptyUi = {
    multiExpandedNodeId: null, annotatingNodeId: null, croppingNodeId: null,
    editingTextNodeId: null, frameCaptureNodeId: null, clipCaptureNodeId: null,
    lightingNodeId: null, audioClipNodeId: null, angleEditorNodeId: null,
    panoramaNodeId: null, timelineNodeId: null,
  };

  it("节点担任任一编辑态宿主时返回 true", () => {
    const ui = { ...emptyUi, croppingNodeId: "n1" };
    expect(isNodeInUiState(ui, "n1")).toBe(true);
    expect(isNodeInUiState(ui, "n2")).toBe(false);
  });

  it("每个键都参与判定（新增编辑态只改清单一处）", () => {
    for (const key of NODE_UI_STATE_KEYS) {
      const ui = { ...emptyUi, [key]: "n9" };
      expect(isNodeInUiState(ui, "n9")).toBe(true);
    }
  });

  it("全空快照对任何节点返回 false", () => {
    expect(isNodeInUiState(emptyUi, "n1")).toBe(false);
  });

  it("清单契约：键集合恰为 11 态字面量（删键/改名即红，防静默漂移）", () => {
    expect([...NODE_UI_STATE_KEYS]).toEqual([
      "multiExpandedNodeId", "annotatingNodeId", "croppingNodeId",
      "editingTextNodeId", "frameCaptureNodeId", "clipCaptureNodeId",
      "lightingNodeId", "audioClipNodeId", "angleEditorNodeId",
      "panoramaNodeId", "timelineNodeId",
    ]);
  });
});

describe("updateNodeVisual（事件总线拆除后的单写通道）", () => {
  function addNode(id: string) {
    useCanvasStore.getState().addNodes(
      [{ id, position: { x: 0, y: 0 }, data: { label: "old", keep: 1 }, style: { width: 100 } }] as never,
      { skipHistory: true },
    );
  }

  it("position 存在时单次合并写 position+style+data（store.subscribe 恰通知一次）", () => {
    addNode("v1");
    const onChange = vi.fn();
    const unsub = useCanvasStore.subscribe(onChange);
    try {
      useCanvasStore.getState().updateNodeVisual("v1", {
        position: { x: 300, y: 400 },
        style: { width: 200 },
        data: { label: "new" },
      });
    } finally {
      unsub();
    }
    // 每次 set 恰触发一次订阅通知：通知 1 次 = 单次 setNodes（防退化为多轮全画布重渲染）
    expect(onChange).toHaveBeenCalledTimes(1);
    const n = useCanvasStore.getState().nodes.find((x) => x.id === "v1")!;
    expect(n.position).toEqual({ x: 300, y: 400 });
    expect(n.style).toMatchObject({ width: 200 });
    expect(n.data).toMatchObject({ label: "new", keep: 1 });
  });

  it("无 position 时委托 updateNodeData；skipHistory 透传 → 不压历史栈", () => {
    addNode("v2");
    useCanvasStore.getState().updateNodeVisual("v2", { data: { label: "edited" }, skipHistory: true });
    const n = useCanvasStore.getState().nodes.find((x) => x.id === "v2")!;
    expect(n.data).toMatchObject({ label: "edited", keep: 1 });
    expect(useHistoryStore.getState().undoStack.length).toBe(0);
  });

  it("对照：历史路径可达——updateNodeData forceHistory 压栈恰一次", () => {
    addNode("v2b");
    useCanvasStore.getState().updateNodeData("v2b", { label: "edited" }, undefined, { forceHistory: true });
    expect(useHistoryStore.getState().undoStack.length).toBe(1);
  });

  it("空 data 不展开：合并写保留原 data 引用", () => {
    addNode("v3");
    const before = useCanvasStore.getState().nodes.find((x) => x.id === "v3")!.data;
    useCanvasStore.getState().updateNodeVisual("v3", {
      position: { x: 1, y: 2 },
      data: {},
    });
    const after = useCanvasStore.getState().nodes.find((x) => x.id === "v3")!.data;
    expect(after).toBe(before);
  });

  it("未知节点 id 不炸（与 updateNodeData 一致的 no-op 语义）", () => {
    expect(() =>
      useCanvasStore.getState().updateNodeVisual("ghost", { data: { label: "x" } })
    ).not.toThrow();
  });
});

describe("节点顺序不变量：组先于成员（store 写入边界统一归一化）", () => {
  // React Flow 解析不到父节点时会按顶层计算绝对坐标，成员渲染错位且后续拖动
  // 落点被当成顶层节点——顺序不变量必须在写入边界保证，不能依赖调用方自觉。
  it("setNodes 把成员之后的组前置，成员内部顺序不变", () => {
    useCanvasStore.getState().setNodes([
      topLevel("t1"), member("m1", "g1"), group("g1"), member("m2", "g1"), topLevel("t2"),
    ]);

    expect(useCanvasStore.getState().nodes.map((n) => n.id)).toEqual([
      "g1", "t1", "m1", "m2", "t2",
    ]);
  });

  it("setNodes 顺序已合法时不重排", () => {
    useCanvasStore.getState().setNodes([group("g1"), member("m1", "g1"), topLevel("t1")]);

    expect(useCanvasStore.getState().nodes.map((n) => n.id)).toEqual(["g1", "m1", "t1"]);
  });

  it("addNodes 追加的成员同样归一化（批量加入不依赖调用方顺序）", () => {
    useCanvasStore.getState().addNodes([topLevel("t1")], { skipHistory: true });
    useCanvasStore.getState().addNodes([member("m1", "g1"), group("g1")], { skipHistory: true });

    expect(useCanvasStore.getState().nodes.map((n) => n.id)).toEqual(["g1", "t1", "m1"]);
  });

  it("restoreFromProject 同时满足空组即删与组先于成员", () => {
    useCanvasStore.getState().restoreFromProject("p1", {
      nodes: [member("m1", "kept"), group("empty"), group("kept")],
    });

    expect(useCanvasStore.getState().nodes.map((n) => n.id)).toEqual(["kept", "m1"]);
  });
});

describe("压栈通道二分与批量守卫（Spec: canvas-undo-redo-integrity）", () => {
  function node(id: string): AnyNode {
    return { id, type: "image-node", position: { x: 0, y: 0 }, data: { label: id } } as AnyNode;
  }

  it("forceHistory 绕过节流必定压栈（同一毫秒内连续两次都入栈）", () => {
    useCanvasStore.getState().addNodes([node("a")], { forceHistory: true });
    useCanvasStore.getState().updateNodeData("a", { label: "b" }, undefined, { forceHistory: true });
    expect(useHistoryStore.getState().undoStack.length).toBe(2);
  });

  it("addEdges 追加到最新 edges、保留现有连线并压一条记录", () => {
    useCanvasStore.setState({
      nodes: [node("a"), node("b")],
      edges: [{ id: "existing", source: "a", target: "b" } as Edge],
    });
    useCanvasStore.getState().addEdges(
      [{ id: "new", source: "b", target: "a" } as Edge],
      { forceHistory: true },
    );
    expect(useCanvasStore.getState().edges.map((e) => e.id)).toEqual(["existing", "new"]);
    expect(useHistoryStore.getState().undoStack.length).toBe(1);
  });

  it("skipHistory 始终跳过压栈", () => {
    useCanvasStore.getState().addNodes([node("a")], { skipHistory: true });
    useCanvasStore.getState().updateNodeData("a", { label: "b" }, undefined, { skipHistory: true });
    useCanvasStore.getState().updateNodeVisual("a", { data: { label: "c" }, skipHistory: true });
    useCanvasStore.getState().addEdges([{ id: "e", source: "a", target: "b" } as Edge], { skipHistory: true });
    expect(useHistoryStore.getState().undoStack.length).toBe(0);
  });

  it("updateNodeVisual 的 forceHistory 透传到压栈判定（非 position 路径）", () => {
    useCanvasStore.getState().addNodes([node("a")], { forceHistory: true });
    useCanvasStore.getState().updateNodeVisual("a", { data: { label: "renamed" }, forceHistory: true });
    expect(useHistoryStore.getState().undoStack.length).toBe(2);
  });

  it("批量守卫：批量内多次压栈调用只让首次生效，整批一条撤销", () => {
    useCanvasStore.getState().addNodes([node("a"), node("b")], { skipHistory: true });
    withHistoryBatch(() => {
      useCanvasStore.getState().removeNodes(["a"], { forceHistory: true });
      useCanvasStore.getState().removeEdges([], { forceHistory: true });
    });
    expect(useHistoryStore.getState().undoStack.length).toBe(1);
  });

  it("批量内全为 skipHistory 写入时不产生任何压栈", () => {
    useCanvasStore.getState().addNodes([node("a")], { skipHistory: true });
    withHistoryBatch(() => {
      useCanvasStore.getState().updateNodeData("a", { label: "b" }, undefined, { skipHistory: true });
    });
    expect(useHistoryStore.getState().undoStack.length).toBe(0);
  });

  it("会话级批量守卫：跨多次写入只产生一条历史，释放后恢复独立压栈", () => {
    useCanvasStore.getState().addNodes([node("a")], { skipHistory: true });
    const owner = beginSessionHistoryBatch("session-a");
    useCanvasStore.getState().updateNodeData("a", { label: "first" }, undefined, {
      forceHistory: true,
      historyScope: "session-a",
    });
    useCanvasStore.getState().updateNodeData("a", { label: "second" }, undefined, {
      forceHistory: true,
      historyScope: "session-a",
    });
    expect(useHistoryStore.getState().undoStack.length).toBe(1);
    endSessionHistoryBatch(owner, "session-a");
    useCanvasStore.getState().updateNodeData("a", { label: "third" }, undefined, { forceHistory: true });
    expect(useHistoryStore.getState().undoStack.length).toBe(2);
  });

  it("会话级时间线批量只合并同 scope，不吞掉导出节点等无关历史", () => {
    useCanvasStore.getState().addNodes([node("a")], { skipHistory: true });
    const owner = beginSessionHistoryBatch(TIMELINE_SYNC_HISTORY_SCOPE);
    useCanvasStore.getState().addNodes([node("output")], { forceHistory: true });
    useCanvasStore.getState().updateNodeData("a", { label: "timeline" }, undefined, {
      forceHistory: true,
      historyScope: TIMELINE_SYNC_HISTORY_SCOPE,
    });
    useCanvasStore.getState().updateNodeData("a", { label: "timeline-2" }, undefined, {
      forceHistory: true,
      historyScope: TIMELINE_SYNC_HISTORY_SCOPE,
    });
    expect(useHistoryStore.getState().undoStack.length).toBe(2);
    endSessionHistoryBatch(owner, TIMELINE_SYNC_HISTORY_SCOPE);
  });

  it("重复释放会话批量不会泄漏深度", () => {
    useCanvasStore.getState().addNodes([node("a")], { skipHistory: true });
    const owner = beginSessionHistoryBatch("session-b");
    endSessionHistoryBatch(owner, "session-b");
    endSessionHistoryBatch(owner, "session-b");
    useCanvasStore.getState().updateNodeData("a", { label: "first" }, undefined, { forceHistory: true });
    expect(useHistoryStore.getState().undoStack.length).toBe(1);
  });

  it("错误 owner 释放不应误关真实会话批量", () => {
    const owner = beginSessionHistoryBatch("session-c");
    endSessionHistoryBatch(Symbol("wrong-owner"), "session-c");
    useCanvasStore.getState().addNodes([node("a")], { forceHistory: true });
    useCanvasStore.getState().updateNodeData("a", { label: "x" }, undefined, {
      forceHistory: true,
      historyScope: "session-c",
    });
    useCanvasStore.getState().updateNodeData("a", { label: "y" }, undefined, {
      forceHistory: true,
      historyScope: "session-c",
    });
    // 会话批量写回必须吃到「打开编辑器前」的快照，而不是无关写入之后的快照。
    const sessionSnapshot = useHistoryStore.getState().undoStack[1];
    expect(sessionSnapshot?.nodes.find((item) => item.id === "a")?.data).toEqual({ label: "a" });
    expect(useHistoryStore.getState().undoStack.length).toBe(2);
    endSessionHistoryBatch(owner, "session-c");
  });

  it("批量 fn 抛错也配对退出：深度不泄漏，后续压栈不受批量影响", () => {
    useCanvasStore.getState().addNodes([node("a")], { skipHistory: true });
    expect(() =>
      withHistoryBatch(() => {
        useCanvasStore.getState().removeNodes(["a"], { forceHistory: true });
        throw new Error("boom");
      })
    ).toThrow("boom");
    // 批量已结束（finally 配对）：下一次离散写入正常独立压栈
    useCanvasStore.getState().addNodes([node("b")], { forceHistory: true });
    expect(useHistoryStore.getState().undoStack.length).toBe(2);
  });
});

describe("画布交互状态机：框选提交与拖动恢复", () => {
  beforeEach(() => {
    useCanvasStore.setState({ interaction: { mode: "idle" } });
  });

  it("框选激活 → 提交：box-selecting → box-selected", () => {
    const { dispatchInteraction } = useCanvasStore.getState();

    dispatchInteraction({ type: "selection-start" });
    expect(useCanvasStore.getState().interaction).toEqual({ mode: "box-selecting" });

    dispatchInteraction({ type: "selection-commit" });
    expect(useCanvasStore.getState().interaction).toEqual({ mode: "box-selected" });
  });

  it("框选提交后拖动节点，松手恢复到 box-selected", () => {
    const { dispatchInteraction } = useCanvasStore.getState();
    dispatchInteraction({ type: "selection-start" });
    dispatchInteraction({ type: "selection-commit" });

    dispatchInteraction({ type: "node-drag-start" });
    expect(useCanvasStore.getState().interaction).toEqual({
      mode: "dragging-nodes",
      prev: "box-selected",
    });

    dispatchInteraction({ type: "node-drag-stop" });
    expect(useCanvasStore.getState().interaction).toEqual({ mode: "box-selected" });
  });

  it("框选进行中拖动仍恢复 box-selecting，点击后回到 idle", () => {
    const { dispatchInteraction } = useCanvasStore.getState();
    dispatchInteraction({ type: "selection-start" });

    dispatchInteraction({ type: "node-drag-start" });
    expect(useCanvasStore.getState().interaction).toEqual({
      mode: "dragging-nodes",
      prev: "box-selecting",
    });
    dispatchInteraction({ type: "node-drag-stop" });
    expect(useCanvasStore.getState().interaction).toEqual({ mode: "box-selecting" });

    dispatchInteraction({ type: "click" });
    expect(useCanvasStore.getState().interaction).toEqual({ mode: "idle" });
  });
});
