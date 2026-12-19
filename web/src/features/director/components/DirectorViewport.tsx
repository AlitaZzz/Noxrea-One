/**
 * 3D 导演台的三维视口与运行时宿主。
 * 负责初始化 Three.js 舞台、相机装置、选择与变换控件、导航小方块，
 * 管理角色 / 群组 / 道具 / 相机等实体的增删与场景状态的存取，
 * 并把渲染结果出图后回传画布生成图片节点。是本模块的核心，体量最大。
 */

"use client";

import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import * as THREE from "three";

import { NavSvg } from "@/components/ui/AppIcon";
import { useAppFeedback } from "@/components/ui/use-app-feedback";
import { uploadOne } from "@/entities/asset";
import type { DirectorEntityMeta, DirectorEntityState, DirectorImageNodeInput, DirectorStateData } from "@/entities/director";
import type { CameraPresetCtx } from "@/features/director/core/camera-presets";
import { CAMERA_PRESETS } from "@/features/director/core/camera-presets";
import { CameraRig } from "@/features/director/core/camera-rig";
import { NavGizmo } from "@/features/director/core/nav-gizmo";
import { Selection } from "@/features/director/core/selection";
import { Stage } from "@/features/director/core/stage";
import { TransformGizmo } from "@/features/director/core/transform-gizmo";
import { DirectorRuntime, useDirectorStore } from "@/features/director/director-store";
import { CameraEntity } from "@/features/director/entities/camera";
import { Character } from "@/features/director/entities/character";
import { Crowd } from "@/features/director/entities/crowd";
import { Prop } from "@/features/director/entities/prop";
import { DIRECTOR_CAMERA_HEX, DIRECTOR_PRIMARY } from "@/features/director/theme";
import type { DirectorEntity } from "@/features/director/types";
import { worldBox } from "@/features/director/util/measure";
import { loadMediaImage } from "@/lib/load-media-image";

const XBOT = "/assets/Xbot.glb";
const BODY_TYPES: Record<string, { url: string; height: number; girth: number }> = {
  standard: { url: XBOT, height: 1.75, girth: 1.0 },
  tall: { url: XBOT, height: 2.05, girth: 1.06 },
  small: { url: XBOT, height: 1.25, girth: 0.94 },
  broad: { url: XBOT, height: 1.7, girth: 1.3 },
  slim: { url: XBOT, height: 1.78, girth: 0.8 },
};
const PROP_KINDS = ["box", "cylinder", "sphere", "mannequin"] as const;

let _propCount: Record<string, number> = {};
let _camCount = 0;
let _cameraAttrChangeCb: (() => void) | null = null;

function setTransform(root: THREE.Object3D, pos: [number, number, number], rot: [number, number, number, number], scale: [number, number, number]) {
  root.position.set(...pos);
  root.quaternion.set(...rot);
  root.scale.set(...scale);
}

const D2R = Math.PI / 180;

export interface DirectorViewportProps {
  /** 打开时恢复的场景快照；null 表示新建场景。 */
  initialState: DirectorStateData | null;
  /** 出图后回传画布；由页面桥接，节点不存在时安全退化为 no-op。 */
  onCreateImageNode: (input: DirectorImageNodeInput) => Promise<void>;
}

