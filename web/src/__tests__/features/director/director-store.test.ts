/**
 * 导演台状态仓库重置回归测试：reset 必须恢复全部默认字段，
 * 并为 sceneState 生成全新对象（避免组件间共享同一可变默认快照）。
 */
import { beforeEach, describe, expect, it } from "vitest";

import { useDirectorStore } from "@/features/director/director-store";

describe("director-store reset", () => {
  beforeEach(() => {
    useDirectorStore.getState().reset();
  });

  it("reset 恢复全部默认字段与全新 sceneState 对象", () => {
    const store = useDirectorStore.getState();
    const initialScene = store.sceneState;

    store.setRatio("16:9");
    store.setCameraView(true);
    store.setSelectedId("e1");
    store.setTransformMode("rotate");
    store.setEntities([{ id: "e1", type: "prop", name: "方块", visible: true }]);
    store.setSceneState({
      scale: 2,
      labels: false,
      ground: { visible: false, opacity: 0.1, height: 1 },
      panoActive: true,
    });
    store.bumpInspector();
    store.addShot({ id: "s1", ref: "r", name: "镜头", cameraId: "c1", createdAt: 1 });

    useDirectorStore.getState().reset();
    const next = useDirectorStore.getState();

    expect(next.entities).toEqual([]);
    expect(next.selectedId).toBeNull();
    expect(next.selectedIds).toEqual([]);
    expect(next.transformMode).toBe("translate");
    expect(next.cameraView).toBe(false);
    expect(next.ratio).toBe("auto");
    expect(next.shots).toEqual([]);
    expect(next.runtime).toBeNull();
    expect(next.inspectorTick).toBe(0);
    expect(next.sceneState).toEqual({
      scale: 1,
      pos: { x: 0, y: 0, z: 0 },
      rot: { x: 0, y: 0, z: 0 },
      sky: initialScene.sky,
      labels: true,
      ground: { visible: true, opacity: 0.4, height: 0 },
      panoActive: false,
      panoRot: 0,
      panoRadius: 60,
    });
    expect(next.sceneState).not.toBe(initialScene);
  });

  it("连续两次 reset 生成不同 sceneState 引用", () => {
    const first = useDirectorStore.getState().sceneState;
    useDirectorStore.getState().reset();
    const second = useDirectorStore.getState().sceneState;
    expect(second).not.toBe(first);
    expect(second).toEqual(first);
  });
});
