"use client"

import {
  type CollisionDetection,
  DndContext,
  type DragCancelEvent,
  type DragEndEvent,
  type DragMoveEvent,
  type DragOverEvent,
  DragOverlay,
  type DragStartEvent,
  MeasuringStrategy,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core"
import {
  type AnimateLayoutChanges,
  SortableContext,
  type SortingStrategy,
  useSortable,
} from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import * as React from "react"
import { createPortal } from "react-dom"

import { useLayerZIndex } from "@/components/ui/modal/layer-context"

/**
 * 通用可排序基础层（shadcn 风格源码组件，内部封装 dnd-kit）。
 * 只提供拖拽排序行为与浮层，不承载任何业务语义；业务侧通过 data 与回调映射自身状态。
 */

export interface SortableRect {
  top: number
  left: number
  right: number
  bottom: number
  width: number
  height: number
}

export interface SortableDroppable {
  id: string
  data: Record<string, unknown> | undefined
  rect: SortableRect
}

export interface SortableCollisionArgs {
  activeId: string
  activeData: Record<string, unknown> | undefined
  activeRect: SortableRect | null
  droppables: readonly SortableDroppable[]
}

/** 自定义碰撞判定：返回命中的 droppable id，null 表示无命中。 */
export type SortableCollisionDetection = (args: SortableCollisionArgs) => string | null

export interface SortableDragEvent {
  activeData: Record<string, unknown> | undefined
  overData: Record<string, unknown> | undefined
  activeRect: SortableRect | null
  overRect: SortableRect | null
}

type SortableItemDisabled = boolean | { draggable?: boolean; droppable?: boolean }

export interface SortableItemState {
  setNodeRef: (node: HTMLElement | null) => void
  style: React.CSSProperties
  /** 绑定到拖拽激活元素；仅含指针监听，不启用 dnd-kit 的键盘/ARIA 拖拽属性，无键盘等价操作。 */
  handleProps: React.HTMLAttributes<HTMLElement>
  isDragging: boolean
}

function toSortableRect(rect: {
  top: number
  left: number
  right: number
  bottom: number
  width: number
  height: number
}): SortableRect {
  return {
    top: rect.top,
    left: rect.left,
    right: rect.right,
    bottom: rect.bottom,
    width: rect.width,
    height: rect.height,
  }
}

function toDragEvent(
  event:
    | DragStartEvent
    | DragMoveEvent
    | DragOverEvent
    | DragEndEvent
    | DragCancelEvent,
): SortableDragEvent {
  const activeRect =
    event.active.rect.current.translated ?? event.active.rect.current.initial
  const over = "over" in event ? event.over : null
  return {
    activeData: event.active.data.current,
    overData: over?.data.current,
    activeRect: activeRect ? toSortableRect(activeRect) : null,
    overRect: over ? toSortableRect(over.rect) : null,
  }
}

export interface SortableProviderProps {
  children: React.ReactNode
  onDragStart?: (event: SortableDragEvent) => void
  onDragMove?: (event: SortableDragEvent) => void
  onDragOver?: (event: SortableDragEvent) => void
  onDragEnd?: (event: SortableDragEvent) => void
  onDragCancel?: (event: SortableDragEvent) => void
  collisionDetection: SortableCollisionDetection
}

// 指针移动超过 4px 才激活拖拽，用于区分点击与拖动；模块级常量保持传感器实例稳定。
const POINTER_SENSOR_OPTIONS = { activationConstraint: { distance: 4 } }

export function SortableProvider({
  children,
  onDragStart,
  onDragMove,
  onDragOver,
  onDragEnd,
  onDragCancel,
  collisionDetection,
}: SortableProviderProps) {
  const sensors = useSensors(useSensor(PointerSensor, POINTER_SENSOR_OPTIONS))
  const [dragging, setDragging] = React.useState(false)

  // 拖拽期间在 window 捕获阶段标记 Escape 已处理（preventDefault），早于 Radix
  // DismissableLayer 的 document 监听，避免取消拖拽时同时触发外层 Dialog/Sheet 关闭；
  // 不阻止传播，PointerSensor 仍通过 document keydown 取消拖拽。
  React.useEffect(() => {
    if (!dragging) return
    const onKeyDownCapture = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault()
      }
    }
    window.addEventListener("keydown", onKeyDownCapture, true)
    return () => window.removeEventListener("keydown", onKeyDownCapture, true)
  }, [dragging])

  const collisionDetectionStrategy = React.useCallback<CollisionDetection>(
    (args) => {
      const droppables: SortableDroppable[] = []
      // DndContext 传入的 droppableContainers 已由 getEnabled() 过滤掉禁用项。
      for (const container of args.droppableContainers) {
        const rect = container.rect.current ?? args.droppableRects.get(container.id)
        if (!rect) continue
        droppables.push({
          id: String(container.id),
          data: container.data.current,
          rect: toSortableRect(rect),
        })
      }
      const activeRect = args.collisionRect
        ? toSortableRect(args.collisionRect)
        : null
      const targetId = collisionDetection({
        activeId: String(args.active.id),
        activeData: args.active.data.current,
        activeRect,
        droppables,
      })
      if (!targetId) return []
      const target = args.droppableContainers.find(
        (container) => String(container.id) === targetId,
      )
      return target ? [{ id: target.id }] : []
    },
    [collisionDetection],
  )

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collisionDetectionStrategy}
      measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
      onDragStart={(event) => {
        setDragging(true)
        onDragStart?.(toDragEvent(event))
      }}
      onDragMove={(event) => onDragMove?.(toDragEvent(event))}
      onDragOver={(event) => onDragOver?.(toDragEvent(event))}
      onDragEnd={(event) => {
        setDragging(false)
        onDragEnd?.(toDragEvent(event))
      }}
      onDragCancel={(event) => {
        setDragging(false)
        onDragCancel?.(toDragEvent(event))
      }}
    >
      {children}
    </DndContext>
  )
}

