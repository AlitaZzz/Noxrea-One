/**
 * DirectorViewport 运行时行为回归测试（Three.js 舞台与控件以替身注入）：
 * 锁定实体增删与标签清理、角色名预留释放、相机可见性与机位视角退出、
 * 选中/gizmo/环状态、群众成员操作、场景变换不可变更新、标签显隐恢复与 resize。
 */
// @vitest-environment jsdom

import { act, cleanup, render, waitFor } from "@testing-library/react";
import * as THREE from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Fn = ReturnType<typeof vi.fn>;

const core = vi.hoisted(() => ({
  stages: [] as unknown[],
  rigs: [] as unknown[],
  gizmos: [] as unknown[],
  selections: [] as unknown[],
  navGizmos: [] as unknown[],
  loadCalls: [] as string[],
  disposed: [] as string[],
  loadAttempts: 0,
  failLoads: 0,
  failOnAttempt: 0,
  loadGateAtAttempt: 0,
  loadGate: null as Promise<void> | null,
}));

vi.mock("react-i18next", () => ({
  initReactI18next: { type: "3rdParty", init: () => undefined },
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "zh" } }),
}));

vi.mock("@/components/ui/use-app-feedback", () => ({
  useAppFeedback: () => ({
    message: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
    notification: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
  }),
}));

const mocks = vi.hoisted(() => ({
  uploadOne: vi.fn(async () => ({ url: "", key: "uploaded-key" })),
}));

vi.mock("@/entities/asset", () => ({ uploadOne: mocks.uploadOne }));
vi.mock("@/lib/load-media-image", () => ({ loadMediaImage: vi.fn() }));

vi.mock("@/features/director/core/stage", () => {
  class MockStage {
    viewport: HTMLElement;
    scene = new THREE.Scene();
    world = new THREE.Group();
    camera = new THREE.PerspectiveCamera(40, 1, 0.05, 1000);
    activeCamera: THREE.PerspectiveCamera | null = null;
    renderer = { domElement: document.createElement("canvas"), render: vi.fn() };
    frameCallback: Fn | null = null;
    onResize = vi.fn();
    requestRender = vi.fn();
    add = vi.fn((obj: THREE.Object3D) => this.scene.add(obj));
    remove = vi.fn((obj: THREE.Object3D) => {
      obj.parent?.remove(obj);
    });
    setWorldScale = vi.fn();
    setWorldPos = vi.fn();
    setWorldRot = vi.fn();
    setSkyColor = vi.fn();
    setGroundVisible = vi.fn();
    setGroundOpacity = vi.fn();
    setGroundHeight = vi.fn();
    setPanoramaRotation = vi.fn();
    setPanoramaRadius = vi.fn();
    setPanorama = vi.fn();
    clearPanorama = vi.fn();
    setFrameCallback = vi.fn((cb: Fn) => {
      this.frameCallback = cb;
    });
    dispose = vi.fn();

    constructor(viewport: HTMLElement) {
      this.viewport = viewport;
      core.stages.push(this);
    }
  }
  return { Stage: MockStage };
});

vi.mock("@/features/director/core/camera-rig", () => {
  class MockCameraRig {
    controls = {
      enabled: true,
      target: new THREE.Vector3(0, 0.95, 0),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      update: vi.fn(),
      dispose: vi.fn(),
    };
    frameRect: { x: number; y: number; w: number; h: number } | null = null;
    setRatio = vi.fn();
    onResize = vi.fn();
    frameAll = vi.fn();
    focus = vi.fn();
    resetView = vi.fn();
    update = vi.fn();
    dispose = vi.fn();

    constructor() {
      core.rigs.push(this);
    }
  }
  return { CameraRig: MockCameraRig };
});

vi.mock("@/features/director/core/selection", () => {
  class MockSelection {
    onSelect: (id: string | null) => void;
    ring = { visible: false };
    selectedEntity: unknown = null;
    _filterInvisible = false;
    setSkipPredicate = vi.fn();
    update = vi.fn();
    dispose = vi.fn();
    highlight = vi.fn((entity: unknown) => {
      this.selectedEntity = entity;
      this.ring.visible = Boolean(entity);
    });

    constructor(
      _renderer: unknown,
      _camera: unknown,
      _scene: unknown,
      _getEntities: unknown,
      onSelect: (id: string | null) => void,
    ) {
      this.onSelect = onSelect;
      core.selections.push(this);
    }
  }
  return { Selection: MockSelection };
});

vi.mock("@/features/director/core/transform-gizmo", () => {
  class MockTransformGizmo {
    attached: THREE.Object3D | null = null;
    dragging = false;
    overAxis = false;
    attach = vi.fn((root: THREE.Object3D) => {
      this.attached = root;
    });
    detach = vi.fn(() => {
      this.attached = null;
    });
    setVisible = vi.fn();
    setMode = vi.fn();
    onObjectChange = vi.fn();
    dispose = vi.fn();

    constructor() {
      core.gizmos.push(this);
    }
  }
  return { TransformGizmo: MockTransformGizmo };
});

