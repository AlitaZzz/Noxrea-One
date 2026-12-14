/**
 * 时间线导出视频编码配置（10.17.4）。
 *
 * 能力探测与真实编码必须共用同一个 `hardwareAcceleration` 取值：Chromium 把
 * `prefer-hardware` 当作硬性要求，没有硬件 H.264 编码器时 `isConfigSupported`
 * 直接判不支持，mediabunny 会在首帧编码时抛错；若探测使用默认值而编码强制
 * 硬件，就会出现「探测通过、导出渲染失败」。统一使用 `no-preference`，由浏览器
 * 在有硬件编码器时选用硬件、无硬件时回退软件。
 */
import { CanvasSource, Quality, type VideoEncodingConfig } from "mediabunny";

export const TIMELINE_VIDEO_HARDWARE_ACCELERATION = "no-preference" as const;

export interface TimelineVideoCapabilityOptions {
  width: number;
  height: number;
  frameRate: number;
  hardwareAcceleration: typeof TIMELINE_VIDEO_HARDWARE_ACCELERATION;
  /** 与编码档位一致的目标码率质量 */
  quality: Quality;
}

function videoQuality(videoBitrate: number): Quality {
  return new Quality({ bitrate: videoBitrate, bitrateMode: "variable" });
}

/**
 * `canEncodeVideo("avc", …)` 的探测参数。宽高、帧率与码率质量必须与真实编码
 * 输入/规格一致：码率决定 AVC level，与尺寸共同参与 Chromium 的能力判定；
 * 面板闸门与导出预检经本函数取值，编码配置经 `timelineVideoEncodingOptions`
 * 复用同一码率质量与硬件加速取值（宽高与帧率由 CanvasSource/视频轨消费），
 * 禁止在调用点另写参数。
 */
export function timelineVideoCapabilityOptions(
  width: number,
  height: number,
  frameRate: number,
  videoBitrate: number,
): TimelineVideoCapabilityOptions {
  return {
    width,
    height,
    frameRate,
    hardwareAcceleration: TIMELINE_VIDEO_HARDWARE_ACCELERATION,
    quality: videoQuality(videoBitrate),
  };
}

/** 导出用 H.264 编码配置（码率按导出档位传入）。 */
export function timelineVideoEncodingOptions(videoBitrate: number): VideoEncodingConfig {
  return {
    codec: "avc",
    quality: videoQuality(videoBitrate),
    keyFrameInterval: 2,
    hardwareAcceleration: TIMELINE_VIDEO_HARDWARE_ACCELERATION,
  };
}

/**
 * 导出视频源。编码配置只能经本工厂产生，`render.ts` 不得自行构造 `CanvasSource`，
 * 避免调用点再次偏离探测参数（回归测试见 `export-encoding.test.ts` 与架构约束测试）。
 */
export function createTimelineVideoSource(
  canvas: HTMLCanvasElement,
  videoBitrate: number,
): CanvasSource {
  return new CanvasSource(canvas, timelineVideoEncodingOptions(videoBitrate));
}