export interface SortableGroupProps {
  children: React.ReactNode
  items: string[]
}

// 顺序由外部状态实时驱动，dnd-kit 不再按 items 数组追加位移；
// 列表项位置变化动画由 SortableItem 的 animateLayoutChanges / useDerivedTransform 完成。
const noopSortingStrategy: SortingStrategy = () => null

export function SortableGroup({ children, items }: SortableGroupProps) {
  return (
    <SortableContext items={items} strategy={noopSortingStrategy}>
      {children}
    </SortableContext>
  )
}

// 外部实时重排 items 时，默认判定的 newIndex 会误判部分被挤动条目是否变化；
// 排序期间统一允许布局变化动画，由 useDerivedTransform 平滑过渡到新位置。
const animateSortableLayoutChanges: AnimateLayoutChanges = ({
  isSorting,
  transition,
}) => Boolean(isSorting && transition)

export interface SortableItemProps {
  id: string
  data?: Record<string, unknown>
  disabled?: SortableItemDisabled
  children: (state: SortableItemState) => React.ReactNode
}

export function SortableItem({ id, data, disabled, children }: SortableItemProps) {
  const { setNodeRef, listeners, transform, transition, isDragging } = useSortable({
    id,
    data,
    disabled,
    animateLayoutChanges: animateSortableLayoutChanges,
  })

  const style: React.CSSProperties = {
    transform: transform ? CSS.Transform.toString(transform) : undefined,
    transition,
  }

  // 仅暴露指针监听器；dnd-kit 默认的 role/tabIndex/aria 拖拽属性不在此启用，
  // 由业务侧自行决定可访问性呈现。
  const handleProps = (listeners ?? {}) as React.HTMLAttributes<HTMLElement>

  return <>{children({ setNodeRef, style, handleProps, isDragging })}</>
}

export interface SortableOverlayProps {
  children: React.ReactNode
}

export function SortableOverlay({ children }: SortableOverlayProps) {
  const layerZIndex = useLayerZIndex()
  if (typeof document === "undefined") return null
  return createPortal(
    <DragOverlay
      className="pointer-events-none cursor-grabbing"
      style={layerZIndex === undefined ? undefined : { zIndex: layerZIndex }}
    >
      {children}
    </DragOverlay>,
    document.body,
  )
}
