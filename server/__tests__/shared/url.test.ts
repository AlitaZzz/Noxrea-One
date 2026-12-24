/**
 * shared/url.ts 存储引用值域契约测试。
 * 锁定四个单点规则的输入输出：key 严格形态判别、引用值 → key 归一、
 * key → hash 提取、入库值域（key 或外部 http(s) URL）——资产 fileKey /
 * 头像 avatarKey 的 schema 校验与 crud 层 fail-closed 防线共用这些实现。
 */
import { describe, expect, it } from "vitest";

import {
  buildManagedFileQueryUrl,
  hashFromStorageKey,
  isExternalFileUrl,
  isFileRefValue,
  isHttpUrl,
  isStorageKey,
  STORAGE_KEY_STEM_PATTERN,
  storageKeyOf,
  storageKeyStem,
} from "@leosa/shared/url";

const HASH_A = "a".repeat(64);
const key = (hash: string, ext = ".png") => `01900000-0000-7000-8000-000000000001/${hash.slice(0, 2)}/${hash}${ext}`;

describe("isStorageKey / hashFromStorageKey（key 严格形态）", () => {
  it("合法 key 判定为 true，并提取末段扩展名前的 64 位 hash", () => {
    expect(isStorageKey(key(HASH_A))).toBe(true);
    expect(isStorageKey(key(HASH_A, ""))).toBe(true);
    expect(isStorageKey(key(HASH_A, ".webp"))).toBe(true);
    expect(hashFromStorageKey(key(HASH_A))).toBe(HASH_A);
    expect(hashFromStorageKey(key(HASH_A, ".webp"))).toBe(HASH_A);
  });

  it("旧托管 URL 形态、伪造段与非法值一律拒绝", () => {
    expect(isStorageKey(`/api/files/01900000-0000-7000-8000-000000000001/aa/${HASH_A}.png`)).toBe(false);
    expect(isStorageKey(`01900000-0000-7000-8000-000000000001/zz/${HASH_A}.png`)).toBe(false);
    expect(isStorageKey(`01900000-0000-7000-8000-000000000001/aa/${"g".repeat(64)}.png`)).toBe(false);
    expect(hashFromStorageKey(`/api/files/01900000-0000-7000-8000-000000000001/aa/${HASH_A}.png`)).toBeNull();
    expect(hashFromStorageKey(`01900000-0000-7000-8000-000000000001/zz/${HASH_A}.png`)).toBeNull();
    expect(hashFromStorageKey(`01900000-0000-7000-8000-000000000001/aa/${"g".repeat(64)}.png`)).toBeNull();
    expect(hashFromStorageKey("https://example.com/a.png")).toBeNull();
  });
});

describe("storageKeyOf（引用值 → key 单点归一）", () => {
  it("严格 key 原样返回", () => {
    expect(storageKeyOf(key(HASH_A))).toBe(key(HASH_A));
    expect(storageKeyOf(key(HASH_A, ".mp3"))).toBe(key(HASH_A, ".mp3"));
  });

  it("外部 URL / data: / blob: / 空值不在 key 值域，一律 null", () => {
    expect(storageKeyOf("https://example.com/a.png")).toBeNull();
    expect(storageKeyOf("data:image/png;base64,AAAA")).toBeNull();
    expect(storageKeyOf("blob:https://example.com/uuid")).toBeNull();
    expect(storageKeyOf("")).toBeNull();
    expect(storageKeyOf(null)).toBeNull();
    expect(storageKeyOf(undefined)).toBeNull();
  });
});

describe("isFileRefValue（入库值域：key 或外部 http(s) URL）", () => {
  it("存储 key 与外部 http(s) URL 均在值域内", () => {
    expect(isFileRefValue(key(HASH_A))).toBe(true);
    expect(isFileRefValue("https://example.com/a.png")).toBe(true);
    expect(isFileRefValue("http://example.com/a.png")).toBe(true);
  });

  it("data: / blob: / 相对路径 / 旧托管 URL 形态 / 空串不在入库值域", () => {
    expect(isFileRefValue("data:image/png;base64,AAAA")).toBe(false);
    expect(isFileRefValue("blob:https://example.com/uuid")).toBe(false);
    expect(isFileRefValue("/uploads/a.png")).toBe(false);
    expect(isFileRefValue(`/api/files/01900000-0000-7000-8000-000000000001/aa/${HASH_A}.png`)).toBe(false);
    expect(isFileRefValue("")).toBe(false);
  });

  it("isExternalFileUrl 仅认 http(s)", () => {
    expect(isExternalFileUrl("https://example.com/a.png")).toBe(true);
    expect(isExternalFileUrl("HTTPS://EXAMPLE.COM/A.PNG")).toBe(true);
    expect(isExternalFileUrl("data:image/png;base64,AAAA")).toBe(false);
    expect(isExternalFileUrl(key(HASH_A))).toBe(false);
  });
});

