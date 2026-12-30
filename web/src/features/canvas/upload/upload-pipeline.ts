/**
 * 画布素材统一上传管道。
 *
 * 拖入画布、节点内替换、生成面板参考区、裁剪 / 宫格切分 / 标注、
 * 全景截图等全部画布入口共用这一条链路：
 *
 *   类型校验 → 本地预览 + 尺寸探测 → 建占位节点（乐观 UI）
 *   → 并发上传（失败自动重试）→ 进度回写 → 成功原地落库
 *   → 失败按 sink 策略回滚 → 统一提示
 *
 * 关键约定：
 * - 占位节点与连线同批写入，只产生一条撤销记录；结果回填 / 失败移除通过
 *   历史快照变换与占位清理同步到该条目，不产生额外撤销步。
 * - replace sink 上传前开启预留历史事务；预览 URL / 尺寸只写运行态 overlay，
 *   不写规范文档与历史；成功回填定稿为独立撤销步，失败 / 放弃取消预留占位，
 *   不覆盖上传期间的用户编辑。
 * - 每个占位带 version，异步回调前校验 version 与节点是否仍存在，
 *   不匹配说明节点已被撤销 / 删除，直接放弃写入。
 * - 所有 blob: 预览 URL 由管道统一释放，无论成功、失败还是节点被移除。
 * - replace sink 成功走 updateNodeVisual({ ..., saveIntent: "immediate" }) 写回，保持原有
 *   「上传完成即落盘」语义；失败时文档未被瞬态污染，无需回滚 data / style。
 */
"use client";

import { runSuppressed } from "@/features/canvas/agent/user-action-tracker";
import { createAudioNode, createEdge, createImageNode, createVideoNode } from "@/features/canvas/node-defaults";
import { getNodeDefaultSize } from "@/features/canvas/registry/node-registry";
import { absoluteNodeOf, buildNodeIndex, nodeAbsolutePosition, toAbsoluteNodes } from "@/features/canvas/shared/group-bounds";
import { getNodeUpload, useCanvasRuntimeStore } from "@/features/canvas/stores/canvas-runtime-store";
import { markDirtyImmediate, type NodeSaveIntent, useCanvasStore } from "@/features/canvas/stores/canvas-store";
import {
  beginHistoryTransaction,
  cancelHistoryTransaction,
  commitHistoryTransaction,
  markTransactionEdgesDeleted,
  transformActiveNodeSnapshots,
} from "@/features/canvas/stores/history-recorder";
import { mergeHistoryNodePatch, useHistoryStore } from "@/features/canvas/stores/history-store";
import type { AnyEdge, AnyNode } from "@/features/canvas/types";
import { useUploadProgressStore } from "@/features/canvas/upload/upload-progress-store";
import {
  DEFAULT_NODE_CONTENT_HEIGHT,
  DEFAULT_NODE_WIDTH,
  NODE_TYPE,
  VIDEO_FALLBACK_HEIGHT,
  VIDEO_FALLBACK_WIDTH,
} from "@/lib/constants";

const AUDIO_NODE_SIZE = { ...getNodeDefaultSize(NODE_TYPE.AUDIO) };
import { showGlobalMessage } from "@/lib/global-message";
import i18n from "@/lib/i18n/config";
import { captureSession, onSessionChange } from "@/lib/session-lifecycle";
import type { UploadState } from "@/lib/types/canvas";
import { kindOfBlob } from "@/lib/upload-formats";
import { stripMediaExtension } from "@/lib/utils/file-name";
import { formatTime } from "@/lib/utils/format";
import { computeNodeSize, loadMediaDimensions } from "@/lib/utils/image-utils";
import {
  classifyUploadError,
  isOffline,
  toUploadFile,
  UPLOAD_MAX_RETRIES,
  type UploadErrorInfo,
  type UploadProgressValue,
  type UploadResult,
  uploadWithRetry,
} from "@/lib/utils/upload";
import { runUploadBatches } from "@/lib/utils/upload-batches";

import { resolveDerivedLabel, resolveDerivedPosition } from "./derived-node";
import type { MediaKind, UploadHandle, UploadItem, UploadPlan, UploadSummary } from "./types";

/** 版本号序列：防异步回调竞态（撤销 / 重置后旧回调自动失效） */
let _versionSeq = Date.now();
function nextVersion(): number {
  return ++_versionSeq;
}

interface ProgressReporter {
  report: (progress: UploadProgressValue) => void;
  flush: () => void;
  cancel: () => void;
}

/** Coalesce transport progress so the canvas document is never updated per XHR event. */
function createProgressReporter(nodeId: string, version: number): ProgressReporter {
  let pending: UploadProgressValue | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const flush = () => {
    if (pending === null) return;
    useUploadProgressStore.getState().update(nodeId, version, pending);
    pending = null;
    timer = null;
  };

  return {
    report(progress) {
      pending = progress;
      // 传输起止即时落账（重置归零 / 完成补满）；阶段切换等其余更新合并进 100ms 窗口
      if (progress.phase === "uploading" && (progress.pct === 0 || progress.pct >= 100)) {
        if (timer !== null) clearTimeout(timer);
        flush();
        return;
      }
      if (timer === null) timer = setTimeout(flush, 100);
    },
    flush,
    cancel() {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      pending = null;
    },
  };
}

/**
 * 判定媒体类型：优先用 MIME，缺失时退回扩展名（白名单见 lib/upload-formats）。
 * 部分来源（粘贴、某些文件管理器）不带 MIME，仅按 MIME 判定会误杀。
 */
export function detectMediaKind(blob: Blob, filename?: string): MediaKind | null {
  return kindOfBlob(blob, filename);
}

/** 释放一批任务的 blob 预览 URL（previewUrl 可为空：音频不创建预览） */
function releasePreviews(entries: ReadonlyArray<{ previewUrl?: string }>): void {
  for (const entry of entries) if (entry.previewUrl) URL.revokeObjectURL(entry.previewUrl);
}

