"use client"

import { cn } from "cn"
import { ChevronDown, ChevronUp, RotateCcw } from "lucide-react"
import * as React from "react"
import { useTranslation } from "react-i18next"

import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
  InputGroupText,
} from "@/components/ui/input-group"
import { clamp } from "@/lib/utils/number"

export interface NumberInputProps
  extends Omit<
    React.ComponentProps<"input">,
    "defaultValue" | "max" | "min" | "onChange" | "size" | "step" | "type" | "value"
  > {
  value?: number | null
  min?: number
  max?: number
  step?: number
  /** 键入允许的最大小数位；超出位数直接截断（与 step 步进精度对齐）。不传不限制 */
  precision?: number
  onChange?: (value: number | null) => void
  /** 键入 / 步进 / 拖动时上报原文草稿，便于属主保留并校验用户可见文本；失焦或取消不触发 */
  onDraftChange?: (raw: string) => void
  onPressEnter?: (event: React.KeyboardEvent<HTMLInputElement>) => void
  controls?: boolean
  /**
   * 外观形态：`default` 为带边框的输入组；`compact` 为滑杆旁的无边框小数字框，
   * 固定 h-7、右对齐、单位走 `suffix`，且不渲染步进/拖拽/重置。
   */
  variant?: "default" | "compact"
  /** 滚轮步进（每次一个 step，聚焦后生效）；`compact` 默认开启，`default` 默认关闭 */
  wheel?: boolean
  suffix?: React.ReactNode
  /** 左侧拖拽手柄内容，通常为字段短标签（X / Y / ° / %） */
  scrubHandle?: React.ReactNode
  /** 拖拽手柄的可访问名称 */
  scrubLabel?: string
  /** 拖拽灵敏度：每像素变化的数值，默认 1 */
  scrubSensitivity?: number
  /** 拖动期间上报预览值；松手时由 onScrubEnd 上报最终值 */
  onScrub?: (value: number) => void
  onScrubEnd?: (value: number) => void
  onScrubCancel?: () => void
  /** 自定义合法性判定；未提供时按 min/max 判断。null（空/非数值）始终视为非法 */
  validate?: (value: number | null) => boolean
  /** 失焦或 Enter 后提交；非法值上报 null */
  onCommit?: (value: number | null) => void
  /** Escape 取消编辑；调用后不会再触发 onCommit */
  onDraftCancel?: () => void
  /** 重置为默认值；仅在 isDefault 为 false 时显示 */
  onResetValue?: () => void
  isDefault?: boolean
  resetLabel?: string
  /** 聚焦时全选，便于直接键入覆盖当前值 */
  selectOnFocus?: boolean
  /** 非编辑态显示格式化；默认 `String(value)`。编辑中的草稿文本不受影响 */
  formatValue?: (value: number) => string
}

function formatValue(value: number | null | undefined): string {
  return value == null ? "" : String(value)
}

function stepPrecision(step: number): number {
  return Math.max(0, (String(step).split(".")[1] ?? "").length)
}

function stepValue(
  value: number | null | undefined,
  direction: 1 | -1,
  step: number,
  min?: number,
  max?: number,
): number {
  const next = (value ?? min ?? 0) + direction * step
  return clamp(Number(next.toFixed(stepPrecision(step))), min, max)
}

function snapValue(value: number, step: number): number {
  const snapped = Math.round(value / step) * step
  return Number(snapped.toFixed(stepPrecision(step)))
}

function isOutOfRange(value: number | null, min?: number, max?: number): boolean {
  return value === null || (min != null && value < min) || (max != null && value > max)
}

/**
 * 草稿解析：聚焦期保留用户键入的原文，按前缀数值上报。
 * Number("1.") = 1、Number("1.0") = 1，部分小数不会中断键入；
 * 空串或非数值文本上报 null，失焦后显示回归 value 的规范化字符串。
 */
function parseDraft(raw: string): number | null {
  const trimmed = raw.trim()
  if (trimmed === "") return null
  const parsed = Number(trimmed)
  return Number.isFinite(parsed) ? parsed : null
}

