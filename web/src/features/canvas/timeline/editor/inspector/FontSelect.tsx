/**
 * 时间线文本字体选择器：shadcn Select + 可见行真实字体样本。
 *
 * 40 个字体不能一次全部加载；选项挂载后由共享 IntersectionObserver 观察
 * 滚动视口，进入视口的行才注入字体 CSS 并等待样本字形。样本在就绪前
 * 保持透明但占位，就绪后显示目标字体，避免回退字体先出现再跳变。
 */
"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";

import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  timelineTextFontEntry,
  type TimelineTextFontFamily,
  timelineTextFontGroups,
  timelineTextFontNearestWeight,
  type TimelineTextFontOption,
  timelineTextFontStack,
} from "@/features/canvas/timeline/text/font-catalog";
import {
  ensureTimelineTextFontPreview,
  isTimelineTextFontPreviewReady,
  timelineTextFontPreviewSample,
} from "@/features/canvas/timeline/text/font-preview";

/** 进入滚动视口前预取的距离，约一行高度。 */
const FONT_PREVIEW_ROOT_MARGIN = "96px 0px";
const FONT_GROUPS = timelineTextFontGroups();

type VisibilityHandler = (visible: boolean) => void;
type ObserveVisibility = (node: Element, onChange: VisibilityHandler) => () => void;

const FontPreviewObserverContext = createContext<ObserveVisibility | null>(null);

/**
 * 一个选择器共用一个观察器。观察根必须是 Select 的滚动视口：以窗口为根时，
 * 祖先滚动容器的裁剪会抵消 rootMargin，预取边距不起作用。
 * 选项的 effect 先于 Provider 的 effect 执行，因此观察器在首次登记时创建并补观察已有节点。
 */
function FontPreviewObserverProvider({ children }: { children: React.ReactNode }) {
  const callbacksRef = useRef(new Map<Element, VisibilityHandler>());
  const observerRef = useRef<IntersectionObserver | null>(null);

  const ensureObserver = useCallback((node: Element): IntersectionObserver | null => {
    if (observerRef.current) return observerRef.current;
    if (typeof IntersectionObserver === "undefined") return null;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          callbacksRef.current.get(entry.target)?.(entry.isIntersecting);
        }
      },
      {
        root: node.closest("[data-radix-select-viewport]"),
        rootMargin: FONT_PREVIEW_ROOT_MARGIN,
      },
    );
    observerRef.current = observer;
    for (const target of callbacksRef.current.keys()) observer.observe(target);
    return observer;
  }, []);

  useEffect(
    () => () => {
      observerRef.current?.disconnect();
      observerRef.current = null;
    },
    [],
  );

  const observe = useCallback<ObserveVisibility>(
    (node, onChange) => {
      callbacksRef.current.set(node, onChange);
      ensureObserver(node)?.observe(node);
      return () => {
        callbacksRef.current.delete(node);
        observerRef.current?.unobserve(node);
      };
    },
    [ensureObserver],
  );

  return (
    <FontPreviewObserverContext.Provider value={observe}>
      {children}
    </FontPreviewObserverContext.Provider>
  );
}

function FontPreviewOption({ font }: { font: TimelineTextFontOption }) {
  const { t } = useTranslation();
  const observe = useContext(FontPreviewObserverContext);
  const itemRef = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [ready, setReady] = useState(() => isTimelineTextFontPreviewReady(font.id));

  useEffect(() => {
    if (ready) return;
    const node = itemRef.current;
    if (!node || !observe) return;
    return observe(node, (isVisible) => {
      if (isVisible) setVisible(true);
    });
  }, [observe, ready]);

  useEffect(() => {
    if (!visible || ready) return;
    let active = true;
    void ensureTimelineTextFontPreview(font.id).then((loaded) => {
      if (active && loaded) setReady(true);
    });
    return () => {
      active = false;
    };
  }, [font.id, ready, visible]);

  const label = t(font.labelKey);
  const sample = timelineTextFontPreviewSample(font.id);

  return (
    <SelectItem ref={itemRef} value={font.id} textValue={label}>
      <span
        aria-hidden
        data-timeline-font-preview={font.id}
        data-ready={ready ? "true" : "false"}
        className={`w-8 shrink-0 text-center text-sm transition-opacity duration-150 ${
          ready ? "opacity-100" : "opacity-0"
        }`}
        style={
          ready
            ? {
                fontFamily: timelineTextFontStack(font.id),
                fontWeight: timelineTextFontNearestWeight(font.id, 400),
                fontStyle: "normal",
              }
            : undefined
        }
      >
        {sample}
      </span>
      <span className="min-w-0 truncate">{label}</span>
    </SelectItem>
  );
}

export interface TextFontSelectProps {
  value: TimelineTextFontFamily | undefined;
  disabled: boolean;
  onChange: (value: TimelineTextFontFamily) => void;
}

export function TextFontSelect({ value, disabled, onChange }: TextFontSelectProps) {
  const { t } = useTranslation();
  const selectedLabel = value ? t(timelineTextFontEntry(value).labelKey) : null;

  return (
    <Select
      value={value}
      disabled={disabled}
      onValueChange={(next) => onChange(next as TimelineTextFontFamily)}
    >
      <SelectTrigger aria-label={t("timeline.text.fontFamily")} className="h-8 w-full">
        {/* 触发器只显示名称；不把选项里的目标字体样本带进值节点。 */}
        <SelectValue>{selectedLabel}</SelectValue>
      </SelectTrigger>
      {/* position="popper" 让菜单贴着字体字段下方弹出，而不是 Radix 默认的
          item-aligned（把选中项对齐到触发器、菜单覆盖触发器上下方）。
          空间不足时由 Radix 自动翻转到上方。限高让首屏只出现少量选项，
          避免一次触发过多可见行预览；Radix 的 max-height 是内联样式，必须用 style 覆盖。 */}
      <SelectContent position="popper" style={{ maxHeight: "20rem" }}>
        <FontPreviewObserverProvider>
          {FONT_GROUPS.map((group) => (
            <SelectGroup key={group.category}>
              <SelectLabel>{t(group.labelKey)}</SelectLabel>
              {group.fonts.map((font) => (
                <FontPreviewOption key={font.id} font={font} />
              ))}
            </SelectGroup>
          ))}
        </FontPreviewObserverProvider>
      </SelectContent>
    </Select>
  );
}