/** 上传结果同步进所有引用该节点的历史快照（创建条目与期间用户编辑条目） */
function syncUploadResultToHistory(
  nodeId: string,
  result: UploadResult,
  ctx: RetryContext,
): void {
  const { data, style } = uploadResultPatch(result, ctx);
  const apply = (node: import("@/features/canvas/types").AnyNode) =>
    mergeHistoryNodePatch(node, data, style);
  useHistoryStore.getState().transformNodeSnapshots(nodeId, apply);
  transformActiveNodeSnapshots(nodeId, apply);
}

function createPlaceholderNode(kind: MediaKind, position: { x: number; y: number }): AnyNode {
  if (kind === "audio") return createAudioNode(position, "");
  if (kind === "video") return createVideoNode(position, "");
  return createImageNode(position, "");
}

/** 已完成准备（本地预览 / 尺寸 / 占位）的单个上传任务 */
interface Prepared {
  /** 在原 plan.items 中的下标：结果按下标写回 summaryResults / summaryErrors */
  itemIndex: number;
  item: UploadItem;
  kind: MediaKind;
  file: File;
  label: string;
  nw: number;
  nh: number;
  version: number;
  previewUrl?: string;
  /** create / derived sink 新建的占位节点 */
  node?: AnyNode;
  /** replace sink 的目标节点 ID */
  replaceId?: string;
  /** 上传替换的占位历史条目 token（吸收瞬态与回填写入，成功定稿 / 失败取消） */
  preUploadHistoryToken?: object;
  /** 新建占位节点所属历史条目 token（失败重试上下文生命周期与其绑定） */
  placeholderHistoryToken?: object;
  /** replace sink 上传开始时指向目标节点的入边 id（成功后 source 切为 upload 需一并移除） */
  incomingEdgeIds?: string[];
}

/** 锚点落位游标：多个节点沿锚点一侧依次排开 */
interface AnchorCursor {
  side: "left" | "right";
  gap: number;
  x: number;
  y: number;
  h: number;
}

function anchorPosition(cursor: AnchorCursor, dw: number, dh: number): { x: number; y: number } {
  const y = cursor.y + Math.max(0, (cursor.h - dh) / 2);
  if (cursor.side === "left") {
    const x = cursor.x - dw;
    cursor.x = x - cursor.gap;
    return { x, y };
  }
  const x = cursor.x;
  cursor.x = x + dw + cursor.gap;
  return { x, y };
}

function emptyHandle(): UploadHandle {
  return {
    nodeIds: [],
    settled: Promise.resolve({ succeeded: 0, failed: 0, results: [], errors: [] }),
  };
}

function nodeKindOf(node: AnyNode): MediaKind | null {
  if (node.type === "image-node") return "image";
  if (node.type === "video-node") return "video";
  if (node.type === "audio-node") return "audio";
  return null;
}

function findNode(id: string): AnyNode | undefined {
  return useCanvasStore.getState().getNodes().find((n) => n.id === id);
}

/** 该节点的上传态是否仍归属本次上传（节点存在且 version 匹配） */
function isCurrentUpload(node: AnyNode | undefined, version: number): node is AnyNode {
  if (!node) return false;
  return getNodeUpload(node.id)?.version === version;
}

/**
 * 执行一批上传。
 *
 * @returns 占位节点 ID（准备阶段结束即就绪，用于乐观 UI）与全部结束后的汇总 Promise
 */