vi.mock("@/features/director/core/nav-gizmo", () => {
  class MockNavGizmo {
    update = vi.fn();
    dispose = vi.fn();
    constructor() {
      core.navGizmos.push(this);
    }
  }
  return { NavGizmo: MockNavGizmo };
});

vi.mock("@/features/director/entities/character", async () => {
  const THREE = await import("three");
  const { Entity } = await import("@/features/director/entities/entity");

  class MockCharacter extends Entity {
    color = 0x7ee787;
    model = new THREE.Group();
    pivot = new THREE.Group();
    bones = new Map();
    restQ = new Map();
    bonesUsed = new Map();
    values: Record<string, number> = {};
    rig = "unknown";
    axisOverrides = new Map();
    currentPreset: string | null = null;
    poseMode: "preset" | "manual" = "preset";
    bodyType = "standard";
    _srcUrl?: string;
    _opts?: { height?: number; girth?: number };

    constructor(name: string) {
      const root = new THREE.Group();
      super("character", name, root);
      this.pivot.add(this.model);
      root.add(this.pivot);
    }

    static load = vi.fn(async (name: string) => {
      core.loadCalls.push(name);
      core.loadAttempts += 1;
      const attempt = core.loadAttempts;
      if (core.failLoads > 0) {
        core.failLoads -= 1;
        throw new Error("load failed");
      }
      if (core.failOnAttempt === attempt) throw new Error("load failed");
      if (core.loadGateAtAttempt === attempt) await core.loadGate;
      return new MockCharacter(name);
    });

    setColor(hex: number) {
      this.color = hex;
    }
    getLabelAnchor(out = new THREE.Vector3()) {
      return this.root.getWorldPosition(out);
    }
    applyPosePreset(key: string) {
      this.currentPreset = key;
    }
    enterManual() {
      this.poseMode = "manual";
    }
    applyPose() {}
    resetPose() {
      this.currentPreset = null;
    }
    dispose() {
      core.disposed.push(this.name);
      super.dispose();
    }
  }

  return { Character: MockCharacter };
});

import type { DirectorEntityState, DirectorStateData } from "@/entities/director";
import DirectorViewport from "@/features/director/components/DirectorViewport";
import type { DirectorRuntime } from "@/features/director/director-store";
import { useDirectorStore } from "@/features/director/director-store";
import { loadMediaImage } from "@/lib/load-media-image";

interface StageSpy {
  scene: THREE.Scene;
  world: THREE.Group;
  camera: THREE.PerspectiveCamera;
  activeCamera: THREE.PerspectiveCamera | null;
  viewport: HTMLElement;
  onResize: Fn;
  requestRender: Fn;
  add: Fn;
  remove: Fn;
  setWorldScale: Fn;
  setWorldPos: Fn;
  setWorldRot: Fn;
  setSkyColor: Fn;
  setGroundVisible: Fn;
  setGroundOpacity: Fn;
  setGroundHeight: Fn;
  setPanoramaRotation: Fn;
  setPanoramaRadius: Fn;
  setPanorama: Fn;
  clearPanorama: Fn;
  setFrameCallback: Fn;
  dispose: Fn;
}

interface RigSpy {
  controls: {
    enabled: boolean;
    target: THREE.Vector3;
    addEventListener: Fn;
    removeEventListener: Fn;
    update: Fn;
    dispose: Fn;
  };
  frameRect: { x: number; y: number; w: number; h: number } | null;
  setRatio: Fn;
  onResize: Fn;
  frameAll: Fn;
  focus: Fn;
  resetView: Fn;
  update: Fn;
  dispose: Fn;
}

interface GizmoSpy {
  attached: THREE.Object3D | null;
  attach: Fn;
  detach: Fn;
  setVisible: Fn;
  setMode: Fn;
  onObjectChange: Fn;
  dispose: Fn;
}

interface SelectionSpy {
  onSelect: (id: string | null) => void;
  ring: { visible: boolean };
  selectedEntity: { root: THREE.Object3D } | null;
  _filterInvisible: boolean;
  setSkipPredicate: Fn;
  update: Fn;
  dispose: Fn;
  highlight: Fn;
}

function emptyState(overrides: Partial<DirectorStateData> = {}): DirectorStateData {
  return {
    entities: [],
    sceneState: {
      scale: 1,
      pos: { x: 0, y: 0, z: 0 },
      rot: { x: 0, y: 0, z: 0 },
      sky: "#101010",
      labels: true,
      ground: { visible: true, opacity: 0.4, height: 0 },
      panoActive: false,
      panoRot: 0,
      panoRadius: 60,
    },
    ratio: "auto",
    cameraView: false,
    transformMode: "translate",
    shots: [],
    ...overrides,
  };
}

