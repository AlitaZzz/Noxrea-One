/**
 * 音频片段截取面板。
 *
 * 与视频片段截取面板（ClipStripPanel）同构：轨道自带波形，
 * [起点, 终点] 双手柄选区即「位置」本身——点击/拖动轨道移动就近的手柄并
 * 连续 scrub，按住选区中段可整段平移，播放被约束在选区内循环，进度以
 * 白色竖线呈现。确认后把区间交给 AudioNode 走既有的事件链路创建派生音频节点。
 *
 * 挂载位置由 CanvasOverlays 的节点级浮层用 RfNodeToolbar(Position.Bottom) 决定：
 * 浮在节点下方居中，且不随画布缩放。面板持有独立的 wavesurfer 实例
 * （节点内的实例跨组件共享不可行），打开即用、关闭即销毁。
 *
 * 波形与播放解耦（specs/canvas/canvas-audio-peaks-cache.md 规则 5.2）：波形只由 peaks
 * 渲染（wavesurfer 只当渲染器，不传 url），播放由面板自己的 `<audio>` 元素直连；
 * peaks 不可用时面板不可操作——全部交互都建立在波形时长与选区之上（规则 5.4）。
 */
"use client";

import { storageKeyOf } from "@leosa/shared/url";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { useAudioWaveformInstance } from "@/components/media/audio-waveform-instance";
import { IDLE_PROGRESS_PLAYBACK } from "@/components/media/media-playback";
import { MediaAccessError } from "@/components/media/MediaAccessError";
import { CloseOutlined } from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import IconActionButton from "@/components/ui/IconActionButton";
import { Separator } from "@/components/ui/separator";
import { useCanvasInputBlocked } from "@/features/canvas/root/CanvasInputGateContext";
import { getAudioPlaybackTime, pauseAudio } from "@/features/canvas/shared/audio-playback-registry";
import { isEditableTarget } from "@/features/canvas/shared/dom";
import { dispatchNodeAction } from "@/features/canvas/shared/node-action";
import { FRAME_TRACK_WIDTH } from "@/features/canvas/shared/track-metrics";
import TrimHandleVisual from "@/features/canvas/shared/TrimHandleVisual";
import { useAudioPeaks } from "@/lib/audio-peaks/use-audio-peaks";
import { SEEK_MARGIN_S } from "@/lib/constants";
import { useAudioElement } from "@/lib/use-audio-element";
import { useMediaPlaybackMirror } from "@/lib/use-media-playback-mirror";
import { useMediaProgress } from "@/lib/use-media-progress";
import { clamp01 } from "@/lib/utils/number";

import { clampBandPan, computeInitialRange, isOutsideLoopRange, isRangeLongEnough, MIN_RANGE_S, ratioFromClientX } from "./clip-range";
import useEscapeToClose from "./use-escape-to-close";
import usePlaybackBlocked from "./use-playback-blocked";
import { isPrimaryLeftPointerDown, startWindowPointerSession } from "./window-pointer-session";

/** 面板波形绘制高度（wavesurfer canvas）：轨道总高 40+16=56px 与视频截取
    面板的轨道（h-14）对齐，两个面板上下相邻时高度一致 */
const PANEL_WAVE_HEIGHT = 40;

/**
 * 实例视觉选项：模块常量，身份稳定（实例只随 peaks 身份重建）。面板轨道是黑底，
 * 固定白色波形；波形形态与节点内一致（细条），仅加粗加大间距——轨道放大到
 * 1000px 后 2px 条偏稀疏单薄，选区亮带对比不足。
 */
const PANEL_WAVEFORM_OPTIONS = {
  height: PANEL_WAVE_HEIGHT,
  waveColor: "#ffffff",
  barWidth: 3,
  barGap: 2,
};

/** 键盘微调步进（s）：对齐时间标签的显示精度（0.01s），Shift ×10 = 0.1s */
const AUDIO_STEP_S = 0.01;

/** band 原地点击 vs 拖动平移的位移阈值（轨道比例）：1000px 轨道下 ≈5px，
    吸收常规手抖——1px 阈值会被按下到首帧 move 间的微小抖动误判成拖动 */
const BAND_MOVE_THRESHOLD = 0.005;

