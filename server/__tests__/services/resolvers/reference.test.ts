/**
 * 参考素材解析单测（specs/platform/admin-channels-models.md 规则 12/15）：
 * 交付形态由执行快照的 refDelivery 入参决定（url / base64）：
 * url 分发走 S3 预签名直连或 local 后端应用层签名 URL，
 * 签发不能成立明确失败（不静默回退）、1:1 同序契约与读取失败上抛。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import fs from "fs/promises";
import os from "os";
import path from "path";

const mocks = vi.hoisted(() => ({
  acquire: vi.fn(),
  backend: {} as { presignGet?: (key: string, opts?: unknown) => Promise<string> },
  signFileUrlParams: vi.fn(),
  signActual: null as null | ((key: string, ttlSeconds: number) => { expires: number; signature: string }),
}));

vi.mock("@server/services/storage/file-url-signature", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@server/services/storage/file-url-signature")>();
  mocks.signActual = actual.signFileUrlParams;
  return {
    ...actual,
    signFileUrlParams: (key: string, ttlSeconds: number) => mocks.signFileUrlParams(key, ttlSeconds),
  };
});

vi.mock("@server/core/config", () => ({
  getConfig: () => ({
    UPLOAD_DIR: "uploads",
    FFMPEG_PATH: "ffmpeg",
    FFPROBE_PATH: "ffprobe",
    LOG_LEVEL: "silent",
    ALLOW_INSECURE_SECRETS: true,
    JWT_SECRET_KEY: "test-reference-secret",
  }),
}));
vi.mock("@server/core/settings", async () => (await import("../../helpers/settings")).settingsModuleMock());
vi.mock("@server/services/storage/service", () => ({
  getStorageBackend: () => mocks.backend,
}));
vi.mock("@server/services/storage/media-source", () => ({
  acquireMediaFile: mocks.acquire,
}));

import { resolveRefAudio, resolveRefAudioInput, resolveRefImages, resolveRefVideo } from "@server/services/resolvers/reference";
import { verifyFileUrlSignature } from "@server/services/storage/file-url-signature";
import { GenerationFailureError } from "@server/services/tasks/failure";
import { StorageTraversalError } from "@server/services/storage/backend";
import { resetTestSettings } from "../../helpers/settings";

const KEY = `01900000-0000-7000-8000-000000000003/ab/${"a".repeat(64)}.png`;
const CONTENT = "png-bytes";

let fixtureFile = "";

beforeEach(async () => {
  vi.clearAllMocks();
  resetTestSettings({});
  if (!fixtureFile) {
    fixtureFile = path.join(await fs.mkdtemp(path.join(os.tmpdir(), "reference-")), "asset.png");
    await fs.writeFile(fixtureFile, CONTENT);
  }
  mocks.acquire.mockResolvedValue({ path: fixtureFile, release: vi.fn() });
  mocks.signFileUrlParams.mockImplementation(
    (key: string, ttlSeconds: number) => mocks.signActual!(key, ttlSeconds),
  );
});

/**
 * 规则 12 失败契约断言：单次调用抛 GenerationFailureError（统一错误码）且消息指明配置动作。
 */
async function expectRefUnavailable(promise: Promise<unknown>, messageFragment: string): Promise<void> {
  const err = await promise.catch((e: unknown) => e);
  expect(err).toBeInstanceOf(GenerationFailureError);
  expect(err).toMatchObject({ errorCode: "generation.reference_unavailable" });
  expect((err as Error).message).toContain(messageFragment);
}

