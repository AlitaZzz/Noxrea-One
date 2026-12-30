/**
 * 拖拽连线到空白处时弹出的「创建连接节点」菜单。
 * 根据源节点类型，合法目标节点类型可点击，不合法的显示为禁用。
 */
"use client";

import { memo, useEffect } from "react";
import { useTranslation } from "react-i18next";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  canConnect,
  listNodeDefinitions,
} from "@/features/canvas/registry/node-registry";
import { getNodeTypeIcon } from "@/features/canvas/registry/NodeDisplay";

export interface PendingConnectionCreate {
  /** 参与本次连线的全部节点 id 与类型（单节点连线时长度为 1；
   *  批量 Handle——框选外框取选中节点、组右缘取组成员——及多选扇出时为全部参与节点） */
  sourceNodeIds: string[];
  sourceNodeTypes: string[];
  /** 各参与节点自身是否具备输入能力（如 upload 素材图片/视频不可作 target） */
  sourceNodeAcceptsInput: boolean[];
  /** 连接方向：从 source 节点右侧 Handle 拖出 = "output"（新节点为下游）；
   *            从 source 节点左侧 Handle 拉入 = "input"（新节点为上游） */
  direction: "input" | "output";
  /** 画布坐标（用于在新节点位置创建） */
  canvasPosition: { x: number; y: number };
  /** 屏幕坐标（用于菜单定位） */
  screenPosition: { x: number; y: number };
  /** 预览线不再存锚点：由渲染方按 sourceNodeIds + direction 逐节点取边缘锚点
   *  （多选扇出时每个选中节点一根线，与拖拽中的束线预览一致） */
}

interface Props {
  pending: PendingConnectionCreate;
  onSelect: (nodeType: string) => void;
  onClose: () => void;
}

function ConnectionCreateMenu({ pending, onSelect, onClose }: Props) {
  const { t } = useTranslation();

  useEffect(() => {
    // DropdownMenu 负责普通外点关闭；文档级 contextmenu 只负责结束右键触发的连接创建，
    // 不拦截事件，让画布或输入区域继续执行各自的右键语义。
    document.addEventListener("contextmenu", onClose);
    return () => document.removeEventListener("contextmenu", onClose);
  }, [onClose]);

  // 可创建类型由节点注册表派生：具备连接能力的可创建节点才出现在连线创建菜单
  const nodeOptions = listNodeDefinitions()
    .filter(
      (definition) =>
        definition.showInCreateMenu &&
        definition.connectionCreateOrder !== undefined &&
        (definition.connection.outputTypes.length > 0 || definition.connection.inputTypes.length > 0),
    )
    .sort((a, b) => (a.connectionCreateOrder ?? 0) - (b.connectionCreateOrder ?? 0))
    .map((definition) => ({
      type: definition.type,
      label: t(definition.labelKey),
      icon: getNodeTypeIcon(definition.type),
    }));

  return (
    <>
      <DropdownMenu
        open
        modal={false}
        onOpenChange={(v) => { if (!v) onClose(); }}
      >
        <DropdownMenuTrigger asChild>
          <span
            style={{
              position: "fixed",
              left: Math.min(pending.screenPosition.x, window.innerWidth - 180),
              top: Math.min(pending.screenPosition.y, window.innerHeight - 240),
              width: 1, height: 1, pointerEvents: "none",
            }}
          />
        </DropdownMenuTrigger>
        <DropdownMenuContent side="bottom" align="start">
          <DropdownMenuLabel>
            {pending.direction === "input" ? t("node.connectCreateInput") : t("node.connectCreateOutput")}
          </DropdownMenuLabel>
          {nodeOptions.map((opt) => {
            // 批量连线：仅当全部参与节点都兼容该类型时才启用，
            // 保证点击后所有选中节点都会接上新节点（与单节点行为一致）
            const disabled =
              pending.direction === "output"
                ? !pending.sourceNodeTypes.every((t) => canConnect(t, opt.type))
                : !pending.sourceNodeTypes.every(
                    (t, index) =>
                      (pending.sourceNodeAcceptsInput[index] ?? false) && canConnect(opt.type, t),
                  );
            return (
              <DropdownMenuItem
                key={opt.type}
                disabled={disabled}
                onSelect={() => { onSelect(opt.type); onClose(); }}
              >
                {opt.icon}
                {opt.label}
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

export default memo(ConnectionCreateMenu);
