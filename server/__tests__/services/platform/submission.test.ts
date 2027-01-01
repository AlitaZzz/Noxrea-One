/**
 * 用户生成提交校验（specs/platform/admin-channels-models.md 规则 13）：
 * 目标不可用 400 generate.model_unavailable；参数 schema 严格校验与默认值、
 * 视频模式与素材数量约束、非视频素材限制（text refImages 任务级允许）、
 * config 为规范字段值（video 含 videoMode）、prompt 缺省空串。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  defaultTextCapabilities,
  publicTextCapabilitiesOf,
  textInputBudget,
  type ChannelCapability,
  type ModelOptionRecord,
  type ParamSchema,
  type PublicModelRecord,
  type TextModelCapabilities,
  type VideoModes,
} from "@leosa/shared/channels";
import type { RuntimeCatalogGraph } from "@server/crud/platform-config";
import type { GenerateTaskInput } from "@server/schemas/generate-task";

const mocks = vi.hoisted(() => ({
  resolveSubmitTarget: vi.fn(),
}));

vi.mock("@server/services/platform/catalog", () => ({
  resolveSubmitTarget: mocks.resolveSubmitTarget,
}));

import { validateGenerateSubmission } from "@server/services/platform/submission";

const IMAGE_SCHEMA: ParamSchema = {
  version: 1,
  fields: [
    { key: "quality", label: "质量", type: "segmented", options: ["auto", "high"], default: "auto" },
    { key: "n", label: "数量", type: "segmented", options: [1, 2], default: 1 },
  ],
};
const IMAGE_SCHEMA_WITH_REFS: ParamSchema = {
  version: 1,
  fields: [...IMAGE_SCHEMA.fields, { key: "refImages", label: "参考图", type: "refImages" }],
};
const TEXT_SCHEMA: ParamSchema = { version: 1, fields: [] };
const VIDEO_SCHEMA: ParamSchema = {
  version: 1,
  fields: [
    { key: "ratio", label: "画幅比例", type: "select", options: ["16:9", "9:16"], default: "16:9" },
    { key: "seconds", label: "时长", type: "slider", min: 4, max: 30, step: 1, default: 5 },
    { key: "generateAudio", label: "生成音频", type: "switch", default: false },
    { key: "videoMode", label: "视频模式", type: "select", options: ["image_to_video"], default: "image_to_video", managedByModes: true },
  ],
};
const VIDEO_MODES: VideoModes = {
  supported: ["text_to_video", "image_to_video", "first_last_frame", "omni_reference"],
  default: "image_to_video",
  limits: { omni_reference: { maxImages: 2 } },
};

function target(
  capability: ChannelCapability,
  schema: ParamSchema,
  videoModes: VideoModes | null = null,
  textCapabilities?: TextModelCapabilities | null,
) {
  const caps = textCapabilities ?? defaultTextCapabilities();
  return {
    model: { code: `${capability}-public` } as PublicModelRecord,
    option: { id: "opt-1" } as ModelOptionRecord,
    capability,
    graph: {} as RuntimeCatalogGraph,
    summary: {
      routes: [],
      schema,
      videoModes: capability === "video" ? (videoModes ?? { supported: [], default: "", limits: {} }) : null,
      textCapabilities: capability === "text" ? publicTextCapabilitiesOf(caps) : null,
      minInputBudget: capability === "text" ? textInputBudget(caps.limits) : null,
    },
  };
}

function input(overrides: Partial<GenerateTaskInput> & Pick<GenerateTaskInput, "type">): GenerateTaskInput {
  return { model: `${overrides.type === "llm" ? "text" : overrides.type}-public`, optionId: "opt-1", ...overrides };
}

const IMG = "https://example.com/a.png";
const IMG2 = "https://example.com/b.png";
const VID = "https://example.com/v.mp4";
const AUD = "https://example.com/a.mp3";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("validateGenerateSubmission：目标与参数", () => {
  it("目标不可用时返回 400 generate.model_unavailable", async () => {
    mocks.resolveSubmitTarget.mockResolvedValue(null);
    await expect(validateGenerateSubmission(input({ type: "image" }))).resolves.toEqual({
      ok: false,
      status: 400,
      errorCode: "generate.model_unavailable",
    });
  });

  it("image 参数缺省填充默认值，prompt 缺省空串，config 只含规范字段值", async () => {
    mocks.resolveSubmitTarget.mockResolvedValue(target("image", IMAGE_SCHEMA));
    await expect(validateGenerateSubmission(input({ type: "image", params: { quality: "high" } }))).resolves.toEqual({
      ok: true,
      modelCode: "image-public",
      optionId: "opt-1",
      prompt: "",
      config: { quality: "high", n: 1 },
      thinkingLevel: null,
    });
  });

  it("参数未知键、非法选项、越界或不匹配类型均返回 422 generate.invalid_params", async () => {
    mocks.resolveSubmitTarget.mockResolvedValue(target("image", IMAGE_SCHEMA));
    await expect(validateGenerateSubmission(input({ type: "image", params: { unknown: 1 } }))).resolves.toMatchObject({
      ok: false,
      status: 422,
      errorCode: "generate.invalid_params",
    });
    await expect(validateGenerateSubmission(input({ type: "image", params: { quality: "ultra" } }))).resolves.toMatchObject({
      ok: false,
      status: 422,
    });
    await expect(validateGenerateSubmission(input({ type: "image", params: { n: 3 } }))).resolves.toMatchObject({
      ok: false,
      status: 422,
    });

    mocks.resolveSubmitTarget.mockResolvedValue(target("text", TEXT_SCHEMA));
    await expect(
      validateGenerateSubmission(input({ type: "llm", params: { temperature: 3 } })),
    ).resolves.toMatchObject({ ok: false, status: 422, errorCode: "generate.invalid_params" });
    await expect(
      validateGenerateSubmission(input({ type: "llm", params: { stream: "yes" } })),
    ).resolves.toMatchObject({ ok: false, status: 422 });
  });

  it("图片 ratio auto：schema 声明 auto 时接受并按默认值填充；未声明时提交 auto 返回 422 generate.invalid_params", async () => {
    const withAuto: ParamSchema = {
      version: 1,
      fields: [{ key: "ratio", label: "画幅比例", type: "select", options: ["1:1", "auto"], default: "auto" }],
    };
    mocks.resolveSubmitTarget.mockResolvedValue(target("image", withAuto));
    await expect(validateGenerateSubmission(input({ type: "image", params: { ratio: "auto" } }))).resolves.toMatchObject({
      ok: true,
      config: { ratio: "auto" },
    });
    await expect(validateGenerateSubmission(input({ type: "image" }))).resolves.toMatchObject({
      ok: true,
      config: { ratio: "auto" },
    });

    const withoutAuto: ParamSchema = {
      version: 1,
      fields: [{ key: "ratio", label: "画幅比例", type: "select", options: ["1:1", "16:9"], default: "1:1" }],
    };
    mocks.resolveSubmitTarget.mockResolvedValue(target("image", withoutAuto));
    await expect(validateGenerateSubmission(input({ type: "image", params: { ratio: "auto" } }))).resolves.toMatchObject({
      ok: false,
      status: 422,
      errorCode: "generate.invalid_params",
    });
  });

  it("params 中出现由模式管理的字段或素材字段按未知键拒绝", async () => {
    mocks.resolveSubmitTarget.mockResolvedValue(target("video", VIDEO_SCHEMA, VIDEO_MODES));
    await expect(
      validateGenerateSubmission(input({ type: "video", params: { videoMode: "text_to_video" }, refImages: [] })),
    ).resolves.toMatchObject({ ok: false, status: 422, errorCode: "generate.invalid_params" });

    mocks.resolveSubmitTarget.mockResolvedValue(target("image", IMAGE_SCHEMA_WITH_REFS));
    await expect(
      validateGenerateSubmission(input({ type: "image", params: { refImages: [IMG] } })),
    ).resolves.toMatchObject({ ok: false, status: 422 });
  });
});

describe("validateGenerateSubmission：非视频素材", () => {
  it("image 仅在 schema 含 refImages 时允许参考图；音频与视频一律拒绝", async () => {
    mocks.resolveSubmitTarget.mockResolvedValue(target("image", IMAGE_SCHEMA));
    await expect(
      validateGenerateSubmission(input({ type: "image", refImages: [IMG] })),
    ).resolves.toMatchObject({ ok: false, status: 422, errorCode: "generate.invalid_params" });

    mocks.resolveSubmitTarget.mockResolvedValue(target("image", IMAGE_SCHEMA_WITH_REFS));
    await expect(validateGenerateSubmission(input({ type: "image", refImages: [IMG] }))).resolves.toMatchObject({
      ok: true,
      config: { quality: "auto", n: 1 },
    });
    await expect(validateGenerateSubmission(input({ type: "image", refImages: [] }))).resolves.toMatchObject({ ok: true });
    await expect(validateGenerateSubmission(input({ type: "image", refAudios: [AUD] }))).resolves.toMatchObject({
      ok: false,
      status: 422,
    });
    await expect(validateGenerateSubmission(input({ type: "image", refVideos: [VID] }))).resolves.toMatchObject({
      ok: false,
      status: 422,
    });
  });

  it("image 与 text 传 videoMode 返回 422", async () => {
    mocks.resolveSubmitTarget.mockResolvedValue(target("image", IMAGE_SCHEMA_WITH_REFS));
    await expect(
      validateGenerateSubmission(input({ type: "image", videoMode: "text_to_video", refImages: [] })),
    ).resolves.toMatchObject({ ok: false, status: 422, errorCode: "generate.invalid_params" });

    mocks.resolveSubmitTarget.mockResolvedValue(target("text", TEXT_SCHEMA));
    await expect(
      validateGenerateSubmission(input({ type: "llm", videoMode: "text_to_video" })),
    ).resolves.toMatchObject({ ok: false, status: 422 });
  });

  it("text 按三类输入能力校验素材，旧文本参数被拒绝；超预算返回 generate.context_exceeded", async () => {
    const enabled = defaultTextCapabilities();
    enabled.input.images = { maxImages: 2, maxImageBytes: 10 * 1024 * 1024 };
    enabled.input.videos = { maxVideos: 1, maxVideoBytes: 100 * 1024 * 1024 };
    enabled.input.audios = { maxAudios: 1, maxAudioBytes: 10 * 1024 * 1024 };
    mocks.resolveSubmitTarget.mockResolvedValue(target("text", TEXT_SCHEMA, null, enabled));
    await expect(
      validateGenerateSubmission(input({ type: "llm", prompt: "看图", refImages: [IMG, IMG2], params: {} })),
    ).resolves.toEqual({
      ok: true,
      modelCode: "text-public",
      optionId: "opt-1",
      prompt: "看图",
      config: {},
      thinkingLevel: "auto",
    });
    await expect(
      validateGenerateSubmission(input({ type: "llm", refVideos: [VID], refAudios: [AUD] })),
    ).resolves.toMatchObject({ ok: true, thinkingLevel: "auto" });
    await expect(
      validateGenerateSubmission(input({ type: "llm", refImages: [IMG, IMG2, IMG] })),
    ).resolves.toMatchObject({ ok: false, status: 422, errorCode: "generate.invalid_params" });
    await expect(
      validateGenerateSubmission(input({ type: "llm", refVideos: [VID, VID] })),
    ).resolves.toMatchObject({ ok: false, status: 422, errorCode: "generate.invalid_params" });
    mocks.resolveSubmitTarget.mockResolvedValue(target("text", TEXT_SCHEMA));
    await expect(
      validateGenerateSubmission(input({ type: "llm", refImages: [IMG] })),
    ).resolves.toMatchObject({ ok: false, status: 422, errorCode: "generate.invalid_params" });
    await expect(
      validateGenerateSubmission(input({ type: "llm", refAudios: [AUD] })),
    ).resolves.toMatchObject({ ok: false, status: 422 });
    await expect(
      validateGenerateSubmission(input({ type: "llm", refVideos: [VID] })),
    ).resolves.toMatchObject({ ok: false, status: 422 });
    await expect(
      validateGenerateSubmission(input({ type: "llm", params: { temperature: 0.5 } })),
    ).resolves.toMatchObject({ ok: false, status: 422, errorCode: "generate.invalid_params" });

    mocks.resolveSubmitTarget.mockResolvedValue(target("text", TEXT_SCHEMA, null, enabled));
    await expect(
      validateGenerateSubmission(input({ type: "llm", prompt: "字".repeat(80000) })),
    ).resolves.toMatchObject({ ok: false, status: 422, errorCode: "generate.context_exceeded" });
    await expect(
      validateGenerateSubmission(input({ type: "llm", thinkingLevel: "high" })),
    ).resolves.toMatchObject({ ok: true, thinkingLevel: "high" });
  });
});

describe("validateGenerateSubmission：视频模式与素材", () => {
  beforeEach(() => {
    mocks.resolveSubmitTarget.mockResolvedValue(target("video", VIDEO_SCHEMA, VIDEO_MODES));
  });

  it("省略 videoMode 时取交集默认值并写入 config.videoMode", async () => {
    await expect(
      validateGenerateSubmission(input({ type: "video", prompt: "动", params: { seconds: 10 }, refImages: [IMG] })),
    ).resolves.toEqual({
      ok: true,
      modelCode: "video-public",
      optionId: "opt-1",
      prompt: "动",
      config: { ratio: "16:9", seconds: 10, generateAudio: false, videoMode: "image_to_video" },
      thinkingLevel: null,
    });
    // 默认 image_to_video 但无参考图：素材不匹配
    await expect(validateGenerateSubmission(input({ type: "video" }))).resolves.toMatchObject({ ok: false, status: 422 });
  });

  it("text_to_video 禁止任何参考素材", async () => {
    await expect(
      validateGenerateSubmission(input({ type: "video", videoMode: "text_to_video" })),
    ).resolves.toMatchObject({ ok: true, config: { videoMode: "text_to_video", seconds: 5 } });
    await expect(
      validateGenerateSubmission(input({ type: "video", videoMode: "text_to_video", refImages: [IMG] })),
    ).resolves.toMatchObject({ ok: false, status: 422 });
    await expect(
      validateGenerateSubmission(input({ type: "video", videoMode: "text_to_video", refAudios: [AUD] })),
    ).resolves.toMatchObject({ ok: false, status: 422 });
  });

  it("image_to_video 需恰好 1 张图；first_last_frame 需恰好 2 张图", async () => {
    await expect(
      validateGenerateSubmission(input({ type: "video", videoMode: "image_to_video", refImages: [IMG] })),
    ).resolves.toMatchObject({ ok: true, config: { videoMode: "image_to_video" } });
    await expect(
      validateGenerateSubmission(input({ type: "video", videoMode: "image_to_video", refImages: [IMG, IMG2] })),
    ).resolves.toMatchObject({ ok: false, status: 422 });
    await expect(
      validateGenerateSubmission(input({ type: "video", videoMode: "first_last_frame", refImages: [IMG, IMG2] })),
    ).resolves.toMatchObject({ ok: true, config: { videoMode: "first_last_frame" } });
    await expect(
      validateGenerateSubmission(input({ type: "video", videoMode: "first_last_frame", refImages: [IMG] })),
    ).resolves.toMatchObject({ ok: false, status: 422 });
  });

  it("omni_reference 受 maxImages 限制，接受音视频，提交端不强制素材", async () => {
    await expect(
      validateGenerateSubmission(input({ type: "video", videoMode: "omni_reference" })),
    ).resolves.toMatchObject({ ok: true, config: { videoMode: "omni_reference" } });
    await expect(
      validateGenerateSubmission(
        input({ type: "video", videoMode: "omni_reference", refImages: [IMG, IMG2], refVideos: [VID], refAudios: [AUD] }),
      ),
    ).resolves.toMatchObject({ ok: true, config: { videoMode: "omni_reference" } });
    await expect(
      validateGenerateSubmission(
        input({ type: "video", videoMode: "omni_reference", refImages: [IMG, IMG2, "https://example.com/c.png"] }),
      ),
    ).resolves.toMatchObject({ ok: false, status: 422 });
    await expect(
      validateGenerateSubmission(input({ type: "video", videoMode: "omni_reference", refVideos: [VID] })),
    ).resolves.toMatchObject({ ok: true });
    await expect(
      validateGenerateSubmission(input({ type: "video", videoMode: "omni_reference", refAudios: [AUD] })),
    ).resolves.toMatchObject({ ok: true });
  });

  it("规划中 / 未知 / 不在交集内的视频模式与无效参数返回 422", async () => {
    await expect(
      validateGenerateSubmission(input({ type: "video", videoMode: "video_edit", refVideos: [VID] })),
    ).resolves.toMatchObject({ ok: false, status: 422, errorCode: "generate.invalid_params" });
    await expect(
      validateGenerateSubmission(input({ type: "video", videoMode: "nope" })),
    ).resolves.toMatchObject({ ok: false, status: 422 });
    await expect(
      validateGenerateSubmission(input({ type: "video", videoMode: "text_to_video", params: { ratio: "1:1" } })),
    ).resolves.toMatchObject({ ok: false, status: 422 });
  });

  it("交集为空或默认模式非 live 时省略 videoMode 返回 422", async () => {
    mocks.resolveSubmitTarget.mockResolvedValue(
      target("video", VIDEO_SCHEMA, { supported: [], default: "", limits: {} }),
    );
    await expect(validateGenerateSubmission(input({ type: "video" }))).resolves.toMatchObject({
      ok: false,
      status: 422,
      errorCode: "generate.invalid_params",
    });

    mocks.resolveSubmitTarget.mockResolvedValue(
      target("video", VIDEO_SCHEMA, { supported: ["text_to_video", "video_edit"], default: "video_edit", limits: {} }),
    );
    await expect(validateGenerateSubmission(input({ type: "video" }))).resolves.toMatchObject({
      ok: false,
      status: 422,
    });
    await expect(
      validateGenerateSubmission(input({ type: "video", videoMode: "text_to_video" })),
    ).resolves.toMatchObject({ ok: true, config: { videoMode: "text_to_video" } });
    await expect(
      validateGenerateSubmission(input({ type: "video", videoMode: "video_edit" })),
    ).resolves.toMatchObject({ ok: false, status: 422 });
  });
});
