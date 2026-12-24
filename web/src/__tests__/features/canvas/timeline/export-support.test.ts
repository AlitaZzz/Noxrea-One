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
vi.mock("@/lib/file-access", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/file-access")>(),
  resolveMediaUrlWithRetry: vi.fn(),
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
  prepareTimelineExport,
} from "@/features/canvas/timeline/export/render";
import {
  createEmptyTimelineData,
  createTimelineClipTransform,
  type TimelineNodeData,
  type TimelineVideoTrack,
} from "@/features/canvas/timeline/model";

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

  it("prepareTimelineExport 在准备阶段取消立即以中止原因拒绝，不等待能力探测", async () => {
    let resolveAudio!: (ok: boolean) => void;
    let resolveVideo!: (ok: boolean) => void;
    media.canEncodeAudio.mockReturnValue(new Promise<boolean>((resolve) => { resolveAudio = resolve; }));
    media.canEncodeVideo.mockReturnValue(new Promise<boolean>((resolve) => { resolveVideo = resolve; }));
    const controller = new AbortController();

    const preparing = prepareTimelineExport(
      visualTimelineData(),
      { resolution: "1080p", quality: "standard" },
      controller.signal,
    );
    await vi.waitFor(() => expect(media.canEncodeVideo).toHaveBeenCalledTimes(1));
    controller.abort();

    await expect(preparing).rejects.toMatchObject({ name: "AbortError" });
    // 晚到的探测结果继续完成但不改变已拒绝的等待
    resolveAudio(true);
    resolveVideo(false);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  it("prepareTimelineExport 在 AAC 准备期间取消后不再启动能力探测", async () => {
    // 先完成一次矩阵探测，确保 AAC 注册已就绪，使取消稳定发生在探测续段前，
    // 不依赖用例执行顺序或动态导入完成时序。
    media.canEncodeAudio.mockResolvedValue(false);
    media.canEncodeVideo.mockResolvedValue(false);
    await checkTimelineExportSupport(1920, 1080, 30);
    media.canEncodeAudio.mockReset();
    media.canEncodeVideo.mockReset();
    media.canEncodeAudio.mockResolvedValue(true);
    media.canEncodeVideo.mockResolvedValue(true);
    const controller = new AbortController();

    const preparing = prepareTimelineExport(
      visualTimelineData(),
      { resolution: "1080p", quality: "standard" },
      controller.signal,
    );
    controller.abort();

    await expect(preparing).rejects.toMatchObject({ name: "AbortError" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(media.canEncodeAudio).not.toHaveBeenCalled();
    expect(media.canEncodeVideo).not.toHaveBeenCalled();
  });

  it("prepareTimelineExport 在准备阶段取消后丢弃能力探测晚到异常", async () => {
    let rejectAudio!: (error: unknown) => void;
    let rejectVideo!: (error: unknown) => void;
    media.canEncodeAudio.mockReturnValue(new Promise<boolean>((_resolve, reject) => { rejectAudio = reject; }));
    media.canEncodeVideo.mockReturnValue(new Promise<boolean>((_resolve, reject) => { rejectVideo = reject; }));
    const controller = new AbortController();

    const preparing = prepareTimelineExport(
      visualTimelineData(),
      { resolution: "1080p", quality: "standard" },
      controller.signal,
    );
    await vi.waitFor(() => expect(media.canEncodeVideo).toHaveBeenCalledTimes(1));
    controller.abort();

    await expect(preparing).rejects.toMatchObject({ name: "AbortError" });
    rejectAudio(new Error("late audio failure"));
    rejectVideo(new Error("late video failure"));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  it("prepareTimelineExport 对已中止信号优先于计划校验以中止结算", async () => {
    const controller = new AbortController();
    controller.abort();

    await expect(prepareTimelineExport(
      createEmptyTimelineData("准备取消测试"),
      { resolution: "1080p", quality: "standard" },
      controller.signal,
    )).rejects.toMatchObject({ name: "AbortError" });
  });

  it("prepareTimelineExport 对已中止信号不进入有效时间线的能力探测", async () => {
    const controller = new AbortController();
    controller.abort();

    await expect(prepareTimelineExport(
      visualTimelineData(),
      { resolution: "1080p", quality: "standard" },
      controller.signal,
    )).rejects.toMatchObject({ name: "AbortError" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(media.canEncodeVideo).not.toHaveBeenCalled();
    expect(media.canEncodeAudio).not.toHaveBeenCalled();
  });
});

function visualTimelineData(): TimelineNodeData {
  const empty = createEmptyTimelineData("准备取消测试");
  const track = empty.tracks.find((item) => item.kind === "video") as TimelineVideoTrack;
  return {
    ...empty,
    sources: [{
      id: "source-image",
      src: `01900000-0000-7000-8000-000000000001/aa/${"1".repeat(64)}`,
      label: "image",
      kind: "image",
      width: 1080,
      height: 1920,
    }],
    tracks: empty.tracks.map((item) => item === track
      ? {
        ...track,
        clips: [{
          id: "clip-image",
          sourceId: "source-image",
          start: 0,
          in: 0,
          out: 2,
          volume: 0,
          transform: createTimelineClipTransform(),
          opacity: 1,
          blendMode: "normal",
        }],
      }
      : item),
  };
}
