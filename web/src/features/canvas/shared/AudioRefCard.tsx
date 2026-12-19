/**
 * 参考区「音频」缩略卡片（视频 / 文本生成面板共用）。
 *
 * 展示音频 label、角标编号（音频N），悬停显示播放 / 停止图标，
 * 移出或播完自动停止且下次从头播放；支持音频之间的拖拽排序与 ✕ 断开连线。
 */
"use client";

import { memo, useCallback, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { IDLE_PLAYBACK, type PlaybackMirror } from "@/components/media/media-playback";
import { PlayIcon, StopIcon, WaveIcon } from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useCanvasStore } from "@/features/canvas/stores/canvas-store";
import { managedFileUrl } from "@/lib/file-url";
import { useElementMirror } from "@/lib/use-element-mirror";
import { useFileAccessUrl } from "@/lib/use-file-access-url";

import { ReferenceIndexBadge, ReferenceRemoveButton } from "./ReferenceCardChrome";
import { disconnectReferenceEdge, useRevealCanvasNode } from "./reveal-node";
import { useRefCardDrag } from "./use-ref-card-drag";

export interface AudioRefCardProps {
  /** 上游音频参考（节点 id / 音频引用：存储 key 或外部 URL / 展示名） */
  audio: { id: string; src: string; label: string };
  /** 生成面板所属节点 id（用于 ✕ 断开对应连线） */
  nodeId: string;
  /** 在同类型参考中的序号（0-based），用于角标与 @ 引用编号 */
  index: number;
  /** 拖放排序回调（dragged / target 均为音频 src） */
  onReorder: (dragged: string, target: string) => void;
  /** 上报自身拖拽状态（父级聚合后经 dragActive 回传，用于抑制其它卡片预览） */
  onDragStateChange?: (dragging: boolean) => void;
}

function AudioRefCard({
  audio,
  nodeId,
  index,
  onReorder,
  onDragStateChange,
}: AudioRefCardProps) {
  const { t } = useTranslation();
  const reveal = useRevealCanvasNode();
  const [hovered, setHovered] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const { dragOver, dragHandlers } = useRefCardDrag({
    value: audio.src,
    kind: "audio",
    onReorder,
    onDragStateChange,
  });
  // signed 地址过期时重新描述一次并让元素重挂（规则 3.6）；stream/外部地址无重试意义
  const { url: audioUrl, retrySigned, reloadToken } = useFileAccessUrl(managedFileUrl(audio.src));
  // 播放态与元素身份绑定：重挂后新元素暂停在 0，不会触发 pause 事件把旧镜像清掉，
  // 不复位就会出现「图标是停止、实际没在播」的假播放态（见 useElementMirror）
  const elementIdentity = `${reloadToken}:${audioUrl ?? ""}`;
  const [playback, patchPlayback] = useElementMirror<PlaybackMirror>(elementIdentity, IDLE_PLAYBACK);
  const { playing } = playback;
  const setPlaying = useCallback(
    (value: boolean) => patchPlayback({ playing: value }),
    [patchPlayback],
  );

  const stop = useCallback(() => {
    const el = audioRef.current;
    if (el) {
      el.pause();
      el.currentTime = 0; // 下次从头播放
    }
    setPlaying(false);
  }, [setPlaying]);

  const toggle = useCallback(() => {
    const el = audioRef.current;
    if (!el) return;
    if (playing) {
      stop();
    } else {
      el.currentTime = 0;
      void el.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
    }
  }, [playing, setPlaying, stop]);

  return (
    <Card
      className={`group relative flex h-14 w-14 flex-row items-center justify-center rounded-md border-border bg-accent p-0 shadow-none transition-shadow cursor-grab active:cursor-grabbing ${dragOver ? "ring-2 ring-white shadow-lg" : ""}`}
      draggable
      onDoubleClick={() => {
        const s = useCanvasStore.getState();
        const n = s.nodes.find((x) => x.id === audio.id);
        if (n) reveal(n);
      }}
      {...dragHandlers}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => {
        setHovered(false);
        if (playing) stop();
      }}
    >
      <WaveIcon className="pointer-events-none size-4 text-foreground" />
      <ReferenceIndexBadge>{t("common.refAudioLabel", { index: index + 1 })}</ReferenceIndexBadge>
      {/* 悬停时覆盖中央的播放/停止图标，点击可播放 */}
      {hovered && (
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          aria-label={playing ? t("common.stop") : t("common.play")}
          className="absolute inset-0 m-auto rounded-full bg-black/50 p-0 text-white/70 hover:bg-black/70 hover:text-white"
          onClick={(e) => {
            e.stopPropagation();
            toggle();
          }}
        >
          {playing ? (
            <StopIcon className="size-3" />
          ) : (
            <PlayIcon className="size-3" />
          )}
        </Button>
      )}
      {/* 播放中不悬停时也显示停止图标，便于随时停止 */}
      {playing && !hovered && (
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          aria-label={t("common.stop")}
          className="absolute inset-0 m-auto rounded-full bg-black/50 p-0 text-white/70 hover:bg-black/70 hover:text-white"
          onClick={(e) => {
            e.stopPropagation();
            stop();
          }}
        >
          <StopIcon className="size-3" />
        </Button>
      )}
      <ReferenceRemoveButton
        ariaLabel={t("common.delete")}
        onRemove={() => disconnectReferenceEdge(nodeId, audio.id)}
      />
      <audio
        key={reloadToken}
        ref={audioRef}
        src={audioUrl}
        preload="none"
        onError={() => { void retrySigned(); }}
        onEnded={() => setPlaying(false)}
        onPause={() => {
          if (audioRef.current && audioRef.current.currentTime === 0) setPlaying(false);
        }}
      />
    </Card>
  );
}

export default memo(AudioRefCard);
