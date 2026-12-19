/**
 * 图片裁剪面板（自实现拖拽手柄版本）。
 * 支持自由与预设比例裁剪、八向手柄调整与整体移动，
 * 确认后裁切图片并上传为新的图片节点。
 */
"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { MediaAccessImage } from "@/components/media/MediaAccessImage";
import { MediaAccessOverlay } from "@/components/media/MediaAccessOverlay";
import { useCanvasStore } from "@/features/canvas/stores/canvas-store";
import { runMediaUpload } from "@/features/canvas/upload";
import { useFileAccessUrl } from "@/lib/use-file-access-url";
import { canvasToBlob, loadMediaDimensions } from "@/lib/utils/image-utils";

import CropSelectionOverlay from "./CropSelectionOverlay";
import CropToolbar from "./CropToolbar";
import { useCropSelection } from "./use-crop-selection";

interface Props {
  src: string;
  sourceId: string;
  onClose: () => void;
}

export default function CropPanel({ src, sourceId, onClose }: Props) {
  const { t } = useTranslation();
  const setModalOpen = useCanvasStore((s) => s.setModalOpen);
  // 逻辑 URL → 最终访问地址；解析完成前不加载画布。
  // `failed` 是描述本身失败（无地址可加载），面板给出可重试的失败态而不是一片空白；
  // 元素加载失败（地址过期等）由 img.onError 走 `retrySigned`（规则 3.6）
  const { url: accessUrl, failed: accessFailed, refresh: refreshAccess, retrySigned, reloadToken } = useFileAccessUrl(src);

  const imgRef = useRef<HTMLImageElement>(null);
  const [loading, setLoading] = useState(false);
  const [imgLoaded, setImgLoaded] = useState(false);
  const [naturalSize, setNaturalSize] = useState({ w: 0, h: 0 });
  const [displaySize, setDisplaySize] = useState({ w: 0, h: 0 });
  const {
    aspect,
    crop,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    handleAspectChange,
    handleReset,
  } = useCropSelection(imgRef, displaySize);

  useEffect(() => {
    setModalOpen(true);
    let cancelled = false;
    if (accessUrl) {
      loadMediaDimensions(accessUrl, false).then(({ w, h }) => {
        if (cancelled || w === 0) return;
        setNaturalSize({ w, h });
      });
    }
    return () => { cancelled = true; setModalOpen(false); };
  }, [accessUrl, setModalOpen]);

  const handleImgLoad = useCallback(() => {
    const img = imgRef.current;
    if (!img) return;
    // Use clientWidth/clientHeight (CSS layout size, unaffected by React Flow zoom)
    setDisplaySize({ w: img.clientWidth, h: img.clientHeight });
    setImgLoaded(true);
  }, []);

  const handleConfirm = useCallback(async () => {
    if (loading || !imgRef.current) return;
    setLoading(true);
    try {
      const img = imgRef.current;
      const nw = naturalSize.w || img.naturalWidth;
      const nh = naturalSize.h || img.naturalHeight;

      const sx = Math.round(crop.x * nw);
      const sy = Math.round(crop.y * nh);
      const sw = Math.round(crop.w * nw);
      const sh = Math.round(crop.h * nh);

      const blob = await canvasToBlob(sw, sh, (ctx) => {
        ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
      });

      // 走统一上传管道：先建占位节点（本地预览），上传在后台进行；
      // 失败时管道会移除占位节点并提示，无需调用方兜底
      // 标题 = 源名（去扩展名）+ 后缀（与视频画面裁剪同一键）
      await runMediaUpload({
        items: [{ blob, filename: "crop.png", naturalWidth: sw, naturalHeight: sh, labelSuffix: t("crop.suffix", { size: `${sw}×${sh}` }) }],
        sink: { kind: "derived-node", sourceId },
      });
      setLoading(false);
      onClose();
    } catch (e) {
      console.error("Crop failed:", e);
    } finally {
      setLoading(false);
    }
  }, [loading, naturalSize, crop, sourceId, onClose, t]);

  // Info display
  const cropW = Math.round(crop.w * (naturalSize.w || displaySize.w));
  const cropH = Math.round(crop.h * (naturalSize.h || displaySize.h));

  return (
    <>
      <CropToolbar
        nodeId={sourceId}
        aspect={aspect}
        onAspectChange={handleAspectChange}
        sizeLabel={`${cropW} × ${cropH}`}
        onReset={handleReset}
        onConfirm={handleConfirm}
        confirmDisabled={loading || !imgLoaded}
        confirmLoading={loading}
        onClose={onClose}
      />

      {/* Crop overlay */}
      <div
        className="nodrag absolute inset-0 z-30 pointer-events-auto rounded-lg overflow-hidden"
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        style={{ cursor: "crosshair", touchAction: "none" }}
      >
        {/* 重新签出的地址可能与旧地址相同：以 reloadToken 重挂元素强制重新加载（规则 3.6） */}
        <MediaAccessImage
          url={accessUrl}
          reloadToken={reloadToken}
          onRetryAccess={() => { void retrySigned(); }}
          ref={imgRef}
          alt=""
          onLoad={handleImgLoad}
          className="absolute inset-0 w-full h-full"
          style={{ pointerEvents: "none", userSelect: "none" }}
        />

        {/* 描述失败：没有地址就无从裁剪，给出重试入口（元素过期重试由 onError 处理） */}
        {accessFailed && <MediaAccessOverlay onRetry={() => { void refreshAccess(); }} />}

        <CropSelectionOverlay crop={crop} onPointerDown={handlePointerDown} />
      </div>
    </>
  );
}
