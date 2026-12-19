/**
 * 视频海报档位派生的租赁释放回归：
 * 获取母版后会先加载 sharp 并申请 sharp 池槽位；任一前置步骤失败（如池繁忙）
 * 都必须在 finally 中释放母版，否则 S3 后端的下载临时文件会残留在工作区 `_tmp`。
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const cfg = vi.hoisted(() => ({ uploadDir: "" }));

vi.mock("@server/core/config", () => ({
  getConfig: () => ({
    UPLOAD_DIR: cfg.uploadDir,
    FFMPEG_PATH: "ffmpeg",
    FFPROBE_PATH: "ffprobe",
    LOG_LEVEL: "silent",
    ALLOW_INSECURE_SECRETS: true,
  }),
}));
vi.mock("@server/core/logger/utils", () => ({ logEvent: vi.fn() }));
vi.mock("@server/core/logger", () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));
vi.mock("@server/core/settings", async () => (await import("../../helpers/settings")).settingsModuleMock());

import { getVideoPosterWebP } from "@server/services/storage/resize-cache";
import { acquireMediaSlot } from "@server/services/storage/media-pool";
import { initStorageBackend } from "@server/services/storage/service";
import type { StorageBackend } from "@server/services/storage/backend";
import { resetTestSettings } from "../../helpers/settings";

let tmpDir = "";

beforeAll(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "poster-tier-release-"));
  cfg.uploadDir = tmpDir;
  const backend: StorageBackend = {
    put: vi.fn(async () => {}),
    get: vi.fn(async () => Readable.from(Buffer.from("poster-bytes"))),
    stat: vi.fn(async (key: string) =>
      key.startsWith("_posters/") ? { size: 12, mtimeMs: 1 } : null,
    ),
    delete: vi.fn(async () => {}),
    list: vi.fn(async () => []),
    presignGet: vi.fn(async (key: string) => `https://signed.example/${key}`),
  };
  initStorageBackend(backend);
});

afterAll(async () => {
  await fs.rm(tmpDir, { recursive: true, force: true });
});

beforeEach(() => {
  resetTestSettings();
});

describe("producePosterTier 母版租赁释放", () => {
  it("sharp 池繁忙导致申请槽位失败时仍释放母版临时文件", async () => {
    resetTestSettings({ "media.sharp_max_pending": 0 });
    const a = await acquireMediaSlot("sharp");
    const b = await acquireMediaSlot("sharp");
    try {
      await expect(getVideoPosterWebP("u1/ab/clip.mp4", 64)).rejects.toMatchObject({
        name: "MediaPoolBusyError",
      });
    } finally {
      a();
      b();
    }
    // 母版经 S3 路径下载到 _tmp：失败路径必须删除临时文件（旧实现泄漏到此）
    await expect(fs.readdir(path.join(tmpDir, "_tmp"))).resolves.toEqual([]);
  });
});