export async function runMediaUpload(plan: UploadPlan): Promise<UploadHandle> {
  const session = captureSession();
  // 已离线：不发请求、不建占位，直接以「离线」语义返回空结果（统一覆盖所有上传入口）
  if (isOffline()) {
    showGlobalMessage().error(i18n.t("error.upload.offline"));
    return emptyHandle();
  }

  const sink = plan.sink;
  const source = plan.source ?? (sink.kind === "derived-node" ? "derived" : "upload");
  const store = useCanvasStore.getState();

  // ── replace sink 前置校验：目标节点必须存在 ──
  let replaceTarget: AnyNode | undefined;
  if (sink.kind === "replace-node") {
    replaceTarget = store.getNodes().find((n) => n.id === sink.nodeId);
    if (!replaceTarget) return emptyHandle();
  }

  // ── 1) 类型校验 + 本地预览 + 尺寸探测 ──
  const prepared: Prepared[] = [];
  let ignored = 0;

  for (let i = 0; i < plan.items.length; i++) {
    const item = plan.items[i];
    const kind = item.nodeType ?? detectMediaKind(item.blob, item.filename);
    if (!kind) {
      ignored++;
      continue;
    }
    if (replaceTarget && kind !== nodeKindOf(replaceTarget)) {
      // 类型与当前节点不匹配（如往音频节点里塞图片）：整批拒绝并提示。
      // 早退前必须释放本批已创建的 blob 预览，否则这些 URL 无人接管而泄漏。
      releasePreviews(prepared);
      showGlobalMessage().error(i18n.t("file.unsupportedType"));
      return emptyHandle();
    }

    const needsPreview = kind !== "audio";
    const previewUrl = needsPreview ? (item.previewUrl ?? URL.createObjectURL(item.blob)) : undefined;

    let nw = item.naturalWidth ?? 0;
    let nh = item.naturalHeight ?? 0;
    if (needsPreview && previewUrl && !(nw > 0 && nh > 0)) {
      const dims = await loadMediaDimensions(previewUrl, kind === "video");
      if (session.signal.aborted) {
        releasePreviews(prepared);
        URL.revokeObjectURL(previewUrl);
        return emptyHandle();
      }
      nw = dims.w;
      nh = dims.h;
    }
    if (kind !== "audio") {
      nw = nw || (kind === "video" ? VIDEO_FALLBACK_WIDTH : DEFAULT_NODE_WIDTH);
      nh = nh || (kind === "video" ? VIDEO_FALLBACK_HEIGHT : DEFAULT_NODE_CONTENT_HEIGHT);
    }

    prepared.push({
      itemIndex: i,
      item,
      kind,
      file: toUploadFile(item.blob, item.filename),
      label: item.label ?? stripMediaExtension(item.filename),
      nw,
      nh,
      version: nextVersion(),
      previewUrl,
      replaceId: replaceTarget?.id,
    });
  }

  if (prepared.length === 0) {
    if (ignored > 0) showGlobalMessage().error(i18n.t("file.unsupportedType"));
    return emptyHandle();
  }
  if (ignored > 0) {
    // 混合拖放：支持的文件照常上传，被忽略的只提示一次（不列具体文件名）
    showGlobalMessage().error(i18n.t("file.ignoredSome"));
  }

  // ── 2) 建占位节点 / 记录替换快照 ──
  const newNodes: AnyNode[] = [];
  const newEdges: AnyEdge[] = [];
  let cursor: AnchorCursor | null = null;

  if (sink.kind === "create-node" && sink.anchor) {
    const anchor = sink.anchor;
    const a = store.getNodes().find((n) => n.id === anchor.nodeId);
    if (a) {
      // 锚点定位统一在绝对坐标空间（成员 position 是组内相对坐标）
      const abs = nodeAbsolutePosition(a, buildNodeIndex(store.getNodes()));
      cursor = {
        side: anchor.side,
        gap: anchor.gap,
        x: anchor.side === "left"
          ? abs.x - anchor.gap
          : abs.x + ((a.style?.width as number) || DEFAULT_NODE_WIDTH) + anchor.gap,
        y: abs.y,
        h: (a.style?.height as number) || DEFAULT_NODE_CONTENT_HEIGHT,
      };
    }
  }

  const sourceNode = sink.kind === "derived-node" ? store.getNodes().find((n) => n.id === sink.sourceId) : undefined;
  const storeNodes = store.getNodes();

  // 上传管道是程序化写回：占位节点 / 进度 / 结果都不算用户操作，不进动作历史
  runSuppressed(() => {
    for (const p of prepared) {
      const upload: UploadState = { uploading: true, version: p.version, previewUrl: p.previewUrl };

      if (sink.kind === "replace-node") {
        const target = store.getNodes().find((n) => n.id === sink.nodeId);
        if (!target) {
          p.replaceId = undefined;
          continue;
        }
        // 更换内容是离散用户操作，必须有自己的撤销步：在上传前开启预留历史事务
        // （基线为替换前内容）。上传瞬态只写运行态（预览 URL / 预览尺寸），不写
        // 规范文档与历史；成功回填显式携带该事务 origin 定稿，失败 / 放弃取消占位。
        const historyToken = beginHistoryTransaction({ reserve: true });
        p.preUploadHistoryToken = historyToken;
        p.incomingEdgeIds = useCanvasStore
          .getState()
          .edges.filter((edge) => edge.target === sink.nodeId)
          .map((edge) => edge.id);
        useCanvasRuntimeStore.getState().setUpload(sink.nodeId, {
          ...upload,
          previewSize: p.kind === "audio" ? AUDIO_NODE_SIZE : computeNodeSize(p.nw, p.nh),
        });
        continue;
      }

      const node = createPlaceholderNode(p.kind, resolvePosition(p, sink, cursor, sourceNode, newNodes, storeNodes));

      if (sink.kind === "derived-node") {
        p.label = p.item.label ?? resolveDerivedLabel(sourceNode, p.item.labelSuffix ?? "");
      }

      if (p.kind === "audio") {
        Object.assign(node.data, { label: p.label, source, ...(p.item.extraData ?? {}) });
        node.style = AUDIO_NODE_SIZE;
      } else {
        Object.assign(node.data, {
          label: p.label,
          source,
          naturalWidth: p.nw,
          naturalHeight: p.nh,
          ...(p.item.extraData ?? {}),
        });
        node.style = computeNodeSize(p.nw, p.nh);
      }

      p.node = node;
      newNodes.push(node);
      useCanvasRuntimeStore.getState().setUpload(node.id, upload);

      if (sink.kind === "derived-node") {
        if (sink.connect !== false && sourceNode) newEdges.push(createEdge(sink.sourceId, node.id));
      } else if (sink.kind === "create-node" && sink.connectTo) {
        newEdges.push(
          sink.connectDir === "in"
            ? createEdge(sink.connectTo, node.id)
            : createEdge(node.id, sink.connectTo),
        );
      }
    }

    // 占位节点与连线是同一原子操作（用户拖放创建）：统一事务生成一条撤销条目；
    // 上传结果通过历史快照变换同步进该条目（及期间用户编辑条目）。
    if (newNodes.length > 0 || newEdges.length > 0) {
      const placeholderToken = beginHistoryTransaction();
      const placeholderOrigin = { kind: "transaction" as const, token: placeholderToken };
      if (newNodes.length > 0) store.addNodes(newNodes, { history: placeholderOrigin });
      if (newEdges.length > 0) {
        store.setEdges([...useCanvasStore.getState().edges, ...newEdges], { history: placeholderOrigin });
      }
      commitHistoryTransaction(placeholderToken);
      for (const p of prepared) {
        if (p.node) {
          p.placeholderHistoryToken = placeholderToken;
          // 在途上传也登记上下文：撤销 / 重做恢复占位节点时重新挂载上传中态，
          // 避免空节点被误判为可重传占位并被另一上传接管
          retryStore.set(p.node.id, {
            ...retryContextOf(p, source),
            inFlight: { version: p.version, previewUrl: p.previewUrl },
          });
        }
      }
    }
  });

  // ── 3) 并发上传（失败自动重试，业务错误不重试）──
  return { nodeIds: newNodes.map((n) => n.id), settled: runUploads(plan, prepared, source) };
}

/** 决定占位节点落位：显式位置 > 派生宫格找空位（源节点右侧）> 锚点旁 > 原点。
 *  derived 批量未显式指定位置时逐个找空位（含同批已落位节点），互不重叠 */