function mountViewport(initialState: DirectorStateData = emptyState()) {
  const onCreateImageNode = vi.fn(async () => {});
  const view = render(
    <DirectorViewport initialState={initialState} onCreateImageNode={onCreateImageNode} />,
  );
  const runtime = useDirectorStore.getState().runtime as DirectorRuntime;
  const stage = runtime._getStage() as unknown as StageSpy;
  const rig = core.rigs.at(-1) as unknown as RigSpy;
  const gizmo = core.gizmos.at(-1) as unknown as GizmoSpy;
  const selection = core.selections.at(-1) as unknown as SelectionSpy;
  return { view, runtime, stage, rig, gizmo, selection, onCreateImageNode };
}

function labelTexts(): string[] {
  return Array.from(document.querySelectorAll("#dirLabelLayer .label3d")).map(
    (el) => el.textContent ?? "",
  );
}

beforeEach(() => {
  core.stages.length = 0;
  core.rigs.length = 0;
  core.gizmos.length = 0;
  core.selections.length = 0;
  core.navGizmos.length = 0;
  core.loadCalls.length = 0;
  core.disposed.length = 0;
  core.loadAttempts = 0;
  core.failLoads = 0;
  core.failOnAttempt = 0;
  core.loadGateAtAttempt = 0;
  core.loadGate = null;
  mocks.uploadOne.mockClear();
  vi.mocked(loadMediaImage).mockReset();
  useDirectorStore.getState().reset();
});

afterEach(() => {
  cleanup();
  useDirectorStore.getState().reset();
});

describe("DirectorViewport 角色名与加载清理", () => {
  it("并发 addCharacter 分配不同名字，加载失败释放预留名", async () => {
    const { runtime } = mountViewport();

    let release!: () => void;
    core.loadGate = new Promise<void>((resolve) => { release = resolve; });
    core.loadGateAtAttempt = 1;
    let first!: Promise<unknown>;
    let second!: Promise<unknown>;
    await act(async () => {
      first = runtime.addCharacter();
      second = runtime.addCharacter();
    });
    await act(async () => {
      release();
      await Promise.all([first, second]);
    });
    core.loadGate = null;
    core.loadGateAtAttempt = 0;

    const [a, b] = (await Promise.all([first, second])) as Array<{ id: string; name: string }>;
    expect(new Set([a.name, b.name]).size).toBe(2);
    expect(a.name).toBe("director.characterNamePrefixA");
    expect(b.name).toBe("director.characterNamePrefixB");

    // 下一次分配跳过已占用名字
    const third = await runtime.addCharacter();
    expect(third?.name).toBe("director.characterNamePrefixC");

    // 加载失败后释放预留：下一个仍拿到第一个空闲名（这里删掉 A 后应拿回 A）
    runtime.remove(a.id);
    core.failLoads = 1;
    await expect(runtime.addCharacter()).resolves.toBeNull();
    const retry = await runtime.addCharacter();
    expect(retry?.name).toBe("director.characterNamePrefixA");
  });

  it("addCrowd 全部加载失败时释放预留名且不残留标签", async () => {
    const { runtime } = mountViewport();

    core.failOnAttempt = 1;
    core.failLoads = 0;
    // 两次加载都失败（failLoads=2）
    core.failLoads = 2;
    await expect(runtime.addCrowd(1, 2, 1)).resolves.toBeNull();
    expect(labelTexts()).toEqual([]);

    const ch = await runtime.addCharacter();
    expect(ch?.name).toBe("director.characterNamePrefixA");
  });

  it("addCrowd 加载中途取消时释放成员并清理预留名", async () => {
    const { view, runtime } = mountViewport();

    let release!: () => void;
    core.loadGate = new Promise<void>((resolve) => { release = resolve; });
    core.loadGateAtAttempt = 2;
    let pending!: Promise<unknown>;
    await act(async () => {
      pending = runtime.addCrowd(1, 2, 1);
    });
    await waitFor(() => expect(core.loadCalls).toHaveLength(2));

    view.unmount();
    await act(async () => {
      release();
      await expect(pending).resolves.toBeNull();
    });
    core.loadGate = null;
    expect(core.disposed).toContain("director.characterNamePrefixA");

    // 重新挂载后预留名已释放：首个角色仍为 A
    const remounted = mountViewport();
    const ch = await remounted.runtime.addCharacter();
    expect(ch?.name).toBe("director.characterNamePrefixA");
  });
});

