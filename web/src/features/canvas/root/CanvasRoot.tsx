"use client";

import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { AssetItem } from "@/entities/asset";
import AgentLauncher from "@/features/canvas/agent/components/AgentLauncher";
import AgentPanel from "@/features/canvas/agent/components/AgentPanel";
import CanvasAgentRuntimeBridge from "@/features/canvas/agent/Runtime";
import { createAssetNode } from "@/features/canvas/assets/create-asset-node";
import CanvasExplorer from "@/features/canvas/explorer/CanvasExplorer";
import { saveManager } from "@/features/canvas/persistence/save-manager";
import CanvasMediaLoadingProvider from "@/features/canvas/shared/CanvasMediaLoadingProvider";
import {
  findFreePosition,
  getViewportCenter,
  useCanvasStore,
} from "@/features/canvas/stores/canvas-store";

import CanvasInputGateContext from "./CanvasInputGateContext";
import { CanvasPortsContext } from "./CanvasPortsContext";
import CanvasSaveRecoveryDialog from "./CanvasSaveRecoveryDialog";
import CanvasShellContext, { type CanvasShell } from "./CanvasShellContext";
import CanvasSurface from "./CanvasSurface";
import type { CanvasRootProps } from "./contracts";

/**
 * 画布根组件：持有画布壳层状态（资源管理器 / Agent 抽屉），装配媒体加载
 * Provider，并把页面注入的端口与插槽下发到各层。页面壳的浮层不在此处。
 */
const AGENT_PANEL_WIDTH_KEY = "noxrea-agent-panel-width";

function readAgentPanelWidth(): number {
  if (typeof window === "undefined") return 420;
  const raw = Number(window.localStorage.getItem(AGENT_PANEL_WIDTH_KEY));
  return Number.isFinite(raw) && raw >= 320 && raw <= 720 ? raw : 420;
}

function writeAgentPanelWidth(width: number): void {
  try {
    window.localStorage.setItem(AGENT_PANEL_WIDTH_KEY, String(width));
  } catch { /* 存储不可用仅影响记忆宽度 */ }
}

