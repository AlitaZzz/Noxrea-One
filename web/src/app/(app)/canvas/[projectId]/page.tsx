/**
 * 画布页面（/canvas/[projectId]）。
 * 页面是唯一的组合根：持有画布会话、加载门、页面壳浮层（资产库、Director、
 * 删除确认）与项目操作；画布本身通过 `CanvasRoot` 的 ports / slots 契约装配，
 * 不反向依赖其它 feature。
 *
 * 以 URL 上的项目 ID 作为项目身份的唯一真相源。画布初始内容由 SSE 原子握手
 * 下发（轮换租约 + 快照读，见 use-canvas-session）：会话 ready 才放行渲染，
 * 页面不再单独发 GET 拉取项目。ID 缺失、或项目不存在 / 会话无法建立时回退到 /project。
 */
"use client";

import { useQueryClient } from "@tanstack/react-query";
import { ReactFlowProvider } from "@xyflow/react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { use, useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import AppShell from "@/components/layout/AppShell";
import CanvasLoader from "@/components/layout/CanvasLoader";
import StudioAccountMenu from "@/components/layout/StudioAccountMenu";
import { ArrowLeftOutlined, CustomizeToolbarIcon, DeleteOutlined, KeyboardOutlined, PlusOutlined } from "@/components/ui/AppIcon";
import ConfirmModal from "@/components/ui/ConfirmModal";
import DestructiveConfirmModal from "@/components/ui/DestructiveConfirmModal";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { getAssetsInitialized, initialize as initializeAssets } from "@/entities/asset";
import { activateProject, createProject, deleteProject, useActiveProjectSummary } from "@/entities/project";
import { AssetBrowserPanel, AssetsDialog } from "@/features/assets";
import { SettingsModal, UserMenuPopover } from "@/features/auth";
import {
  type CanvasPorts,
  CanvasRoot,
  type CanvasSlots,
  flushCanvasSave,
  openToolbarCustomizer,
  preloadCanvasPromptTemplates,
  useCanvasSession,
  useDirectorBridge,
  useSessionExpired,
} from "@/features/canvas";
import { useModelCatalogStore } from "@/lib/model-catalog-store";
import type { UserMenuItem } from "@/types/user-menu";

const DirectorOverlay = dynamic(
  () => import("@/features/director").then((mod) => mod.DirectorOverlay),
  { ssr: false },
);

type ProjectMenuActionKey = "back" | "new" | "delete";
type ProjectMenuItem =
  | { key: ProjectMenuActionKey; label: string; variant?: "destructive" }
  | { key: `divider-${string}`; divider: true };

const PROJECT_MENU_ICONS = {
  back: ArrowLeftOutlined,
  new: PlusOutlined,
  delete: DeleteOutlined,
} as const;