describe("整键与 stem 模式一致性（hash 对片段单源派生，防双份正则漂移）", () => {
  const H = "b".repeat(64);

  it("内容键整键与 stem 形态互相归一，hash 提取与 stem 捕获组一致", () => {
    for (const ext of ["", ".png", ".abcdefghi"]) {
      const full = `01900000-0000-7000-8000-000000000007/${H.slice(0, 2)}/${H}${ext}`;
      const stem = `01900000-0000-7000-8000-000000000007/${H.slice(0, 2)}/${H}`;
      expect(isStorageKey(full)).toBe(true);
      expect(STORAGE_KEY_STEM_PATTERN.test(storageKeyStem(full))).toBe(true);
      // stem 捕获组（userId, hash2, hash）与 hashFromStorageKey 同源一致
      expect(STORAGE_KEY_STEM_PATTERN.exec(stem)?.[3]).toBe(H);
      expect(hashFromStorageKey(full)).toBe(H);
    }
  });

  it("非法段在整键与 stem 两种形态下同样拒绝", () => {
    for (const bad of [
      `01900000-0000-7000-8000-000000000007/zz/${H}.png`, // hash[:2] 非 hex
      `01900000-0000-7000-8000-000000000007/aa/${"g".repeat(64)}`, // hash 段非 hex
      `01900000-0000-7000-8000-000000000007/aa/${H.slice(1)}`, // hash 不足 64 位
      "staging/01900000-0000-7000-8000-000000000007/123e4567-e89b-12d3-a456-426614174000", // staging 不是内容键
      `_cache/v2/320/01900000-0000-7000-8000-000000000007/aa/${H}.webp`, // 派生 key 不是内容键
    ]) {
      expect(isStorageKey(bad), bad).toBe(false);
      expect(STORAGE_KEY_STEM_PATTERN.test(storageKeyStem(bad)), bad).toBe(false);
    }
  });
});

describe("buildManagedFileQueryUrl（描述接口 local 分支与前端 stream 形态的共用构造）", () => {
  it("无查询参数时与 buildManagedFileUrl 逐字节一致", () => {
    expect(buildManagedFileQueryUrl(key(HASH_A))).toBe(`/api/files/${key(HASH_A)}`);
    expect(buildManagedFileQueryUrl(key(HASH_A), {})).toBe(`/api/files/${key(HASH_A)}`);
    expect(buildManagedFileQueryUrl(key(HASH_A), { width: undefined, download: false }))
      .toBe(`/api/files/${key(HASH_A)}`);
  });

  it("参数顺序固定 w → download → filename，编码走 URLSearchParams", () => {
    expect(buildManagedFileQueryUrl(key(HASH_A), {
      width: 640,
      download: true,
      filename: "a b.png",
    })).toBe(`/api/files/${key(HASH_A)}?w=640&download=1&filename=a+b.png`);
    expect(buildManagedFileQueryUrl(key(HASH_A), { width: 64 }))
      .toBe(`/api/files/${key(HASH_A)}?w=64`);
  });

  it("filename 只在 download 为真时输出（下载附件名的语义在构造层单点）", () => {
    expect(buildManagedFileQueryUrl(key(HASH_A), { filename: "orphan.png" }))
      .toBe(`/api/files/${key(HASH_A)}`);
  });
});

describe("isHttpUrl（语法合法 http(s) URL 判定）", () => {
  it("接受 http/https（大小写不敏感，可带端口/路径/查询）", () => {
    expect(isHttpUrl("http://example.com/a.png")).toBe(true);
    expect(isHttpUrl("https://example.com/v1?x=1#y")).toBe(true);
    expect(isHttpUrl("HTTPS://EXAMPLE.COM/A.PNG")).toBe(true);
    expect(isHttpUrl("http://localhost:3000/")).toBe(true);
  });

  it("拒绝其他协议、畸形 URL 与空串", () => {
    expect(isHttpUrl("")).toBe(false);
    expect(isHttpUrl("not a url")).toBe(false);
    expect(isHttpUrl("http://")).toBe(false);
    expect(isHttpUrl("ftp://example.com/a")).toBe(false);
    expect(isHttpUrl("javascript:alert(1)")).toBe(false);
    expect(isHttpUrl("data:text/plain,hi")).toBe(false);
    expect(isHttpUrl("mailto:a@example.com")).toBe(false);
    expect(isHttpUrl("/api/files/a.png")).toBe(false);
  });
});
