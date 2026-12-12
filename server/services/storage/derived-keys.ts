/**
 * 派生 key 形态知识单点（specs/storage/file-access-ownership.md 业务规则 7、
 * specs/storage/derived-deletion-linkage.md 规则 1/2、specs/media/media-rendition-pipeline.md 2.1）。
 *
 * 两套命名空间在此同址维护：
 * - `_cache` / `_posters`：按 TTL 清扫的派生产物，构造端（缩放缓存、海报母版）、
 *   归属解析端（ownership.ts）与删除联动枚举端（backend.ts listDerivedArtifactKeys）共用；
 * - `_renditions`：代理 / 雪碧图产物，由 media_renditions 登记，删除走 DB 编排而非
 *   源键删除联动；构造、解析与可读键域仍在此，避免第二份字面量。
 * 旧 `_sprite` / `_proxy` 只作为遗留根保留给审计与一次性清理，运行期不再构造或识别。
 * key 形态基础（内容键 stem）单点在 shared/url；档位类型由 `@server/core/metrics`
 * 单一提供（与指标 `tier` 标签同一取值集）。
 */
import {
  RESIZE_CACHE_VERSION,
  RESIZE_WIDTH_TIERS,
} from "@noxrea/shared/media-tiers";
import { isStorageKey, STORAGE_KEY_STEM_PATTERN, storageKeyStem } from "@noxrea/shared/url";
import type { DerivedTier } from "@server/core/metrics";

/**
 * 档位 → 命名空间根前缀（不含版本段）。`as const satisfies Record<DerivedTier, string>`
 * 保证新增档位时编译失败；`DERIVED_ROOT_PREFIXES` 直接由该映射的值派生，不维护第二份清单。
 * 导出给删除联动（backend.ts）按命名空间列举 poster 版本前缀，避免再抄一份字面量。
 */
export const DERIVED_ROOT_PREFIX_BY_TIER = {
  cache: "_cache/",
  poster: "_posters/",
} as const satisfies Record<DerivedTier, string>;

/**
 * 派生产物命名空间根清单（本地与对象存储同构；`_tmp` 是工作区临时区，不属对象命名空间，不在此列）。
 * 由 `DERIVED_ROOT_PREFIX_BY_TIER` 派生：新增档位自动纳入，不维护第二份清单。
 * 派生删除联动经 listDerivedArtifactKeys 覆盖全部根（specs/storage/derived-deletion-linkage.md 规则 1）。
 */
export const DERIVED_ROOT_PREFIXES = Object.freeze(Object.values(DERIVED_ROOT_PREFIX_BY_TIER));

/** 已退场的旧派生根：运行期不构造、不识别、不按龄清扫；仅供审计与一次性清理脚本枚举。 */
export const LEGACY_DERIVED_ROOT_PREFIXES = Object.freeze(["_sprite/", "_proxy/"] as const);

/** 媒体产物的统一根；代理与雪碧图均登记在 media_renditions，不再走 ensureArtifact。 */
export const RENDITION_ROOT_PREFIX = "_renditions/";

/** 媒体产物种类与输出扩展名（v1 固定；配方校验保证 container/format 与之一致）。 */
export const RENDITION_KINDS = ["proxy", "sprite"] as const;
export type RenditionKind = (typeof RENDITION_KINDS)[number];

export const RENDITION_EXT_BY_KIND = {
  proxy: "mp4",
  sprite: "webp",
} as const satisfies Record<RenditionKind, string>;

/** 当前 `_cache` 命名空间根：版本段由共享常量生成，运行期只识别当前版本（不兼容旧版本） */
const RESIZE_CACHE_ROOT = `${DERIVED_ROOT_PREFIX_BY_TIER.cache}v${RESIZE_CACHE_VERSION}`;

/**
 * 解析端形态（stem 捕获组 = 内嵌源键）与档位同址：与上方构造函数一一对应，同址维护。
 * `Record<DerivedTier, ...>` 强制每个档位都有解析规则，新增档位时编译失败。
 */
