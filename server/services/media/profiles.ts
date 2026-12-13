/**
 * 媒体渲染配方（specs/media/media-rendition-pipeline.md 1.1 / 2 / 3.1 / 6 / 8.1）。
 *
 * 配方每个 id 单行，修改直接 UPDATE，不保留历史修订。影响输出的参数在 params，
 * 参与 digest；超时等执行限制在 runtime，不参与 digest。创建 rendition 行时把
 * 当前 params / runtime 快照写进行内，worker 只按快照渲染，因此配方更新不影响
 * 在途任务，也不会让同一 digest 出现两种参数。digest 不包含 profile id，
 * 只包含 kind、params、rendererVersion 与雪碧图的 dependsOn（代理 digest）。
 */
import { createHash } from "node:crypto";

import { z } from "zod";

import type { MediaProfile, MediaRendition } from "@server/core/database/generated/client";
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
/**
 * 雪碧图渲染器：v2 起格高驱动几何、单图多行网格（v1 为固定格宽单行）。
 * 版本变化让旧摘要行按新渲染器重建，旧产物由 superseded GC 回收。
 */
export const SPRITE_RENDERER_VERSION = 2;

const videoCodecSchema = z.string().regex(/^[a-z0-9_]+$/i).max(32);
const audioCodecSchema = z.string().regex(/^[a-z0-9_]+$/i).max(32);