/** 小数位超限时截断键入文本（"1.055" + precision 2 → "1.05"）；precision 0 连小数点一起截去 */
function clampDraftPrecision(raw: string, precision: number): string {
  const dot = raw.indexOf(".")
  if (dot === -1 || raw.length - dot - 1 <= precision) return raw
  return raw.slice(0, precision > 0 ? dot + 1 + precision : dot)
}

const NumberInput = React.forwardRef<HTMLInputElement, NumberInputProps>(function NumberInput(
  {
    controls = true,
    variant = "default",
    wheel,
    value,
    min,
    max,
    step = 1,
    precision,
    suffix,
    disabled,
    className,
    style,
    onChange,
    onDraftChange,
    onPressEnter,
    onKeyDown,
    onFocus,
    onBlur,
    selectOnFocus = false,
    scrubHandle,
    scrubLabel,
    scrubSensitivity = 1,
    onScrub,
    onScrubEnd,
    onScrubCancel,
    validate,
    onCommit,
    onDraftCancel,
    onResetValue,
    isDefault = false,
    resetLabel,
    formatValue: formatValueProp,
    ...props
  },
  ref,
) {
  const { t } = useTranslation()
  const resolvedScrubLabel = scrubLabel ?? t("common.dragToAdjust")
  const resolvedResetLabel = resetLabel ?? t("common.resetToDefault")
  // 聚焦期草稿：`type="number"` 在 "1." 这类部分小数状态下 .value 读数为空（badInput），
  // 受控回写会在下一次键入时把用户可见文本抹掉（数字被"吃掉"）。
  // 聚焦显示键入原文、失焦显示规范化值，是受控数字输入的标准解法。
  const [draft, setDraft] = React.useState<string | null>(null)
  // 上一次提交观察到的受控值：只有 value 真正变化才触发外部改值处理（草稿提交本身不算）
  const lastValueRef = React.useRef<number | null>(value ?? null)
  // 本次上报仍在等待属主回写：属主可能按 schema 归一化（夹取 / 回退默认值）或忽略上报，
  // 这类回写不是外部改值，不得清空用户正在键入的草稿。
  const awaitingOwnerRef = React.useRef(false)
  // 每次上报后强制一次提交，让 layout effect 在同一个事件循环内吸收属主的同步回写或忽略，
  // 不依赖微任务时机（否则同一 tick 内的外部联动改值会被误判为属主归一化）。
  const [emitTick, setEmitTick] = React.useState(0)
  // 只有发生过键入、步进或拖动才在失焦时提交，避免纯焦点切换产生空提交。
  const editedRef = React.useRef(false)
  // Escape 已取消本次编辑；随后的 blur 不得再提交。
  const suppressCommitRef = React.useRef(false)
  const stopScrubRef = React.useRef<(() => void) | null>(null)
  const disabledRef = React.useRef(disabled)
  disabledRef.current = disabled

  const compact = variant === "compact"
  const wheelEnabled = wheel ?? compact
  const groupRef = React.useRef<HTMLDivElement>(null)
  // 原生 wheel 监听器只挂一次，通过 ref 调最新一次渲染的处理器
  const latestWheelHandler = React.useRef<(event: WheelEvent) => void>(() => {})

  const isInvalidValue = (next: number | null): boolean => (
    validate ? !validate(next) : isOutOfRange(next, min, max)
  )

  // 每次提交时结算受控值变化：仍处于本次上报的提交（属主采纳 / 归一化 / 忽略）保留草稿；
  // 上报结算后的非上报改值（外部联动）才放弃草稿并跟随外部值。
  React.useLayoutEffect(() => {
    const nextValue = value ?? null
    const changed = nextValue !== lastValueRef.current
    const awaitingOwner = awaitingOwnerRef.current
    awaitingOwnerRef.current = false
    if (!changed) return
    lastValueRef.current = nextValue
    if (awaitingOwner) return
    editedRef.current = false
    setDraft(null)
  }, [value, emitTick])

  const emitChange = (next: number | null) => {
    awaitingOwnerRef.current = true
    setEmitTick((tick) => tick + 1)
    onChange?.(next)
  }

  // 组件卸载时终止在途拖动，并通知属主取消瞬态预览。
  React.useEffect(() => () => {
    stopScrubRef.current?.()
  }, [])

  // 播放/导出等外部状态禁用控件时，立即终止在途拖动并取消未提交草稿。
  // 只读切换不得触发提交：禁用导致的 blur 也必须按取消处理。
  React.useEffect(() => {
    if (!disabled) return
    stopScrubRef.current?.()
    if (editedRef.current) {
      setDraft(null)
      awaitingOwnerRef.current = false
      editedRef.current = false
      onDraftCancel?.()
    }
  }, [disabled, value, onDraftCancel])

  const handleChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const raw = precision == null
      ? event.target.value
      : clampDraftPrecision(event.target.value, precision)
    setDraft(raw)
    const parsed = parseDraft(raw)
    editedRef.current = true
    onDraftChange?.(raw)
    emitChange(parsed)
  }

  const handleFocus = (event: React.FocusEvent<HTMLInputElement>) => {
    onFocus?.(event)
    if (selectOnFocus && !disabledRef.current) event.currentTarget.select()
  }

  const handleBlur = (event: React.FocusEvent<HTMLInputElement>) => {
    const hadDraft = draft !== null
    const parsed = draft === null ? (value ?? null) : parseDraft(draft)
    setDraft(null)
    if (disabledRef.current) {
      // 禁用前浏览器先派发 blur 时，取消编辑而不是把草稿写入历史。
      suppressCommitRef.current = false
      if (editedRef.current) {
        editedRef.current = false
        awaitingOwnerRef.current = false
        onDraftCancel?.()
      }
      return
    }
    onBlur?.(event)
    if (suppressCommitRef.current) {
      suppressCommitRef.current = false
      editedRef.current = false
      return
    }
    if (!editedRef.current && !hadDraft) return
    editedRef.current = false
    onCommit?.(isInvalidValue(parsed) ? null : parsed)
  }

  // 步进起点优先取输入框当前草稿：用户键入后未失焦即按 ↑/↓ 或滚轮时，
  // 必须基于可见数值步进，不能被控件属主尚未更新的旧 value 覆盖。
  const currentStepValue = (): number | null => {
    const candidate = draft !== null ? parseDraft(draft) : value
    return candidate != null && Number.isFinite(candidate) ? candidate : null
  }

  // type="number" 的原生 ↑/↓ 步进随 text 类型消失，改为等价实现（min/max 钳位由 stepValue 保证）
  const adjust = (direction: 1 | -1) => {
    if (disabled) return
    const current = currentStepValue()
    const next = stepValue(current, direction, step, min, max)
    editedRef.current = true
    // 按钮与 ↑/↓ 键不经过 handleChange，直接把步进结果作为草稿立即显示
    setDraft(String(next))
    onDraftChange?.(String(next))
    emitChange(next)
  }

  // 滚轮步进：与上下步进/拖拽共用 stepValue 的精度与钳位；仅在输入框聚焦时响应，
  // 避免鼠标划过面板时误改参数。React 的 onWheel 是 passive 监听，不能可靠
  // preventDefault，因此使用原生监听器（passive: false）。
  React.useEffect(() => {
    latestWheelHandler.current = (event) => {
      if (!wheelEnabled || disabled) return
      const input = groupRef.current?.querySelector<HTMLInputElement>('[data-slot="input-group-control"]')
      if (!input || document.activeElement !== input || input.readOnly) return
      if (event.deltaY === 0) return
      const direction: 1 | -1 = event.deltaY < 0 ? 1 : -1
      const current = currentStepValue()
      const next = stepValue(current, direction, step, min, max)
      // 边界上仍吞掉滚轮，避免外层跟着滚动，但不产生变更
      event.preventDefault()
      event.stopPropagation()
      if (next === current) return
      adjust(direction)
    }
  })

  React.useEffect(() => {
    if (!wheelEnabled) return
    const group = groupRef.current
    if (!group) return
    const onWheel = (event: WheelEvent) => latestWheelHandler.current(event)
    group.addEventListener("wheel", onWheel, { passive: false })
    return () => group.removeEventListener("wheel", onWheel)
  }, [wheelEnabled])

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowUp") {
      event.preventDefault()
      adjust(1)
      return
    }
    if (event.key === "ArrowDown") {
      event.preventDefault()
      adjust(-1)
      return
    }
    if (event.key === "Escape") {
      event.preventDefault()
      setDraft(null)
      awaitingOwnerRef.current = false
      editedRef.current = false
      suppressCommitRef.current = true
      onDraftCancel?.()
      event.currentTarget.blur()
      return
    }
    if (event.key === "Enter") onPressEnter?.(event)
    onKeyDown?.(event)
  }

  const handleScrubPointerDown = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (event.button > 0 || disabled || !onScrub) return
    event.preventDefault()
    stopScrubRef.current?.()

    const handle = event.currentTarget
    const startValue = typeof value === "number" && Number.isFinite(value) ? value : 0
    let lastClientX = event.clientX
    let cumulativeDelta = 0
    let lastValue = startValue
    let moved = false
    let firstLockedMove = true
    let capturedPointerId: number | null = null
    const previousCursor = document.body.style.cursor
    document.body.style.cursor = "ew-resize"

    // 指针锁不可用/被拒绝时的回退：在把手上捕获指针，拖出控件甚至拖出窗口仍持续收到事件。
    try {
      handle.setPointerCapture(event.pointerId)
      capturedPointerId = event.pointerId
    } catch {
      // 旧浏览器未实现 pointer capture；document 监听仍可覆盖窗口内拖动。
    }

    const requestPointerLock = handle.requestPointerLock
    if (typeof requestPointerLock === "function") {
      try {
        const result = requestPointerLock.call(handle) as unknown
        if (result && typeof (result as Promise<void>).catch === "function") {
          void (result as Promise<void>).catch(() => undefined)
        }
      } catch {
        // 不支持或权限拒绝时回退到普通指针事件。
      }
    }

    const cleanup = () => {
      document.removeEventListener("pointermove", handlePointerMove)
      document.removeEventListener("pointerup", handlePointerUp)
      document.removeEventListener("pointercancel", handlePointerCancel)
      window.removeEventListener("blur", handlePointerCancel)
      if (document.pointerLockElement === handle) {
        try {
          document.exitPointerLock()
        } catch {
          // 指针锁已释放时忽略。
        }
      }
      if (capturedPointerId != null && handle.hasPointerCapture(capturedPointerId)) {
        try {
          handle.releasePointerCapture(capturedPointerId)
        } catch {
          // 指针捕获已被浏览器释放时忽略。
        }
      }
      document.body.style.cursor = previousCursor
      stopScrubRef.current = null
    }

    const finish = (commit: boolean) => {
      cleanup()
      if (!commit) {
        setDraft(null)
        awaitingOwnerRef.current = false
        editedRef.current = false
        onScrubCancel?.()
        return
      }
      if (!moved) {
        setDraft(null)
        editedRef.current = false
        return
      }
      setDraft(null)
      editedRef.current = false
      onScrubEnd?.(lastValue)
    }

    function handlePointerMove(moveEvent: PointerEvent) {
      const locked = document.pointerLockElement === handle
      if (locked && firstLockedMove) {
        // 指针锁建立后的首个 movementX 可能是浏览器回中产生的伪位移。
        firstLockedMove = false
        return
      }
      const delta = locked ? moveEvent.movementX : moveEvent.clientX - lastClientX
      if (!locked) lastClientX = moveEvent.clientX
      if (delta === 0) return
      moved = true
      cumulativeDelta += delta * scrubSensitivity
      const next = clamp(snapValue(startValue + cumulativeDelta, step), min, max)
      lastValue = next
      editedRef.current = true
      setDraft(String(next))
      onDraftChange?.(String(next))
      onScrub?.(next)
    }

    function handlePointerUp() {
      finish(true)
    }

    function handlePointerCancel() {
      finish(false)
    }

    stopScrubRef.current = () => finish(false)
    document.addEventListener("pointermove", handlePointerMove)
    document.addEventListener("pointerup", handlePointerUp)
    document.addEventListener("pointercancel", handlePointerCancel)
    window.addEventListener("blur", handlePointerCancel)
  }

  const draftParsed = draft === null ? null : parseDraft(draft)
  const draftInvalid = draft !== null && isInvalidValue(draftParsed)
  const displayValue = draft
    ?? (value == null ? "" : formatValueProp ? formatValueProp(value) : formatValue(value))

  return (
    <InputGroup
      ref={groupRef}
      data-variant={variant}
      className={cn(
        compact &&
          "h-7 border-0 bg-transparent p-0 shadow-none has-[[data-slot=input-group-control]:focus-visible]:ring-1 has-[[data-slot=input-group-control]:focus-visible]:ring-ring/30 [&>input]:h-7 [&>input]:px-0 [&>input]:text-right [&>input]:text-xs",
        className,
      )}
      style={style}
    >
      {!compact && scrubHandle != null && (
        <InputGroupAddon align="inline-start" className="h-full py-0 pl-1.5 pr-0">
          <button
            type="button"
            aria-label={resolvedScrubLabel}
            disabled={disabled || !onScrub}
            onMouseDown={(event) => event.preventDefault()}
            onPointerDown={handleScrubPointerDown}
            className="flex h-6 w-6 shrink-0 cursor-ew-resize select-none items-center justify-center rounded-[calc(var(--radius)-5px)] text-xs font-medium text-muted-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
          >
            {scrubHandle}
          </button>
        </InputGroupAddon>
      )}
      <InputGroupInput
        {...props}
        ref={ref}
        type="text"
        inputMode="decimal"
        role="spinbutton"
        aria-valuenow={value ?? undefined}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-invalid={draftInvalid ? true : props["aria-invalid"]}
        value={displayValue}
        disabled={disabled}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        onFocus={handleFocus}
        onBlur={handleBlur}
      />
      {suffix != null && (
        <InputGroupAddon
          align="inline-end"
          className={cn("h-full py-0 pr-2", compact && "pr-0.5")}
        >
          <InputGroupText className={compact ? "text-xs" : undefined}>{suffix}</InputGroupText>
        </InputGroupAddon>
      )}
      {!compact && onResetValue && !isDefault && (
        <InputGroupAddon align="inline-end" className="h-full py-0 pr-1">
          <InputGroupButton
            type="button"
            size="icon-xs"
            aria-label={resolvedResetLabel}
            disabled={disabled}
            className="text-muted-foreground"
            onMouseDown={(event) => event.preventDefault()}
            onClick={onResetValue}
          >
            <RotateCcw aria-hidden="true" />
          </InputGroupButton>
        </InputGroupAddon>
      )}
      {!compact && controls && (
        <InputGroupAddon align="inline-end" className="h-full flex-col gap-0 border-s border-input p-0">
          {/* 上下步进：flex-col 堆叠。容器继承 Addon 的横向 flex，漏写会让两枚
              size-6 按钮并排躺下（占 ~44px），把输入框的文本区挤到只剩一个字符 */}
          <InputGroupButton
            aria-label={t("common.increaseValue")}
            size="icon-xs"
            tabIndex={-1}
            disabled={disabled}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => adjust(1)}
            className="h-1/2 min-h-0 rounded-none"
          >
            <ChevronUp aria-hidden="true" />
          </InputGroupButton>
          <InputGroupButton
            aria-label={t("common.decreaseValue")}
            size="icon-xs"
            tabIndex={-1}
            disabled={disabled}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => adjust(-1)}
            className="h-1/2 min-h-0 rounded-none"
          >
            <ChevronDown aria-hidden="true" />
          </InputGroupButton>
        </InputGroupAddon>
      )}
    </InputGroup>
  )
})

export { NumberInput }
export default NumberInput