const DERIVED_KEY_PATTERNS: Readonly<Record<DerivedTier, RegExp>> = {
  cache: new RegExp(`^${RESIZE_CACHE_ROOT}/(?:\\d+)/(.+)\\.webp$`),
  // 根前缀自带尾随 `/`，直接拼接版本/参数段，不再补分隔符
  poster: new RegExp(`^${DERIVED_ROOT_PREFIX_BY_TIER.poster}v\\d+/(.+)\\.webp$`),
};

/**
 * `_renditions/{kind}/{源键去扩展名}_{digest 前 16 位}.{ext}`。
 * 捕获组 1 = kind、2 = 源键 stem、3 = digest 前 16 位、4 = 扩展名。
 */
const RENDITION_KEY_PATTERN = new RegExp(
  `^${RENDITION_ROOT_PREFIX}(proxy|sprite)/(.+)_([0-9a-f]{16})\\.(mp4|webp)$`,
);

/**
 * `Object.entries` 丢失 `Record` 的键类型；`Record<DerivedTier, RegExp>` 的键域由类型保证，
 * 在这里收口一次断言，避免循环处散落 cast。
 */
function derivedKeyEntries(): Array<[DerivedTier, RegExp]> {
  return Object.entries(DERIVED_KEY_PATTERNS) as Array<[DerivedTier, RegExp]>;
}

function matchDerivedKey(key: string): { tier: DerivedTier; stem: string } | null {
  for (const [tier, pattern] of derivedKeyEntries()) {
    const m = pattern.exec(key);
    if (m) return { tier, stem: m[1] };
  }
  return null;
}

/** 缩放缓存（图片与视频海报档位共用）：`_cache/v2/{tier}/{源键去扩展名}.webp` */
export function cacheKeyOf(storageKey: string, tier: number): string {
  return `${RESIZE_CACHE_ROOT}/${tier}/${storageKeyStem(storageKey)}.webp`;
}

/** 视频海报母版：`_posters/v{version}/{源键去扩展名}.webp`（版本由海报特性持有） */
export function posterMasterKey(storageKey: string, version: number): string {
  return `${DERIVED_ROOT_PREFIX_BY_TIER.poster}v${version}/${storageKeyStem(storageKey)}.webp`;
}

/** 媒体产物：`_renditions/{kind}/{源键去扩展名}_{digest 前 16 位}.{ext}`。 */
export function renditionKeyOf(kind: RenditionKind, sourceKey: string, digest: string): string {
  if (!isStorageKey(sourceKey)) {
    throw new Error(`rendition source must be a content storage key: ${sourceKey}`);
  }
  if (!/^[0-9a-f]{64}$/.test(digest)) {
    throw new Error(`rendition digest must be 64 lowercase hex chars: ${digest}`);
  }
  const stem = storageKeyStem(sourceKey);
  return `${RENDITION_ROOT_PREFIX}${kind}/${stem}_${digest.slice(0, 16)}.${RENDITION_EXT_BY_KIND[kind]}`;
}

/**
 * `_renditions` key 的内嵌源键 stem；kind/ext 不匹配、digest 段畸形或内嵌 stem
 * 不是合法内容键时返回 null（fail-closed）。
 */
export function renditionSourceStemOf(key: string): string | null {
  const m = RENDITION_KEY_PATTERN.exec(key);
  if (!m) return null;
  const kind = m[1] as RenditionKind;
  if (RENDITION_EXT_BY_KIND[kind] !== m[4]) return null;
  return STORAGE_KEY_STEM_PATTERN.test(m[2]) ? m[2] : null;
}

/** 是否为可读的媒体产物 key（形态合法且内嵌内容 stem 合法）。 */
export function isRenditionKey(key: string): boolean {
  return renditionSourceStemOf(key) !== null;
}

/**
 * 派生 key 的内嵌源键（去扩展名 stem）；非托管命名空间 / 旧单向哈希形态返回 null。
 * ownership.ts 据此取内嵌源键再判归属。
 */
export function derivedSourceStemOf(key: string): string | null {
  const derived = matchDerivedKey(key);
  if (derived) return derived.stem;
  return renditionSourceStemOf(key);
}