interface AudioClipStripPanelProps {
  nodeId: string;
  /** 逻辑引用值：存储 key 或外部 URL；访问地址与峰值都由它派生 */
  audioRef: string;
  onClose: () => void;
}

export default function AudioClipStripPanel({ nodeId, audioRef, onClose }: AudioClipStripPanelProps) {
  const { t } = useTranslation();
  const inputBlocked = useCanvasInputBlocked();
  // 播放元素与访问地址：与节点内波形走同一解析层（描述缓存共享，不重复请求）。
  // 波形本身不消费地址——wavesurfer 只拿 peaks 渲染，不产生字节请求
  const { mediaRef, src, mediaFailed, accessFailed, refresh: refreshAccess, readTime } = useAudioElement(audioRef);
  const { peaks, duration: peaksDuration, status: peaksStatus } = useAudioPeaks(audioRef);
  // 截取接口只接受存储 key；外部 URL 可试听但不提供编辑
  const audioKey = storageKeyOf(audioRef);
  const trackRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  // 播放被浏览器拦截时置位（打开时的自动 play() 被策略拒绝等）：面板无播放
  // 控件，必须提示用户用下一次真实点击（面板内按下轨道）或方向键恢复试听
  // 元素还没有地址时（解析未完成 / 换源中）不发起 play：那只会得到一次
  // NotSupportedError，且钩子不会把它记成「被拦截」，初始化试听会静默丢失。
  // 返回 undefined 让钩子保持拦截提示，下一次真实手势（此时地址已就绪）恢复试听。
  // 地址以元素实际挂载的 src 为准：hook 暴露的是「应挂值」，提交前可能领先于元素，
  // 而 play() 读的是元素
  const play = useCallback(() => {
    const element = mediaRef.current;
    if (!element || !element.getAttribute("src")) return undefined;
    return element.play();
  }, [mediaRef]);
  const { playbackBlocked, resume, resumeIfBlocked } = usePlaybackBlocked(play);

  // 面板打开即暂停节点自身播放（避免双声叠加），并记录当时的播放位置作为
  // 选区起点——与视频片段截取面板行为一致（ref 即可：无需触发重渲染）。
  // 声明在选区初始化 effect 之前：挂载时先取到起点，peaks 命中内存缓存（首帧即
  // 就绪）时初始化仍拿得到它
  const initialPositionRef = useRef(0);
  useEffect(() => {
    pauseAudio(nodeId);
    initialPositionRef.current = getAudioPlaybackTime(nodeId);
  }, [nodeId]);

  // 拖动结束与组件卸载（Esc / 点空白）都要摘掉 window 监听：面板可能在拖动途中被卸载
  const dragCleanupRef = useRef<(() => void) | null>(null);
  // 当前拖动占用的指针 id：并发第二根指针（双指误触）不得启动第二个拖动，
  // 否则两套 applyAt 互相打架、dragCleanupRef 相互覆盖
  const dragPointerRef = useRef<number | null>(null);
  useEffect(() => () => dragCleanupRef.current?.(), []);

  // 失败归类：地址描述失败（有手动重试入口）优先，其次媒体加载失败与峰值不可用
  // （三者各有独立提示文案）。可操作判断只看前两者——峰值不可用已由 peaksReady 排除
  const failureKind = accessFailed
    ? "access"
    : mediaFailed
      ? "media"
      : peaksStatus === "unavailable"
        ? "peaks"
        : null;
  /** 地址/媒体加载失败：两者各有失败态展示，且都让面板不可操作 */
  const loadFailed = failureKind === "access" || failureKind === "media";
  // 面板的全部交互都建立在波形时长与选区之上：peaks 不可用即不可操作（规则 5.4）
  const duration = peaksDuration ?? 0;
  const peaksReady = peaksStatus === "ready" && duration > 0;

  // 区间双手柄与键盘微调目标（默认调终点）
  const [clipRange, setClipRange] = useState<{ inR: number; outR: number } | null>(null);
  const [clipHandle, setClipHandleActive] = useState<"in" | "out">("out");
  const [clipDragging, setClipDragging] = useState<null | "in" | "out" | "band">(null);

  // 区间最新值镜像：循环 tick 的 effect 依赖里没有区间值（避免拖动中重建
  // effect 的竞态），拖动/键盘在 setState 的同时更新这里，tick 每帧读到的
  // 始终是最新区间；媒体结束兜底回调也读这里拿到当前入点。
  const clipLoopRef = useRef({ inR: 0, outR: 1 });

  /** 循环约束的唯一实现：播放越出选区即折回入点。rAF tick（可见时）与
      timeupdate（隐藏标签页里 rAF 停转的后备）共用，规则只写一处防漂移 */
  const enforceLoop = useCallback((d: number) => {
    const element = mediaRef.current;
    if (!element || element.paused || element.ended) return;
    const { inR, outR } = clipLoopRef.current;
    const iT = inR * d;
    const oT = outR * d;
    if (isRangeLongEnough(iT, oT) && isOutsideLoopRange(element.currentTime, iT, oT)) {
      element.currentTime = iT;
    }
  }, [mediaRef]);

  // 循环约束每帧执行（与进度跟随共用 rAF）：进度 Hook 只在时间变化时回调，
  // 循环判定必须每帧都跑，否则出点附近的折回会延迟
  const enforceLoopFrame = useCallback(() => {
    enforceLoop(duration);
  }, [enforceLoop, duration]);

  // 播放镜像：事件 → 状态的映射与节点波形共用 `useMediaPlaybackMirror`；镜像
  // 按逻辑源记账，换源后旧源的播放态与进度在渲染期作废。时长以 peaks 为准，
  // 镜像里的媒体时长本面板不消费。附加回调在同一事件处理的 patch 之后执行，
  // 承担循环约束的隐藏标签页后备与结束续播（规则 4.5 / 5.2）
  const { mirror: playback, reportProgress } = useMediaPlaybackMirror(
    mediaRef,
    audioRef,
    IDLE_PROGRESS_PLAYBACK,
    {
      // 循环约束的隐藏标签页后备：rAF 在后台标签页停转，timeupdate 仍会到达
      timeupdate: () => {
        if (duration > 0) enforceLoop(duration);
      },
      // 选区出点在文件末尾时的循环兜底：媒体自然结束（paused/ended 置位）先于 rAF
      // 观察到 cur >= oT——enforceLoop 在 ended 瞬间已短路，循环 tick 永远看不到越界。
      // 必须监听 ended 把播放头拉回入点续播，否则试听播到文件尾就永久停止
      // （面板没有播放控件，节点按钮又被 clipActive 锁住）。
      // 区间无效（短于最小区间的音频）时不续播：播完即停，否则 ended 无条件
      // 续播会形成不受控的整文件循环，而面板没有停止控件
      ended: () => {
        const element = mediaRef.current;
        if (!element) return;
        const { inR, outR } = clipLoopRef.current;
        if (duration > 0 && isRangeLongEnough(inR * duration, outR * duration)) {
          element.currentTime = inR * duration;
          resume();
        }
      },
    },
  );
  // 播放位置（秒）：进度竖线与拖动气泡的实时来源
  const { playing, progress: current } = playback;

  // 实例只在 peaks 就绪后创建；生命周期由 peaks 身份决定（换源重建、地址轮换不触碰）
  useAudioWaveformInstance(containerRef, mediaRef, peaks, PANEL_WAVEFORM_OPTIONS);

  // 选区初始化：peaks 时长与地址都就绪后按打开时的播放位置落一次。
  // 地址也必须就绪：元素还没有 src 时写 `currentTime` 只会落到「默认起播位置」，
  // 随后的加载算法（赋 src 时触发）会把它清零——起点丢失；`play()` 同样会以
  // NotSupportedError 失败。初始化必须等到真的能播（与 peaks 就绪同属前置条件）。
  // 放在 effect 而非波形回调里，靠 operable 依赖 clipRange 非空来关闭
  // 「已可操作但选区未初始化」的窗口（见 operable 定义）。
  //
  // 一次性的语义按「逻辑源 + 元素」记账：元素由 useAudioElement 在 effect 中创建，
  // 开发态 StrictMode 的挂载—卸载—重挂会换成新元素，只按源记账会把重挂当成同一次
  // 初始化，活着的新元素既没有起点也不会自动试听。同源换代沿用当前选区（用户可能
  // 已调整），只有源变化才按打开位置重新计算。
  const initializedRef = useRef<{ source: string; element: HTMLAudioElement } | null>(null);
  useEffect(() => {
    const element = mediaRef.current;
    if (!element || !src || !peaksReady || loadFailed) return;
    const initialized = initializedRef.current;
    if (initialized?.source === audioRef && initialized.element === element) return;
    const freshSource = initialized?.source !== audioRef;
    initializedRef.current = { source: audioRef, element };
    if (freshSource) {
      const { inR, outR } = computeInitialRange(duration, initialPositionRef.current);
      setClipRange({ inR, outR });
      clipLoopRef.current = { inR, outR };
    }
    element.currentTime = clipLoopRef.current.inR * duration;
    // 播放被浏览器拦截时 resume 会置 playbackBlocked 提示，
    // 下一次按下轨道/方向键（真实手势）即恢复
    resume();
  }, [mediaRef, src, peaksReady, loadFailed, audioRef, duration, resume]);

  // 可操作 = 波形时长已知 + 没失败 + 元素真的拿到了地址：地址缺失时选区与试听
  // 都无从谈起（seek 会被之后的加载清零，play 会失败），面板保持不可交互的提示态
  const operable = peaksReady && !loadFailed && src !== null && clipRange !== null;
  const inTime = clipRange ? clipRange.inR * duration : 0;
  const outTime = clipRange ? clipRange.outR * duration : 0;
  // 选区经同一 effect 批置（setClipRange 与时长同源），operable 为真时 clipRange 必非空
  const rangeValid = operable && isRangeLongEnough(inTime, outTime);
  const progress = duration > 0 ? clamp01(current / duration) : 0;

  // Esc 关闭：与点击画布空白（取消选中后面板自动卸载）形成一致的退出路径
  useEscapeToClose(onClose);

  /** 设置某一只手柄的位置，并钳住最小区间（in 不越过 out，out 不落后于 in）。
      同步把最新区间写进 clipLoopRef：拖动中读取的是这里维护的最新值。
      返回写入后的区间，供键盘微调等调用方在钳制结果上继续操作（如 setTime） */
  const setClipHandle = useCallback(
    (which: "in" | "out", next: number) => {
      const minRangeRatio = duration > 0 ? MIN_RANGE_S / duration : 0;
      const prev = clipLoopRef.current;
      const v = which === "in"
        ? clamp01(Math.min(next, prev.outR - minRangeRatio))
        : clamp01(Math.max(next, prev.inR + minRangeRatio));
      const nextRange = which === "in" ? { ...prev, inR: v } : { ...prev, outR: v };
      setClipRange(nextRange);
      clipLoopRef.current = nextRange;
      return nextRange;
    },
    [duration],
  );

  /** 截取预览定位：音频 seek 廉价，直接写媒体元素。上钳在文件末尾前 SEEK_MARGIN_S：
      ratio 恰为 1.0 时 seek 到精确 duration 会立即触发 ended 折回入点 */
  const clipSeek = useCallback((time: number) => {
    const element = mediaRef.current;
    if (!element) return;
    const max = duration > 0 ? Math.max(0, duration - SEEK_MARGIN_S) : time;
    element.currentTime = Math.min(Math.max(0, time), max);
  }, [duration, mediaRef]);

  // ← / → 按 0.01s 步进微调当前手柄（Shift ×10 = 0.1s）：对齐时间标签显示精度
  useEffect(() => {
    if (!operable) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      // 面板打开时可能有输入框持有焦点，方向键要留给它们
      if (isEditableTarget(e.target)) return;
      // 上层浮层打开时方向键归浮层控件（与 useEscapeToClose 的输入门守卫一致），
      // 否则隐藏面板会抢走方向键、把弹窗里的滑杆等控件卡住
      if (inputBlocked) return;
      e.preventDefault();
      // 自动播放曾被拦截：keydown 是有效的用户激活，键盘微调同样恢复试听
      resumeIfBlocked();
      const step = AUDIO_STEP_S * (e.shiftKey ? 10 : 1);
      const target = (clipHandle === "in" ? clipLoopRef.current.inR : clipLoopRef.current.outR)
        + (e.key === "ArrowRight" ? step : -step) / duration;
      const nextRange = setClipHandle(clipHandle, target);
      // 与拖动逻辑一致：只有入点变化时把播放头带到新起点，
      // 调出点不挪播放头，避免循环 tick 越界折回造成「从头播放」
      if (clipHandle === "in") clipSeek(nextRange.inR * duration);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [operable, clipHandle, duration, setClipHandle, resumeIfBlocked, clipSeek, inputBlocked]);

  // 播放位置逐帧跟随 + 循环约束：进度 Hook 只在时间变化时触发渲染，循环约束走
  // 每帧回调（规则 4.5 / 5.2）。循环只在播放中运行——暂停时没有推进可言，
  // 播放头进度由 timeupdate 回填（暂停拖动只写 currentTime，seek 完成后的
  // timeupdate 才更新进度）。区间最新值经 clipLoopRef 提供，
  // 拖动期间不重建循环。时间源由 useAudioElement 提供（身份稳定），循环只在播放态切换时重启。
  useMediaProgress(readTime, playing, reportProgress, enforceLoopFrame);

  // 截取模式下的拖动：which = "in"/"out" 精确抓取手柄；"track" 点击轨道——
  // 选区外挪动该侧边界（入点左侧 → 入点、出点右侧 → 出点，与「就近」等价）；
  // "band" 按住亮带：拖动整段平移，原地点击（未移动）= 定位播放头试听。
  // 区间更新读 clipLoopRef 镜像（最新值）。
  const clipStartDrag = useCallback(
    (which: "in" | "out" | "track" | "band", e: React.PointerEvent) => {
      // 只接受主指针左键：右键 / 中键 / 额外手指放行，不建立拖拽会话
      if (!isPrimaryLeftPointerDown(e)) return;
      e.preventDefault();
      e.stopPropagation();
      if (!operable) return;
      if (dragPointerRef.current !== null) return;
      const start = ratioFromClientX(trackRef.current, e.clientX);
      if (start === null) return;
      const pointerId = e.pointerId;
      const { inR, outR } = clipLoopRef.current;
      // 选区内的按下永远由 band/端帽叠层接管（stopPropagation），轨道只看得到
      // 选区外的点击：入点左侧挪入点、出点右侧挪出点（与「就近」等价）
      const mode: "in" | "out" | "band" =
        which === "track" ? (start < inR ? "in" : "out") : which;
      const bandWidth = outR - inR;
      const startIn = inR;
      // 自动播放曾被拦截：本次按下是真实手势，顺带恢复循环试听。
      // band 模式例外：按下时还没有定位目标（原地点击在 onUp 才定位），
      // 先播后跳会有几十毫秒从旧播放头出声的错位爆音，恢复推迟到定位之后
      if (mode !== "band") resumeIfBlocked();
      dragPointerRef.current = pointerId;
      setClipDragging(mode);
      if (mode === "in" || mode === "out") setClipHandleActive(mode);

      // band 模式区分「拖动平移」与「原地点击定位」：位移越过死区才算拖动
      let bandMoved = false;
      const applyAt = (r: number) => {
        if (mode === "band") {
          const moved = Math.abs(r - start) > BAND_MOVE_THRESHOLD;
          // 死区内不改动区间：原地点击保持区间原样，只有真拖动才平移。
          // 从死区进入拖动的瞬间恢复播放：同任务内紧跟 seek，不露旧位置音
          if (moved && !bandMoved) {
            bandMoved = true;
            resumeIfBlocked();
          }
          if (!bandMoved) return;
          const latestIn = clampBandPan(startIn, r - start, bandWidth);
          const nextRange = { inR: latestIn, outR: latestIn + bandWidth };
          setClipRange(nextRange);
          clipLoopRef.current = nextRange;
          // 只有真拖动才把播放头带到新入点；原地点击交给 onUp 定位到点击处，
          // 避免按下瞬间先跳入点、松开又跳点击处的两段跳动
          clipSeek(latestIn * duration);
        } else if (mode === "in") {
          // 拖入点：播放头跟手跳到钳制后的新入点，立即试听新起点
          const nextRange = setClipHandle("in", r);
          clipSeek(nextRange.inR * duration);
        } else {
          // 拖出点不挪播放头：循环继续播到新终点再自然折回。
          // 若 seek 到终点，循环 tick 会判定越界（cur >= 终点）瞬间跳回入点，
          // 表现成每次拖动都「从头播放」
          setClipHandle("out", r);
        }
      };
      applyAt(start);
      const onMove = (ev: PointerEvent) => {
        if (ev.pointerId !== pointerId) return;
        ev.preventDefault();
        const r = ratioFromClientX(trackRef.current, ev.clientX);
        if (r !== null) applyAt(r);
      };
      let detach = () => {};
      const cleanup = () => {
        detach();
        dragPointerRef.current = null;
        dragCleanupRef.current = null;
        setClipDragging(null);
      };
      // 原地点击亮带 = 定位播放头到点击位置（选区内试听）
      const onUp = (ev: PointerEvent) => {
        if (ev.pointerId !== pointerId) return;
        cleanup();
        if (mode === "band" && !bandMoved) {
          clipSeek(start * duration);
          // resume() 未被拦截时行为就是「清除标记（no-op）+ play」，播完即停的
          // 短音频也由这里的 play 重播；若这次 play 被策略拒绝，钩子会置回
          // blocked 点亮恢复提示（手写 play().catch 会把拒绝吞成静默失效）
          resume();
        }
      };
      // pointercancel / 窗口失焦都是被系统接管的取消手势：收尾但不执行点击定位。
      // band 模式取消时定位与恢复都还没发生：补一次恢复，避免卡在 blocked 提示
      const cancelDrag = () => {
        cleanup();
        if (mode === "band") resumeIfBlocked();
      };
      const onCancel = (ev: PointerEvent) => {
        if (ev.pointerId !== pointerId) return;
        cancelDrag();
      };
      const onBlur = () => cancelDrag();
      detach = startWindowPointerSession({ onMove, onUp, onCancel, onBlur });
      dragCleanupRef.current = cleanup;
    },
    [operable, clipSeek, duration, setClipHandle, resumeIfBlocked, resume],
  );

  /** 截取确认：把选区（秒）交给节点走提取链路。
      不在这里关闭面板：节点侧通过 busy 守卫拒绝时（clip.busy 提示）面板保持
      打开、选区原样保留可重试；提取被接受后节点会清除 audioClipNodeId 关闭
      面板（与 onClose 幂等）。src 失效（清除/撤销）时宿主 memo 判空，画布会
      自动清除 audioClipNodeId 关闭面板；Esc / 点空白是通用退出路径 */
  const handleConfirm = useCallback(() => {
    if (!rangeValid || !audioKey) return;
    dispatchNodeAction(nodeId, { type: "extract-audio-clip", start: inTime, end: outTime });
  }, [rangeValid, audioKey, nodeId, inTime, outTime]);

  const clipHandleRenderer = (which: "in" | "out", ratio: number) => (
    <div
      className="pointer-events-auto absolute inset-y-0"
      style={{ left: `${ratio * 100}%` }}
    >
      <div
        className="nodrag nopan group/trim absolute top-0 h-full w-3.5 -translate-x-1/2 cursor-ew-resize touch-none"
        onPointerDown={(e) => clipStartDrag(which, e)}
      >
        {clipDragging === which && (
          <div
            className="absolute bottom-full left-1/2 mb-1 -translate-x-1/2 rounded-md bg-popover px-2 py-0.5 text-xs tabular-nums text-popover-foreground shadow-md"
          >
            {(ratio * duration).toFixed(2)}s          </div>
        )}
        {/* 可见条与时间线裁剪把手同款；轨道固定黑底，tone="media" 固定白色 */}
        <TrimHandleVisual
          active={clipDragging === which}
          muted={clipHandle !== which}
          tone="media"
        />
      </div>
    </div>
  );

  // 整块面板不透明：轨道与操作区共用黑色背板，避免按钮直接透出画布内容
  return (
    <Card className="nodrag nopan nowheel pointer-events-auto flex flex-row items-center gap-3 rounded-2xl p-2">
      {/* 左组：✗ 关闭 + 标题 */}
      <div className="flex shrink-0 items-center gap-1">
        <Button size="icon" variant="ghost" onClick={onClose} ><CloseOutlined /></Button>
        <span className="text-[13px] text-foreground">{t("clip.menu")}</span>
      </div>

      <Separator orientation="vertical" className="h-5 self-center" />

      {/* 波形轨道：wavesurfer 与选区叠层共用同一坐标系（轨道全宽） */}
      <div
        ref={trackRef}
        className="relative cursor-ew-resize touch-none overflow-visible"
        style={{ width: FRAME_TRACK_WIDTH, height: PANEL_WAVE_HEIGHT + 16 }}
        onPointerDown={operable ? (e) => clipStartDrag("track", e) : undefined}
      >
        {/* 视觉层统一裁剪进轨道圆角：背景/波形/压暗/选区不得溢出圆角；
            overflow-visible 留给端帽与面板浮层 */}
        <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-lg">
          <div className="absolute inset-0 bg-black" />
          <div
            ref={containerRef}
            className="audio-waveform-panel absolute inset-x-0 top-2"
            style={{ opacity: peaksReady ? 1 : 0 }}
          />

          {/* 压暗层：选区之外的一切（含两端），与选区框边缘严丝合缝 */}
          {clipRange && (
            <>
              <div className="pointer-events-none absolute inset-0 z-10">
                <div
                  className="absolute inset-y-0 left-0 bg-black/55"
                  style={{ width: `${clipRange.inR * 100}%` }}
                />
                <div
                  className="absolute inset-y-0 right-0 bg-black/55"
                  style={{ width: `${(1 - clipRange.outR) * 100}%` }}
                />
              </div>
              {/* 中段整体可拖动：拖动平移区间（时长不变），原地点击定位播放头；
                  端帽 z-30 优先接管两端 */}
              <div className="pointer-events-none absolute inset-0 z-10">
                <div
                  className={`pointer-events-auto nodrag nopan absolute inset-y-0 touch-none ${clipDragging === "band" ? "cursor-grabbing" : "cursor-grab"}`}
                  style={{ left: `${clipRange.inR * 100}%`, width: `${(clipRange.outR - clipRange.inR) * 100}%` }}
                  onPointerDown={(e) => clipStartDrag("band", e)}
                >
                  <div
                    className="absolute inset-0 rounded-lg border-2 border-white bg-white/15"
                  />
                  <div className="absolute inset-0 flex items-center justify-center">
                    <span
                      className="rounded-md bg-popover px-2 py-0.5 text-xs tabular-nums text-popover-foreground shadow-md"
                    >
                      {((clipRange.outR - clipRange.inR) * duration).toFixed(2)}s
                    </span>
                  </div>
                </div>
              </div>
              {/* 播放进度竖线：循环试听当前位置的细线标记（只展示，不接管指针） */}
              <div className="pointer-events-none absolute inset-0 z-20">
                <div
                  className="absolute inset-y-0 w-0.5 -translate-x-1/2 rounded-full bg-white/90"
                  style={{ left: `${progress * 100}%` }}
                />
              </div>
            </>
          )}
        </div>
        {/* 区间双手柄：白色端帽，z-30 压过着色层；端帽伸出轨道边缘，不参与圆角裁剪 */}
        {clipRange && (
          <div className="pointer-events-none absolute inset-0 z-30 overflow-visible">
            {clipHandleRenderer("in", clipRange.inR)}
            {clipHandleRenderer("out", clipRange.outR)}
          </div>
        )}

        {/* 面板级提示（互斥场景共用样式，合并渲染）：
            未就绪 → 加载中 / 失败或峰值不可用的不可用；已就绪但自动播放被拦 → 恢复提示。
            blocked 而面板又变为不可操作时（如加载失败）按不可用文案显示 */}
        {(!operable || playbackBlocked) && (
          <div className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center text-xs text-white/60">
            {failureKind === "access" ? (
              // 描述失败：音频地址永远拿不到，停在「加载中」会看起来像卡死
              <div className="pointer-events-auto">
                <MediaAccessError compact onRetry={() => { void refreshAccess(); }} />
              </div>
            ) : operable && playbackBlocked
              ? t("clip.autoplayBlocked")
              : failureKind === "peaks"
                ? t("clip.peaksUnavailable")
                : failureKind
                  ? t("clip.unavailable")
                  : t("clip.loading")}
          </div>
        )}
      </div>

      <Separator orientation="vertical" className="h-5 self-center" />

      {/* 确认：反色 ↑（与其它编辑工具栏一致） */}
      <IconActionButton onClick={handleConfirm} disabled={!rangeValid || !audioKey} />
    </Card>
  );
}
