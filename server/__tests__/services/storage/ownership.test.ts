/**
 * 存储 key 归属解析（specs/storage/file-access-ownership.md 业务规则 3）：
 * 全命名空间归属可解析 + 畸形/旧数字段形态一律 null（fail-closed）。
 */
import { describe, expect, it } from "vitest";
import { resolveKeyOwner } from "@server/services/storage/ownership";
import { testUid } from "../../helpers/test-ids";

const HASH = "ab".repeat(32); // 64 位十六进制
const UUID = "123e4567-e89b-12d3-a456-426614174000";
const U0 = testUid(0);
const U1 = testUid(1);
const U3 = testUid(3);
const U7 = testUid(7);
const U999 = testUid(999);

describe("resolveKeyOwner", () => {
  it("内容 key：首段即属主（含/不含扩展名）", () => {
    expect(resolveKeyOwner(`${U1}/${HASH.slice(0, 2)}/${HASH}`)).toBe(U1);
    expect(resolveKeyOwner(`${U999}/${HASH.slice(0, 2)}/${HASH}.png`)).toBe(U999);
    // UUID 全零也是合法结构段（调用方以 !== userId 判拒绝）
    expect(resolveKeyOwner(`${U0}/${HASH.slice(0, 2)}/${HASH}`)).toBe(U0);
  });

  it("staging key：第二段即属主", () => {
    expect(resolveKeyOwner(`staging/${U7}/${UUID}`)).toBe(U7);
  });

  it("_cache/_posters：内嵌源键首段（内容键去扩展名形态）", () => {
    const stem = `${U1}/${HASH.slice(0, 2)}/${HASH}`;
    expect(resolveKeyOwner(`_cache/v2/320/${stem}.webp`)).toBe(U1);
    expect(resolveKeyOwner(`_posters/v2/${stem}.webp`)).toBe(U1);
  });

  it("_cache：staging 源的会话内缓存形态，归属取 staging 第二段", () => {
    expect(resolveKeyOwner(`_cache/v2/64/staging/${U7}/${UUID}.webp`)).toBe(U7);
  });

  it("旧版无版本 _cache 键不再解析归属（fail-closed，由一次性迁移清理）", () => {
    const stem = `${U1}/${HASH.slice(0, 2)}/${HASH}`;
    expect(resolveKeyOwner(`_cache/320/${stem}.webp`)).toBeNull();
  });

  it("_renditions：kind + 源键 stem + digest 段，归属取内嵌源键首段", () => {
    const stem = `${U3}/${HASH.slice(0, 2)}/${HASH}`;
    const digest = "d".repeat(64);
    expect(resolveKeyOwner(`_renditions/proxy/${stem}_${digest.slice(0, 16)}.mp4`)).toBe(U3);
    expect(resolveKeyOwner(`_renditions/sprite/${stem}_${digest.slice(0, 16)}.webp`)).toBe(U3);
    // kind 与扩展名不匹配、digest 段缺失或非 hex：一律 fail-closed
    expect(resolveKeyOwner(`_renditions/proxy/${stem}_${digest.slice(0, 16)}.webp`)).toBeNull();
    expect(resolveKeyOwner(`_renditions/sprite/${stem}.webp`)).toBeNull();
    expect(resolveKeyOwner(`_renditions/proxy/${stem}_${"z".repeat(16)}.mp4`)).toBeNull();
  });

  it("旧单向哈希形态（32 位 hex 文件名）解析不出属主", () => {
    const oldHash = "c".repeat(32);
    expect(resolveKeyOwner(`_sprite/${oldHash}.webp`)).toBeNull();
    expect(resolveKeyOwner(`_proxy/${oldHash}.mp4`)).toBeNull();
  });

  it("旧数字属主段（内容 / staging / 派生）不再识别（不做兼容解析）", () => {
    expect(resolveKeyOwner(`1/${HASH.slice(0, 2)}/${HASH}.png`)).toBeNull();
    expect(resolveKeyOwner(`staging/7/${UUID}`)).toBeNull();
    expect(resolveKeyOwner(`_cache/v2/64/1/${HASH.slice(0, 2)}/${HASH}.webp`)).toBeNull();
  });

  it("畸形 / 非托管命名空间 key 一律 null（fail-closed）", () => {
    expect(resolveKeyOwner("u1/ab/ok.png")).toBeNull();
    expect(resolveKeyOwner(`${U1}/ab/${"zz".repeat(32)}.png`)).toBeNull(); // hash 段非 hex
    expect(resolveKeyOwner("staging/notanumber/123e4567-e89b-12d3-a456-426614174000")).toBeNull();
    expect(resolveKeyOwner("_unknown/1/foo.webp")).toBeNull();
    expect(resolveKeyOwner("../etc/passwd")).toBeNull();
    expect(resolveKeyOwner("")).toBeNull();
  });

  it("派生 key 内嵌段非法（非内容键非 staging）→ null", () => {
    expect(resolveKeyOwner("_cache/v2/320/u1/ab/ok.webp")).toBeNull();
    expect(resolveKeyOwner(`_cache/v2/320/${U1}/../../etc.webp`)).toBeNull();
    // 旧产物根已退场：即使内嵌合法源键也不再解析归属（fail-closed，交给一次性清理）
    expect(resolveKeyOwner(`_sprite/${U1}/${HASH.slice(0, 2)}/${HASH}.webp`)).toBeNull();
    expect(resolveKeyOwner(`_proxy/${U1}/${HASH.slice(0, 2)}/${HASH}.mp4`)).toBeNull();
  });
});
