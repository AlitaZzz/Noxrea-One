/**
 * 媒体渲染配方：canonical JSON、digest 稳定性与配方校验
 * （specs/media/media-rendition-pipeline.md 1.4 / 2.2 / 8.1）。
 *
 * digest 是产物身份：参数任一变化、rendererVersion 变化、雪碧图代理依赖变化
 * 都必须产生新摘要；配方 id 不参与，避免配方管理方式影响复用。
 */
import { canonicalJson } from "@leosa/shared/canonical-json";
import { describe, expect, it } from "vitest";

import {
  DEFAULT_PROXY_PARAMS,
  DEFAULT_SPRITE_PARAMS,
  profileRuntimeSchema,
  proxyDigestOf,
  proxyParamsSchema,
  proxyRecipeOf,
  spriteDigestOf,
  spriteParamsSchema,
  spriteRecipeOf,
} from "@server/services/media/profiles";

describe("canonicalJson", () => {
  it("对象键递归排序，数组保序，值语义不变", () => {
    const a = canonicalJson({ b: 2, a: { d: [3, 1], c: "x" } });
    const b = canonicalJson({ a: { c: "x", d: [3, 1] }, b: 2 });
    expect(a).toBe(b);
    expect(a).toBe('{"a":{"c":"x","d":[3,1]},"b":2}');
  });

  it("标量与 null 按 JSON 编码", () => {
    expect(canonicalJson(null)).toBe("null");
    expect(canonicalJson("x")).toBe('"x"');
    expect(canonicalJson(1.5)).toBe("1.5");
  });

  it("拒绝非 JSON 值：非有限数、稀疏数组、非普通对象与 undefined 属性", () => {
    expect(() => canonicalJson(Number.NaN)).toThrow();
    expect(() => canonicalJson(Number.POSITIVE_INFINITY)).toThrow();
    const sparse: unknown[] = new Array(2);
    sparse[1] = 1;
    expect(() => canonicalJson(sparse)).toThrow();
    expect(() => canonicalJson(new Date())).toThrow();
    expect(() => canonicalJson({ a: undefined })).toThrow();
  });
});

describe("代理配方摘要", () => {
  it("同一参数键序不同 → 摘要相同", () => {
    const reordered = {
      audio: { bitrateKbps: 128, codec: "aac" },
      video: { crf: 28, container: "mp4" as const, preset: "veryfast" as const, codec: "libx264" },
      gopSeconds: 1,
      maxShortSide: 720,
    };
    expect(proxyDigestOf(reordered)).toBe(proxyDigestOf(DEFAULT_PROXY_PARAMS));
  });

  it("任一参数变化 → 摘要变化", () => {
    const base = proxyDigestOf(DEFAULT_PROXY_PARAMS);
    expect(proxyDigestOf({ ...DEFAULT_PROXY_PARAMS, maxShortSide: 721 })).not.toBe(base);
    expect(
      proxyDigestOf({
        ...DEFAULT_PROXY_PARAMS,
        video: { ...DEFAULT_PROXY_PARAMS.video, crf: 29 },
      }),
    ).not.toBe(base);
    expect(
      proxyDigestOf({
        ...DEFAULT_PROXY_PARAMS,
        audio: { ...DEFAULT_PROXY_PARAMS.audio, bitrateKbps: 129 },
      }),
    ).not.toBe(base);
  });

  it("rendererVersion 变化 → 摘要变化", () => {
    expect(proxyDigestOf(DEFAULT_PROXY_PARAMS, 2)).not.toBe(
      proxyDigestOf(DEFAULT_PROXY_PARAMS, 1),
    );
  });
});

describe("雪碧图配方摘要", () => {
  const proxyDigest = proxyDigestOf(DEFAULT_PROXY_PARAMS);

  it("稳定；参数 / rendererVersion / 代理摘要变化均产生新摘要", () => {
    const base = spriteDigestOf(DEFAULT_SPRITE_PARAMS, proxyDigest);
    expect(spriteDigestOf(DEFAULT_SPRITE_PARAMS, proxyDigest)).toBe(base);
    expect(spriteDigestOf({ ...DEFAULT_SPRITE_PARAMS, cellHeight: 130 }, proxyDigest)).not.toBe(base);
    expect(spriteDigestOf(DEFAULT_SPRITE_PARAMS, proxyDigest, 3)).not.toBe(base);
    expect(
      spriteDigestOf(DEFAULT_SPRITE_PARAMS, proxyDigestOf({ ...DEFAULT_PROXY_PARAMS, maxShortSide: 721 })),
    ).not.toBe(base);
  });
});