describe("DirectorViewport 相机可见性与机位视角", () => {
  it("隐藏相机后切换机位视角不会重新点亮 body/helper", async () => {
    const { runtime, stage, rig } = mountViewport();
    const cam = runtime.addCamera("front_mid");
    expect(cam.body.visible).toBe(true);
    expect(cam.helper.visible).toBe(true);

    runtime.toggleVisible(cam.id);
    expect(cam.visible).toBe(false);
    expect(cam.body.visible).toBe(false);
    expect(cam.helper.visible).toBe(false);

    runtime.select(cam.id);
    runtime.setCameraView(true);
    expect(useDirectorStore.getState().cameraView).toBe(true);
    expect(stage.activeCamera).toBe(cam.cam);
    expect(rig.controls.enabled).toBe(false);
    expect(cam.body.visible).toBe(false);

    // 机位视角内取消隐藏：body/helper 仍应保持隐藏，避免在镜头画面里看到相机自身
    runtime.toggleVisible(cam.id);
    expect(cam.visible).toBe(true);
    expect(cam.body.visible).toBe(false);
    expect(cam.helper.visible).toBe(false);

    runtime.setCameraView(false);
    expect(useDirectorStore.getState().cameraView).toBe(false);
    expect(stage.activeCamera).toBeNull();
    expect(rig.controls.enabled).toBe(true);
    expect(cam.body.visible).toBe(true);
    expect(cam.helper.visible).toBe(true);
    // 机位退出时 auto 比例映射回 free
    expect(rig.setRatio).toHaveBeenLastCalledWith("free");
  });

  it("机位视角内选中非相机后退出：恢复 gizmo 与选中环，且再次进入仍用原活跃相机", () => {
    const { runtime, stage, gizmo, selection } = mountViewport();
    const cam1 = runtime.addCamera("front_mid");
    const cam2 = runtime.addCamera("front_mid");
    const prop = runtime.addProp("box");

    runtime.select(cam2.id);
    runtime.setCameraView(true);
    expect(stage.activeCamera).toBe(cam2.cam);

    runtime.select(prop.id);
    expect(gizmo.attached).toBeNull();
    expect(selection.ring.visible).toBe(false);

    runtime.setCameraView(false);
    expect(useDirectorStore.getState().cameraView).toBe(false);
    expect(useDirectorStore.getState().selectedId).toBe(prop.id);
    expect(gizmo.attached).toBe(prop.root);
    expect(selection.selectedEntity).toBe(prop);
    expect(selection.ring.visible).toBe(true);

    // 退出机位不得把活跃镜头改写成非相机选中项：再次进入仍应回到 cam2
    runtime.setCameraView(true);
    expect(stage.activeCamera).toBe(cam2.cam);
    expect(stage.activeCamera).not.toBe(cam1.cam);
  });

  it("机位视角下删除活跃相机：先退出视角并清理选中与 gizmo", async () => {
    const { runtime, stage, rig, gizmo, selection } = mountViewport();
    const cam = runtime.addCamera("front_mid");
    runtime.select(cam.id);
    runtime.setCameraView(true);
    expect(selection.ring.visible).toBe(false);

    runtime.remove(cam.id);

    expect(runtime._getEntity(cam.id)).toBeNull();
    expect(useDirectorStore.getState().cameraView).toBe(false);
    expect(stage.activeCamera).toBeNull();
    expect(rig.controls.enabled).toBe(true);
    expect(useDirectorStore.getState().selectedId).toBeNull();
    expect(gizmo.attached).toBeNull();
    expect(selection.selectedEntity).toBeNull();
    expect(selection.ring.visible).toBe(false);
  });

  it("删除被选中的非相机实体后清理选中与 gizmo", () => {
    const { runtime, gizmo, selection } = mountViewport();
    const prop = runtime.addProp("box");
    runtime.select(prop.id);
    expect(useDirectorStore.getState().selectedId).toBe(prop.id);
    expect(gizmo.attached).toBe(prop.root);
    expect(selection.ring.visible).toBe(true);

    runtime.remove(prop.id);

    expect(runtime._getEntity(prop.id)).toBeNull();
    expect(useDirectorStore.getState().selectedId).toBeNull();
    expect(gizmo.attached).toBeNull();
    expect(selection.selectedEntity).toBeNull();
    expect(selection.ring.visible).toBe(false);
  });
});