function resolvePosition(
  p: Prepared,
  sink: UploadPlan["sink"],
  cursor: AnchorCursor | null,
  sourceNode: AnyNode | undefined,
  batchNodes: AnyNode[],
  storeNodes: AnyNode[],
): { x: number; y: number } {
  if (p.item.position) return p.item.position;
  if (sink.kind === "derived-node") {
    // 派生落位在绝对坐标空间进行：源节点与避让集先换算为绝对坐标视图
    // （lib 层几何函数不感知分组模型）
    return resolveDerivedPosition(
      sourceNode ? absoluteNodeOf(sourceNode, storeNodes) : undefined,
      undefined,
      {
        nodes: toAbsoluteNodes([...storeNodes, ...batchNodes]),
        size: p.kind === "audio"
          ? AUDIO_NODE_SIZE
          : computeNodeSize(p.nw, p.nh),
      },
    );
  }
  if (cursor) {
    const { width, height } = p.kind === "audio"
      ? AUDIO_NODE_SIZE
      : computeNodeSize(p.nw, p.nh);
    return anchorPosition(cursor, width, height);
  }
  return { x: 0, y: 0 };
}

interface FailedUploadRuntime {
  version: number;
  error: UploadErrorInfo;
  previewUrl?: string;
}

/** 失败节点的可重试上下文：保留原始待上传数据，供节点上的「重试」复用 */
interface RetryContext {
  item: UploadItem;
  kind: MediaKind;
  nw: number;
  nh: number;
  /** 源文件大小（字节），落库时回填节点 data.fileSize */
  size: number;
  source: "upload" | "derived";
  previewUrl?: string;
  /** 占位创建历史条目 token：条目存在期间撤销/重做保留重试上下文 */
  historyToken?: object;
  /** 最近一次失败运行态：重做恢复节点时重新挂载失败遮罩 / 重试入口 */
  failed?: FailedUploadRuntime;
  /** 当前在途重试：撤销 / 重做恢复节点时重新挂载上传态，避免回显旧失败遮罩并允许重复点击 */
  inFlight?: { version: number; previewUrl?: string };
}

/**
 * nodeId → 失败待重试上下文。
 * 生命周期绑定占位创建历史条目：撤销只摘运行态不释放；重做 / 撤销删除时按 failed
 * 重新挂载；条目被淘汰或清空后若节点仍在画布则转为节点生命周期，节点消失再释放。
 */
const retryStore = new Map<string, RetryContext>();

function historyTokens(): Set<object> {
  const state = useHistoryStore.getState();
  const tokens = new Set<object>();
  for (const entry of state.undoStack) tokens.add(entry.token);
  for (const entry of state.redoStack) tokens.add(entry.token);
  return tokens;
}

function historyEntryRetainsNode(token: object, nodeId: string): boolean {
  const state = useHistoryStore.getState();
  const entry =
    state.undoStack.find((item) => item.token === token) ??
    state.redoStack.find((item) => item.token === token);
  return Boolean(entry?.patch.nodes?.changes.some((change) => change.id === nodeId));
}

function pruneRetryContextsByHistory(): void {
  if (retryStore.size === 0) return;
  const nodeById = new Map(useCanvasStore.getState().nodes.map((node) => [node.id, node] as const));
  for (const [nodeId, ctx] of [...retryStore]) {
    const node = nodeById.get(nodeId);
    const placeholder = isRestorablePlaceholderNode(node, ctx.source);
    if (node && !placeholder) {
      // 节点已换成其他内容（成功上传 / 替换）：旧重试上下文失效；同步清掉该上下文的
      // 失败上传运行态，避免新内容上残留失败遮罩 / 重试入口
      const ctxVersion = ctx.inFlight?.version ?? ctx.failed?.version;
      const runtimeUpload = useCanvasRuntimeStore.getState().uploadsByNodeId.get(nodeId);
      if (ctxVersion !== undefined && runtimeUpload?.version === ctxVersion) {
        useCanvasRuntimeStore.getState().setUpload(nodeId, null);
        useUploadProgressStore.getState().clear(nodeId, ctxVersion);
      }
      releaseRetryContext(nodeId);
      continue;
    }
    // 条目存在还不够：节点可能已被从该条目快照移除（如多占位条目中单个占位失败），
    // 此时历史已无法恢复节点，必须释放上下文，避免 File / 预览 URL 泄漏
    const retainsNode = ctx.historyToken ? historyEntryRetainsNode(ctx.historyToken, nodeId) : false;
    if (ctx.historyToken && !retainsNode) {
      if (placeholder) ctx.historyToken = undefined;
      else releaseRetryContext(nodeId);
    } else if (!ctx.historyToken && !placeholder) {
      releaseRetryContext(nodeId);
    }
  }
}

useHistoryStore.subscribe(pruneRetryContextsByHistory);

onSessionChange(() => {
  for (const nodeId of retryStore.keys()) releaseRetryContext(nodeId);
  useUploadProgressStore.getState().clearAll();
  useCanvasRuntimeStore.getState().clearUploads();
});

// 节点被删除 / 撤销后运行态上传条目消失：历史条目仍存活时保留上下文（可撤销/重做恢复）；
// 条目已淘汰或已脱离历史时释放 File 与预览 URL。
useCanvasRuntimeStore.subscribe((state, previous) => {
  if (state.uploadsByNodeId === previous.uploadsByNodeId || retryStore.size === 0) return;
  for (const nodeId of [...retryStore.keys()]) {
    if (state.uploadsByNodeId.has(nodeId)) continue;
    const ctx = retryStore.get(nodeId);
    if (!ctx) continue;
    const node = useCanvasStore.getState().nodes.find((item) => item.id === nodeId);
    if (node && !isRestorablePlaceholderNode(node, ctx.source)) {
      releaseRetryContext(nodeId);
      continue;
    }
    if (!ctx.historyToken || !historyEntryRetainsNode(ctx.historyToken, nodeId)) {
      releaseRetryContext(nodeId);
    }
  }
});

