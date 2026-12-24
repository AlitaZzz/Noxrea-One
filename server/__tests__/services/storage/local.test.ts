/**
 * 本地存储后端：put 原子落盘（工作区临时文件 + rename 就位）、内容寻址去重、
 * 零拷贝快路径、读取流（Range）、按前缀枚举、派生产物联动删除、路径穿越拒绝，
 * 以及工作区 writeAtomic 与启动时清空临时目录。
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import fs from "fs/promises";
import os from "os";
import path from "path";

vi.mock("@server/core/config", () => ({
  getConfig: () => ({ UPLOAD_DIR: "uploads", LOG_LEVEL: "silent", ALLOW_INSECURE_SECRETS: true }),
}));

import { LocalStorageBackend } from "@server/services/storage/backends/local";
import { clearTmpDir, writeAtomic } from "@server/services/storage/workspace";

let root = "";
let storage: LocalStorageBackend;
const abs = (key: string) => path.join(root, key);
const tmpEntries = () => fs.readdir(path.join(root, "_tmp")).catch(() => [] as string[]);

beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "local-storage-"));
  storage = new LocalStorageBackend(root);
});
afterAll(async () => { await fs.rm(root, { recursive: true, force: true }); });

async function streamText(stream: NodeJS.ReadableStream): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream as unknown as AsyncIterable<Buffer>) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

describe("LocalStorageBackend.put", () => {
  it("Buffer 与文件路径来源都经原子落盘写入目标，不留临时文件", async () => {
    await storage.put("u2/cd/from-buffer.png", Buffer.from("buffer"));

    const source = path.join(root, "source.bin");
    await fs.writeFile(source, "from-path");
    await storage.put("u2/cd/from-path.bin", source);

    expect(await fs.readFile(abs("u2/cd/from-buffer.png"), "utf8")).toBe("buffer");
    expect(await fs.readFile(abs("u2/cd/from-path.bin"), "utf8")).toBe("from-path");
    expect(await fs.readFile(source, "utf8")).toBe("from-path");
    expect(await tmpEntries()).toEqual([]);
  });

  it("工作区临时区内的来源走零拷贝 rename：目标就位后源文件消失", async () => {
    await fs.mkdir(path.join(root, "_tmp"), { recursive: true });
    const staged = path.join(root, "_tmp", "staged.bin");
    await fs.writeFile(staged, "zero-copy");

    await storage.put("u2/cd/zero.bin", staged);

    expect(await fs.readFile(abs("u2/cd/zero.bin"), "utf8")).toBe("zero-copy");
    await expect(fs.access(staged)).rejects.toMatchObject({ code: "ENOENT" });
    expect(await tmpEntries()).toEqual([]);
  });

  it("内容寻址去重：目标已存在且大小一致时跳过写盘", async () => {
    await fs.mkdir(path.dirname(abs("u2/cd/same.bin")), { recursive: true });
    await fs.writeFile(abs("u2/cd/same.bin"), "AAAA");

    await storage.put("u2/cd/same.bin", Buffer.from("BBBB"));

    expect(await fs.readFile(abs("u2/cd/same.bin"), "utf8")).toBe("AAAA");
  });

  it("拒绝逃出存储根的 key", async () => {
    await expect(storage.put("../outside.bin", Buffer.from("x"))).rejects.toMatchObject({
      name: "StorageTraversalError",
    });
  });

  it("接口层形态守卫与 S3 / 读管线同判据：含 .. 的段一律不可寻址", async () => {
    await expect(storage.put("a..b.png", Buffer.from("x"))).rejects.toMatchObject({
      name: "StorageTraversalError",
    });
    await expect(storage.stat("a/../b.png")).rejects.toMatchObject({
      name: "StorageTraversalError",
    });
    await expect(fs.access(abs("a..b.png"))).rejects.toMatchObject({ code: "ENOENT" });
  });
});

describe("LocalStorageBackend.get / stat / list", () => {
  it("get 支持全量与 Range 读取", async () => {
    await storage.put("u3/ab/video.mp4", Buffer.from("0123456789"));

    expect(await streamText(await storage.get("u3/ab/video.mp4"))).toBe("0123456789");
    expect(await streamText(await storage.get("u3/ab/video.mp4", { range: { start: 2, end: 5 } }))).toBe("2345");
  });

  it("stat 返回大小与修改时间，不存在的 key 返回 null", async () => {
    expect(await storage.stat("u3/ab/video.mp4")).toEqual({ size: 10, mtimeMs: expect.any(Number) });
    expect(await storage.stat("u3/ab/missing.mp4")).toBeNull();
  });

  it("list 按前缀枚举 posix key（含大小与修改时间），_tmp 工作区不在对象命名空间", async () => {
    await storage.put("u4/ab/a.png", Buffer.from("a"));
    await storage.put("_cache/v2/64/u4/ab/a.webp", Buffer.from("cached"));
    await fs.mkdir(path.join(root, "_tmp"), { recursive: true });
    await fs.writeFile(path.join(root, "_tmp", "scratch.bin"), "tmp");

    expect((await storage.list("u4/")).map((e) => e.key)).toEqual(["u4/ab/a.png"]);

    const cache = await storage.list("_cache/");
    expect(cache).toHaveLength(1);
    expect(cache[0].key).toBe("_cache/v2/64/u4/ab/a.webp");
    expect(cache[0].size).toBe(6);
    expect(cache[0].lastModifiedMs).toBeGreaterThan(0);

    // 不给后续用例留下 _tmp 残留
    await fs.rm(path.join(root, "_tmp", "scratch.bin"), { force: true });
  });
});

describe("工作区 writeAtomic", () => {
  it("写入 _tmp 下以目标文件名结尾的临时文件，成功后改名就位且不留临时文件", async () => {
    let seenTmp = "";
    await writeAtomic(root, "u1/ab/clip.mp4", async (tmpPath) => {
      seenTmp = tmpPath;
      await fs.writeFile(tmpPath, "video");
    });

    expect(path.dirname(seenTmp)).toBe(path.join(root, "_tmp"));
    expect(path.basename(seenTmp).endsWith(".clip.mp4")).toBe(true);
    expect(await fs.readFile(abs("u1/ab/clip.mp4"), "utf8")).toBe("video");
    expect(await tmpEntries()).toEqual([]);
  });

  it("写入失败时清理临时文件，已有目标保持原样", async () => {
    await fs.mkdir(path.dirname(abs("u1/ab/keep.webp")), { recursive: true });
    await fs.writeFile(abs("u1/ab/keep.webp"), "old");

    await expect(writeAtomic(root, "u1/ab/keep.webp", async (tmpPath) => {
      await fs.writeFile(tmpPath, "partial");
      throw new Error("boom");
    })).rejects.toThrow("boom");

    expect(await fs.readFile(abs("u1/ab/keep.webp"), "utf8")).toBe("old");
    expect(await tmpEntries()).toEqual([]);
  });

  it("拒绝逃出存储根的 key", async () => {
    await expect(writeAtomic(root, "../outside.bin", async () => undefined)).rejects.toMatchObject({
      name: "StorageTraversalError",
    });
  });
});

describe("工作区 clearTmpDir", () => {
  it("清空临时目录及其中残留（崩溃前进行中的写入）", async () => {
    await fs.mkdir(path.join(root, "_tmp", "clip_leftover"), { recursive: true });
    await fs.writeFile(path.join(root, "_tmp", "leftover.webp"), "x");

    await clearTmpDir(root);

    await expect(fs.access(path.join(root, "_tmp"))).rejects.toMatchObject({ code: "ENOENT" });
  });
});

describe("LocalStorageBackend.delete 派生产物清理", () => {
  it("删除源文件时按前缀清掉其缩略图档位与海报母版，并回收空目录", async () => {
    // 内容寻址 key 严格形态（派生联动以 isStorageKey 门控，fixture 须对齐生产行态）
    const hash = "a".repeat(64);
    const otherHash = "b".repeat(64);
    await fs.mkdir(path.join(root, "01900000-0000-7000-8000-000000000009/ef"), { recursive: true });
    await fs.writeFile(path.join(root, `01900000-0000-7000-8000-000000000009/ef/${hash}.mp4`), "video");
    for (const p of [
      `_cache/v2/64/01900000-0000-7000-8000-000000000009/ef/${hash}.webp`,
      `_cache/v2/480/01900000-0000-7000-8000-000000000009/ef/${hash}.webp`,
      `_posters/v1/01900000-0000-7000-8000-000000000009/ef/${hash}.webp`,
      // 其他源的派生文件不受影响
      `_cache/v2/64/01900000-0000-7000-8000-000000000009/ef/${otherHash}.webp`,
    ]) {
      await fs.mkdir(path.dirname(abs(p)), { recursive: true });
      await fs.writeFile(abs(p), "derived");
    }

    await storage.delete(`01900000-0000-7000-8000-000000000009/ef/${hash}.mp4`);

    await expect(fs.access(abs(`01900000-0000-7000-8000-000000000009/ef/${hash}.mp4`))).rejects.toMatchObject({ code: "ENOENT" });
    await expect(fs.access(abs(`_cache/v2/64/01900000-0000-7000-8000-000000000009/ef/${hash}.webp`))).rejects.toMatchObject({ code: "ENOENT" });
    await expect(fs.access(abs(`_cache/v2/480/01900000-0000-7000-8000-000000000009/ef/${hash}.webp`))).rejects.toMatchObject({ code: "ENOENT" });
    await expect(fs.access(abs(`_posters/v1/01900000-0000-7000-8000-000000000009/ef/${hash}.webp`))).rejects.toMatchObject({ code: "ENOENT" });
    await expect(fs.access(abs(`_cache/v2/64/01900000-0000-7000-8000-000000000009/ef/${otherHash}.webp`))).resolves.toBeUndefined();
    // 清空的分组目录被回收
    await expect(fs.access(abs("_posters/v1"))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("内容源存在而无任何派生：联动枚举空集不报错（readdir 缺失=合法空集）", async () => {
    const hash = "f".repeat(64);
    await fs.mkdir(path.join(root, "01900000-0000-7000-8000-000000000009/ef"), { recursive: true });
    await fs.writeFile(abs(`01900000-0000-7000-8000-000000000009/ef/${hash}.bin`), "x");

    await expect(storage.delete(`01900000-0000-7000-8000-000000000009/ef/${hash}.bin`)).resolves.toBeUndefined();
    await expect(fs.access(abs(`01900000-0000-7000-8000-000000000009/ef/${hash}.bin`))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("删除失败不是 ENOENT 时上抛（接口契约只把不存在视为成功）", async () => {
    const hash = "e".repeat(64);
    // 目录占位让 unlink 失败（Linux EISDIR / Windows EPERM）：失败必须上抛，不能被当作已删除
    await fs.mkdir(abs(`01900000-0000-7000-8000-000000000009/ef/${hash}.bin`), { recursive: true });
    await expect(storage.delete(`01900000-0000-7000-8000-000000000009/ef/${hash}.bin`)).rejects.toBeTruthy();
  });

  it("源删除只联动 _cache/_posters；_renditions 与旧根不在后端删除路径（specs/media/media-rendition-pipeline.md 7.1）", async () => {
    const hash = "c".repeat(64);
    const digest = "d".repeat(16);
    await fs.mkdir(path.join(root, "01900000-0000-7000-8000-000000000007/cc"), { recursive: true });
    await fs.writeFile(path.join(root, `01900000-0000-7000-8000-000000000007/cc/${hash}.mp4`), "video");
    for (const p of [
      `_cache/v2/64/01900000-0000-7000-8000-000000000007/cc/${hash}.webp`,
      `_posters/v1/01900000-0000-7000-8000-000000000007/cc/${hash}.webp`,
      // _renditions 由 media_renditions 行编排删除，后端 delete 不按源键枚举
      `_renditions/proxy/01900000-0000-7000-8000-000000000007/cc/${hash}_${digest}.mp4`,
      `_renditions/sprite/01900000-0000-7000-8000-000000000007/cc/${hash}_${digest}.webp`,
      // 旧根已退场：运行期不识别，交给一次性清理脚本
      `_sprite/01900000-0000-7000-8000-000000000007/cc/${hash}_c20v2.webp`,
      `_proxy/01900000-0000-7000-8000-000000000007/cc/${hash}_w480v3.mp4`,
    ]) {
      await fs.mkdir(path.dirname(abs(p)), { recursive: true });
      await fs.writeFile(abs(p), "derived");
    }

    await storage.delete(`01900000-0000-7000-8000-000000000007/cc/${hash}.mp4`);

    for (const p of [
      `_cache/v2/64/01900000-0000-7000-8000-000000000007/cc/${hash}.webp`,
      `_posters/v1/01900000-0000-7000-8000-000000000007/cc/${hash}.webp`,
    ]) {
      await expect(fs.access(abs(p)), p).rejects.toMatchObject({ code: "ENOENT" });
    }
    for (const p of [
      `_renditions/proxy/01900000-0000-7000-8000-000000000007/cc/${hash}_${digest}.mp4`,
      `_renditions/sprite/01900000-0000-7000-8000-000000000007/cc/${hash}_${digest}.webp`,
      `_sprite/01900000-0000-7000-8000-000000000007/cc/${hash}_c20v2.webp`,
      `_proxy/01900000-0000-7000-8000-000000000007/cc/${hash}_w480v3.mp4`,
    ]) {
      await expect(fs.access(abs(p)), p).resolves.toBeUndefined();
    }
  });

  it("删除源文件时回收 _cache/_posters 空根目录，旧根保持原样", async () => {
    // 独立根：其他用例会在 _cache 留下其他源的文件，避免共享状态干扰
    const isolatedRoot = await fs.mkdtemp(path.join(os.tmpdir(), "local-storage-roots-"));
    try {
      const backend = new LocalStorageBackend(isolatedRoot);
      const hash = "1".repeat(64);
      await fs.mkdir(path.join(isolatedRoot, "01900000-0000-7000-8000-000000000008/11"), { recursive: true });
      await fs.writeFile(path.join(isolatedRoot, `01900000-0000-7000-8000-000000000008/11/${hash}.bin`), "x");
      for (const dir of ["_cache", "_posters", "_sprite", "_proxy"]) {
        await fs.mkdir(path.join(isolatedRoot, dir), { recursive: true });
      }

      await backend.delete(`01900000-0000-7000-8000-000000000008/11/${hash}.bin`);

      for (const dir of ["_cache", "_posters"]) {
        await expect(fs.access(path.join(isolatedRoot, dir)), dir).rejects.toMatchObject({ code: "ENOENT" });
      }
      for (const dir of ["_sprite", "_proxy"]) {
        await expect(fs.access(path.join(isolatedRoot, dir)), dir).resolves.toBeUndefined();
      }
    } finally {
      await fs.rm(isolatedRoot, { recursive: true, force: true });
    }
  });

  it("staging 源删除不触发派生枚举（门控短路），staging 源派生缓存由 TTL 兜底（规则 3）", async () => {
    const uuid = "123e4567-e89b-12d3-a456-426614174000";
    await fs.mkdir(path.dirname(abs(`staging/01900000-0000-7000-8000-000000000009/${uuid}`)), { recursive: true });
    await fs.writeFile(abs(`staging/01900000-0000-7000-8000-000000000009/${uuid}`), "partial");
    await fs.mkdir(path.dirname(abs(`_cache/v2/64/staging/01900000-0000-7000-8000-000000000009/${uuid}.webp`)), { recursive: true });
    await fs.writeFile(abs(`_cache/v2/64/staging/01900000-0000-7000-8000-000000000009/${uuid}.webp`), "cached");

    await storage.delete(`staging/01900000-0000-7000-8000-000000000009/${uuid}`);

    await expect(fs.access(abs(`staging/01900000-0000-7000-8000-000000000009/${uuid}`))).rejects.toMatchObject({ code: "ENOENT" });
    await expect(fs.access(abs(`_cache/v2/64/staging/01900000-0000-7000-8000-000000000009/${uuid}.webp`))).resolves.toBeUndefined();
  });
});
