/**
 * 裁剪选框的可视层（图片 / 视频裁剪共用）：压暗框外区域、三分网格、移动区与八向手柄。
 * 不包含覆盖层容器与指针事件绑定（由各面板按自身测量目标接入）。
 */
"use client";

import type { CSSProperties, PointerEvent as ReactPointerEvent } from "react";

import type { CropHandle, CropRect } from "./crop-selection";

const handleStyle: CSSProperties = {
  position: "absolute",
  width: 10,
  height: 10,
  background: "#fff",
  border: "1.5px solid var(--primary)",
  borderRadius: 3,
  pointerEvents: "auto",
  cursor: "pointer",
};

interface Props {
  crop: CropRect;
  onPointerDown: (e: ReactPointerEvent, handle: CropHandle) => void;
}

export default function CropSelectionOverlay({ crop, onPointerDown }: Props) {
  return (
    <>
      {/* 裁剪框的 9999px 投影负责压暗框外区域，框内保持原始亮度（裁剪结果预览）；
          不另铺全幅遮罩，否则框内会被二次压暗 */}
      <div
        className="absolute pointer-events-none shadow-[0_0_0_9999px_rgb(0_0_0_/_50%)]"
        style={{
          left: `${crop.x * 100}%`,
          top: `${crop.y * 100}%`,
          width: `${crop.w * 100}%`,
          height: `${crop.h * 100}%`,
          border: "1.5px solid #fff",
        }}
      >
        {/* Rule of thirds：细线加轻微投影，明亮画面下仍可辨 */}
        <div className="absolute inset-0 pointer-events-none drop-shadow-[0_1px_1px_rgba(0,0,0,0.55)]">
          <div className="absolute top-1/3 left-0 right-0 h-px bg-white/30" />
          <div className="absolute top-2/3 left-0 right-0 h-px bg-white/30" />
          <div className="absolute left-1/3 top-0 bottom-0 w-px bg-white/30" />
          <div className="absolute left-2/3 top-0 bottom-0 w-px bg-white/30" />
        </div>
      </div>

      {/* Crop area - move handle */}
      <div
        className="absolute cursor-move"
        style={{
          left: `${crop.x * 100}%`,
          top: `${crop.y * 100}%`,
          width: `${crop.w * 100}%`,
          height: `${crop.h * 100}%`,
          pointerEvents: "auto",
        }}
        onPointerDown={(e) => onPointerDown(e, "move")}
      />

      {/* 8 resize handles：四角 + 四边 */}
      <div onPointerDown={(e) => onPointerDown(e, "nw")} style={{ ...handleStyle, left: `${crop.x * 100}%`, top: `${crop.y * 100}%`, transform: "translate(-50%, -50%)", cursor: "nw-resize" }} />
      <div onPointerDown={(e) => onPointerDown(e, "ne")} style={{ ...handleStyle, left: `${(crop.x + crop.w) * 100}%`, top: `${crop.y * 100}%`, transform: "translate(-50%, -50%)", cursor: "ne-resize" }} />
      <div onPointerDown={(e) => onPointerDown(e, "sw")} style={{ ...handleStyle, left: `${crop.x * 100}%`, top: `${(crop.y + crop.h) * 100}%`, transform: "translate(-50%, -50%)", cursor: "sw-resize" }} />
      <div onPointerDown={(e) => onPointerDown(e, "se")} style={{ ...handleStyle, left: `${(crop.x + crop.w) * 100}%`, top: `${(crop.y + crop.h) * 100}%`, transform: "translate(-50%, -50%)", cursor: "se-resize" }} />
      <div onPointerDown={(e) => onPointerDown(e, "n")} style={{ ...handleStyle, left: `${(crop.x + crop.w / 2) * 100}%`, top: `${crop.y * 100}%`, transform: "translate(-50%, -50%)", cursor: "n-resize" }} />
      <div onPointerDown={(e) => onPointerDown(e, "s")} style={{ ...handleStyle, left: `${(crop.x + crop.w / 2) * 100}%`, top: `${(crop.y + crop.h) * 100}%`, transform: "translate(-50%, -50%)", cursor: "s-resize" }} />
      <div onPointerDown={(e) => onPointerDown(e, "w")} style={{ ...handleStyle, left: `${crop.x * 100}%`, top: `${(crop.y + crop.h / 2) * 100}%`, transform: "translate(-50%, -50%)", cursor: "w-resize" }} />
      <div onPointerDown={(e) => onPointerDown(e, "e")} style={{ ...handleStyle, left: `${(crop.x + crop.w) * 100}%`, top: `${(crop.y + crop.h / 2) * 100}%`, transform: "translate(-50%, -50%)", cursor: "e-resize" }} />
    </>
  );
}