/** 历史恢复节点后重新挂载失败上传运行态（撤销 / 重做 / 撤销删除失败的占位节点） */
export function restoreUploadRuntimeAfterHistory(): void {
  if (retryStore.size === 0) return;
  const nodeById = new Map(useCanvasStore.getState().nodes.map((node) => [node.id, node] as const));
  const runtime = useCanvasRuntimeStore.getState();
  for (const [nodeId, ctx] of retryStore) {
    if (!ctx.failed && !ctx.inFlight) continue;
    if (!isRestorablePlaceholderNode(nodeById.get(nodeId), ctx.source)) continue;
    const existing = runtime.uploadsByNodeId.get(nodeId);
    if (existing?.uploading) continue;
    if (ctx.inFlight) {
      runtime.setUpload(nodeId, {
        uploading: true,
        version: ctx.inFlight.version,
        previewUrl: ctx.inFlight.previewUrl,
      });
      continue;
    }
    if (!ctx.failed) continue;
    if (
      existing &&
      existing.version === ctx.failed.version &&
      existing.error === ctx.failed.error
    ) {
      continue;
    }
    runtime.setUpload(nodeId, {
      uploading: false,
      version: ctx.failed.version,
      previewUrl: ctx.failed.previewUrl,
      error: ctx.failed.error,
    });
  }
}

/** 仅当重试上下文仍属于该上传版本时释放，避免旧上传迟到结果误删接管同一占位的新上传上下文 */
function releaseRetryContextIfVersion(nodeId: string, version: number): void {
  const ctx = retryStore.get(nodeId);
  if (!ctx) return;
  const activeVersion = ctx.inFlight?.version ?? ctx.failed?.version;
  if (activeVersion === version) releaseRetryContext(nodeId);
}

function retryContextOf(p: Prepared, source: "upload" | "derived"): RetryContext {
  return {
    item: p.item,
    kind: p.kind,
    nw: p.nw,
    nh: p.nh,
    size: p.file.size,
    source,
    previewUrl: p.previewUrl,
    historyToken: p.placeholderHistoryToken,
  };
}

/** 把节点标记为上传失败：保留本地预览，UI 依此渲染失败遮罩与重试入口 */
function markUploadFailed(nodeId: string, version: number, error: UploadErrorInfo, previewUrl?: string) {
  useUploadProgressStore.getState().clear(nodeId, version);
  useCanvasRuntimeStore.getState().setUpload(nodeId, { uploading: false, version, previewUrl, error });
}

/** 上传结果的规范数据 / 尺寸补丁（apply 与撤销后重建重做条目共用同一口径） */
function uploadResultPatch(
  result: UploadResult,
  ctx: Pick<RetryContext, "kind" | "size" | "nw" | "nh" | "source">,
): { data: Record<string, unknown>; style: { width: number; height: number } | undefined } {
  const data: Record<string, unknown> = {
    src: result.key,
    fileSize: ctx.size,
    source: ctx.source,
  };
  // 尺寸以服务端 file_objects 探测值为权威（EXIF 旋转已归一）；
  // 占位期间的客户端探测值只为撑住上传前的 UI，服务端缺失时兜底
  let style: { width: number; height: number } | undefined;
  if (ctx.kind !== "audio") {
    const nw = result.width ?? ctx.nw;
    const nh = result.height ?? ctx.nh;
    data.naturalWidth = nw;
    data.naturalHeight = nh;
    style = computeNodeSize(nw, nh);
  }
  return { data, style };
}

/** 上传成功落库：写入存储 key（URL 由渲染期派生）并清除上传态，同时释放本地预览 */
function applyUploadResult(
  nodeId: string,
  result: UploadResult,
  ctx: RetryContext,
  saveIntent: NodeSaveIntent = "debounced",
) {
  const { data, style } = uploadResultPatch(result, ctx);
  runSuppressed(() => useCanvasStore.getState().updateNodeData(nodeId, data, style, {
    history: { kind: "skip" },
    saveIntent,
  }));
  useCanvasRuntimeStore.getState().setUpload(nodeId, null);
  useUploadProgressStore.getState().clear(nodeId);
  if (ctx.previewUrl) URL.revokeObjectURL(ctx.previewUrl);
  releaseRetryContext(nodeId);
}

/** 当前节点仍是可接管结果的占位节点（无 src 且来源匹配） */
function isRestorablePlaceholderNode(
  node: AnyNode | undefined,
  source: "upload" | "derived",
): node is AnyNode {
  if (!node) return false;
  const data = node.data as { src?: string; source?: string } | undefined;
  return !data?.src && data?.source === source;
}