describe("行内配方快照", () => {
  it("解析 params / runtime 快照，digest 与快照参数同源", () => {
    const params = { ...DEFAULT_PROXY_PARAMS, maxShortSide: 640 };
    const recipe = proxyRecipeOf({
      kind: "proxy",
      profileId: "proxy.scrub",
      recipeParams: canonicalJson(params),
      recipeRuntime: canonicalJson({ timeoutSeconds: 300 }),
    });
    expect(recipe).toEqual({
      kind: "proxy",
      params,
      runtime: { timeoutSeconds: 300 },
    });
    expect(proxyDigestOf(recipe.params)).toBe(proxyDigestOf(params));

    const sprite = spriteRecipeOf({
      kind: "sprite",
      profileId: "sprite.storyboard",
      recipeParams: canonicalJson(DEFAULT_SPRITE_PARAMS),
      recipeRuntime: canonicalJson({ timeoutSeconds: 120 }),
    });
    expect(sprite.params).toEqual(DEFAULT_SPRITE_PARAMS);
  });

  it("kind 不符或快照非法抛 MediaProfileError", () => {
    expect(() =>
      proxyRecipeOf({
        kind: "sprite",
        profileId: "sprite.storyboard",
        recipeParams: canonicalJson(DEFAULT_SPRITE_PARAMS),
        recipeRuntime: canonicalJson({ timeoutSeconds: 120 }),
      }),
    ).toThrowError(/expected proxy/);
    expect(() =>
      proxyRecipeOf({
        kind: "proxy",
        profileId: "proxy.scrub",
        recipeParams: "{}",
        recipeRuntime: canonicalJson({ timeoutSeconds: 900 }),
      }),
    ).toThrowError(/invalid params/);
  });
});

describe("配方校验", () => {
  it("默认配方合法", () => {
    expect(proxyParamsSchema.parse(DEFAULT_PROXY_PARAMS)).toEqual(DEFAULT_PROXY_PARAMS);
    expect(spriteParamsSchema.parse(DEFAULT_SPRITE_PARAMS)).toEqual(DEFAULT_SPRITE_PARAMS);
    expect(profileRuntimeSchema.parse({ timeoutSeconds: 900 })).toEqual({ timeoutSeconds: 900 });
  });

  it("v1 固定封装 / 格式 / 来源：漂移即拒绝", () => {
    expect(() =>
      proxyParamsSchema.parse({
        ...DEFAULT_PROXY_PARAMS,
        video: { ...DEFAULT_PROXY_PARAMS.video, container: "webm" },
      }),
    ).toThrow();
    expect(() =>
      spriteParamsSchema.parse({ ...DEFAULT_SPRITE_PARAMS, format: "png" }),
    ).toThrow();
    expect(() =>
      spriteParamsSchema.parse({ ...DEFAULT_SPRITE_PARAMS, source: "source" }),
    ).toThrow();
  });

  it("未知字段、越界与帧数区间倒置均拒绝", () => {
    expect(() => proxyParamsSchema.parse({ ...DEFAULT_PROXY_PARAMS, extra: true })).toThrow();
    expect(() => proxyParamsSchema.parse({ ...DEFAULT_PROXY_PARAMS, gopSeconds: 0 })).toThrow();
    expect(() =>
      spriteParamsSchema.parse({ ...DEFAULT_SPRITE_PARAMS, minFrames: 21, maxFrames: 20 }),
    ).toThrow();
    expect(() => profileRuntimeSchema.parse({ timeoutSeconds: 4 })).toThrow();
    expect(() => profileRuntimeSchema.parse({ timeoutSeconds: 1801 })).toThrow();
  });
});