/**
 * 派生产物的指标档位（`specs/platform/observability-baseline.md` 规则 3.4 的 `tier` 标签）：
 * 与 key 的命名空间同址推导，非派生 key 返回 null。`_renditions` 不是档位（DB 登记，
 * 不走 ensureArtifact 指标）。
 */
export function derivedTierOf(key: string): DerivedTier | null {
  return matchDerivedKey(key)?.tier ?? null;
}

/**
 * 托管文件的**可读键域**（specs/storage/storage-signed-direct-delivery.md 规则 2.1）：内容键
 * （严格 `STORAGE_KEY_PATTERN`）、`_cache` / `_posters` 派生，或形态合法的 `_renditions` 产物。
 *
 * staging 键被刻意排除：它是直传在途的临时缓冲，尚未 promote 成托管文件，随时会被
 * 按龄清扫；对它签出访问 URL 等于把「可能消失的对象」当正式文件交付。读路由据此
 * 与「对象不存在」同响应（404，防存在性预言机）；归属解析（ownership.ts）仍接受
 * staging——写路径与清扫需要它。
 */
export function isReadableFileKey(key: string): boolean {
  return isStorageKey(key) || derivedSourceStemOf(key) !== null;
}

/** 删除联动枚举候选：精准 shard list 前缀 + 命中判定（specs/storage/derived-deletion-linkage.md 规则 1/2） */
export interface DerivedCandidate {
  /** 精准 shard list 前缀（含尾随 /），list 结果量级 = 该 shard 内的派生对象数 */
  prefix: string;
  /** 判定 listed key 是否为该源 key 的派生产物 */
  test: (listedKey: string) => boolean;
}

/**
 * 内容源 key 的派生枚举候选，`_cache` / `_posters` 两命名空间零全前缀扫描：
 * - `_cache`：版本段固定为当前共享版本，tier 段域静态展开（RESIZE_WIDTH_TIERS），
 *   stem 唯一无参数段，命中判定为整键等值；
 * - `_posters`：版本段动态累积，posterVersions 由调用方经 listCommonPrefixes 发现后传入。
 * `_renditions` 不参与：它由 media_renditions 登记、源删除编排显式删除，不按源键派生枚举。
 * posterVersions 传 null 表示后端无子前缀列举能力：`_posters` 退化为一条全前缀候选
 * （锚定正则），联动语义完整、成本回到全扫描。非内容 key（staging/派生/畸形）返回 []——
 * 联动仅对内容源执行（staging 清扫高频，不为每 key 付 list；staging 源派生由 TTL 兜底）。
 */
export function derivedCandidatesOf(
  key: string,
  posterVersions: readonly string[] | null,
): DerivedCandidate[] {
  const stem = storageKeyStem(key);
  const m = STORAGE_KEY_STEM_PATTERN.exec(stem);
  if (!m) return [];
  // stem 段域为 \d+/[0-9a-f]{2}/[0-9a-f]{64}（形态校验已过），无正则元字符，可直接拼入锚定正则
  const shard = `${m[1]}/${m[2]}/`;
  const candidates: DerivedCandidate[] = [];

  for (const tier of RESIZE_WIDTH_TIERS) {
    const derivedKey = `${RESIZE_CACHE_ROOT}/${tier}/${stem}.webp`;
    candidates.push({ prefix: `${RESIZE_CACHE_ROOT}/${tier}/${shard}`, test: (k) => k === derivedKey });
  }

  if (posterVersions === null) {
    const posterAll = new RegExp(`^${DERIVED_ROOT_PREFIX_BY_TIER.poster}v\\d+/${stem}\\.webp$`);
    candidates.push({ prefix: DERIVED_ROOT_PREFIX_BY_TIER.poster, test: (k) => posterAll.test(k) });
  } else {
    for (const version of posterVersions) {
      const derivedKey = `${version}${stem}.webp`; // version 形如 "_posters/v1/"
      candidates.push({ prefix: `${version}${shard}`, test: (k) => k === derivedKey });
    }
  }

  return candidates;
}
