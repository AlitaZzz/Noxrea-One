/**
 * 画布加载状态（画布门页）。
 * 中央为星尘汇聚成实体 Leosa 的 Canvas 动效，下方展示「正在进入画布」与阶段副标题。
 * failed 时展示失败文案与重试按钮（设置拉取失败）。
 *
 * 可访问性：role="status" + aria-label 声明完整语义文本供屏幕阅读器朗读；
 * 视觉动效与标题容器标记 aria-hidden 防止重复朗读，失败重试区保持可访问。
 * 样式类名前缀 canvas-loader-，定义在 styles/globals.css。
 */
"use client";

import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";

import CanvasEntryParticles from "./CanvasEntryParticles";

interface Props {
  /** 设置拉取失败：展示失败文案与重试按钮 */
  failed?: boolean;
  /** 重试回调（failed 时提供） */
  onRetry?: () => void;
  /** 入场动画落定回调（父级据此决定何时放行画布） */
  onAnimationComplete?: () => void;
}

export default function CanvasLoader({ failed = false, onRetry, onAnimationComplete }: Props) {
  const { t } = useTranslation();
  return (
    <div
      className="fixed inset-0 z-50 overflow-hidden bg-background"
      role="status"
      aria-live="polite"
      aria-label={t("canvas.enteringAria", { entering: t("canvas.entering"), sub: t("canvas.enteringSub") })}
    >
      <div aria-hidden className="absolute inset-0 overflow-hidden">
        <CanvasEntryParticles onComplete={onAnimationComplete} />
        <div className="canvas-loader-copy">
          <div className="cl-title">{t("canvas.entering")}</div>
          <div className="cl-sub">{t("canvas.enteringSub")}</div>
        </div>
      </div>

      {failed && onRetry && (
        <div className="canvas-loader-error">
          <span className="text-sm text-muted-foreground">{t("canvas.loadFailed")}</span>
          <Button size="sm" onClick={onRetry}>
            {t("canvas.retry")}
          </Button>
        </div>
      )}
    </div>
  );
}
