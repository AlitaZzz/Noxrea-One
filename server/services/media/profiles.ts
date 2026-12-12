/**
 * 媒体渲染配方（specs/media/media-rendition-pipeline.md 1.4 / 3.1 / 8.1）。
 *
 * 配方按 id + revision 版本化，行只增不改；活跃修订 = 同 id 的最大 revision。
 * 影响输出的参数在 params，参与 digest；超时等执行限制在 runtime，不参与 digest。
 * digest 不包含 profile id / revision，只包含 kind、params、rendererVersion 与
 * 雪碧图的 dependsOn（代理 digest），因此同一输出不会因修订管理方式变化而重复生成。
 */
import { createHash } from "node:crypto";

import { z } from "zod";

import type { MediaProfile } from "@server/core/database/generated/client";
import { prisma } from "@server/core/database/client";
import { logEvent } from "@server/core/logger/utils";
import type { RenditionKind } from "@server/services/storage/derived-keys";

/** 产物种类；与数据库 kind、对象键目录一致（key 域单点在 derived-keys）。 */
export type { RenditionKind };

/** v1 固定配方 id；后续管理端新增配方时按 kind 选择，不在请求里暴露。 */
export const PROXY_PROFILE_ID = "proxy.scrub";
export const SPRITE_PROFILE_ID = "sprite.storyboard";

/**
 * 渲染器代码版本：参与 digest。改变 ffmpeg 命令语义、输出封装或元数据口径时递增，
 * 让旧行按新摘要重建；不得因配方参数变化而递增（参数已在 digest 内）。
 */
export const PROXY_RENDERER_VERSION = 1;
export const SPRITE_RENDERER_VERSION = 1;

const videoCodecSchema = z.string().regex(/^[a-z0-9_]+$/i).max(32);
const audioCodecSchema = z.string().regex(/^[a-z0-9_]+$/i).max(32);

export const proxyParamsSchema = z
  .object({
    /** 代理目标宽度上限（px）；源更小时按源宽输出，不放大。 */
    maxWidth: z.number().int().min(16).max(4096),
    /** 关键帧间隔（秒）；拖动 seek 最坏解码该时长。 */
    gopSeconds: z.number().positive().min(0.1).max(10),
    video: z
      .object({
        codec: videoCodecSchema,
        preset: z.enum([
          "ultrafast",
          "superfast",
          "veryfast",
          "faster",
          "fast",
          "medium",
          "slow",
          "slower",
          "veryslow",
        ]),
        crf: z.number().int().min(0).max(51),
        /** v1 固定 mp4：浏览器原生播放与 faststart 语义都依赖它。 */
        container: z.literal("mp4"),
      })
      .strict(),
    audio: z
      .object({
        codec: audioCodecSchema,
        bitrateKbps: z.number().int().min(16).max(512),
      })
      .strict(),
  })
  .strict();

export const spriteParamsSchema = z
  .object({
    /** 每格代表的源时间（秒）；帧数由代理时长推导后钳制。 */
    secondsPerFrame: z.number().positive().min(0.1).max(10),
    minFrames: z.number().int().min(1).max(100),
    maxFrames: z.number().int().min(1).max(100),
    cellWidth: z.number().int().min(32).max(1024),
    format: z.literal("webp"),
    quality: z.number().int().min(1).max(100),
    /** v1 固定从代理采样，不再全量下载/解码源。 */
    source: z.literal("proxy"),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.minFrames > value.maxFrames) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["minFrames"],
        message: "minFrames must be <= maxFrames",
      });
    }
  });

export const profileRuntimeSchema = z
  .object({
    /** 单次渲染的 ffmpeg 超时（秒）；不参与 digest。 */
    timeoutSeconds: z.number().int().min(5).max(1800),
  })
  .strict();

export type ProxyParams = z.infer<typeof proxyParamsSchema>;
export type SpriteParams = z.infer<typeof spriteParamsSchema>;
export type ProfileRuntime = z.infer<typeof profileRuntimeSchema>;

export interface ResolvedProxyProfile {
  readonly id: string;
  readonly revision: number;
  readonly kind: "proxy";
  readonly rendererVersion: number;
  readonly params: ProxyParams;
  readonly runtime: ProfileRuntime;
}

export interface ResolvedSpriteProfile {
  readonly id: string;
  readonly revision: number;
  readonly kind: "sprite";
  readonly rendererVersion: number;
  readonly params: SpriteParams;
  readonly runtime: ProfileRuntime;
}

