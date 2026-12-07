import { Quality } from "mediabunny";
import { describe, expect, it, vi } from "vitest";

import {
  createTimelineVideoSource,
  TIMELINE_VIDEO_HARDWARE_ACCELERATION,
  timelineVideoCapabilityOptions,
  timelineVideoEncodingOptions,
} from "@/features/canvas/timeline/export/encoding";
import { frameRateToNumber, TIMELINE_DEFAULT_FRAME_RATE } from "@/features/canvas/timeline/model";

// 只替换 CanvasSource（拦截构造参数），Quality 等其余导出保持真实实现
const { canvasSourceCtor } = vi.hoisted(() => ({ canvasSourceCtor: vi.fn() }));

vi.mock("mediabunny", async (importOriginal) => {
  const actual = await importOriginal<typeof import("mediabunny")>();
  return {
    ...actual,
    CanvasSource: class {
      constructor(...args: unknown[]) {
        canvasSourceCtor(...args);
      }
    },
  };
});

describe("时间线导出编码配置", () => {
  it("统一使用 no-preference：无硬件 H.264 编码器时由浏览器回退软件编码", () => {
    // 10.17.4 回归：prefer-hardware 在无硬件编码器的环境会被判不支持，
    // 而能力探测使用默认值，会造成「探测通过、导出渲染失败」
    expect(TIMELINE_VIDEO_HARDWARE_ACCELERATION).toBe("no-preference");
  });

  it("能力探测与编码配置共用同一硬件加速取值", () => {
    const capability = timelineVideoCapabilityOptions(1920, 1080, 30, 3_500_000);
    const encoding = timelineVideoEncodingOptions(3_500_000);

    expect(capability.hardwareAcceleration).toBe(TIMELINE_VIDEO_HARDWARE_ACCELERATION);
    expect(encoding.hardwareAcceleration).toBe(TIMELINE_VIDEO_HARDWARE_ACCELERATION);
    expect(capability.hardwareAcceleration).not.toBe("prefer-hardware");
    expect(encoding.hardwareAcceleration).not.toBe("prefer-hardware");
  });

  it("探测参数与导出档位的宽高、帧率、码率质量一致", () => {
    const capability = timelineVideoCapabilityOptions(1280, 720, 24, 2_500_000);
    expect(capability).toMatchObject({
      width: 1280,
      height: 720,
      frameRate: 24,
    });
    // 码率决定 AVC level，探测必须与编码配置使用同档位质量，不能退化为默认质量
    expect(capability.quality).toBeInstanceOf(Quality);
    expect(capability.quality).toEqual(timelineVideoEncodingOptions(2_500_000).quality);
  });

  it("能力探测帧率直接取文档帧率，不固定 30", () => {
    for (const fps of [
      { numerator: 24, denominator: 1 },
      { numerator: 25, denominator: 1 },
      TIMELINE_DEFAULT_FRAME_RATE,
      { numerator: 60, denominator: 1 },
      { numerator: 120, denominator: 1 },
    ] as const) {
      expect(timelineVideoCapabilityOptions(1920, 1080, frameRateToNumber(fps), 3_500_000))
        .toMatchObject({ frameRate: frameRateToNumber(fps) });
    }
  });

  it("编码配置固定 H.264、2 秒关键帧与档位码率质量", () => {
    const options = timelineVideoEncodingOptions(2_500_000);
    expect(options).toMatchObject({ codec: "avc", keyFrameInterval: 2 });
    expect(options.quality).toBeInstanceOf(Quality);
  });

  it("导出视频源只经工厂创建，构造参数即共享编码配置", () => {
    const canvas = {} as HTMLCanvasElement;
    createTimelineVideoSource(canvas, 2_500_000);

    expect(canvasSourceCtor).toHaveBeenCalledExactlyOnceWith(
      canvas,
      timelineVideoEncodingOptions(2_500_000),
    );
  });
});