async function runUploads(
  plan: UploadPlan,
  prepared: Prepared[],
  source: "upload" | "derived",
): Promise<UploadSummary> {
  const session = captureSession();
  const sink = plan.sink;
  const summaryResults: Array<UploadResult | null | undefined> = new Array(plan.items.length);
  const summaryErrors: Array<UploadErrorInfo | undefined> = new Array(plan.items.length);
  let succeeded = 0;
  let failed = 0;
  let reason: string | undefined;
  /** 失败后仍留在画布上、可重试的节点数 */
  let retained = 0;

  // 单个任务结束即落库 / 标记失败：完成一个处理一个。
  // 若等整批跑完再统一写入，慢的那个会拖住所有节点，表现为「进度条走完却迟迟不出图」。
  const releaseReplaceHistoryToken = (p: Prepared) => {
    const token = p.preUploadHistoryToken;
    if (!token) return;
    p.preUploadHistoryToken = undefined;
    cancelHistoryTransaction(token, { force: true });
  };
  const settleOne = (p: Prepared, r: PromiseSettledResult<UploadResult>) => {
    if (session.signal.aborted) return;
    // 预览 URL 释放时机：成功 / 回滚 / 节点已消失时立即释放；失败且占位节点保留时
    // 交给节点持有（失败遮罩与重试都要用它），由重试成功或「移除」时释放
    const releasePreview = () => { if (p.previewUrl) URL.revokeObjectURL(p.previewUrl); };

    const targetId = p.node?.id ?? p.replaceId;
    if (!targetId) {
      // 替换目标在准备阶段已消失：没有落库目标，只记录结果；预留历史事务必须同步收尾
      releaseReplaceHistoryToken(p);
      releasePreview();
      if (r.status === "fulfilled") {
        succeeded++;
        summaryResults[p.itemIndex] = r.value;
      } else {
        failed++;
        summaryResults[p.itemIndex] = null;
        const info = classifyUploadError(r.reason);
        summaryErrors[p.itemIndex] = info;
        reason = reason ?? info.message;
      }
      return;
    }

    const node = findNode(targetId);
    if (!isCurrentUpload(node, p.version)) {
      if (p.node) {
        // 新建占位节点：可能已被撤销 / 删除（节点不在文档），或撤销后又重做恢复
        // 成无 src 的占位节点（运行态上传表已在撤销时清空）。结果仍需落盘到
        // 重做条目或接管恢复的占位节点，不能留下无 src 的空节点。
        const restorable =
          isRestorablePlaceholderNode(node, source) && !getNodeUpload(p.node.id);
        const ctx = retryContextOf(p, source);
        if (r.status === "fulfilled") {
          if (restorable) {
            applyUploadResult(p.node.id, r.value, ctx);
          } else if (!node) {
            // 节点已被撤销 / 删除：结果写入所有历史节点快照，重做 / 撤销链仍能恢复最终内容
            syncUploadResultToHistory(p.node.id, r.value, ctx);
            releaseRetryContextIfVersion(p.node.id, p.version);
            releasePreview();
          } else {
            // 节点已换成其他内容：迟到结果只计数，不覆盖用户内容与历史
            releaseRetryContextIfVersion(p.node.id, p.version);
            releasePreview();
          }
          succeeded++;
          summaryResults[p.itemIndex] = r.value;
        } else {
          if (restorable) {
            const error = classifyUploadError(r.reason);
            retryStore.set(p.node.id, {
              ...ctx,
              failed: { version: p.version, error, previewUrl: p.previewUrl },
            });
            markUploadFailed(p.node.id, p.version, error, p.previewUrl);
            retained++;
          } else {
            if (!node) {
              useHistoryStore.getState().removeNodeSnapshots(new Set([p.node.id]));
            }
            releaseRetryContextIfVersion(p.node.id, p.version);
            releasePreview();
          }
          failed++;
          summaryResults[p.itemIndex] = null;
          const info = classifyUploadError(r.reason);
          summaryErrors[p.itemIndex] = info;
          reason = reason ?? info.message;
        }
        return;
      }
      // 替换目标已被撤销 / 删除 / 换绑，放弃写入（结果仍计入成功，文件已上云）；
      // 上传瞬态只在运行态，文档无需回滚，只需释放预留事务与预览
      releaseReplaceHistoryToken(p);
      releasePreview();
      if (r.status === "fulfilled") {
        succeeded++;
        summaryResults[p.itemIndex] = r.value;
      } else {
        failed++;
        summaryResults[p.itemIndex] = null;
        const info = classifyUploadError(r.reason);
        summaryErrors[p.itemIndex] = info;
        reason = reason ?? info.message;
      }
      return;
    }

    if (r.status === "fulfilled") {
      succeeded++;
      summaryResults[p.itemIndex] = r.value;
      // 服务端上传体检发现视频截断 / 损坏：上传不阻断（文件可用部分照常入库），
      // 但必须立刻告诉用户「标称时长 vs 实际可解码时长」
      const mediaWarning = r.value?.media_warning;
      if (mediaWarning) {
        showGlobalMessage().warning(
          i18n.t("file.mediaTruncated", {
            declared: formatTime(mediaWarning.declared),
            actual: formatTime(mediaWarning.decodable),
          }),
        );
      }
      if (p.node) {
        const ctx = retryContextOf(p, source);
        applyUploadResult(p.node.id, r.value, ctx);
      } else {
        // 原地替换：走 updateNodeVisual + saveIntent immediate，保持「上传完成立即落盘」语义
        const clear: Record<string, undefined> = {};
        if (sink.kind === "replace-node") {
          for (const f of sink.clearFields ?? []) clear[f] = undefined;
        }
        const data: Record<string, unknown> = {
          ...(node.data as Record<string, unknown>),
          src: r.value.key,
          fileSize: p.file.size,
          source,
          ...clear,
        };
        // 尺寸以服务端探测值为权威（与 applyUploadResult 同一规则）
        const nw = r.value.width ?? p.nw;
        const nh = r.value.height ?? p.nh;
        if (p.kind !== "audio") {
          data.naturalWidth = nw;
          data.naturalHeight = nh;
        }
        // runSuppressed 抑制的是 Agent 动作感知，不抑制撤销历史——回填显式归入
        // replace 分支上传开始时预留的历史事务（「上传中」瞬态永不入栈）。
        // 撤销目标（替换前内容）是 replace 分支在上传开始时预留的历史事务基线
        const replaceToken = p.preUploadHistoryToken;
        const replaceOrigin = replaceToken
          ? { kind: "transaction" as const, token: replaceToken }
          : { kind: "skip" as const };
        runSuppressed(() => {
          const canvasStore = useCanvasStore.getState();
          canvasStore.updateNodeVisual(targetId, {
            data,
            style: p.kind === "audio"
              ? AUDIO_NODE_SIZE
              : computeNodeSize(nw, nh),
            history: replaceOrigin,
            saveIntent: "immediate",
          });
          // upload 素材图片 / 视频不具备输入能力：source 切为 upload 时同事务移除
          // 全部入边（含上传期间被用户删除的基线入边），保证实时文档、历史与规范保存一致
          if (source === "upload" && (p.kind === "image" || p.kind === "video")) {
            const currentIncoming = useCanvasStore
              .getState()
              .edges.filter((edge) => edge.target === targetId)
              .map((edge) => edge.id);
            const allIncoming = [
              ...new Set([...(p.incomingEdgeIds ?? []), ...currentIncoming]),
            ];
            if (currentIncoming.length > 0) {
              useCanvasStore.getState().removeEdges(currentIncoming, { history: replaceOrigin });
            }
            if (replaceToken) markTransactionEdgesDeleted(replaceToken, allIncoming);
          }
        });
        if (replaceToken) {
          commitHistoryTransaction(replaceToken);
          p.preUploadHistoryToken = undefined;
        }
        useCanvasRuntimeStore.getState().setUpload(targetId, null);
        releaseRetryContext(targetId);
        releasePreview();
      }
      return;
    }

    failed++;
    summaryResults[p.itemIndex] = null;
    const info = classifyUploadError(r.reason);
    summaryErrors[p.itemIndex] = info;
    reason = reason ?? info.message;
    if (p.node) {
      // 保留占位节点并转入失败态：裁剪 / 标注等加工产物不随失败销毁，可在节点上重试
      retryStore.set(p.node.id, {
        ...retryContextOf(p, source),
        failed: { version: p.version, error: info, previewUrl: p.previewUrl },
      });
      markUploadFailed(p.node.id, p.version, info, p.previewUrl);
      retained++;
    } else if (p.replaceId) {
      // 替换失败：文档未写入任何瞬态，只需清运行态上传与预留占位
      useCanvasRuntimeStore.getState().setUpload(targetId, null);
      releaseReplaceHistoryToken(p);
      releasePreview();
    } else {
      releasePreview();
    }
  };

  // 批次进度归因：每批传输前登记节点进度态，逐项结算时先落账再清理
  const reporters = new Map<
    number,
    { targetId?: string; version: number; reporter: ProgressReporter | null }
  >();
  const settledItems = new Set<number>();
  const cancelReporter = (entry: {
    targetId?: string;
    version: number;
    reporter: ProgressReporter | null;
  }) => {
    entry.reporter?.cancel();
    if (entry.targetId) useUploadProgressStore.getState().clear(entry.targetId, entry.version);
  };
  let status: Awaited<ReturnType<typeof runUploadBatches>>;
  try {
    status = await runUploadBatches(prepared, {
      fileOf: (p) => p.file,
      source,
      batchStarted: (batch) => {
        for (const p of batch) {
          const targetId = p.node?.id ?? p.replaceId;
          const reporter = targetId ? createProgressReporter(targetId, p.version) : null;
          if (targetId) useUploadProgressStore.getState().begin(targetId, p.version);
          reporters.set(p.itemIndex, { targetId, version: p.version, reporter });
        }
      },
      progress: (p, progress) => {
        const entry = reporters.get(p.itemIndex);
        if (!entry?.targetId) return;
        if (!isCurrentUpload(findNode(entry.targetId), p.version)) return;
        entry.reporter?.report(progress);
      },
      settle: (p, result) => {
        const entry = reporters.get(p.itemIndex);
        entry?.reporter?.flush();
        settledItems.add(p.itemIndex);
        settleOne(p, result);
        entry?.reporter?.cancel();
        if (entry?.targetId) useUploadProgressStore.getState().clear(entry.targetId, p.version);
        reporters.delete(p.itemIndex);
      },
    });
  } catch (error) {
    // 意外异常：只清理尚未结算的项；已结算的成功 / 失败占位（含重试上下文与预览）
    // 必须保留，不能随整批异常被误删或释放
    const unsettled = new Set(
      prepared.filter((p) => !settledItems.has(p.itemIndex)).map((p) => p.itemIndex),
    );
    for (const entry of reporters.values()) cancelReporter(entry);
    const unsettledItems = prepared.filter((p) => unsettled.has(p.itemIndex));
    const placeholderIds: string[] = [];
    for (const p of unsettledItems) {
      if (p.node) {
        placeholderIds.push(p.node.id);
        useCanvasRuntimeStore.getState().setUpload(p.node.id, null);
        releaseRetryContext(p.node.id);
      }
      if (p.replaceId) useCanvasRuntimeStore.getState().setUpload(p.replaceId, null);
      releaseReplaceHistoryToken(p);
    }
    if (placeholderIds.length > 0) {
      useCanvasStore.getState().removeNodes(placeholderIds, { history: { kind: "skip" } });
      useHistoryStore.getState().removeNodeSnapshots(new Set(placeholderIds));
    }
    releasePreviews(unsettledItems);
    throw error;
  }
  // 兜底：非中止路径中任何未在结算分支定稿 / 取消的替换事务都必须释放，避免 pending 占位泄漏
  if (status !== "aborted") {
    for (const p of prepared) releaseReplaceHistoryToken(p);
  }

  if (status === "aborted") {
    // 会话中止：未完成的上传占位节点与原地替换的临时内容不得留在文档中
    // （运行态上传表已随会话清空，空占位节点会被当成普通节点保存 / 展示）；
    // 已结算成功的节点已有 src，不属于占位，不得随中止清理误删
    for (const entry of reporters.values()) cancelReporter(entry);
    const placeholderIds = prepared.flatMap((p) => {
      const id = p.node?.id;
      return id && isRestorablePlaceholderNode(findNode(id), source) ? [id] : [];
    });
    if (placeholderIds.length > 0) {
      useCanvasStore.getState().removeNodes(placeholderIds, { history: { kind: "skip" } });
      useHistoryStore.getState().removeNodeSnapshots(new Set(placeholderIds));
      for (const id of placeholderIds) {
        useCanvasRuntimeStore.getState().setUpload(id, null);
        releaseRetryContext(id);
      }
    }
    for (const p of prepared) {
      if (p.replaceId) useCanvasRuntimeStore.getState().setUpload(p.replaceId, null);
      releaseReplaceHistoryToken(p);
    }
    releasePreviews(prepared);
    return {
      succeeded: 0,
      failed: prepared.length,
      results: plan.items.map(() => null),
      errors: plan.items.map(() => undefined),
    };
  }
  markDirtyImmediate();

  // 画布上已有失败节点（自带失败遮罩与重试入口）时不再弹全局汇总，避免重复打扰；
  // 仅当画布上没有留下任何失败痕迹（节点替换回滚等）才统一提示一次
  if (!plan.silent && failed > 0 && retained === 0) {
    const t = i18n.t;
    // 单文件失败直接展示原因（"全部文件上传失败"对一次只传一个的场景不适用）
    const summary = prepared.length === 1
      ? reason ?? t("file.uploadFailed")
      : succeeded === 0
        ? reason ?? t("file.uploadFailedAll")
        : `${failed}/${prepared.length}${reason ? ` - ${reason}` : ""}`;
    showGlobalMessage().error(`${t("file.uploadFailed")} - ${summary}`);
  }

  return { succeeded, failed, reason, results: summaryResults, errors: summaryErrors };
}