export default function CanvasRoot({
  projectId,
  ports,
  slots,
  inputBlocked = false,
}: CanvasRootProps) {
  const modalOpen = useCanvasStore((s) => s.modalOpen);
  const addNodes = useCanvasStore((s) => s.addNodes);
  const { projectMenu, accountMenu, assetBrowser, assetsDialog } = slots;

  const [explorerOpen, setExplorerOpen] = useState(false);
  const [agentOpen, setAgentOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const toggleExplorer = useCallback(() => setExplorerOpen((open) => !open), []);
  const closeExplorer = useCallback(() => setExplorerOpen(false), []);
  const openAgent = useCallback(() => setAgentOpen(true), []);
  const collapseAgent = useCallback(() => setAgentOpen(false), []);
  const openShortcuts = useCallback(() => setShortcutsOpen(true), []);
  const closeShortcuts = useCallback(() => setShortcutsOpen(false), []);

  const shell = useMemo<CanvasShell>(
    () => ({ explorerOpen, toggleExplorer, shortcutsOpen, openShortcuts, closeShortcuts }),
    [explorerOpen, toggleExplorer, shortcutsOpen, openShortcuts, closeShortcuts],
  );

  // 资产插入：视口中心为锚点，批量按 8 列错位，单次压栈。
  const insertAssets = useCallback(
    (assets: readonly AssetItem[]) => {
      if (assets.length === 0) return;
      const center = getViewportCenter();
      const nodes = assets.map((asset, i) =>
        createAssetNode(
          asset,
          { x: center.x + (i % 8) * 40, y: center.y + Math.floor(i / 8) * 40 },
          findFreePosition,
        ),
      );
      addNodes(nodes, { history: { kind: "step" } });
    },
    [addNodes],
  );

  const assetBrowserApi = useMemo(
    () => ({ onInsertAsset: (asset: AssetItem) => insertAssets([asset]) }),
    [insertAssets],
  );
  const assetsDialogApi = useMemo(
    () => ({
      onInsertAsset: (asset: AssetItem) => insertAssets([asset]),
      onInsertAssets: (assets: AssetItem[]) => insertAssets(assets),
    }),
    [insertAssets],
  );

  // assetsDialog 是唯一随开合变化的插槽：只交给 CanvasRoot 挂载，
  // 不进入 CanvasSurface 的 props，避免弹窗开合重渲染节点树。
  const surfaceSlots = useMemo(() => ({ projectMenu, accountMenu }), [projectMenu, accountMenu]);
  const assetBrowserNode = useMemo(
    () => assetBrowser(assetBrowserApi),
    [assetBrowser, assetBrowserApi],
  );

  const inputGate = inputBlocked || modalOpen;

  // owner 在 SPA 路由切换后仍残留；离开确认只属于画布路由，由挂载/卸载界定。
  useEffect(() => {
    saveManager.setUnloadPromptEligible(true);
    return () => saveManager.setUnloadPromptEligible(false);
  }, []);

  const [agentWidth, setAgentWidth] = useState(() => readAgentPanelWidth());
  const dragRef = useRef<{ startX: number; startWidth: number } | null>(null);
  const clampAgentWidth = useCallback((width: number) => {
    const max = typeof window !== "undefined" ? Math.min(720, window.innerWidth * 0.55) : 720;
    return Math.round(Math.min(Math.max(width, 320), Math.max(320, max)));
  }, []);
  const startAgentResize = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { startX: e.clientX, startWidth: agentWidth };
  }, [agentWidth]);
  const onAgentResizeMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    setAgentWidth(clampAgentWidth(drag.startWidth + (drag.startX - e.clientX)));
  }, [clampAgentWidth]);
  const endAgentResize = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    writeAgentPanelWidth(agentWidth);
  }, [agentWidth]);
  const onAgentResizeKey = useCallback((e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const delta = e.key === "ArrowLeft" ? 24 : -24;
    setAgentWidth((prev) => {
      const next = clampAgentWidth(prev + delta);
      writeAgentPanelWidth(next);
      return next;
    });
  }, [clampAgentWidth]);

  return (
    <CanvasPortsContext.Provider value={ports}>
      <CanvasInputGateContext.Provider value={inputGate}>
        <CanvasShellContext.Provider value={shell}>
          <div className="absolute inset-0 min-h-0 w-full">
            <div className="relative h-full w-full">
              <CanvasMediaLoadingProvider key={projectId}>
                <CanvasSurface slots={surfaceSlots} />
              </CanvasMediaLoadingProvider>
              <AgentLauncher hidden={agentOpen} onOpen={openAgent} />
            </div>
            <div
              className={agentOpen
                ? "absolute bottom-3 right-3 top-[82px] z-30 w-[var(--agent-width)] max-md:fixed max-md:inset-0 max-md:z-40 max-md:w-full"
                : "hidden"}
              style={{ "--agent-width": `${agentWidth}px` } as CSSProperties}
            >
                <div
                  role="separator"
                  aria-orientation="vertical"
                  aria-label="调整 Agent 面板宽度"
                  aria-valuenow={agentWidth}
                  tabIndex={0}
                  className="group absolute -left-3 top-0 hidden h-full w-3 cursor-col-resize touch-none items-center justify-center focus-visible:outline-none md:flex"
                  onPointerDown={startAgentResize}
                  onPointerMove={onAgentResizeMove}
                  onPointerUp={endAgentResize}
                  onPointerCancel={endAgentResize}
                  onKeyDown={onAgentResizeKey}
                >
                  <span className="h-10 w-1 rounded-full bg-border opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" />
                </div>
                <AgentPanel open={agentOpen} onCollapse={collapseAgent} projectId={projectId} />
            </div>
          </div>
          <CanvasExplorer
            open={explorerOpen}
            onClose={closeExplorer}
            assetBrowser={assetBrowserNode}
          />
          <CanvasAgentRuntimeBridge />
          <CanvasSaveRecoveryDialog />
          {assetsDialog(assetsDialogApi)}
        </CanvasShellContext.Provider>
      </CanvasInputGateContext.Provider>
    </CanvasPortsContext.Provider>
  );
}