export default function DirectorViewport({ initialState, onCreateImageNode }: DirectorViewportProps) {
  const { t } = useTranslation();
  const viewportRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const { notification } = useAppFeedback();
  const translateRef = useRef(t);
  const notificationRef = useRef(notification);
  // 场景只在挂载时恢复一次，出图回调只在该次挂载生命周期内使用：
  // 用 ref 承接，避免页面重渲染时重建 Three.js 场景。
  const initialStateRef = useRef(initialState);
  const onCreateImageNodeRef = useRef(onCreateImageNode);
  translateRef.current = t;
  notificationRef.current = notification;
  initialStateRef.current = initialState;
  onCreateImageNodeRef.current = onCreateImageNode;

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;

    const translate = (...args: Parameters<typeof t>) => translateRef.current(...args);
    const feedback = notificationRef.current;

    // ---- Three.js core ----
    const stage = new Stage(viewport);
    const rig = new CameraRig(stage.camera, stage.renderer.domElement, viewport, frameRef.current);
    const wakeForCameraChange = () => stage.requestRender();
    rig.controls.addEventListener("change", wakeForCameraChange);

    const entities: DirectorEntity[] = [];
    let _selectedId: string | null = null;
    let _activeCamId: string | null = null;
    let _cameraView = false;
    let _cancelled = false;
    let _panoLoadSeq = 0;
    let resolveRestored!: () => void;
    const restoredPromise = new Promise<void>((resolve) => { resolveRestored = resolve; });
    const _labelEls: Map<string, HTMLElement> = new Map();
    const _labelTmp = new THREE.Vector3();
    let _labelsVisible = true;

    const _makeLabel = (ent: DirectorEntity) => {
      const d = document.createElement("div");
      d.className = ent.type === "camera" ? "label3d cam" : "label3d";
      d.textContent = ent.name;
      d.style.cssText = `position:absolute;transform:translate(-50%,${ent.type === "camera" ? "-160%" : "-135%"});background:${ent.type === "camera" ? DIRECTOR_CAMERA_HEX : "#fff"};color:${ent.type === "camera" ? "#1a0d00" : "#000"};font-size:${ent.type === "camera" ? "12px" : "15px"};font-weight:${ent.type === "camera" ? "600" : "700"};padding:${ent.type === "camera" ? "2px 9px" : "3px 11px"};border-radius:8px;pointer-events:none;white-space:nowrap;box-shadow:0 2px 10px rgba(0,0,0,.5);`;
      const layer = document.getElementById("dirLabelLayer");
      if (layer) layer.appendChild(d);
      _labelEls.set(ent.id, d);
    };

    // 确保实体有标签（已存在则跳过，避免重复创建残留 DOM）
    const _ensureLabel = (ent: DirectorEntity) => {
      if (_labelEls.has(ent.id)) return;
      _makeLabel(ent);
    };

    const _removeLabel = (id: string) => {
      const lbl = _labelEls.get(id);
      if (lbl) { lbl.remove(); _labelEls.delete(id); }
    };

    const _updateLabels = () => {
      const layer = document.getElementById("dirLabelLayer");
      if (!layer || !_labelsVisible) return;
      const cam = stage.activeCamera || stage.camera;
      const W = stage.viewport.clientWidth, H = stage.viewport.clientHeight;
      const update = (ent: DirectorEntity) => {
        const el = _labelEls.get(ent.id);
        if (!el || !ent.visible) { if (el) el.style.display = "none"; return; }
        // 相机视角下隐藏相机名牌
        if (ent.type === "camera" && _cameraView) { el.style.display = "none"; return; }
        const ws = stage.world.scale.y;
        // 角色标签跟随 Head 骨(身体组旋转/躺地后仍贴脑袋);其他实体用脚底+高度
        if (ent instanceof Character && typeof ent.getLabelAnchor === "function") {
          ent.getLabelAnchor(_labelTmp);
          _labelTmp.y += 0.2 * ws;
        } else {
          ent.root.getWorldPosition(_labelTmp);
          const h = (ent as { height?: number }).height ?? 0;
          _labelTmp.y += (ent.type === "camera" ? 0.2 : h + 0.16) * ws;
        }
        _labelTmp.project(cam);
        if (_labelTmp.z > 1) { el.style.display = "none"; return; }
        el.style.display = "block";
        el.style.left = (_labelTmp.x * 0.5 + 0.5) * W + "px";
        el.style.top = (-_labelTmp.y * 0.5 + 0.5) * H + "px";
      };
      for (const ent of entities) {
        if (ent instanceof Crowd) { ent.members.forEach((m: Character) => update(m)); continue; }
        if (ent.type === "character" || ent.type === "camera") update(ent);
      }
    };

    // helpers
    const _registerEntity = (ent: DirectorEntity) => {
      _makeLabel(ent);
    };

    // 遍历所有实体（含 crowd 成员）
    const _forEachEntity = (fn: (e: DirectorEntity) => void) => {
      for (const ent of entities) {
        fn(ent);
        if (ent instanceof Crowd) ent.members.forEach(fn);
      }
    };

    // 正在加载中的角色名：加载完成前先预留，避免并发添加（角色/群众）读到同一实体列表生成重名
    const _pendingCharNames = new Set<string>();
    // 推算下一个可用角色名（角色A..角色Z），跳过现有角色名与在途预留名
    const _nextCharName = () => {
      const prefix = translate("director.characterNamePrefix");
      const used = new Set<string>();
      _forEachEntity((e: DirectorEntity) => {
        if (e.type === "character" && typeof e.name === "string") used.add(e.name);
      });
      for (const pending of _pendingCharNames) used.add(pending);
      for (let i = 0; i < 26; i++) {
        const name = prefix + String.fromCharCode(65 + i);
        if (!used.has(name)) { _pendingCharNames.add(name); return name; }
      }
      let n = 27;
      while (used.has(prefix + n)) n++;
      const name = prefix + n;
      _pendingCharNames.add(name);
      return name;
    };
    const _releaseCharName = (name: string) => { _pendingCharNames.delete(name); };

    // 序列化实体（顶层与 crowd 成员共用）
    const _serializeEntity = (ent: DirectorEntity): DirectorEntityState => {
      const base: DirectorEntityState = {
        id: ent.id, type: ent.type as DirectorEntityState["type"], name: ent.name, visible: ent.visible,
        pos: ent.root.position.toArray() as [number, number, number],
        rot: ent.root.quaternion.toArray() as [number, number, number, number],
        scale: ent.root.scale.toArray() as [number, number, number],
      };
      if (ent instanceof Character) return { ...base, type: "character", bodyType: ent.bodyType, color: "#" + ent.color.toString(16).padStart(6, "0"), srcUrl: ent._srcUrl, pose: { mode: ent.poseMode, preset: ent.currentPreset, values: ent.poseMode === "manual" ? { ...ent.values } : undefined } };
      if (ent instanceof Prop) return { ...base, type: "prop", kind: ent.kind, color: "#" + ent.color.toString(16).padStart(6, "0") };
      if (ent instanceof CameraEntity) return { ...base, type: "camera", fov: ent.fov, roll: ent._roll || 0 };
      return base;
    };

    // 反序列化实体（顶层与 crowd 成员共用，返回实体不 add/push）
    const _deserializeEntity = async (e: DirectorEntityState): Promise<DirectorEntity | null> => {
      if (e.type === "character") {
        const bodyType = e.bodyType || "standard";
        const b = BODY_TYPES[bodyType] || BODY_TYPES.standard;
        const ch = await Character.load(e.name, e.srcUrl || b.url, { height: b.height, girth: b.girth });
        if (_cancelled) { ch.dispose(); return null; }
        ch._srcUrl = e.srcUrl || b.url; ch._opts = { height: b.height, girth: b.girth };
        ch.bodyType = bodyType;
        ch.id = e.id;
        if (e.color) ch.setColor(parseInt(e.color.slice(1), 16));
        setTransform(ch.root, e.pos, e.rot, e.scale);
        ch.setVisible(e.visible);
        if (e.pose?.mode === "manual" && e.pose.values) {
          Object.assign(ch.values, e.pose.values); ch.enterManual(); ch.applyPose(); ch.currentPreset = null;
        } else if (e.pose?.preset) {
          ch.applyPosePreset(e.pose.preset);
        } else {
          ch.applyPosePreset("stand");
        }
        return ch;
      }
      if (e.type === "prop") {
        const p = new Prop(e.kind as "box"|"cylinder"|"sphere"|"mannequin" ?? "box", e.name);
        p.id = e.id;
        if (e.color) p.setColor(parseInt(e.color.slice(1), 16));
        setTransform(p.root, e.pos, e.rot, e.scale);
        p.setVisible(e.visible);
        return p;
      }
      if (e.type === "camera") {
        const W = stage.viewport.clientWidth, H = stage.viewport.clientHeight;
        const cam = new CameraEntity(e.name, { fov: e.fov || 40, aspect: W / Math.max(1, H), scene: stage.scene });
        cam.id = e.id;
        setTransform(cam.root, e.pos, e.rot, e.scale);
        if (e.roll) cam._roll = e.roll;
        cam.setVisible(e.visible);
        return cam;
      }
      return null;
    };

    const _placeNew = (root: THREE.Object3D) => {
      const n = entities.length;
      root.position.set(Math.cos(n * 0.95) * Math.min(0.9 + n * 0.4, 3.2), 0,
        Math.sin(n * 0.95) * Math.min(0.9 + n * 0.4, 3.2));
    };
    // 相机 body / 视锥 helper 统一按「非机位视角 + 实体自身 visible」显示，
    // 避免隐藏相机在退出机位视角或截图预览后被重新点亮
    const _applyCameraVisibility = () => {
      _forEachEntity((ent) => {
        if (ent.type !== "camera") return;
        const cam = ent as CameraEntity;
        const show = !_cameraView && cam.visible;
        cam.body.visible = show;
        cam.helper.visible = show;
      });
    };
    const _sync = () => {
      useDirectorStore.getState().setEntities(
        entities.map((e: DirectorEntity) => ({
          id: e.id, type: e.type, name: e.name, visible: e.visible,
          ...(e instanceof Crowd ? { _members: e.members.map((m: Character) => ({ id: m.id, name: m.name, type: m.type, visible: m.visible })) } : {}),
        })) as DirectorEntityMeta[],
      );
      _applyCameraVisibility();
      stage.requestRender();
    };

    // 搜索任意实体(含群众成员)
    const _findById = (id: string | null) => {
      if (!id) return null;
      const ent = entities.find((e: DirectorEntity) => e.id === id);
      if (ent) return ent;
      for (const e of entities) {
        if (e instanceof Crowd) {
          const m = e.members.find((x: Character) => x.id === id);
          if (m) return m;
        }
      }
      return null;
    };

    // ---- Interaction ----
    const gizmo = new TransformGizmo(stage.camera, stage.renderer.domElement, stage.scene, rig.controls, () => !_cameraView);
    const selection = new Selection(stage.renderer, stage.camera, stage.scene, () => entities, (id) => {
      _selectedId = id;
      useDirectorStore.getState().setSelectedId(id);
      const ent = _findById(id);
      if (ent && !_cameraView) { gizmo.attach(ent.root); }
      else { gizmo.detach(); }
      selection.highlight(_cameraView ? null : ent);
      stage.requestRender();
    });
    selection.setSkipPredicate(() => gizmo.dragging || gizmo.overAxis);
    gizmo.onObjectChange(() => {
      useDirectorStore.getState().bumpInspector();
      _cameraAttrChangeCb?.();
      stage.requestRender();
    });

    // Nav gizmo
    const navSvg = viewport.parentElement?.querySelector<SVGElement>("#navsvg");
    const navGizmo = navSvg ? new NavGizmo(navSvg, stage.camera, () => { rig.resetView(); stage.requestRender(); }) : null;

    // 搜索角色(含群众成员)
    const _findChar = (id: string) => {
      const ent = _findById(id);
      return ent?.type === "character" ? ent : null;
    };

    const _clearSelection = () => {
      _selectedId = null;
      useDirectorStore.getState().setSelectedId(null);
      _syncSelectionVisuals();
    };

    /** 选中态视觉（gizmo 挂载 + 高亮环）唯一收口：机位视角下隐藏，其余跟随当前选中实体 */
    function _syncSelectionVisuals() {
      const ent = _findById(_selectedId);
      if (ent && !_cameraView) {
        gizmo.attach(ent.root);
        selection.highlight(ent);
      } else {
        gizmo.detach();
        selection.highlight(null);
      }
    }

    // 将指定相机设为机位视角的活跃镜头（同步投影比例与 stage.activeCamera）
    const _activateCamera = (cam: CameraEntity) => {
      _activeCamId = cam.id;
      cam.cam.aspect = stage.viewport.clientWidth / Math.max(1, stage.viewport.clientHeight);
      cam.cam.updateProjectionMatrix();
      stage.activeCamera = cam.cam;
    };

    // 退出机位视角：恢复轨道控制、取景比例与相机可见性，并同步 store
    const _exitCameraView = () => {
      _cameraView = false;
      selection._filterInvisible = false;
      stage.activeCamera = null;
      rig.controls.enabled = true;
      const curRatio = useDirectorStore.getState().ratio;
      rig.setRatio(curRatio === "auto" ? "free" : curRatio);
      _applyCameraVisibility();
      useDirectorStore.getState().setCameraView(false);
      _syncSelectionVisuals();
    };

    // ---- Runtime API ----
    const runtime: DirectorRuntime = {
      addCharacter: async (bodyType = "standard") => {
        const b = BODY_TYPES[bodyType] || BODY_TYPES.standard;
        const name = _nextCharName();
        try {
          const c = await Character.load(name, b.url, { height: b.height, girth: b.girth });
          if (_cancelled) { _releaseCharName(name); c.dispose(); return null; }
          c._srcUrl = b.url; c._opts = { height: b.height, girth: b.girth };
          c.bodyType = BODY_TYPES[bodyType] ? bodyType : "standard";
          _placeNew(c.root); stage.add(c.root); entities.push(c);
          _releaseCharName(name);
          c.applyPosePreset("stand"); _sync(); _registerEntity(c);
          selection.onSelect(c.id); rig.focus(c);
          return c;
        } catch (err) { _releaseCharName(name); console.error("addCharacter", err); return null; }
      },
      addProp: (kind = "box") => {
        const pk = kind as "box"|"cylinder"|"sphere"|"mannequin";
        _propCount[kind] = (_propCount[kind] || 0) + 1;
        const name = (PROP_KINDS as readonly string[]).includes(kind) ? translate(`director.prop.${kind}`) : translate("director.propFallback");
        const prop = new Prop(pk, name);
        _placeNew(prop.root); stage.add(prop.root); entities.push(prop);
        _sync(); selection.onSelect(prop.id);
        return prop;
      },
      addCamera: (presetKey = "front_mid") => {
        const name = translate("director.cameraNamePrefix") + ++_camCount;
        const W = stage.viewport.clientWidth, H = stage.viewport.clientHeight;
        const preset = CAMERA_PRESETS.find((p) => p.key === presetKey) || CAMERA_PRESETS[1]; // 默认正面中景

        // 构建上下文：以选中角色为 subject，否则用场景中心
        const selEnt = _findById(_selectedId);
        let subjectCenter = new THREE.Vector3(0, 0.95, 0);
        let subjectHeight = 1.7;
        if (selEnt && (selEnt.type === "character" || selEnt.type === "prop")) {
          const box = worldBox(selEnt.root, { useBones: selEnt.type === "character" });
          subjectCenter = box.isEmpty() ? selEnt.root.getWorldPosition(new THREE.Vector3()) : box.getCenter(new THREE.Vector3());
          subjectHeight = (selEnt as { height?: number }).height ?? (box.isEmpty() ? 1.7 : Math.max(0.1, box.max.y - box.min.y));
        }

        const ctx: CameraPresetCtx = {
          subjectCenter,
          subjectHeight,
          directorCamera: stage.camera,
          directorTarget: rig.controls.target.clone(),
          sceneCenter: new THREE.Vector3(0, 0, 0),
        };

        const result = preset.build(ctx);
        const fov = result.fov ?? preset.fov ?? 40;
        const cam = new CameraEntity(name, { fov, aspect: W / Math.max(1, H), scene: stage.scene });
        cam.root.position.copy(result.position);
        cam.aimAt(result.target);
        if (result.roll) cam._roll = result.roll;

        stage.add(cam.root); entities.push(cam); _registerEntity(cam);
        _sync(); selection.onSelect(cam.id);
        return cam;
      },
      addCrowd: async (rows = 3, cols = 3, spacing = 1.2) => {
        rows = Math.max(1, Math.min(6, Math.round(rows)));
        cols = Math.max(1, Math.min(6, Math.round(cols)));
        spacing = Math.max(0.5, Math.min(5, spacing));
        const b = BODY_TYPES.standard;
        const PALETTE = [DIRECTOR_PRIMARY, 0xff9f43, 0xee5253, 0x10ac84, 0xfeca57, 0xa55eea, 0x00d2d3, 0xff6b9d, 0x9b59b6];
        const group = new THREE.Group();
        const members: Character[] = [];
        const allocatedNames: string[] = [];
        const w = (cols - 1) * spacing, d = (rows - 1) * spacing;
        let idx = 0;
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++, idx++) {
            const name = _nextCharName();
            let ch: Character;
            try {
              ch = await Character.load(name, b.url, b);
            } catch (err) { _releaseCharName(name); console.error("addCrowd char", err); continue; }
            if (_cancelled) {
              _releaseCharName(name);
              ch.dispose();
              for (const m of members) { _removeLabel(m.id); m.dispose(); }
              for (const allocated of allocatedNames) _releaseCharName(allocated);
              return null;
            }
            allocatedNames.push(name);
            ch._srcUrl = b.url; ch._opts = { height: b.height, girth: b.girth };
            ch.bodyType = "standard";
            ch.setColor(PALETTE[idx % PALETTE.length]);
            ch.root.position.set(c * spacing - w / 2, 0, r * spacing - d / 2);
            ch.applyPosePreset("stand");
            group.add(ch.root);
            _ensureLabel(ch);
            members.push(ch);
          }
        }
        if (!members.length) return null;
        const crowd = new Crowd(translate("director.crowdName", { r: rows, c: cols }), group, members, { rows, cols, spacing });
        for (const m of members) m.root.userData.entityId = crowd.id;
        stage.add(group);
        entities.push(crowd);
        for (const allocated of allocatedNames) _releaseCharName(allocated);
        _placeNew(crowd.root); // 放在空白区
        _sync(); selection.onSelect(crowd.id);
        return crowd;
      },
      remove: (id: string) => {
        const ent = _findById(id);
        if (!ent) return;
        // 删除当前机位相机：先退出机位视角，避免渲染继续引用已移除/销毁的相机
        const wasActiveCamera = ent instanceof CameraEntity && (stage.activeCamera === ent.cam || _activeCamId === id);
        const exitedCameraView = _cameraView && wasActiveCamera;
        if (wasActiveCamera) _activeCamId = null;
        if (exitedCameraView) _exitCameraView();

        const topIdx = entities.indexOf(ent);
        if (topIdx >= 0) {
          _removeLabel(ent.id);
          // 删除打组(Crowd)时，一并清理所有成员的标签，避免残留
          if (ent instanceof Crowd) {
            for (const m of ent.members) _removeLabel(m.id);
          }
          stage.remove(ent.root); ent.dispose?.(); entities.splice(topIdx, 1);
        } else {
          // 群众成员：root 挂在群众 group 下，按成员身份从所属群众摘除
          for (const owner of entities) {
            if (!(owner instanceof Crowd)) continue;
            const mi = owner.members.indexOf(ent as Character);
            if (mi < 0) continue;
            _removeLabel(ent.id);
            ent.root.parent?.remove(ent.root);
            ent.dispose?.();
            owner.members.splice(mi, 1);
            if (!owner.members.length) {
              _removeLabel(owner.id);
              const ci = entities.indexOf(owner);
              if (ci >= 0) { stage.remove(owner.root); owner.dispose(); entities.splice(ci, 1); }
            }
            break;
          }
        }
        _sync();
        if (_selectedId && !_findById(_selectedId)) {
          _clearSelection();
        } else {
          _syncSelectionVisuals();
        }
        stage.requestRender();
      },
      select: (id: string | null) => {
        _selectedId = id;
        useDirectorStore.getState().setSelectedId(id);
        const ent = id ? _findById(id) : null;
        // 机位视角下选中另一台相机即切换取景镜头（Inspector「切换机位」走
        // runtime.select）：否则只改选中态，主视口仍渲染旧 activeCamera
        if (_cameraView && ent instanceof CameraEntity) {
          _activateCamera(ent);
          _applyCameraVisibility();
        }
        _syncSelectionVisuals();
        stage.requestRender();
      },
      toggleSelect: (id: string) => {
        useDirectorStore.getState().toggleSelectedId(id);
        _selectedId = useDirectorStore.getState().selectedId;
        _syncSelectionVisuals();
        stage.requestRender();
      },
      setTransformMode: (mode: string) => {
        const m = mode as "translate"|"rotate"|"scale"; gizmo.setMode(m); useDirectorStore.getState().setTransformMode(m);
      },
      setCameraView: (on: boolean) => {
        if (on) {
          // 选定 active：当前选中相机 > 上次 active > 第一个相机（含组内成员）
          const sel = _selectedId ? _findById(_selectedId) : null;
          const prev = _activeCamId ? _findById(_activeCamId) : null;
          let activeCam: CameraEntity | null = sel && sel.type === "camera" ? (sel as CameraEntity) : null;
          if (!activeCam && prev && prev.type === "camera") activeCam = prev as CameraEntity;
          if (!activeCam) _forEachEntity((ent) => { if (!activeCam && ent.type === "camera") activeCam = ent as CameraEntity; });
          if (!activeCam) return;
          _cameraView = true;
          selection._filterInvisible = true;
          _activateCamera(activeCam);
          rig.controls.enabled = false;
          const curRatio = useDirectorStore.getState().ratio;
          rig.setRatio(curRatio === "auto" ? "free" : curRatio);
          useDirectorStore.getState().setCameraView(true);
          // select 会触发 gizmo.attach/ring(由 _cameraView 检查屏蔽)
          selection.onSelect(activeCam.id);
          _applyCameraVisibility();
        } else {
          _exitCameraView();
        }
        stage.requestRender();
      },
      setRatio: (r: string) => {
        rig.setRatio(r);
        useDirectorStore.getState().setRatio(r);
        stage.requestRender();
      },
      setSceneScale: (s: number) => {
        stage.setWorldScale(s);
        useDirectorStore.getState().setSceneState({ scale: s });
      },
      setSkyColor: (hex: string) => {
        stage.setSkyColor(hex);
        useDirectorStore.getState().setSceneState({ sky: hex });
      },
      setLabelsVisible: (v: boolean) => {
        _labelsVisible = v;
        const layer = document.getElementById("dirLabelLayer");
        if (layer) layer.style.display = v ? "block" : "none";
        useDirectorStore.getState().setSceneState({ labels: v });
      },
      setGroundVisible: (v: boolean) => {
        stage.setGroundVisible(v);
        useDirectorStore.getState().setSceneState({ ground: { ...useDirectorStore.getState().sceneState.ground, visible: v } });
      },
      setGroundOpacity: (v: number) => {
        stage.setGroundOpacity(v);
        useDirectorStore.getState().setSceneState({ ground: { ...useDirectorStore.getState().sceneState.ground, opacity: v } });
      },
      setGroundHeight: (y: number) => {
        stage.setGroundHeight(y);
        useDirectorStore.getState().setSceneState({ ground: { ...useDirectorStore.getState().sceneState.ground, height: y } });
      },
      setPanoramaFile: async (file: File) => {
        const seq = ++_panoLoadSeq;
        const uploaded = await uploadOne(file, file.name || "panorama.png", "derived", { notify: true });
        if (_cancelled || seq !== _panoLoadSeq) return;
        const ref = uploaded?.key;
        if (!ref) return;
        try {
          const img = await loadMediaImage(ref);
          if (_cancelled || seq !== _panoLoadSeq) return;
          const texture = new THREE.Texture(img);
          texture.colorSpace = THREE.SRGBColorSpace;
          texture.needsUpdate = true;
          const st = useDirectorStore.getState().sceneState;
          stage.setPanoramaRotation(st.panoRot);
          stage.setPanoramaRadius(st.panoRadius);
          stage.setPanorama(texture);
          useDirectorStore.getState().setSceneState({ panoActive: true, panoSrc: ref });
        } catch {
          if (_cancelled || seq !== _panoLoadSeq) return;
          notificationRef.current.error({ title: translateRef.current("director.panoLoadFailed"), placement: "bottomRight", duration: 6 });
        }
      },
      clearPanorama: () => {
        _panoLoadSeq++;
        stage.clearPanorama();
        useDirectorStore.getState().setSceneState({ panoActive: false, panoSrc: undefined });
      },
      setPanoramaRotation: (deg: number) => {
        stage.setPanoramaRotation(deg);
        useDirectorStore.getState().setSceneState({ panoRot: deg });
      },
      setPanoramaRadius: (r: number) => {
        stage.setPanoramaRadius(r);
        useDirectorStore.getState().setSceneState({ panoRadius: r });
      },
      setScenePos: (axis: string, v: number) => {
        const st = useDirectorStore.getState().sceneState;
        const pos = { x: st.pos.x, y: st.pos.y, z: st.pos.z };
        pos[axis as "x" | "y" | "z"] = v;
        stage.setWorldPos(pos.x, pos.y, pos.z);
        useDirectorStore.getState().setSceneState({ pos });
      },
      setSceneRot: (axis: string, deg: number) => {
        const st = useDirectorStore.getState().sceneState;
        const rot = { x: st.rot.x, y: st.rot.y, z: st.rot.z };
        rot[axis as "x" | "y" | "z"] = deg;
        stage.setWorldRot(rot.x * D2R, rot.y * D2R, rot.z * D2R);
        useDirectorStore.getState().setSceneState({ rot });
      },
      applyPosePreset: (characterId: string, presetKey: string) => {
        const ent = _findChar(characterId);
        if (ent instanceof Character) {
          ent.applyPosePreset(presetKey);
          stage.requestRender();
        }
      },
      setJointValue: (characterId: string, jointKey: string, value: number) => {
        const ent = _findChar(characterId);
        if (ent instanceof Character) {
          ent.values[jointKey] = value;
          ent.enterManual();
          ent.applyPose();
          ent.currentPreset = null;
          stage.requestRender();
        }
      },
      // ---- Screenshot helpers (对齐参考项目 ShotManager) ----
      _resolveShotCamera: () => {
        // 1) 机位视角 + 活跃相机
        if (_cameraView && _activeCamId) {
          const a = _findById(_activeCamId);
          if (a?.type === "camera") return a;
        }
        // 2) 选中实体是相机
        const sel = _findById(_selectedId);
        if (sel?.type === "camera") return sel;
        // 3) 无机位上下文：按当前视角克隆新建
        return runtime.addCamera("current");
      },
      captureShot: () => {
        return new Promise(async (resolve) => {
          const camEnt = runtime._resolveShotCamera() as CameraEntity | null;
          if (!camEnt?.cam) { resolve(null); return; }

          // 设置相机 aspect 匹配视口
          const W = stage.viewport.clientWidth || 1920;
          const H = stage.viewport.clientHeight || 1080;
          camEnt.cam.aspect = W / Math.max(1, H);
          camEnt.cam.updateProjectionMatrix();

          // Clean render（隐藏辅助物）→ 提取数据 → 恢复
          runtime._beginCleanRender();
          let dataURL: string;
          try {
            stage.renderer.render(stage.scene, camEnt.cam);

            const cv = stage.renderer.domElement;
            const frameRect = rig.frameRect;

            if (frameRect && frameRect.w > 0 && frameRect.h > 0) {
              const px = cv.width / W;
              const py = cv.height / H;
              const cw = Math.max(1, Math.round(frameRect.w * px));
              const ch = Math.max(1, Math.round(frameRect.h * py));
              const ox = Math.round(frameRect.x * px);
              const oy = Math.round(frameRect.y * py);
              const tmp = document.createElement("canvas");
              tmp.width = cw; tmp.height = ch;
              tmp.getContext("2d")!.drawImage(cv, ox, oy, cw, ch, 0, 0, cw, ch);
              dataURL = tmp.toDataURL("image/png");
            } else {
              dataURL = cv.toDataURL("image/png");
            }
          } finally {
            runtime._endCleanRender();
          }

          // 上传（统一上传出口 entities/asset.uploadOne：只拿存储 key，不碰画布；
          // 快照引用落 key，展示 URL 由消费点派生）
          const blob = await (await fetch(dataURL)).blob();
          // notify：截图失败不再静默，交由管道统一提示
          uploadOne(blob, `shot_${Date.now()}.png`, "derived", { notify: true }).then((result) => {
            const ref = result?.key;
            if (!ref) { console.error("[captureShot] uploadOne returned null"); resolve(null); return; }
            const n = (runtime._shotSeq = runtime._shotSeq || {});
            n[camEnt.id] = (n[camEnt.id] || 0) + 1;
            resolve({
              ref,
              name: translate("director.shotName", { camera: camEnt.name, n: String(n[camEnt.id]).padStart(2, "0") }),
              cameraId: camEnt.id,
            });
          }).catch((err: unknown) => {
            console.error("[captureShot] uploadOne error:", err);
            resolve(null);
          });
        });
      },
      sendShotToCanvas: async (shotId: string) => {
        const ds = useDirectorStore.getState();
        const shot = ds.shots.find((s) => s.id === shotId);
        if (!shot) return;

        try {
          // 动作时现取最终地址并加载（S3 签名直连，跨域读像素需 bucket CORS）；
          // 元素失败按规则 3.6 刷新一次
          const img = await loadMediaImage(shot.ref);
          // 节点 src 落快照引用原值（key）；展示由 CanvasImage 派生
          await onCreateImageNodeRef.current({ ref: shot.ref, width: img.naturalWidth, height: img.naturalHeight, name: shot.name });
          feedback.success({ title: translate("director.sentToCanvas", { name: shot.name }), placement: "bottomRight", duration: 5 });
        } catch {
          feedback.error({ title: translate("director.sendToCanvasFailed"), placement: "bottomRight", duration: 6 });
        }
      },
      resetView: () => { rig.resetView(); stage.requestRender(); },
      requestRender: () => stage.requestRender(),
      toggleVisible: (id: string) => {
        const ent = _findById(id);
        if (!ent) return;
        ent.setVisible(!ent.visible);
        // _sync 统一应用相机可见性：机位视角下相机 body/helper 不会被重新点亮
        _sync();
      },
      setEntityColor: (id: string, hex: string) => {
        const ent = _findById(id);
        if (ent instanceof Character || ent instanceof Prop || ent instanceof Crowd) {
          ent.setColor(parseInt(hex.replace("#", ""), 16));
          stage.requestRender();
        }
      },
      _getEntity: (id: string) => _findById(id),
      _getStage: () => stage,
      _beginCleanRender: () => {
        gizmo.setVisible(false);
        selection.ring.visible = false;
        _forEachEntity((ent) => {
          if (ent.type === "camera") { (ent as CameraEntity).body.visible = false; (ent as CameraEntity).helper.visible = false; }
        });
        const ll = document.getElementById("dirLabelLayer");
        if (ll) ll.style.display = "none";
      },
      _endCleanRender: () => {
        if (!_cameraView && selection.selectedEntity) {
          gizmo.attach(selection.selectedEntity.root);
          selection.ring.visible = true;
        }
        _applyCameraVisibility();
        const ll = document.getElementById("dirLabelLayer");
        if (ll) ll.style.display = _labelsVisible ? "block" : "none";
        stage.requestRender();
      },
      _getPoseValues: (id: string) => {
        const ent = _findById(id);
        return ent instanceof Character ? { ...ent.values } : {};
      },
      _setCameraAttrChange: (cb: (() => void) | null) => { _cameraAttrChangeCb = cb; },
      rename: (id: string, name: string) => {
        const ent = _findById(id);
        if (!ent) return;
        const next = name.trim() || ent.name;
        ent.name = next;
        const lbl = _labelEls.get(id);
        if (lbl) lbl.textContent = next;
        _sync();
      },
      ungroupCrowd: (id: string) => {
        const idx = entities.findIndex((e: DirectorEntity) => e.id === id);
        if (idx < 0) return;
        const crowd = entities[idx];
        if (!(crowd instanceof Crowd)) return;
        crowd.root.updateMatrixWorld(true);
        const members = crowd.members.slice();
        for (const m of members) {
          const mat = new THREE.Matrix4().multiplyMatrices(crowd.root.matrix, m.root.matrix);
          stage.add(m.root);
          mat.decompose(m.root.position, m.root.quaternion, m.root.scale);
          m.root.userData.entityId = m.id;
          _ensureLabel(m);
          entities.push(m);
        }
        stage.remove(crowd.root);
        entities.splice(idx, 1);
        _sync();
        _clearSelection();
      },
      _broadcastPosePreset: (crowdId: string, presetKey: string) => {
        const crowd = entities.find((e: DirectorEntity) => e.id === crowdId);
        if (!(crowd instanceof Crowd)) return;
        crowd.members.forEach((m: Character) => { if (m.type === "character") m.applyPosePreset(presetKey); });
        stage.requestRender();
      },
      _broadcastResetPose: (crowdId: string) => {
        const crowd = entities.find((e: DirectorEntity) => e.id === crowdId);
        if (!(crowd instanceof Crowd)) return;
        crowd.members.forEach((m: Character) => { if (m.type === "character") m.resetPose(); });
        stage.requestRender();
      },
      groupCharacters: (ids: string[]) => {
        // 只允许角色打组：Crowd 的成员契约是 Character（姿态广播调
        // applyPosePreset / resetPose），相机与道具没有这些方法，
        // 混进去会被强转后每帧抛错并跳过该帧剩余更新。
        const members = ids.map((id) => entities.find((e: DirectorEntity) => e.id === id))
          .filter((e): e is Character => e instanceof Character);
        if (members.length < 2) return null;
        const centroid = new THREE.Vector3();
        for (const m of members) { m.root.updateMatrixWorld(true); centroid.add(m.root.getWorldPosition(new THREE.Vector3())); }
        centroid.divideScalar(members.length);
        const group = new THREE.Group(); group.position.copy(centroid);
        stage.add(group); group.updateMatrixWorld(true);
        for (const m of members) group.attach(m.root);
        const crowd = new Crowd(translate("director.newGroup") + (Math.random() * 100 | 0), group, members);
        for (const m of members) m.root.userData.entityId = crowd.id;
        // Remove members from top-level, add crowd
        for (const m of members) {
          const idx = entities.indexOf(m);
          if (idx >= 0) entities.splice(idx, 1);
        }
        entities.push(crowd);
        _sync(); selection.onSelect(crowd.id);
        return crowd;
      },
      duplicateMany: async (ids: string[]) => {
        const list = ids.map((id) => _findById(id)).filter(Boolean) as DirectorEntity[];
        const OFF = new THREE.Vector3(0.6, 0, 0.6);
        let last: DirectorEntity | null = null;

        // 复制角色的外观 / 姿态 / 显隐（变换由调用方按来源实体或群众局部设置）
        const cloneCharacter = async (src: Character): Promise<Character | null> => {
          if (!src._srcUrl) return null;
          let c: Character;
          try { c = await Character.load(translate("director.copyName", { name: src.name }), src._srcUrl, src._opts || {}); }
          catch { return null; }
          c._srcUrl = src._srcUrl; c._opts = src._opts;
          c.bodyType = src.bodyType;
          c.setColor(src.color);
          Object.assign(c.values, src.values);
          c.poseMode = src.poseMode;
          c.currentPreset = src.currentPreset;
          c.applyPose();
          c.setVisible(src.visible);
          return c;
        };

        for (const ent of list) {
          if (ent instanceof Character) {
            const c = await cloneCharacter(ent);
            if (_cancelled) { c?.dispose(); return; }
            if (!c) continue;
            c.root.position.copy(ent.root.position).add(OFF);
            c.root.quaternion.copy(ent.root.quaternion);
            c.root.scale.copy(ent.root.scale);
            stage.add(c.root); _makeLabel(c); entities.push(c); last = c;
          } else if (ent instanceof Prop) {
            const p = new Prop(ent.kind as "box"|"cylinder"|"sphere"|"mannequin", translate("director.copyName", { name: ent.name }));
            p.root.position.copy(ent.root.position).add(OFF);
            p.root.quaternion.copy(ent.root.quaternion);
            p.root.scale.copy(ent.root.scale);
            p.setColor(ent.color);
            p.setVisible(ent.visible);
            stage.add(p.root); entities.push(p); last = p;
          } else if (ent instanceof CameraEntity) {
            const W = stage.viewport.clientWidth, H = stage.viewport.clientHeight;
            const cam = new CameraEntity(translate("director.copyName", { name: ent.name }), { fov: ent.fov, aspect: W / Math.max(1, H), scene: stage.scene });
            cam.root.position.copy(ent.root.position).add(OFF);
            cam.root.quaternion.copy(ent.root.quaternion);
            cam.lookTarget.copy(ent.lookTarget);
            if (ent._roll) cam._roll = ent._roll;
            cam.setVisible(ent.visible);
            stage.add(cam.root); _makeLabel(cam); entities.push(cam); last = cam;
          } else if (ent instanceof Crowd) {
            // 群众复制：逐成员克隆并保留群众内局部变换，整体放进新组偏移；
            // 成员加载失败时跳过该成员，全部失败则不生成空群众
            const group = new THREE.Group();
            const members: Character[] = [];
            const sources: Character[] = [];
            for (const src of ent.members) {
              const c = await cloneCharacter(src);
              if (_cancelled) {
                c?.dispose();
                for (const m of members) m.dispose();
                return;
              }
              if (!c) continue;
              c.root.position.copy(src.root.position);
              c.root.quaternion.copy(src.root.quaternion);
              c.root.scale.copy(src.root.scale);
              members.push(c); sources.push(src);
            }
            if (!members.length) continue;
            const crowd = new Crowd(translate("director.copyName", { name: ent.name }), group, members, { rows: ent.rows, cols: ent.cols });
            crowd.root.position.copy(ent.root.position).add(OFF);
            crowd.root.quaternion.copy(ent.root.quaternion);
            crowd.root.scale.copy(ent.root.scale);
            // 群众显隐照抄来源；成员显隐由各自来源成员决定（setVisible 会级联覆盖成员）
            crowd.setVisible(ent.visible);
            sources.forEach((src, i) => members[i].setVisible(src.visible));
            for (const m of members) { group.add(m.root); m.root.userData.entityId = crowd.id; _makeLabel(m); }
            stage.add(group); entities.push(crowd); last = crowd;
          }
        }
        _sync();
        if (last) selection.onSelect(last.id);
      },
      toggleVisibleMany: (ids: string[]) => {
        const list = ids.map((id) => entities.find((e: DirectorEntity) => e.id === id)).filter(Boolean) as DirectorEntity[];
        if (!list.length) return;
        const target = !list.some((e: DirectorEntity) => e.visible);
        for (const e of list) { if (e.visible !== target) e.setVisible(target); }
        _sync();
      },
      captureState: (): DirectorStateData => {
        const store = useDirectorStore.getState();
        return {
          entities: entities.map((ent: DirectorEntity) => {
            if (ent instanceof Crowd) return { ..._serializeEntity(ent), rows: ent.rows, cols: ent.cols, members: ent.members.map((m: Character) => _serializeEntity(m)) };
            return _serializeEntity(ent);
          }),
          sceneState: { ...store.sceneState },
          ratio: store.ratio,
          cameraView: store.cameraView,
          transformMode: store.transformMode,
          shots: store.shots.map((s) => ({ ...s })),
        };
      },
      restoreState: async (data: DirectorStateData) => {
        // 恢复失败不得产生未处理的 Promise 拒绝：记录日志并保留已恢复部分
        const panoSeq = ++_panoLoadSeq;
        try {
          let restoredPanoSrc: string | undefined;
          // 场景状态与实体加载解耦：同步字段先全部落盘，异步阶段不再整包回写旧快照，
          // 避免用户在等待模型/贴图加载期间的修改被恢复收尾覆盖。
          if (data.sceneState) {
            const ss = data.sceneState;
            if (ss.scale != null) stage.setWorldScale(ss.scale);
            if (ss.pos) stage.setWorldPos(ss.pos.x, ss.pos.y, ss.pos.z);
            if (ss.rot) stage.setWorldRot(ss.rot.x * D2R, ss.rot.y * D2R, ss.rot.z * D2R);
            if (ss.sky) stage.setSkyColor(ss.sky);
            if (ss.ground) {
              if (ss.ground.visible != null) stage.setGroundVisible(ss.ground.visible);
              if (ss.ground.opacity != null) stage.setGroundOpacity(ss.ground.opacity);
              if (ss.ground.height != null) stage.setGroundHeight(ss.ground.height);
            }
            if (ss.labels != null) {
              _labelsVisible = ss.labels;
              const layer = document.getElementById("dirLabelLayer");
              if (layer) layer.style.display = _labelsVisible ? "block" : "none";
            }
            if (ss.panoRot != null) stage.setPanoramaRotation(ss.panoRot);
            if (ss.panoRadius != null) stage.setPanoramaRadius(ss.panoRadius);
            // 全景图按快照引用重新加载；加载失败时回落未激活状态（仍保留 panoSrc 供重试），
            // 不能让 UI 停留在「已设置」但场景无背景的分叉状态。panoActive 只在贴图
            // 真正装载且加载序号仍属本次恢复时置 true。
            if (ss.panoActive && ss.panoSrc) {
              restoredPanoSrc = ss.panoSrc;
            } else {
              stage.clearPanorama();
            }
            useDirectorStore.getState().setSceneState({ ...ss, panoActive: false });
          }
          if (data.ratio) { rig.setRatio(data.ratio); useDirectorStore.getState().setRatio(data.ratio); }
          if (data.transformMode === "translate" || data.transformMode === "rotate" || data.transformMode === "scale") {
            runtime.setTransformMode(data.transformMode);
          }
          for (const e of data.entities) {
            if (_cancelled) return;
            if (e.type === "crowd") {
              const rows = e.rows || 3, cols = e.cols || 3;
              const group = new THREE.Group();
              const members: Character[] = [];
              let aborted = false;
              for (const mdata of (e.members || [])) {
                if (_cancelled) { aborted = true; break; }
                let m: DirectorEntity | null = null;
                try {
                  m = await _deserializeEntity(mdata);
                } catch (err) {
                  console.error("[director] restoreState: crowd member restore failed", err);
                }
                if (_cancelled) { m?.dispose?.(); aborted = true; break; }
                // 未知类型 / 加载失败的成员按缺失跳过，不中断整个群众与场景恢复
                if (!m) continue;
                m.root.userData.entityId = m.id;
                _ensureLabel(m);
                group.add(m.root); members.push(m as Character);
              }
              if (aborted) {
                // 取消（卸载）：清理尚未挂入场景的成员与其标签，避免资源与 DOM 残留
                for (const m of members) { _removeLabel(m.id); m.dispose?.(); }
                return;
              }
              if (!members.length) continue;
              const crowd = new Crowd(e.name, group, members, { rows, cols });
              crowd.id = e.id; crowd.root.userData.entityId = e.id; // 保持原始 ID
              setTransform(crowd.root, e.pos, e.rot, e.scale);
              for (const m of members) m.root.userData.entityId = crowd.id;
              stage.add(group); entities.push(crowd);
              // 成员显隐已由 _deserializeEntity 按各自快照恢复，这里只同步群众自身显隐
              // （Crowd.setVisible 会把成员显隐全部覆盖为群众值，破坏成员的独立显隐）
              crowd.visible = e.visible;
              crowd.root.visible = e.visible;
            } else {
              let ent: DirectorEntity | null = null;
              try {
                ent = await _deserializeEntity(e);
              } catch (err) {
                console.error("[director] restoreState: entity restore failed", err);
              }
              if (_cancelled) { ent?.dispose?.(); return; }
              // 未知类型 / 加载失败的实体跳过，不中断其余恢复
              if (!ent) continue;
              ent.root.userData.entityId = ent.id;
              stage.add(ent.root); entities.push(ent);
              _registerEntity(ent);
            }
          }
          if (_cancelled) return;
          _sync();
          if (data.shots) {
            data.shots.forEach((s) => {
              // restore 已严格复现实体 ID，cameraId 仍悬空说明快照保存前相机已被删除；
              // 挂回第一个相机会把截图错记到别的机位名下，直接丢弃
              if (!_findById(s.cameraId)) {
                console.warn("[director] restoreState: drop shot with orphan cameraId", s.id, s.cameraId);
                return;
              }
              // 克隆一份，避免 store 与节点 data 共享同一引用
              useDirectorStore.getState().addShot({ ...s });
            });
          }
          rig.frameAll(entities);
          if (restoredPanoSrc) {
            try {
              const img = await loadMediaImage(restoredPanoSrc);
              // 加载期间被卸载或用户通过 setPanoramaFile / clearPanorama 更换了全景：
              // 以用户最新操作为准，本次恢复不再覆盖
              if (!_cancelled && panoSeq === _panoLoadSeq) {
                const texture = new THREE.Texture(img);
                texture.colorSpace = THREE.SRGBColorSpace;
                texture.needsUpdate = true;
                stage.setPanorama(texture);
                useDirectorStore.getState().setSceneState({ panoActive: true });
              }
            } catch (err) {
              console.warn("[director] restoreState: panorama load failed", err);
            }
          }
          if (_cancelled) return;
          if (data.cameraView) runtime.setCameraView(true);
          else if (useDirectorStore.getState().cameraView) runtime.setCameraView(false);
        } catch (err) {
          console.error("[director] restoreState failed", err);
        }
      },
      whenRestored: () => restoredPromise,
    };
    useDirectorStore.getState().setRuntime(runtime);

    // ---- Loop ----
    const tick = () => {
      for (const ent of entities) {
        if (ent instanceof CameraEntity) ent.update();
      }
      rig.update(); selection.update(); navGizmo?.update();
      _updateLabels();
    };
    stage.setFrameCallback(tick);

    // ---- Seed or Restore ----
    const restore = initialStateRef.current;
    const initTask = restore
      ? runtime.restoreState(restore)
      : (async () => {
          const defaultName = translate("director.defaultCharacter");
          _pendingCharNames.add(defaultName);
          try {
            const c = await Character.load(defaultName, XBOT, { height: 1.75, girth: 1.0 });
            if (_cancelled) { _pendingCharNames.delete(defaultName); c.dispose(); return; }
            c._srcUrl = XBOT; c._opts = { height: 1.75, girth: 1.0 };
            c.bodyType = "standard";
            c.applyPosePreset("stand"); stage.add(c.root); entities.push(c); _registerEntity(c);
            _pendingCharNames.delete(defaultName);
            rig.frameAll(entities); _sync();
          } catch (err) {
            _pendingCharNames.delete(defaultName);
            console.error("seedCharacter", err);
          }
        })();
    void initTask.catch(() => {}).finally(() => resolveRestored());

    // ---- Resize + keyboard ----
    // Stage 自行监听 window resize，这里只同步取景框布局
    const onResize = () => { rig.onResize(); };
    window.addEventListener("resize", onResize);
    const onKey = (e: KeyboardEvent) => {
      if (e.target && (e.target as HTMLElement).tagName === "INPUT") return;
      const k = e.key.toLowerCase();
      if (k === "v") runtime.setTransformMode("translate");
      else if (k === "r") runtime.setTransformMode("rotate");
      else if (k === "s") runtime.setTransformMode("scale");
      else if (e.key === "Delete" || e.key === "Backspace") { if (_selectedId) runtime.remove(_selectedId); }
    };
    window.addEventListener("keydown", onKey);

    return () => {
      _cancelled = true;
      resolveRestored();
      window.removeEventListener("resize", onResize);
      window.removeEventListener("keydown", onKey);
      for (const ent of entities) ent.dispose?.();
      // 统一释放：变换手柄 / 拾取监听 / 轨道控制，以及 Stage 的地面与全景资源
      gizmo.dispose();
      selection.dispose();
      navGizmo?.dispose();
      rig.controls.removeEventListener("change", wakeForCameraChange);
      rig.dispose();
      stage.dispose(); useDirectorStore.getState().setRuntime(null);
      // 重置模块级计数器，避免跨会话泄露
      _propCount = {}; _camCount = 0;
    };
  }, []);

  return (
    <div className="relative h-full w-full">
      <div ref={viewportRef} className="absolute inset-0" />
      <div ref={frameRef} className="pointer-events-none absolute hidden border-2 border-white/40" />
      <div id="dirLabelLayer" className="pointer-events-none absolute inset-0 overflow-hidden" />
      {/* 去掉原生 title：下方已有可见的「重置视角」文字，提示内容重复 */}
      <div className="absolute right-[18px] top-[18px] z-[5] w-[74px] cursor-pointer text-center">
        <NavSvg className="text-muted-foreground">
          <circle cx="37" cy="37" r="3" fill="currentColor" />
        </NavSvg>
        <div className="mt-1.5 text-[11.5px] text-muted-foreground">{t("director.resetView")}</div>
      </div>
    </div>
  );
}