export default function CanvasPage({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  const { projectId } = use(params);
  const router = useRouter();
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  const projectName = useActiveProjectSummary()?.name ?? "";

  // 编辑权会话：SSE 原子握手成功（租约签发 + 初始内容恢复完成）即 ready。
  // 页面在 ready 前只渲染加载门——未取得编辑权与内容前不暴露画布，
  // 也不存在「先驱逐他人再慢慢加载」的窗口。
  const session = useCanvasSession(projectId);
  // 会话过期（画布编辑权被其他页面实例取得）：唯一出口是刷新页面
  const sessionExpired = useSessionExpired();

  // 持久化数据（模型目录 / 素材库 / 预设目录）的加载态：与会话并行就绪，
  // 全部就绪才放行画布——面板与 chip 挂载时数据必然齐，不存在空态竞态；
  // 失败停在 loading 显示重试（网络恢复后可继续），不带着空数据进画布
  const [settingsStatus, setSettingsStatus] = useState<"loading" | "ready" | "failed">("loading");

  // 入场动画落定记录：按 projectId 绑定，切换项目后自然失效；门页需同时满足
  // 会话与设置就绪、且动画已播完才放行，避免数据先到把门页提前掐断。
  const [entryCompleteFor, setEntryCompleteFor] = useState<string | null>(null);
  const entryAnimationComplete = entryCompleteFor === projectId;
  const handleEntryAnimationComplete = useCallback(() => setEntryCompleteFor(projectId), [projectId]);

  // 页面壳开关：全部由 page 持有，折算为 inputBlocked 后交给画布阻断输入。
  const [assetsOpen, setAssetsOpen] = useState(false);
  const [directorNodeId, setDirectorNodeId] = useState<string | null>(null);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);

  const openAssets = useCallback(() => setAssetsOpen(true), []);
  const openDirector = useCallback((nodeId: string) => setDirectorNodeId(nodeId), []);
  const closeDirector = useCallback(() => setDirectorNodeId(null), []);
  const closeDeleteConfirm = useCallback(() => setDeleteConfirmOpen(false), []);

  const ports = useMemo<CanvasPorts>(
    () => ({ onOpenAssets: openAssets, onOpenDirector: openDirector }),
    [openAssets, openDirector],
  );

  // URL 是项目身份的真相源：同步进 store 作为激活会话标记
  useEffect(() => {
    if (!projectId) {
      router.replace("/project");
      return;
    }
    activateProject(projectId);
  }, [projectId, router]);

  // 会话终态：项目不存在（404）/ 会话无法建立 → 回项目列表
  useEffect(() => {
    if (session === "missing" || session === "error") {
      router.replace("/project");
    }
  }, [router, session]);

  // 纯拉取（不碰 React state，结果由调用方决定去向）：模型目录 / 素材库 / 预设目录并行拉齐。
  // 两条 initialize 内部吞异常，以 initialized 表达成败（失败保持 false 以允许重试）；
  // 预设目录的可用性判据由 preloadCanvasPromptTemplates 统一表达。
  const loadSettings = useCallback(async (): Promise<"ready" | "failed"> => {
    const ready = await Promise.all([
      useModelCatalogStore.getState().initialize().then(() => useModelCatalogStore.getState().initialized),
      initializeAssets().then(() => getAssetsInitialized()),
      preloadCanvasPromptTemplates(queryClient),
    ]);
    return ready.every(Boolean) ? "ready" : "failed";
  }, [queryClient]);

  // 重试：事件回调内同步置 loading，结果经 .then 回写
  const retrySettings = useCallback(() => {
    setSettingsStatus("loading");
    loadSettings().then((status) => setSettingsStatus(status));
  }, [loadSettings]);

  useEffect(() => {
    let cancelled = false;
    loadSettings().then((status) => {
      if (!cancelled) setSettingsStatus(status);
    });
    return () => {
      cancelled = true;
    };
  }, [loadSettings]);

  // 鉴权初始化已由 (app)/layout.tsx 统一完成；项目内容不在页面拉取：
  // SSE 握手首帧即权威快照（use-canvas-session 内完成采纳与恢复）。

  // ── 项目菜单：仅画布操作（返回 / 新建画布 / 删除画布），条目随语言变化，动作归页面 ──
  const projectMenuItems = useMemo<ProjectMenuItem[]>(
    () => [
      { key: "back", label: t("project.back") },
      { key: "divider-back", divider: true },
      { key: "new", label: t("project.new") },
      { key: "divider-delete", divider: true },
      { key: "delete", label: t("project.delete"), variant: "destructive" },
    ],
    [t],
  );

  const handleProjectMenuSelect = useCallback((key: ProjectMenuActionKey) => {
    if (key === "back") {
      void (async () => {
        await flushCanvasSave();
        router.push("/project");
      })();
    } else if (key === "new") {
      void (async () => {
        await flushCanvasSave();
        const created = await createProject();
        // 失败提示由 entity 统一负责；返回 null 时不导航
        if (!created) return;
        // 画布身份以 URL 为准：router.replace 触发页面层重新握手与恢复
        router.replace(`/canvas/${created.id}`);
      })();
    } else if (key === "delete") {
      setDeleteConfirmOpen(true);
    }
  }, [router]);

  const handleDeleteProject = useCallback(async () => {
    await flushCanvasSave();
    const deleted = await deleteProject(projectId);
    if (deleted) router.push("/project");
    return deleted;
  }, [projectId, router]);

  // ── slots：画布只提供分发点，内容与状态全部由页面决定 ──
  // assetsDialog 是唯一随开合变化的插槽：渲染函数捕获 assetsOpen，
  // 其余插槽保持稳定引用，页面壳开关变化不波及画布节点树。
  const projectMenuSlot = useCallback<CanvasSlots["projectMenu"]>(
    (api) => (
      <DropdownMenu open={api.open} onOpenChange={api.onOpenChange}>
        <DropdownMenuTrigger asChild>{api.trigger}</DropdownMenuTrigger>
        <DropdownMenuContent side="bottom" align="start">
          {projectMenuItems.map((item) => {
            if ("divider" in item) return <DropdownMenuSeparator key={item.key} />;
            const Icon = PROJECT_MENU_ICONS[item.key];
            return (
              <DropdownMenuItem
                key={item.key}
                variant={item.variant}
                onSelect={() => handleProjectMenuSelect(item.key)}
              >
                <Icon className="size-4 text-popover-foreground" />
                <span className="min-w-0 flex-1 truncate">{item.label}</span>
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuContent>
      </DropdownMenu>
    ),
    [handleProjectMenuSelect, projectMenuItems],
  );

  const accountMenuExtraItems = useMemo<UserMenuItem[]>(
    () => [
      {
        key: "customize-toolbar",
        icon: <CustomizeToolbarIcon className="size-4 text-popover-foreground" />,
        label: t("canvas.toolbar.customize"),
      },
      {
        key: "shortcuts",
        icon: <KeyboardOutlined className="size-4 text-popover-foreground" />,
        label: t("shortcuts.title"),
      },
    ],
    [t],
  );

  const accountMenuSlot = useCallback<CanvasSlots["accountMenu"]>(
    (api) => (
      <StudioAccountMenu
        accountMenu={UserMenuPopover}
        accountSettings={SettingsModal}
        extraItems={accountMenuExtraItems}
        onExtraItemClick={(key) => {
          if (key === "customize-toolbar") openToolbarCustomizer();
          else if (key === "shortcuts") api.openShortcuts();
        }}
      />
    ),
    [accountMenuExtraItems],
  );

  const assetBrowserSlot = useCallback<CanvasSlots["assetBrowser"]>(
    (api) => <AssetBrowserPanel onInsertAsset={api.onInsertAsset} />,
    [],
  );

  const assetsDialogSlot = useCallback<CanvasSlots["assetsDialog"]>(
    (api) => (
      <AssetsDialog
        open={assetsOpen}
        onOpenChange={setAssetsOpen}
        onInsertAsset={api.onInsertAsset}
        onInsertAssets={api.onInsertAssets}
      />
    ),
    [assetsOpen],
  );

  const slots = useMemo<CanvasSlots>(
    () => ({ projectMenu: projectMenuSlot, accountMenu: accountMenuSlot, assetBrowser: assetBrowserSlot, assetsDialog: assetsDialogSlot }),
    [accountMenuSlot, assetBrowserSlot, assetsDialogSlot, projectMenuSlot],
  );

  // 页面壳任一浮层打开即阻断画布输入；画布内部编辑面板由 canvas 自行合并。
  const inputBlocked = assetsOpen || directorNodeId !== null || deleteConfirmOpen;

  // Director 桥：节点身份由页面持有，快照读写与出图落位由 canvas 负责。
  const director = useDirectorBridge(directorNodeId);

  // 加载门：会话 ready（租约 + 初始内容就绪）、持久化数据齐备且入场动画已落定才放行画布。
  // 画布主体存入 stage：过期弹窗渲染在 return 顶层（加载门之外）——加载期间
  // 编辑权被其他实例取得（SPA 返回遇上 superseded 只收 evict）时，弹窗必须
  // 已可见，而不是被加载门挡住导致永久悬置
  const stage = session !== "ready" || settingsStatus !== "ready" || !entryAnimationComplete ? (
    <CanvasLoader
      key={projectId}
      failed={settingsStatus === "failed"}
      onRetry={settingsStatus === "failed" ? retrySettings : undefined}
      onAnimationComplete={handleEntryAnimationComplete}
    />
  ) : (
    <ReactFlowProvider>
      <AppShell>
        <CanvasRoot projectId={projectId} ports={ports} slots={slots} inputBlocked={inputBlocked} />
      </AppShell>

      {/* Director 全屏编辑器：快照读写与出图经 canvas 桥接 */}
      {directorNodeId !== null && (
        <DirectorOverlay
          initialState={director.initialState}
          onSaveState={director.onSaveState}
          onCreateImageNode={director.onCreateImageNode}
          onClose={closeDirector}
        />
      )}

      <DestructiveConfirmModal
        open={deleteConfirmOpen}
        title={t("project.delete")}
        description={t("project.deleteConfirm", { name: projectName })}
        confirmText={t("common.delete")}
        cancelText={t("common.cancel")}
        onConfirm={handleDeleteProject}
        onCancel={closeDeleteConfirm}
      />
    </ReactFlowProvider>
  );

  return (
    <>
      {stage}

      {/* 会话过期：渲染在加载门外（stage 之上），加载期间被驱逐也可见。
          不可关闭，唯一动作是刷新；刷新即新页面实例，重新取得编辑权 */}
      <ConfirmModal
        open={sessionExpired}
        title={t("conflict.title")}
        content={t("conflict.content")}
        okText={t("conflict.reload")}
        hideCancel
        onOk={() => window.location.reload()}
        onCancel={() => window.location.reload()}
      />
    </>
  );
}