export const proxyParamsSchema = z
  .object({
    /**
     * 代理目标短边上限（px）：横竖屏统一按短边缩放，长边等比推导；
     * 源短边更小时按源尺寸输出，不放大（timeline-proxy-first-media.md 2.2）。
     */
    maxShortSide: z.number().int().min(16).max(4096),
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
    /** 单格物理高（px）；格宽按源显示宽高比推导，不再配置固定格宽。 */
    cellHeight: z.number().int().min(32).max(512),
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

/** 当前配方（media_profiles 行）解析结果；rendererVersion 取当前代码常量。 */
export interface ResolvedProxyProfile {
  readonly id: string;
  readonly kind: "proxy";
  readonly rendererVersion: number;
  readonly params: ProxyParams;
  readonly runtime: ProfileRuntime;
}

export interface ResolvedSpriteProfile {
  readonly id: string;
  readonly kind: "sprite";
  readonly rendererVersion: number;
  readonly params: SpriteParams;
  readonly runtime: ProfileRuntime;
}

export interface ActiveMediaProfiles {
  readonly proxy: ResolvedProxyProfile;
  readonly sprite: ResolvedSpriteProfile;
}

/** rendition 行内配方快照的解析结果；worker 只依赖它渲染，不再回读配方表。 */
export interface ProxyRecipe {
  readonly kind: "proxy";
  readonly params: ProxyParams;
  readonly runtime: ProfileRuntime;
}

export interface SpriteRecipe {
  readonly kind: "sprite";
  readonly params: SpriteParams;
  readonly runtime: ProfileRuntime;
}

export type RenditionRecipe = ProxyRecipe | SpriteRecipe;

/** 配方缺失/非法/kind 不符：请求路径转 500 profile_invalid，worker 转不可重试失败。 */
export class MediaProfileError extends Error {
  readonly profileId: string;

  constructor(profileId: string, message: string) {
    super(message);
    this.name = "MediaProfileError";
    this.profileId = profileId;
  }
}

/** 输出参数的默认配方；管理端修改直接 UPDATE 当前行，不改默认值。 */
export const DEFAULT_PROXY_PARAMS: ProxyParams = {
  maxShortSide: 720,
  gopSeconds: 1,
  video: { codec: "libx264", preset: "veryfast", crf: 28, container: "mp4" },
  audio: { codec: "aac", bitrateKbps: 128 },
};

export const DEFAULT_SPRITE_PARAMS: SpriteParams = {
  secondsPerFrame: 0.5,
  minFrames: 8,
  maxFrames: 64,
  cellHeight: 128,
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

/** 代理摘要：kind + params + rendererVersion；不含 profile id。 */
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

function invalidParamsError(profileId: string, error: z.ZodError): MediaProfileError {
  return new MediaProfileError(
    profileId,
    `media profile ${profileId} has invalid params: ${error.issues
      .map((issue) => issue.message)
      .join("; ")}`,
  );
}

function invalidRuntimeError(profileId: string, error: z.ZodError): MediaProfileError {
  return new MediaProfileError(
    profileId,
    `media profile ${profileId} has invalid runtime: ${error.issues
      .map((issue) => issue.message)
      .join("; ")}`,
  );
}

function parseProxyParams(text: string, profileId: string): ProxyParams {
  const parsed = proxyParamsSchema.safeParse(parseJsonObject(text, profileId, "params"));
  if (!parsed.success) throw invalidParamsError(profileId, parsed.error);
  return parsed.data;
}

function parseSpriteParams(text: string, profileId: string): SpriteParams {
  const parsed = spriteParamsSchema.safeParse(parseJsonObject(text, profileId, "params"));
  if (!parsed.success) throw invalidParamsError(profileId, parsed.error);
  return parsed.data;
}

function parseRuntime(text: string, profileId: string): ProfileRuntime {
  const parsed = profileRuntimeSchema.safeParse(parseJsonObject(text, profileId, "runtime"));
  if (!parsed.success) throw invalidRuntimeError(profileId, parsed.error);
  return parsed.data;
}

function parseProxyRow(row: MediaProfile): ResolvedProxyProfile {
  if (row.kind !== "proxy") {
    throw new MediaProfileError(row.id, `media profile ${row.id} has kind ${row.kind}, expected proxy`);
  }
  return {
    id: row.id,
    kind: "proxy",
    rendererVersion: PROXY_RENDERER_VERSION,
    params: parseProxyParams(row.params, row.id),
    runtime: parseRuntime(row.runtime, row.id),
  };
}

function parseSpriteRow(row: MediaProfile): ResolvedSpriteProfile {
  if (row.kind !== "sprite") {
    throw new MediaProfileError(row.id, `media profile ${row.id} has kind ${row.kind}, expected sprite`);
  }
  return {
    id: row.id,
    kind: "sprite",
    rendererVersion: SPRITE_RENDERER_VERSION,
    params: parseSpriteParams(row.params, row.id),
    runtime: parseRuntime(row.runtime, row.id),
  };
}

/**
 * 读取并校验当前配方。请求路径每次调用（v1 无管理端热更新通道，读两行成本可控）；
 * 缺失、JSON 非法、zod 失败或 kind 不符都抛 MediaProfileError，调用方不得静默回退默认值。
 */
export async function loadActiveMediaProfiles(): Promise<ActiveMediaProfiles> {
  const rows = await prisma.mediaProfile.findMany({
    where: { id: { in: [PROXY_PROFILE_ID, SPRITE_PROFILE_ID] } },
  });
  const byId = new Map(rows.map((row) => [row.id, row]));

  const proxyRow = byId.get(PROXY_PROFILE_ID);
  if (!proxyRow) {
    throw new MediaProfileError(PROXY_PROFILE_ID, `media profile ${PROXY_PROFILE_ID} is not seeded`);
  }
  const spriteRow = byId.get(SPRITE_PROFILE_ID);
  if (!spriteRow) {
    throw new MediaProfileError(SPRITE_PROFILE_ID, `media profile ${SPRITE_PROFILE_ID} is not seeded`);
  }

  return { proxy: parseProxyRow(proxyRow), sprite: parseSpriteRow(spriteRow) };
}

/** 从 rendition 行内快照解析代理配方；参数与 digest 同源（创建时由同一份参数计算）。 */
export function proxyRecipeOf(
  row: Pick<MediaRendition, "kind" | "profileId" | "recipeParams" | "recipeRuntime">,
): ProxyRecipe {
  if (row.kind !== "proxy") {
    throw new MediaProfileError(
      row.profileId,
      `media rendition recipe has kind ${row.kind}, expected proxy`,
    );
  }
  return {
    kind: "proxy",
    params: parseProxyParams(row.recipeParams, row.profileId),
    runtime: parseRuntime(row.recipeRuntime, row.profileId),
  };
}

/** 从 rendition 行内快照解析雪碧图配方。 */
export function spriteRecipeOf(
  row: Pick<MediaRendition, "kind" | "profileId" | "recipeParams" | "recipeRuntime">,
): SpriteRecipe {
  if (row.kind !== "sprite") {
    throw new MediaProfileError(
      row.profileId,
      `media rendition recipe has kind ${row.kind}, expected sprite`,
    );
  }
  return {
    kind: "sprite",
    params: parseSpriteParams(row.recipeParams, row.profileId),
    runtime: parseRuntime(row.recipeRuntime, row.profileId),
  };
}

export interface MediaProfileSeed {
  id: string;
  kind: RenditionKind;
  params: unknown;
  runtime: ProfileRuntime;
  note: string;
}

/** 默认配方；只按 id 插入缺失行，永不更新既有 params / runtime。 */
export const DEFAULT_MEDIA_PROFILE_SEEDS: readonly MediaProfileSeed[] = [
  {
    id: PROXY_PROFILE_ID,
    kind: "proxy",
    params: DEFAULT_PROXY_PARAMS,
    runtime: DEFAULT_PROXY_RUNTIME,
    note: "默认代理配方",
  },
  {
    id: SPRITE_PROFILE_ID,
    kind: "sprite",
    params: DEFAULT_SPRITE_PARAMS,
    runtime: DEFAULT_SPRITE_RUNTIME,
    note: "默认雪碧图配方",
  },
];

/**
 * 启动播种。createMany + skipDuplicates = 「不存在才插入」：多实例并发启动时唯一约束
 * 只让一个实例写入，其余视为已播种，不修改既有 params / runtime。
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