/**
 * 重试失败节点的上传。
 * 复用失败时保留的原始数据与本地预览，用户无需重新裁剪 / 重新拖入。
 *
 * @returns 是否重试成功
 */
export async function retryNodeUpload(nodeId: string): Promise<boolean> {
  const session = captureSession();
  const ctx = retryStore.get(nodeId);
  if (!ctx || ctx.inFlight) return false;
  if (!findNode(nodeId)) {
    // 节点暂时不在画布（撤销 / 删除）但占位条目仍可恢复：保留上下文等待撤销/重做
    if (!ctx.historyToken || !historyTokens().has(ctx.historyToken)) {
      releaseRetryContext(nodeId);
    }
    return false;
  }

  const version = nextVersion();
  retryStore.set(nodeId, { ...ctx, inFlight: { version, previewUrl: ctx.previewUrl } });
  useUploadProgressStore.getState().begin(nodeId, version);
  useCanvasRuntimeStore.getState().setUpload(nodeId, {
    uploading: true,
    version,
    previewUrl: ctx.previewUrl,
  });
  const clearInFlight = () => {
    const current = retryStore.get(nodeId);
    if (current?.inFlight?.version === version) {
      retryStore.set(nodeId, { ...current, inFlight: undefined });
    }
  };

  const reporter = createProgressReporter(nodeId, version);
  try {
    const result = await uploadWithRetry(
      toUploadFile(ctx.item.blob, ctx.item.filename),
      (progress) => {
        if (session.signal.aborted) return;
        if (!isCurrentUpload(findNode(nodeId), version)) return;
        reporter.report(progress);
      },
      UPLOAD_MAX_RETRIES,
      ctx.source,
    );
    reporter.flush();
    if (session.signal.aborted) {
      clearInFlight();
      return false;
    }
    const node = findNode(nodeId);
    if (
      isCurrentUpload(node, version) ||
      (isRestorablePlaceholderNode(node, ctx.source) && !getNodeUpload(nodeId))
    ) {
      applyUploadResult(nodeId, result, ctx, "immediate");
    } else if (!node) {
      // 节点已被撤销 / 删除：把最终结果写入历史快照，重做 / 撤销链恢复已上传内容
      syncUploadResultToHistory(nodeId, result, ctx);
      if (ctx.previewUrl) URL.revokeObjectURL(ctx.previewUrl);
    } else if (ctx.previewUrl) {
      // 节点已换成其他内容：结果只计数，预览无人接管，直接释放
      URL.revokeObjectURL(ctx.previewUrl);
    }
    releaseRetryContextIfVersion(nodeId, version);
    return true;
  } catch (err) {
    if (session.signal.aborted) {
      clearInFlight();
      return false;
    }
    const node = findNode(nodeId);
    if (
      isCurrentUpload(node, version) ||
      (isRestorablePlaceholderNode(node, ctx.source) && !getNodeUpload(nodeId))
    ) {
      // 重试仍失败：回到失败态，继续保留预览供下次重试
      const error = classifyUploadError(err);
      retryStore.set(nodeId, {
        ...ctx,
        failed: { version, error, previewUrl: ctx.previewUrl },
        inFlight: undefined,
      });
      markUploadFailed(nodeId, version, error, ctx.previewUrl);
    } else if (!node && ctx.historyToken && historyTokens().has(ctx.historyToken)) {
      // 节点在重试期间被撤销 / 删除，但占位条目仍可恢复：更新失败态，等待撤销/重做重挂
      const error = classifyUploadError(err);
      retryStore.set(nodeId, {
        ...ctx,
        failed: { version, error, previewUrl: ctx.previewUrl },
        inFlight: undefined,
      });
    } else {
      if (!node) useHistoryStore.getState().removeNodeSnapshots(new Set([nodeId]));
      releaseRetryContext(nodeId);
    }
    return false;
  } finally {
    reporter.cancel();
    useUploadProgressStore.getState().clear(nodeId, version);
  }
}

/** 移除失败的上传节点：释放本地预览并删除节点（级联删除其关联边） */
export function discardNodeUpload(nodeId: string): void {
  const ctx = retryStore.get(nodeId);
  const nodePreview = getNodeUpload(nodeId)?.previewUrl;
  if (ctx?.previewUrl) URL.revokeObjectURL(ctx.previewUrl);
  if (nodePreview && nodePreview !== ctx?.previewUrl) URL.revokeObjectURL(nodePreview);
  retryStore.delete(nodeId);
  if (findNode(nodeId)) {
    // skip 历史分支会在删除节点时同步清理其全部历史快照，无需重复调用
    runSuppressed(() => useCanvasStore.getState().removeNodes([nodeId], { history: { kind: "skip" } }));
  }
}

/** 清理重试上下文并释放其持有的预览 URL */
function releaseRetryContext(nodeId: string): void {
  const ctx = retryStore.get(nodeId);
  if (ctx?.previewUrl) URL.revokeObjectURL(ctx.previewUrl);
  retryStore.delete(nodeId);
}