describe("resolveRefImages（规则 12）", () => {
  it("data: URL 直接透传，不触碰后端", async () => {
    mocks.backend = {};
    const out = await resolveRefImages(["data:image/png;base64,AAA"], "url");
    expect(out).toEqual(["data:image/png;base64,AAA"]);
  });

  it("signed-url 分发：S3 后端即时预签名，不读本机文件", async () => {
    mocks.backend = { presignGet: vi.fn(async (key: string) => `https://s3.example/${key}?sig=1`) };
    const out = await resolveRefImages([KEY], "url");
    expect(out).toEqual([`https://s3.example/${KEY}?sig=1`]);
    expect(mocks.acquire).not.toHaveBeenCalled();
  });

  it("能力凭据不传签名窗口：有效期不因浏览器缓存方案放大（signed-direct-delivery 规则 4.6）", async () => {
    const presignGet = vi.fn(async (key: string, opts?: unknown) => {
      void opts;
      return `https://s3.example/${key}?sig=1`;
    });
    mocks.backend = { presignGet };
    await resolveRefImages([KEY], "url");
    const opts = presignGet.mock.calls[0]![1] as { windowSeconds?: number } | undefined;
    expect(opts?.windowSeconds).toBeUndefined();
  });

  it("base64 分发：读本机文件转 data URL", async () => {
    mocks.backend = {};
    const out = await resolveRefImages([KEY], "base64");
    expect(out).toEqual([`data:image/png;base64,${Buffer.from(CONTENT).toString("base64")}`]);
  });

  it("local 后端：public_base_url + 应用层 HMAC 签名 URL（签名与 key 绑定）", async () => {
    resetTestSettings({ "network.public_base_url": "https://app.example/" });
    mocks.backend = {};
    const out = await resolveRefImages([KEY], "url");

    const url = out[0];
    expect(url).toMatch(/^https:\/\/app\.example\/api\/files\//);
    const parsed = new URL(url!);
    expect(parsed.pathname).toBe(`/api/files/${KEY}`);
    expect(
      verifyFileUrlSignature(KEY, parsed.searchParams.get("expires"), parsed.searchParams.get("signature")),
    ).toBe(true);
  });

  it("local 后端未配 public_base_url：signed-url 模式明确失败并指明配置动作，不回退 base64", async () => {
    resetTestSettings({ "network.public_base_url": "" });
    mocks.backend = {};
    await expectRefUnavailable(resolveRefImages([KEY], "url"), "public_base_url");
  });

  it("预签名操作失败：明确失败并指明配置动作，不静默改走 base64（交付形态由线路/系统设置决定）", async () => {
    mocks.backend = {
      presignGet: vi.fn(async () => {
        throw new Error("gateway down");
      }),
    };
    await expectRefUnavailable(resolveRefImages([KEY], "url"), "storage.s3 凭据");
  });

  it("local 后端签名操作失败：同样明确失败并指明配置动作（「一律」契约完整）", async () => {
    resetTestSettings({ "network.public_base_url": "https://app.example/" });
    mocks.backend = {};
    mocks.signFileUrlParams.mockImplementation(() => {
      throw new Error("kdf down");
    });
    await expectRefUnavailable(resolveRefImages([KEY], "url"), "参考素材发送方式");
  });

  it("外链 URL 原样透传", async () => {
    mocks.backend = {};
    const out = await resolveRefImages(["https://cdn.example/pic.jpg"], "url");
    expect(out).toEqual(["https://cdn.example/pic.jpg"]);
  });

  it("混合列表返回严格等长同序（消费方按下标对位的契约）", async () => {
    mocks.backend = { presignGet: vi.fn(async (key: string) => `https://s3.example/${key}`) };
    const input = ["data:image/png;base64,AAA", KEY, "https://cdn.example/pic.jpg"];
    const out = await resolveRefImages(input, "url");
    expect(out).toHaveLength(3);
    expect(out[0]).toBe(input[0]);
    expect(out[1]).toBe(`https://s3.example/${KEY}`);
    expect(out[2]).toBe(input[2]);
  });

  it("base64 交付读取失败（含路径穿越）：抛 GenerationFailureError 且错误码为 reference_unavailable", async () => {
    mocks.backend = {};
    mocks.acquire.mockRejectedValue(new StorageTraversalError(KEY));
    await expectRefUnavailable(resolveRefImages([KEY], "base64"), "参考素材读取失败");
  });

  it("maxImageBytes：超过单张大小上限明确失败；未超过正常解析", async () => {
    mocks.backend = {};
    await expectRefUnavailable(
      resolveRefImages(["data:image/png;base64,QUFBQQ=="], "url", 3),
      "大小上限",
    );
    await expect(resolveRefImages(["data:image/png;base64,QUFB"], "url", 3)).resolves.toEqual([
      "data:image/png;base64,QUFB",
    ]);
    await expectRefUnavailable(
      resolveRefImages([KEY], "base64", CONTENT.length - 1),
      "大小上限",
    );
    await expect(resolveRefImages([KEY], "base64", CONTENT.length)).resolves.toHaveLength(1);
  });

  it("损坏 / 非法 base64 的 data URL 明确失败，不绕过大小上限", async () => {
    mocks.backend = {};
    await expectRefUnavailable(resolveRefImages(["data:image/png;base64,!!!"], "url", 10), "data URL 无效");
    await expectRefUnavailable(resolveRefImages(["data:image/png;base64,A"], "url", 10), "data URL 无效");
    await expectRefUnavailable(resolveRefImages(["data:image/png"], "url", 10), "data URL 无效");
  });
});

describe("resolveRefAudioInput / 音频视频大小上限", () => {
  it("data URL 解析为 base64 + format；不支持的格式拒绝", async () => {
    await expect(resolveRefAudioInput(["data:audio/wav;base64,UklGRg=="], 100)).resolves.toEqual([
      { data: "UklGRg==", format: "wav" },
    ]);
    await expect(resolveRefAudioInput(["data:audio/mpeg;base64,SUQz"], 100)).resolves.toEqual([
      { data: "SUQz", format: "mp3" },
    ]);
    await expectRefUnavailable(resolveRefAudioInput(["data:audio/ogg;base64,T2dn"], 100), "格式不受支持");
    await expectRefUnavailable(resolveRefAudioInput(["data:audio/wav;base64,!!!"], 100), "data URL 无效");
    await expectRefUnavailable(resolveRefAudioInput(["data:audio/wav;base64,"], 100), "data URL 无效");
    await expectRefUnavailable(resolveRefAudioInput(["data:audio/wav;base64,A"], 100), "data URL 无效");
  });

  it("外部 http(s) URL 明确拒绝；存储 key 按扩展名识别 wav / mp3", async () => {
    mocks.backend = {};
    await expectRefUnavailable(resolveRefAudioInput(["https://cdn.example/a.wav"], 100), "不支持外部音频 URL");
    const mp3File = path.join(path.dirname(fixtureFile), "audio.mp3");
    await fs.writeFile(mp3File, "mp3-bytes");
    const key = `01900000-0000-7000-8000-000000000003/ab/${"b".repeat(64)}.mp3`;
    mocks.acquire.mockResolvedValue({ path: mp3File, release: vi.fn() });
    await expect(resolveRefAudioInput([key], 100)).resolves.toEqual([
      { data: Buffer.from("mp3-bytes").toString("base64"), format: "mp3" },
    ]);
    await expectRefUnavailable(resolveRefAudioInput([key], 3), "大小上限");
  });

  it("resolveRefAudio / resolveRefVideo 支持大小上限", async () => {
    mocks.backend = {};
    await expectRefUnavailable(resolveRefAudio(["data:audio/wav;base64,QUFBQQ=="], "url", 3), "参考音频超过");
    await expectRefUnavailable(resolveRefVideo(["data:video/mp4;base64,QUFBQQ=="], "url", 3), "参考视频超过");
  });
});