describe("DirectorViewport 群众成员操作", () => {
  it("删除群众成员清理标签与 dispose，删完最后一个成员时移除整个群众", async () => {
    const { runtime, stage, gizmo } = mountViewport();
    const crowd = await runtime.addCrowd(1, 2, 1);
    expect(crowd).toBeTruthy();
    const first = crowd!.members[0];
    const second = crowd!.members[1];
    expect(labelTexts()).toEqual(expect.arrayContaining([first.name, second.name]));
    expect(gizmo.attached).toBe(crowd!.root);

    runtime.remove(first.id);

    expect(core.disposed).toContain(first.name);
    expect(runtime._getEntity(first.id)).toBeNull();
    expect(crowd!.members).toEqual([second]);
    expect(labelTexts()).not.toContain(first.name);
    expect(useDirectorStore.getState().entities).toHaveLength(1);

    runtime.remove(second.id);

    expect(core.disposed).toContain(second.name);
    expect(runtime._getEntity(second.id)).toBeNull();
    expect(runtime._getEntity(crowd!.id)).toBeNull();
    expect(useDirectorStore.getState().entities).toEqual([]);
    expect(labelTexts()).toEqual([]);
    expect(stage.remove).toHaveBeenCalledWith(crowd!.root);
    expect(useDirectorStore.getState().selectedId).toBeNull();
    expect(gizmo.attached).toBeNull();
  });

  it("群众成员支持改名、显隐与改色，显示名同步到 store 与标签", async () => {
    const { runtime } = mountViewport();
    const crowd = await runtime.addCrowd(1, 2, 1);
    const member = crowd!.members[0];

    runtime.rename(member.id, "  主角  ");
    expect(member.name).toBe("主角");
    expect(labelTexts()).toContain("主角");
    const meta = useDirectorStore.getState().entities[0];
    expect(meta._members?.find((m) => m.id === member.id)?.name).toBe("主角");

    // 空白名被忽略，保留原名
    runtime.rename(member.id, "   ");
    expect(member.name).toBe("主角");

    runtime.setEntityColor(member.id, "#ff0000");
    expect(member.color).toBe(0xff0000);

    runtime.toggleVisible(member.id);
    expect(member.visible).toBe(false);
    expect(member.root.visible).toBe(false);
    expect(
      useDirectorStore.getState().entities[0]._members?.find((m) => m.id === member.id)?.visible,
    ).toBe(false);
  });

  it("群众整体显隐同步到全部成员", async () => {
    const { runtime } = mountViewport();
    const crowd = await runtime.addCrowd(1, 2, 1);

    runtime.toggleVisible(crowd!.id);

    expect(crowd!.visible).toBe(false);
    for (const member of crowd!.members) {
      expect(member.visible).toBe(false);
      expect(member.root.visible).toBe(false);
    }
  });

  it("ungroupCrowd 拆组后清除选中状态与 gizmo", async () => {
    const { runtime, gizmo, selection } = mountViewport();
    const crowd = await runtime.addCrowd(1, 2, 1);
    expect(useDirectorStore.getState().selectedId).toBe(crowd!.id);
    expect(gizmo.attached).toBe(crowd!.root);

    runtime.ungroupCrowd(crowd!.id);

    expect(useDirectorStore.getState().selectedId).toBeNull();
    expect(gizmo.attached).toBeNull();
    expect(selection.selectedEntity).toBeNull();
    expect(selection.ring.visible).toBe(false);
    expect(runtime._getEntity(crowd!.id)).toBeNull();
    const entities = useDirectorStore.getState().entities;
    expect(entities.map((e) => e.id)).toEqual(crowd!.members.map((m) => m.id));
  });
});

describe("DirectorViewport 场景状态与渲染辅助", () => {
  it("setScenePos / setSceneRot 不可变更新嵌套对象，保留其他轴", () => {
    const { runtime, stage } = mountViewport();
    const initialPos = useDirectorStore.getState().sceneState.pos;

    runtime.setScenePos("x", 2);
    runtime.setScenePos("y", 3);
    const nextPos = useDirectorStore.getState().sceneState.pos;
    expect(initialPos).toEqual({ x: 0, y: 0, z: 0 });
    expect(nextPos).toEqual({ x: 2, y: 3, z: 0 });
    expect(nextPos).not.toBe(initialPos);
    expect(stage.setWorldPos).toHaveBeenLastCalledWith(2, 3, 0);

    runtime.setSceneRot("x", 90);
    runtime.setSceneRot("z", 45);
    expect(useDirectorStore.getState().sceneState.rot).toEqual({ x: 90, y: 0, z: 45 });
    const [rx, ry, rz] = stage.setWorldRot.mock.calls.at(-1) as [number, number, number];
    expect(rx).toBeCloseTo(Math.PI / 2, 5);
    expect(ry).toBe(0);
    expect(rz).toBeCloseTo(Math.PI / 4, 5);
  });

  it("restoreState 恢复 labels=false 后渲染辅助不会把标签层重新显示", () => {
    const state = emptyState();
    state.sceneState.labels = false;
    const { runtime, gizmo, selection } = mountViewport(state);
    const layer = document.getElementById("dirLabelLayer")!;
    expect(layer.style.display).toBe("none");

    runtime._beginCleanRender();
    runtime._endCleanRender();
    expect(layer.style.display).toBe("none");

    // 非机位视角且存在选中实体时，CleanRender 结束后恢复 gizmo 与选择环
    const prop = runtime.addProp("box");
    runtime.select(prop.id);
    selection.ring.visible = false;
    runtime._beginCleanRender();
    expect(selection.ring.visible).toBe(false);
    runtime._endCleanRender();
    expect(gizmo.attached).toBe(prop.root);
    expect(selection.ring.visible).toBe(true);
    expect(layer.style.display).toBe("none");
  });

  it("window resize 只触发布局同步 rig.onResize，不调用 stage.onResize", () => {
    const { stage, rig } = mountViewport();

    window.dispatchEvent(new Event("resize"));

    expect(rig.onResize).toHaveBeenCalledTimes(1);
    expect(stage.onResize).not.toHaveBeenCalled();
  });
});