export interface ActiveMediaProfiles {
  readonly proxy: ResolvedProxyProfile;
  readonly sprite: ResolvedSpriteProfile;
}

/** 配方缺失/非法/kind 不符：请求路径转 500 profile_invalid，worker 转不可重试失败。 */
export class MediaProfileError extends Error {
  readonly profileId: string;

  constructor(profileId: string, message: string) {
    super(message);
    this.name = "MediaProfileError";
    this.profileId = profileId;
  }
}

/** 输出参数的默认 v1 配方；与当前实现参数一致，变更时新增 revision，不改历史行。 */
export const DEFAULT_PROXY_PARAMS: ProxyParams = {
  maxWidth: 480,
  gopSeconds: 1,
  video: { codec: "libx264", preset: "veryfast", crf: 30, container: "mp4" },
  audio: { codec: "aac", bitrateKbps: 96 },
};

export const DEFAULT_SPRITE_PARAMS: SpriteParams = {
  secondsPerFrame: 0.5,
  minFrames: 8,
  maxFrames: 20,
  cellWidth: 160,
  format: "webp",
  quality: 78,
  source: "proxy",
};

export const DEFAULT_PROXY_RUNTIME: ProfileRuntime = { timeoutSeconds: 900 };
export const DEFAULT_SPRITE_RUNTIME: ProfileRuntime = { timeoutSeconds: 120 };

/**
 * 稳定 canonical JSON：对象键排序、数组保序、字符串转义交给 JSON.stringify。
 * 只接受 JSON 值（配方经 zod 校验后不会出现 undefined / 函数）。
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    const encoded = JSON.stringify(value);
    if (encoded === undefined) throw new Error("canonicalJson received a non-JSON value");
    return encoded;
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
    .join(",")}}`;
}

function sha256Hex(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/** 代理摘要：kind + params + rendererVersion；不含 profile id/revision。 */
export function proxyDigestOf(params: ProxyParams, rendererVersion = PROXY_RENDERER_VERSION): string {
  return sha256Hex(
    canonicalJson({ kind: "proxy", params, rendererVersion }),
  );
}

/** 雪碧图摘要：额外包含代理摘要，代理输出变化时自动重建雪碧图。 */
export function spriteDigestOf(
  params: SpriteParams,
  proxyDigest: string,
  rendererVersion = SPRITE_RENDERER_VERSION,
): string {
  return sha256Hex(
    canonicalJson({ kind: "sprite", params, rendererVersion, dependsOn: proxyDigest }),
  );
}

function parseJsonObject(text: string, profileId: string, field: "params" | "runtime"): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new MediaProfileError(profileId, `media profile ${profileId} has invalid ${field} JSON`);
  }
}

function parseRuntime(row: MediaProfile): ProfileRuntime {
  const parsed = profileRuntimeSchema.safeParse(parseJsonObject(row.runtime, row.id, "runtime"));
  if (!parsed.success) {
    throw new MediaProfileError(
      row.id,
      `media profile ${row.id}@${row.revision} has invalid runtime: ${parsed.error.issues
        .map((issue) => issue.message)
        .join("; ")}`,
    );
  }
  return parsed.data;
}

function parseProxyRow(row: MediaProfile): ResolvedProxyProfile {
  if (row.kind !== "proxy") {
    throw new MediaProfileError(row.id, `media profile ${row.id} has kind ${row.kind}, expected proxy`);
  }
  const parsed = proxyParamsSchema.safeParse(parseJsonObject(row.params, row.id, "params"));
  if (!parsed.success) {
    throw new MediaProfileError(
      row.id,
      `media profile ${row.id}@${row.revision} has invalid params: ${parsed.error.issues
        .map((issue) => issue.message)
        .join("; ")}`,
    );
  }
  return {
    id: row.id,
    revision: row.revision,
    kind: "proxy",
    rendererVersion: PROXY_RENDERER_VERSION,
    params: parsed.data,
    runtime: parseRuntime(row),
  };
}

