/**
 * 全 bucket 审计核心（specs/storage/storage-s3-backend.md 规则 9，低频人工触发）。
 * 纯计算、零 IO：调用方提供 bucket 对象清单与各 DB 命名空间的期望集合，返回分类结果与异常计数。
 *
 * 分类口径：
 * - 主对象（内容寻址 {userId}/{ss}/{hash}{ext}）：bucket 有 DB 无 → 孤儿；
 *   DB 有 bucket 无 → 缺失（引用悬空，最高优先级）；
 * - staging/：直传暂存，超过 storage.staging_max_age_hours 说明按龄清扫未覆盖，逐条列出；
 * - _cache/_posters：TTL 派生产物，无 DB 行属正常，只计数；_tmp/：本地工作区临时区，同上；
 * - _renditions/：代理 / 雪碧图登记产物，与 media_renditions 双向对账——对象无行属孤儿，
 *   ready 行缺对象属缺失；pending/running/failed 行的对象可缺（生成中或失败残留）；
 * - inspirations/covers/：灵感封面独立命名空间，与 inspiration_entries.cover_key 双向对账——
 *   对象无引用属孤儿，条目 cover_key 缺对象属缺失；该前缀其它路径仍按未知列出；
 * - _sprite/、_proxy/：已退场旧根，逐条列出并计入异常（由 purge-legacy-renditions 清理）；
 * - 其余 key：无法归类的未知对象，逐条列出。
 */
import { INSPIRATION_COVER_PREFIX } from "@leosa/shared/inspirations";
import { isStorageKey } from "@leosa/shared/url";

import { STAGING_PREFIX } from "./backend";
import {
  DERIVED_ROOT_PREFIXES,
  LEGACY_DERIVED_ROOT_PREFIXES,
  RENDITION_ROOT_PREFIX,
} from "./derived-keys";

/** 审计计数的前缀全集：按龄派生根（_cache/_posters）+ `_tmp` 工作区（审计须覆盖临时区残留计数） */
const AUDIT_COUNTED_PREFIXES = [...DERIVED_ROOT_PREFIXES, "_tmp/"] as const;

export interface StorageAuditObject {
  key: string;
  lastModifiedMs: number;
}

export interface StorageAuditRenditionRow {
  storageKey: string | null;
  status: string;
}

export interface StorageAuditInput {
  objects: readonly StorageAuditObject[];
  /** file_objects 行推导出的期望内容键 */
  mainKeys: Iterable<string>;
  /** media_renditions 行登记的对象键与状态 */
  renditions: readonly StorageAuditRenditionRow[];
  /** inspiration_entries.cover_key 当前引用的封面键 */
  inspirationCoverKeys: Iterable<string>;
  /** staging 超龄阈值：lastModifiedMs 低于此值判超龄（0 缺失按在途处理） */
  stagingCutoffMs: number;
}

export interface StorageAuditResult {
  mainOk: number;
  orphanMain: string[];
  missingMain: string[];
  stagingFresh: string[];
  stagingStale: string[];
  derivedCounts: Array<{ prefix: string; count: number }>;
  renditionOk: number;
  orphanRenditions: string[];
  missingRenditions: string[];
  inspirationCoverOk: number;
  orphanInspirationCovers: string[];
  missingInspirationCovers: string[];
  legacyRenditions: string[];
  unknown: string[];
  problems: number;
}

export function auditStorageObjects(input: StorageAuditInput): StorageAuditResult {
  const expectedMain = new Set(input.mainKeys);
  const expectedRenditions = new Set(
    input.renditions.flatMap((row) => (row.storageKey ? [row.storageKey] : [])),
  );
  const readyRenditions = new Set(
    input.renditions.flatMap((row) =>
      row.status === "ready" && row.storageKey ? [row.storageKey] : [],
    ),
  );
  const expectedCovers = new Set(input.inspirationCoverKeys);

  const orphanMain: string[] = [];
  const missingMain: string[] = [];
  const stagingFresh: string[] = [];
  const stagingStale: string[] = [];
  const unknown: string[] = [];
  const legacyRenditions: string[] = [];
  const orphanRenditions: string[] = [];
  const missingRenditions: string[] = [];
  const orphanInspirationCovers: string[] = [];
  const missingInspirationCovers: string[] = [];
  const derivedCounts = AUDIT_COUNTED_PREFIXES.map((prefix) => ({ prefix, count: 0 }));
  const bucketMain = new Set<string>();
  const bucketRenditions = new Set<string>();
  const bucketCovers = new Set<string>();
  let mainOk = 0;
  let renditionOk = 0;
  let inspirationCoverOk = 0;

  for (const obj of input.objects) {
    if (obj.key.startsWith(STAGING_PREFIX)) {
      // lastModifiedMs 缺失（0）按在途处理：宁可漏报不误报
      (obj.lastModifiedMs > 0 && obj.lastModifiedMs < input.stagingCutoffMs
        ? stagingStale
        : stagingFresh
      ).push(obj.key);
      continue;
    }
    const derived = derivedCounts.find((d) => obj.key.startsWith(d.prefix));
    if (derived) {
      derived.count += 1;
      continue;
    }
    if (obj.key.startsWith(RENDITION_ROOT_PREFIX)) {
      bucketRenditions.add(obj.key);
      if (expectedRenditions.has(obj.key)) renditionOk += 1;
      else orphanRenditions.push(obj.key);
      continue;
    }
    if (obj.key.startsWith(INSPIRATION_COVER_PREFIX)) {
      bucketCovers.add(obj.key);
      if (expectedCovers.has(obj.key)) inspirationCoverOk += 1;
      else orphanInspirationCovers.push(obj.key);
      continue;
    }
    if (LEGACY_DERIVED_ROOT_PREFIXES.some((prefix) => obj.key.startsWith(prefix))) {
      legacyRenditions.push(obj.key);
      continue;
    }
    if (isStorageKey(obj.key)) {
      bucketMain.add(obj.key);
      if (expectedMain.has(obj.key)) {
        mainOk += 1;
      } else {
        orphanMain.push(obj.key);
      }
      continue;
    }
    unknown.push(obj.key);
  }
  for (const key of expectedMain) {
    if (!bucketMain.has(key)) missingMain.push(key);
  }
  for (const key of readyRenditions) {
    if (!bucketRenditions.has(key)) missingRenditions.push(key);
  }
  for (const key of expectedCovers) {
    if (!bucketCovers.has(key)) missingInspirationCovers.push(key);
  }

  const problems =
    orphanMain.length +
    missingMain.length +
    stagingStale.length +
    orphanRenditions.length +
    missingRenditions.length +
    orphanInspirationCovers.length +
    missingInspirationCovers.length +
    legacyRenditions.length +
    unknown.length;

  return {
    mainOk,
    orphanMain,
    missingMain,
    stagingFresh,
    stagingStale,
    derivedCounts,
    renditionOk,
    orphanRenditions,
    missingRenditions,
    inspirationCoverOk,
    orphanInspirationCovers,
    missingInspirationCovers,
    legacyRenditions,
    unknown,
    problems,
  };
}