function entityState(
  overrides: Partial<DirectorEntityState> & Pick<DirectorEntityState, "id" | "type" | "name">,
): DirectorEntityState {
  return {
    visible: true,
    pos: [0, 0, 0],
    rot: [0, 0, 0, 1],
    scale: [1, 1, 1],
    ...overrides,
  };
}

describe("DirectorViewport 机位切换", () => {
  it("机位视角下选中另一台相机即切换取景镜头并保持机位视角", () => {
    const { runtime, stage, selection, gizmo } = mountViewport();
    const cam1 = runtime.addCamera("front_mid");
    const cam2 = runtime.addCamera("front_mid");
    runtime.select(cam1.id);
    runtime.setCameraView(true);
    expect(stage.activeCamera).toBe(cam1.cam);
    expect(useDirectorStore.getState().cameraView).toBe(true);

    runtime.select(cam2.id);

    expect(stage.activeCamera).toBe(cam2.cam);
    expect(useDirectorStore.getState().cameraView).toBe(true);
    expect(useDirectorStore.getState().selectedId).toBe(cam2.id);
    expect(gizmo.attached).toBeNull();
    expect(selection.ring.visible).toBe(false);
    expect(cam2.body.visible).toBe(false);
    expect(cam2.helper.visible).toBe(false);

    runtime.setCameraView(false);
    expect(stage.activeCamera).toBeNull();
    expect(cam1.body.visible).toBe(true);
    expect(cam2.body.visible).toBe(true);
  });
});

describe("DirectorViewport 恢复完成与交互状态", () => {
  it("whenRestored 等待初始实体加载完成后再 resolve", async () => {
    let release!: () => void;
    core.loadGate = new Promise<void>((resolve) => { release = resolve; });
    core.loadGateAtAttempt = 1;
    const { runtime } = mountViewport(emptyState({
      entities: [entityState({ id: "slow-char", type: "character", name: "慢角色", srcUrl: "slow.glb" })],
    }));

    let resolved = false;
    const done = runtime.whenRestored().then(() => { resolved = true; });
    await act(async () => { await Promise.resolve(); });
    expect(core.loadCalls).toEqual(["慢角色"]);
    expect(resolved).toBe(false);

    await act(async () => {
      release();
      await done;
    });
    expect(resolved).toBe(true);
    expect(runtime._getEntity("slow-char")).not.toBeNull();
    core.loadGate = null;
    core.loadGateAtAttempt = 0;
  });

  it("初始恢复还原 transformMode 与机位视角", async () => {
    const { runtime, stage, gizmo, selection } = mountViewport(emptyState({
      transformMode: "rotate",
      cameraView: true,
      entities: [entityState({ id: "cam-1", type: "camera", name: "镜头", fov: 40, pos: [0, 1, 3] })],
    }));

    await act(async () => { await runtime.whenRestored(); });

    expect(useDirectorStore.getState().transformMode).toBe("rotate");
    expect(gizmo.setMode).toHaveBeenCalledWith("rotate");
    expect(useDirectorStore.getState().cameraView).toBe(true);
    expect(stage.activeCamera).not.toBeNull();
    expect(selection.ring.visible).toBe(false);
  });

  it("恢复期间用户对场景的修改不被异步收尾回写的旧快照覆盖", async () => {
    let release!: () => void;
    core.loadGate = new Promise<void>((resolve) => { release = resolve; });
    core.loadGateAtAttempt = 1;
    const state = emptyState({
      entities: [entityState({ id: "gated-char", type: "character", name: "门控角色", srcUrl: "g.glb" })],
    });
    state.sceneState.sky = "#101010";
    const { runtime, stage } = mountViewport(state);
    await waitFor(() => expect(core.loadCalls).toHaveLength(1));

    runtime.setSkyColor("#abcdef");
    await act(async () => {
      release();
      await runtime.whenRestored();
    });

    expect(useDirectorStore.getState().sceneState.sky).toBe("#abcdef");
    expect(stage.setSkyColor).toHaveBeenLastCalledWith("#abcdef");
    core.loadGate = null;
    core.loadGateAtAttempt = 0;
  });

  it("全景图加载成功后才置 panoActive=true", async () => {
    vi.mocked(loadMediaImage).mockResolvedValueOnce({ naturalWidth: 1 } as HTMLImageElement);
    const state = emptyState();
    state.sceneState.panoActive = true;
    state.sceneState.panoSrc = "pano-key";
    const { runtime, stage } = mountViewport(state);

    await act(async () => { await runtime.whenRestored(); });

    expect(loadMediaImage).toHaveBeenCalledWith("pano-key");
    expect(stage.setPanorama).toHaveBeenCalledTimes(1);
    expect(useDirectorStore.getState().sceneState.panoActive).toBe(true);
  });

  it("恢复全景加载期间用户清除全景：迟到贴图不覆盖用户操作", async () => {
    let resolveImg!: (img: HTMLImageElement) => void;
    vi.mocked(loadMediaImage).mockImplementationOnce(
      () => new Promise<HTMLImageElement>((resolve) => { resolveImg = resolve; }),
    );
    const state = emptyState();
    state.sceneState.panoActive = true;
    state.sceneState.panoSrc = "pano-stale";
    const { runtime, stage } = mountViewport(state);
    await waitFor(() => expect(loadMediaImage).toHaveBeenCalledWith("pano-stale"));

    runtime.clearPanorama();
    await act(async () => {
      resolveImg({ naturalWidth: 1 } as HTMLImageElement);
      await runtime.whenRestored();
    });

    expect(stage.setPanorama).not.toHaveBeenCalled();
    expect(useDirectorStore.getState().sceneState.panoActive).toBe(false);
  });
});

