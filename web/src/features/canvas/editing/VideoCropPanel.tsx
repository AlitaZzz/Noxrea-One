/**
 * 视频画面裁剪面板。
 * 裁剪是空间操作，矩形对每一帧同样成立：裁剪框直接叠加在节点的会话视频上
 * （cropOpen 时节点挂载会话 <video>），不抓帧、不生成静态背景图。
 * 选框确定后按源像素矩形派发 crop-video-apply 事件，由视频节点走客户端管线
 * 或服务端裁剪链路。挂在节点 body 之外（露出顶部工具条），由 croppingNodeId
 * 驱动显隐。
 */
"use client";

import { clampRect as clampRectPx } from "@leosa/shared/crop-rect";
import { useCallback, useEffect, useRef, useState } from "react";

import { dispatchNodeAction } from "@/features/canvas/shared/node-action";
import { useCanvasStore } from "@/features/canvas/stores/canvas-store";
import { NODE_TITLE_HEIGHT } from "@/lib/constants";

import CropSelectionOverlay from "./CropSelectionOverlay";
import CropToolbar from "./CropToolbar";
import { useCropSelection } from "./use-crop-selection";

interface Props {
  nodeId: string;
  /** 源视频像素尺寸：确认时把比例选框换算成源像素矩形。元数据未回填时缺省
      （轮六⑦允许运行时缺失）——确认禁用、尺寸显示占位 */
  videoSize?: { w: number; h: number };
  onClose: () => void;
}

/** 比例坐标 → 源像素（四舍五入）：确认换算与尺寸展示共用同一投影 */
const toPx = (fraction: number, size: number) => Math.round(fraction * size);

export default function VideoCropPanel({ nodeId, videoSize, onClose }: Props) {
  const setModalOpen = useCanvasStore((s) => s.setModalOpen);

  const overlayRef = useRef<HTMLDivElement>(null);
  // 裁剪框相对的显示区域尺寸：ResizeObserver 跟踪 overlay 尺寸——面板打开期间
  // 元数据回填（onLoadedMeta）仍可能改变节点主体大小，一次性测量会拿到过期值
  const [displaySize, setDisplaySize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const overlay = overlayRef.current;
    if (!overlay) return;
    // clientWidth/clientHeight 是 CSS 布局尺寸，不受 React Flow 缩放影响；
    // observe 首次回调即完成初始测量，之后尺寸变化时续测
    const observer = new ResizeObserver(() => {
      setDisplaySize({ w: overlay.clientWidth, h: overlay.clientHeight });
    });
    observer.observe(overlay);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    setModalOpen(true);
    return () => { setModalOpen(false); };
  }, [setModalOpen]);

  const {
    aspect,
    crop,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    handleAspectChange,
    handleReset,
  } = useCropSelection(overlayRef, displaySize);

  const handleConfirm = useCallback(() => {
    if (!videoSize || videoSize.w < 2 || videoSize.h < 2) return;
    const rect = clampRectPx(
      {
        x: toPx(crop.x, videoSize.w),
        y: toPx(crop.y, videoSize.h),
        width: toPx(crop.w, videoSize.w),
        height: toPx(crop.h, videoSize.h),
      },
      videoSize.w,
      videoSize.h,
    );

    dispatchNodeAction(nodeId, { type: "crop-video-apply", rect });
  }, [videoSize, crop, nodeId]);

  // 信息展示：输出像素尺寸（源尺寸未就绪时占位，不产 NaN）
  const sizeReady = videoSize != null && videoSize.w >= 2 && videoSize.h >= 2;
  const sizeLabel = sizeReady
    ? `${toPx(crop.w, videoSize.w)} × ${toPx(crop.h, videoSize.h)}`
    : "– × –";

  return (
    <>
      <CropToolbar
        nodeId={nodeId}
        aspect={aspect}
        onAspectChange={handleAspectChange}
        sizeLabel={sizeLabel}
        onReset={handleReset}
        onConfirm={handleConfirm}
        confirmDisabled={!sizeReady}
        onClose={onClose}
      />

      {/* Crop overlay */}
      {/* 只覆盖视频画面区（标题栏以下）并直接叠在会话视频上：裁剪是空间操作，
          矩形对每一帧同样成立，无需冻结某一帧为背景图 */}
      <div
        ref={overlayRef}
        className="nodrag absolute z-30 pointer-events-auto rounded-lg overflow-hidden"
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        style={{ top: NODE_TITLE_HEIGHT, left: 0, right: 0, bottom: 0, cursor: "crosshair", touchAction: "none" }}
      >
        <CropSelectionOverlay crop={crop} onPointerDown={handlePointerDown} />
      </div>
    </>
  );
}
