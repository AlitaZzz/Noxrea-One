/**
 * 全 bucket 审计核心：灵感封面命名空间与 DB 引用对账，及既有关联命名空间分类回归。
 */
import { describe, expect, it } from "vitest";

import { INSPIRATION_COVER_PREFIX } from "@leosa/shared/inspirations";
import { auditStorageObjects, type StorageAuditInput } from "@server/services/storage/audit";
import { testUid } from "../../helpers/test-ids";

const mainKeyOf = (n: string, hashChar: string) => `${testUid(Number(n))}/${hashChar.repeat(2)}/${hashChar.repeat(64)}.png`;
const coverKeyOf = (name: string) => `${INSPIRATION_COVER_PREFIX}src_a/${name}.webp`;

function input(overrides: Partial<StorageAuditInput>): StorageAuditInput {
  return {
    objects: [],
    mainKeys: [],
    renditions: [],
    inspirationCoverKeys: [],
    stagingCutoffMs: 1_000,
    ...overrides,
  };
}

describe("auditStorageObjects", () => {
  it("inspirations/covers/ 按 inspiration_entries.cover_key 对账，匹配对象不计未知或异常", () => {
    const mainKey = mainKeyOf("1", "a");
    const coverA = coverKeyOf("cover-a");
    const result = auditStorageObjects(
      input({
        objects: [
          { key: mainKey, lastModifiedMs: 2_000 },
          { key: coverA, lastModifiedMs: 2_000 },
        ],
        mainKeys: [mainKey],
        // 多个条目可共享同一封面 key：引用集合去重后只对账一次
        inspirationCoverKeys: [coverA, coverA],
      }),
    );

    expect(result.mainOk).toBe(1);
    expect(result.inspirationCoverOk).toBe(1);
    expect(result.orphanInspirationCovers).toEqual([]);
    expect(result.missingInspirationCovers).toEqual([]);
    expect(result.unknown).toEqual([]);
    expect(result.problems).toBe(0);
  });

  it("灵感封面孤儿与缺失计入异常；inspirations/ 下非 covers 路径仍归入未知", () => {
    const referenced = coverKeyOf("referenced");
    const orphan = coverKeyOf("orphan");
    const missing = coverKeyOf("missing");
    const nonCover = "inspirations/other/file.bin";
    const result = auditStorageObjects(
      input({
        objects: [
          { key: referenced, lastModifiedMs: 2_000 },
          { key: orphan, lastModifiedMs: 2_000 },
          { key: nonCover, lastModifiedMs: 2_000 },
        ],
        inspirationCoverKeys: [referenced, missing],
      }),
    );

    expect(result.inspirationCoverOk).toBe(1);
    expect(result.orphanInspirationCovers).toEqual([orphan]);
    expect(result.missingInspirationCovers).toEqual([missing]);
    expect(result.unknown).toEqual([nonCover]);
    expect(result.problems).toBe(3);
  });

  it("既有主对象 / staging / 派生根 / _renditions / 旧产物根分类保持", () => {
    const mainPresent = mainKeyOf("1", "a");
    const mainMissing = mainKeyOf("2", "b");
    const mainOrphan = mainKeyOf("3", "c");
    const readyRendition = "_renditions/proxy/01900000-0000-7000-8000-000000000001/aa/abc_0123456789abcdef.mp4";
    const missingRendition = "_renditions/sprite/01900000-0000-7000-8000-000000000001/aa/abc_fedcba9876543210.webp";
    const orphanRendition = "_renditions/proxy/01900000-0000-7000-8000-000000000001/aa/orphan_0123456789abcdef.mp4";
    const legacyKey = "_sprite/old.jpg";
    const result = auditStorageObjects(
      input({
        objects: [
          { key: "staging/01900000-0000-7000-8000-000000000001/fresh", lastModifiedMs: 5_000 },
          { key: "staging/01900000-0000-7000-8000-000000000001/stale", lastModifiedMs: 500 },
          { key: "_cache/v2/300/01900000-0000-7000-8000-000000000001/aa/abc.webp", lastModifiedMs: 2_000 },
          { key: "_posters/v1/01900000-0000-7000-8000-000000000001/aa/abc.webp", lastModifiedMs: 2_000 },
          { key: "_tmp/leftover.bin", lastModifiedMs: 2_000 },
          { key: readyRendition, lastModifiedMs: 2_000 },
          { key: orphanRendition, lastModifiedMs: 2_000 },
          { key: legacyKey, lastModifiedMs: 2_000 },
          { key: mainPresent, lastModifiedMs: 2_000 },
          { key: mainOrphan, lastModifiedMs: 2_000 },
          { key: "random.bin", lastModifiedMs: 2_000 },
        ],
        mainKeys: [mainPresent, mainMissing],
        renditions: [
          { storageKey: readyRendition, status: "ready" },
          { storageKey: missingRendition, status: "ready" },
        ],
      }),
    );

    expect(result.mainOk).toBe(1);
    expect(result.orphanMain).toEqual([mainOrphan]);
    expect(result.missingMain).toEqual([mainMissing]);
    expect(result.stagingFresh).toEqual(["staging/01900000-0000-7000-8000-000000000001/fresh"]);
    expect(result.stagingStale).toEqual(["staging/01900000-0000-7000-8000-000000000001/stale"]);
    expect(result.derivedCounts).toEqual([
      { prefix: "_cache/", count: 1 },
      { prefix: "_posters/", count: 1 },
      { prefix: "_tmp/", count: 1 },
    ]);
    expect(result.renditionOk).toBe(1);
    expect(result.orphanRenditions).toEqual([orphanRendition]);
    expect(result.missingRenditions).toEqual([missingRendition]);
    expect(result.legacyRenditions).toEqual([legacyKey]);
    expect(result.unknown).toEqual(["random.bin"]);
    expect(result.problems).toBe(7);
  });
});