function parseSpriteRow(row: MediaProfile): ResolvedSpriteProfile {
  if (row.kind !== "sprite") {
    throw new MediaProfileError(row.id, `media profile ${row.id} has kind ${row.kind}, expected sprite`);
  }
  const parsed = spriteParamsSchema.safeParse(parseJsonObject(row.params, row.id, "params"));
  if (!parsed.success) {
    throw new MediaProfileError(
      row.id,
      `media profile ${row.id}@${row.revision} has invalid params: ${parsed.error.issues
        .map((issue) => issue.message)
        .join("; ")}`,
    );
  }
  return {
    id: row.id,
    revision: row.revision,
    kind: "sprite",
    rendererVersion: SPRITE_RENDERER_VERSION,
    params: parsed.data,
    runtime: parseRuntime(row),
  };
}

/**
 * 读取并校验活跃配方。请求路径每次调用（v1 无管理端热更新通道，读两行成本可控）；
 * 缺失、JSON 非法、zod 失败或 kind 不符都抛 MediaProfileError，调用方不得静默回退默认值。
 */
export async function loadActiveMediaProfiles(): Promise<ActiveMediaProfiles> {
  const rows = await prisma.mediaProfile.findMany({
    where: { id: { in: [PROXY_PROFILE_ID, SPRITE_PROFILE_ID] } },
    orderBy: [{ id: "asc" }, { revision: "desc" }],
  });
  const active = new Map<string, MediaProfile>();
  for (const row of rows) {
    if (!active.has(row.id)) active.set(row.id, row);
  }

  const proxyRow = active.get(PROXY_PROFILE_ID);
  if (!proxyRow) {
    throw new MediaProfileError(PROXY_PROFILE_ID, `media profile ${PROXY_PROFILE_ID} is not seeded`);
  }
  const spriteRow = active.get(SPRITE_PROFILE_ID);
  if (!spriteRow) {
    throw new MediaProfileError(SPRITE_PROFILE_ID, `media profile ${SPRITE_PROFILE_ID} is not seeded`);
  }

  return { proxy: parseProxyRow(proxyRow), sprite: parseSpriteRow(spriteRow) };
}

/** 按行记录的修订读取配方；worker 执行前校验，防止部署中途修订被并发替换。 */
export async function loadProfileRevision(
  profileId: string,
  revision: number,
  expectedKind: RenditionKind,
): Promise<ResolvedProxyProfile | ResolvedSpriteProfile> {
  const row = await prisma.mediaProfile.findUnique({
    where: { id_revision: { id: profileId, revision } },
  });
  if (!row) {
    throw new MediaProfileError(profileId, `media profile ${profileId}@${revision} does not exist`);
  }
  return expectedKind === "proxy" ? parseProxyRow(row) : parseSpriteRow(row);
}

export interface MediaProfileSeed {
  id: string;
  revision: number;
  kind: RenditionKind;
  params: unknown;
  runtime: ProfileRuntime;
  note: string;
}

/** v1 默认配方；只插入、(id, revision) 冲突视为已播种，永不更新既有行。 */
export const DEFAULT_MEDIA_PROFILE_SEEDS: readonly MediaProfileSeed[] = [
  {
    id: PROXY_PROFILE_ID,
    revision: 1,
    kind: "proxy",
    params: DEFAULT_PROXY_PARAMS,
    runtime: DEFAULT_PROXY_RUNTIME,
    note: "v1 默认代理配方",
  },
  {
    id: SPRITE_PROFILE_ID,
    revision: 1,
    kind: "sprite",
    params: DEFAULT_SPRITE_PARAMS,
    runtime: DEFAULT_SPRITE_RUNTIME,
    note: "v1 默认雪碧图配方",
  },
];

/**
 * 启动播种。createMany + skipDuplicates = 「不存在才插入」：多实例并发启动时唯一约束
 * 只让一个实例写入，其余视为已播种，不修改既有 params/runtime（修订不可变）。
 */
export async function seedDefaultMediaProfiles(): Promise<void> {
  const data = DEFAULT_MEDIA_PROFILE_SEEDS.map((seed) => {
    const params =
      seed.kind === "proxy"
        ? proxyParamsSchema.parse(seed.params)
        : spriteParamsSchema.parse(seed.params);
    profileRuntimeSchema.parse(seed.runtime);
    return {
      id: seed.id,
      revision: seed.revision,
      kind: seed.kind,
      params: canonicalJson(params),
      runtime: canonicalJson(seed.runtime),
      note: seed.note,
      createdBy: null,
    };
  });

  const created = await prisma.mediaProfile.createMany({ data, skipDuplicates: true });
  if (created.count > 0) {
    logEvent("media", { stage: "profiles_seeded", count: created.count });
  }
}
