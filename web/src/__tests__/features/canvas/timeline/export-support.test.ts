// @vitest-environment jsdom
/**
 * 导出能力探测矩阵（10.34.4）：编辑器打开时按分辨率 × 预设画质枚举，
 * 确认时按最终设置精确探测；两者与编码参数同源，不检查编解码器名称。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const media = vi.hoisted(() => ({
  canEncodeAudio: vi.fn(),
  canEncodeVideo: vi.fn(),
  registerAacEncoder: vi.fn(),
}));

const encoding = vi.hoisted(() => ({
  timelineVideoCapabilityOptions: vi.fn(
    (width: number, height: number, frameRate: number, bitrate: number) => ({
      width,
      height,
      frameRate,
      bitrate,
    }),
  ),
  createTimelineVideoSource: vi.fn(),
}));

vi.mock("@mediabunny/aac-encoder", () => ({
  registerAacEncoder: media.registerAacEncoder,
}));
vi.mock("mediabunny", async (importOriginal) => ({
  ...await importOriginal<typeof import("mediabunny")>(),
  canEncodeAudio: media.canEncodeAudio,
  canEncodeVideo: media.canEncodeVideo,
}));
vi.mock("@/features/canvas/timeline/export/encoding", () => ({
  createTimelineVideoSource: encoding.createTimelineVideoSource,
  timelineVideoCapabilityOptions: encoding.timelineVideoCapabilityOptions,
}));
vi.mock("@/entities/asset", () => ({ uploadMany: vi.fn() }));
vi.mock("@/lib/file-access", () => ({
  resolveMediaUrlWithRetry: vi.fn(),
  throwIfAborted: vi.fn(),
}));
vi.mock("@/lib/utils/image-utils", () => ({ loadMediaDimensions: vi.fn() }));
vi.mock("@/features/canvas/timeline/audio/pitch-stretch-engine", () => ({
  createPitchStretchEngine: vi.fn(),
}));
vi.mock("@/features/canvas/timeline/text/font-loader", () => ({
  ensureTimelineTextFonts: vi.fn(),
  timelineTextFontRequestsOf: vi.fn(),
}));
vi.mock("@/features/canvas/timeline/text/text-layout", () => ({
  cachedTimelineTextLayout: vi.fn(),
}));
vi.mock("@/features/canvas/timeline/text/text-renderer", () => ({
  renderTimelineTextLayout: vi.fn(),
}));

import {
  checkTimelineExportSettingsSupport,
  checkTimelineExportSupport,
} from "@/features/canvas/timeline/export/render";

interface CapabilityOptions {
  width: number;
  height: number;
  frameRate: number;
  bitrate: number;
}

beforeEach(() => {
  media.canEncodeAudio.mockReset();
  media.canEncodeVideo.mockReset();
  encoding.timelineVideoCapabilityOptions.mockClear();
});

describe("时间线导出能力探测", () => {
  it("编辑器打开时按分辨率 × 预设画质返回支持矩阵", async () => {
    media.canEncodeAudio.mockResolvedValue(true);
    media.canEncodeVideo.mockImplementation(async (
      _codec: string,
      options: CapabilityOptions,
    ) => options.bitrate !== 8_000_000 && options.bitrate !== 1_500_000);

    const support = await checkTimelineExportSupport(1920, 1080, 30);

    expect(support).toEqual({
      "1080p": ["standard", "small"],
      "720p": ["high", "standard"],
    });
    expect(media.canEncodeAudio).toHaveBeenCalledTimes(1);
    expect(media.canEncodeVideo).toHaveBeenCalledTimes(6);
    expect(media.canEncodeVideo.mock.calls.map((call) => call[1].bitrate)).toEqual([
      8_000_000,
      3_500_000,
      2_000_000,
      5_000_000,
      2_500_000,
      1_500_000,
    ]);
    expect(media.canEncodeVideo.mock.calls[0][1]).toMatchObject({
      width: 1920,
      height: 1080,
      frameRate: 30,
    });
    expect(media.canEncodeVideo.mock.calls[3][1]).toMatchObject({
      width: 1280,
      height: 720,
      frameRate: 30,
    });
  });

  it("AAC 不支持时返回空矩阵", async () => {
    media.canEncodeAudio.mockResolvedValue(false);
    media.canEncodeVideo.mockResolvedValue(true);

    await expect(checkTimelineExportSupport(1920, 1080, 30)).resolves.toEqual({
      "1080p": [],
      "720p": [],
    });
  });

  it("确认探测使用最终分辨率尺寸与有效码率", async () => {
    media.canEncodeAudio.mockResolvedValue(true);
    media.canEncodeVideo.mockResolvedValue(true);

    await expect(checkTimelineExportSettingsSupport(1920, 1080, 24, {
      resolution: "720p",
      quality: "custom",
      customBitrate: 4_200_000,
    })).resolves.toBe("supported");

    expect(media.canEncodeVideo).toHaveBeenCalledExactlyOnceWith("avc", {
      width: 1280,
      height: 720,
      frameRate: 24,
      bitrate: 4_200_000,
    });
  });

  it("确认探测不支持时返回 unsupported", async () => {
    media.canEncodeAudio.mockResolvedValue(true);
    media.canEncodeVideo.mockResolvedValue(false);

    await expect(checkTimelineExportSettingsSupport(1920, 1080, 30, {
      resolution: "1080p",
      quality: "small",
    })).resolves.toBe("unsupported");
  });

  it("无效自定义设置不进入能力探测", async () => {
    media.canEncodeAudio.mockResolvedValue(true);
    media.canEncodeVideo.mockResolvedValue(true);

    await expect(checkTimelineExportSettingsSupport(1920, 1080, 30, {
      resolution: "1080p",
      quality: "custom",
      customBitrate: 3_550_000,
    })).resolves.toBe("unsupported");

    expect(media.canEncodeVideo).not.toHaveBeenCalled();
  });
});