describe("DirectorViewport 恢复容错", () => {
  it("单实体加载失败与未知类型只跳过自身，其余实体继续恢复", async () => {
    const { runtime } = mountViewport();
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      core.failOnAttempt = 1;
      await runtime.restoreState(emptyState({
        entities: [
          entityState({ id: "bad-char", type: "character", name: "坏角色", srcUrl: "bad.glb" }),
          entityState({ id: "unknown", type: "mystery" as DirectorEntityState["type"], name: "未知" }),
          entityState({ id: "ok-prop", type: "prop", name: "方盒", kind: "box", color: "#ff0000", pos: [1, 0, 2] }),
          entityState({ id: "ok-camera", type: "camera", name: "镜头", fov: 40, pos: [3, 1, 0] }),
        ],
      }));

      expect(useDirectorStore.getState().entities.map((e) => e.id)).toEqual(["ok-prop", "ok-camera"]);
      expect(runtime._getEntity("bad-char")).toBeNull();
      expect(runtime._getEntity("unknown")).toBeNull();
      expect(runtime._getEntity("ok-prop")).not.toBeNull();
      expect(runtime._getEntity("ok-camera")).not.toBeNull();
      expect(errorSpy).toHaveBeenCalledWith(
        "[director] restoreState: entity restore failed",
        expect.any(Error),
      );
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("群众成员加载失败只跳过该成员且不残留孤儿标签", async () => {
    const { runtime } = mountViewport();
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      core.failOnAttempt = 1;
      await runtime.restoreState(emptyState({
        entities: [entityState({
          id: "crowd-1",
          type: "crowd",
          name: "群众",
          rows: 1,
          cols: 2,
          members: [
            entityState({ id: "member-bad", type: "character", name: "失败成员", srcUrl: "x.glb" }),
            entityState({ id: "member-ok", type: "character", name: "保留成员", srcUrl: "x.glb" }),
          ],
        })],
      }));

      const metas = useDirectorStore.getState().entities;
      expect(metas).toHaveLength(1);
      expect(metas[0].type).toBe("crowd");
      expect(metas[0]._members?.map((m) => m.id)).toEqual(["member-ok"]);
      expect(labelTexts()).toEqual(["保留成员"]);
      expect(errorSpy).toHaveBeenCalledWith(
        "[director] restoreState: crowd member restore failed",
        expect.any(Error),
      );
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("恢复群众保留成员各自显隐（不被群众自身可见性覆盖）", async () => {
    const { runtime } = mountViewport();
    await runtime.restoreState(emptyState({
      entities: [entityState({
        id: "crowd-vis",
        type: "crowd",
        name: "群众",
        visible: true,
        rows: 1,
        cols: 2,
        members: [
          entityState({ id: "m-hidden", type: "character", name: "隐藏成员", visible: false }),
          entityState({ id: "m-shown", type: "character", name: "显示成员", visible: true }),
        ],
      })],
    }));

    const crowd = runtime._getEntity("crowd-vis") as {
      visible: boolean;
      root: THREE.Object3D;
      members: Array<{ id: string; visible: boolean; root: THREE.Object3D }>;
    };
    expect(crowd.visible).toBe(true);
    expect(crowd.root.visible).toBe(true);
    const hidden = crowd.members.find((m) => m.id === "m-hidden")!;
    const shown = crowd.members.find((m) => m.id === "m-shown")!;
    expect(hidden.visible).toBe(false);
    expect(hidden.root.visible).toBe(false);
    expect(shown.visible).toBe(true);
    expect(shown.root.visible).toBe(true);
    expect(useDirectorStore.getState().entities[0]._members?.map((m) => m.visible)).toEqual([false, true]);
  });

  it("恢复中途卸载：清理已加载群众成员与其标签，不产生未处理拒绝", async () => {
    const { view, runtime } = mountViewport();
    let release!: () => void;
    core.loadGate = new Promise<void>((resolve) => { release = resolve; });
    core.loadGateAtAttempt = 2;
    let pending!: Promise<void>;
    await act(async () => {
      pending = runtime.restoreState(
        emptyState({
          entities: [
            entityState({
              id: "crowd-cancel",
              type: "crowd",
              name: "群众",
              rows: 1,
              cols: 2,
              members: [
                entityState({ id: "mc-1", type: "character", name: "成员一" }),
                entityState({ id: "mc-2", type: "character", name: "成员二" }),
              ],
            }),
          ],
        }),
      );
    });
    await waitFor(() => expect(core.loadCalls).toHaveLength(2));

    view.unmount();
    await act(async () => {
      release();
      await expect(pending).resolves.toBeUndefined();
    });
    core.loadGate = null;

    expect(core.disposed).toEqual(expect.arrayContaining(["成员一", "成员二"]));
    expect(labelTexts()).toEqual([]);
    expect(useDirectorStore.getState().entities).toEqual([]);
  });

  it("场景恢复阶段抛错时被兜底记录，不向外拒绝", async () => {
    const { runtime, stage } = mountViewport();
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      stage.setSkyColor.mockImplementationOnce(() => {
        throw new Error("sky boom");
      });
      const state = emptyState();
      state.sceneState.sky = "#ffffff";
      await expect(runtime.restoreState(state)).resolves.toBeUndefined();
      expect(errorSpy).toHaveBeenCalledWith("[director] restoreState failed", expect.any(Error));
    } finally {
      errorSpy.mockRestore();
    }
  });
});

describe("DirectorViewport 批量复制", () => {
  it("复制角色 / 道具 / 相机时保留来源显隐与变换偏移", async () => {
    const { runtime } = mountViewport();
    const ch = (await runtime.addCharacter())!;
    const prop = runtime.addProp("box");
    const cam = runtime.addCamera("front_mid");
    runtime.toggleVisible(ch.id);
    runtime.toggleVisible(prop.id);
    runtime.toggleVisible(cam.id);

    await runtime.duplicateMany([ch.id, prop.id, cam.id]);

    const metas = useDirectorStore.getState().entities;
    expect(metas).toHaveLength(6);
    const clones = metas.slice(3).map((meta) => runtime._getEntity(meta.id)!);
    expect(clones.map((c) => c.type)).toEqual(["character", "prop", "camera"]);
    for (const [clone, source] of [[clones[0], ch], [clones[1], prop], [clones[2], cam]] as const) {
      expect(clone.visible).toBe(false);
      expect(clone.root.visible).toBe(false);
      expect(clone.root.position.x).toBeCloseTo(source.root.position.x + 0.6, 5);
      expect(clone.root.position.z).toBeCloseTo(source.root.position.z + 0.6, 5);
    }
  });

  it("复制群众逐成员克隆并保留局部变换与成员独立显隐", async () => {
    const { runtime } = mountViewport();
    const crowd = (await runtime.addCrowd(1, 2, 1))!;
    const [first, second] = crowd.members;
    runtime.toggleVisible(first.id);
    first.root.position.set(0.3, 0, 0.2);

    await runtime.duplicateMany([crowd.id]);

    const metas = useDirectorStore.getState().entities;
    expect(metas).toHaveLength(2);
    const copyMeta = metas[1];
    expect(copyMeta.type).toBe("crowd");
    expect(copyMeta.name).toBe("director.copyName");
    expect(copyMeta._members?.map((m) => m.visible)).toEqual([false, true]);
    const copy = runtime._getEntity(copyMeta.id) as unknown as {
      visible: boolean;
      rows?: number;
      cols?: number;
      root: THREE.Object3D;
      members: Array<{
        visible: boolean;
        root: THREE.Object3D & { position: THREE.Vector3 };
        _srcUrl?: string;
      }>;
    };
    expect(copy.visible).toBe(true);
    expect(copy.rows).toBe(1);
    expect(copy.cols).toBe(2);
    expect(copy.members).toHaveLength(2);
    expect(copy.members[0].visible).toBe(false);
    expect(copy.members[0].root.visible).toBe(false);
    expect(copy.members[1].visible).toBe(true);
    expect(copy.members[0].root.position.toArray()).toEqual(first.root.position.toArray());
    expect(copy.members[1].root.position.toArray()).toEqual(second.root.position.toArray());
    expect(copy.members[0]._srcUrl).toBe(first._srcUrl);
    expect(copy.root.position.x).toBeCloseTo(crowd.root.position.x + 0.6, 5);
    expect(copy.root.position.z).toBeCloseTo(crowd.root.position.z + 0.6, 5);
  });

  it("复制群众时成员全部加载失败则不创建空群众", async () => {
    const { runtime } = mountViewport();
    const crowd = (await runtime.addCrowd(1, 2, 1))!;
    core.failLoads = crowd.members.length;

    await runtime.duplicateMany([crowd.id]);

    expect(useDirectorStore.getState().entities.map((e) => e.id)).toEqual([crowd.id]);
  });
});
