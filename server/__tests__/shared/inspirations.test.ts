import { describe, expect, it } from "vitest";

import {
  emptyInspirationSourceDefaults,
  inspirationCoverUrl,
  isSafeHttpUrl,
  isSafeInspirationSourceUrl,
  normalizeInspirationSourceConfig,
  normalizeInspirationSourceDefaults,
  normalizeInspirationTags,
  validateInspirationSourceInput,
  type InspirationSourceWriteInput,
} from "@leosa/shared/inspirations";

function validInput(overrides: Partial<InspirationSourceWriteInput> = {}): InspirationSourceWriteInput {
  return {
    name: "示例来源",
    kind: "json_feed",
    config: { feedUrl: "https://example.com/feed.json" },
    enabled: true,
    intervalMinutes: 360,
    defaults: emptyInspirationSourceDefaults(),
    ...overrides,
  };
}

describe("shared/inspirations 校验与工具", () => {
  it("isSafeHttpUrl 仅接受无凭据的 http/https 绝对地址", () => {
    expect(isSafeHttpUrl("https://example.com/path?x=1")).toBe(true);
    expect(isSafeHttpUrl("http://example.com")).toBe(true);
    expect(isSafeHttpUrl("ftp://example.com")).toBe(false);
    expect(isSafeHttpUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeHttpUrl("https://user:pass@example.com")).toBe(false);
    expect(isSafeHttpUrl("https://user@example.com")).toBe(false);
    expect(isSafeHttpUrl("not a url")).toBe(false);
    expect(isSafeHttpUrl("")).toBe(false);
  });

  it("isSafeInspirationSourceUrl 排除空值与非 http(s)", () => {
    expect(isSafeInspirationSourceUrl("https://example.com/a")).toBe(true);
    expect(isSafeInspirationSourceUrl(null)).toBe(false);
    expect(isSafeInspirationSourceUrl(undefined)).toBe(false);
    expect(isSafeInspirationSourceUrl("")).toBe(false);
    expect(isSafeInspirationSourceUrl("file:///etc/passwd")).toBe(false);
  });

  it("inspirationCoverUrl 编码路径与版本段", () => {
    expect(inspirationCoverUrl("ent_1", "abc123")).toBe("/api/inspirations/covers/ent_1?v=abc123");
    expect(inspirationCoverUrl("ent/../x", "a b")).toBe("/api/inspirations/covers/ent%2F..%2Fx?v=a%20b");
  });

  it("normalizeInspirationTags 去空白、大小写不敏感去重、截断长度与数量", () => {
    expect(
      normalizeInspirationTags(["  Anime ", "anime", "", "a   b", "x".repeat(40), 3, null], 6, 32),
    ).toEqual(["Anime", "a b", "x".repeat(32)]);
    expect(normalizeInspirationTags(["a", "b", "c"], 2)).toEqual(["a", "b"]);
    expect(normalizeInspirationTags(null, 6)).toEqual([]);
    expect(normalizeInspirationTags("not-array", 6)).toEqual([]);
  });

  it("合法输入通过共享校验", () => {
    expect(validateInspirationSourceInput(validInput())).toEqual([]);
    expect(
      validateInspirationSourceInput(
        validInput({
          kind: "seedance_cases",
          config: { casesUrl: "https://a.example/cases.json", taxonomyUrl: "https://a.example/tax.json" },
          intervalMinutes: 60,
          defaults: { mode: "video", category: "短剧", tags: ["tag"], credit: "作者", license: "CC" },
        }),
      ),
    ).toEqual([]);
  });

  it("字段级错误码覆盖名称、地址、间隔、默认值与标签", () => {
    const issues = validateInspirationSourceInput(
      validInput({
        name: "   ",
        config: { feedUrl: "https://user:pw@example.com/feed" },
        intervalMinutes: 30,
        defaults: {
          mode: "audio" as never,
          category: "c".repeat(41),
          tags: ["t".repeat(33)],
          credit: "c".repeat(121),
          license: "l".repeat(121),
        },
      }),
    );
    expect(issues.map((issue) => `${issue.field}:${issue.code}`)).toEqual([
      "name:name_required",
      "config.feedUrl:url_invalid",
      "intervalMinutes:interval_invalid",
      "defaults.mode:default_mode_invalid",
      "defaults.category:default_category_too_long",
      "defaults.tags:default_tag_too_long",
      "defaults.credit:default_credit_too_long",
      "defaults.license:default_license_too_long",
    ]);
  });

  it("seedance_cases 要求两个地址，其他类型只看 feedUrl；kind 非法提前返回", () => {
    expect(
      validateInspirationSourceInput(
        validInput({ kind: "seedance_cases", config: { casesUrl: "https://a.example/cases", taxonomyUrl: "" } }),
      ).map((issue) => `${issue.field}:${issue.code}`),
    ).toEqual(["config.taxonomyUrl:taxonomyUrl_required"]);

    expect(
      validateInspirationSourceInput(validInput({ config: { feedUrl: "" } })).map(
        (issue) => `${issue.field}:${issue.code}`,
      ),
    ).toEqual(["config.feedUrl:feedUrl_required"]);

    expect(
      validateInspirationSourceInput(
        validInput({ kind: "unknown" as never, config: { feedUrl: "" } }),
      ).map((issue) => `${issue.field}:${issue.code}`),
    ).toEqual(["kind:kind_invalid"]);

    expect(
      validateInspirationSourceInput(
        validInput({ config: { feedUrl: `https://example.com/${"a".repeat(2050)}` } }),
      ).map((issue) => `${issue.field}:${issue.code}`),
    ).toEqual(["config.feedUrl:url_too_long"]);

    expect(
      validateInspirationSourceInput(
        validInput({ defaults: { ...emptyInspirationSourceDefaults(), tags: Array.from({ length: 21 }, (_, i) => `t${i}`) } }),
      ).map((issue) => `${issue.field}:${issue.code}`),
    ).toEqual(["defaults.tags:default_tags_too_many"]);
  });

  it("默认标签与 readmeUrls 按去重后数量校验", () => {
    const twentyUnique = Array.from({ length: 20 }, (_, i) => `t${i}`);
    expect(
      validateInspirationSourceInput(
        validInput({
          defaults: { ...emptyInspirationSourceDefaults(), tags: [...twentyUnique, "T0"] },
        }),
      ),
    ).toEqual([]);
    expect(
      validateInspirationSourceInput(
        validInput({
          defaults: {
            ...emptyInspirationSourceDefaults(),
            tags: [" one   two ", "ONE TWO", ...twentyUnique.slice(0, 19)],
          },
        }),
      ),
    ).toEqual([]);
    expect(
      validateInspirationSourceInput(
        validInput({
          defaults: {
            ...emptyInspirationSourceDefaults(),
            tags: [...twentyUnique.slice(0, 19), "T0", "x".repeat(33)],
          },
        }),
      ).map((issue) => `${issue.field}:${issue.code}`),
    ).toEqual(["defaults.tags:default_tag_too_long"]);

    const urls = Array.from({ length: 5 }, (_, i) => `https://raw.example/${i}/README_zh.md`);
    expect(
      validateInspirationSourceInput(
        validInput({ kind: "youmind_readmes", config: { readmeUrls: [...urls, urls[0]] } }),
      ),
    ).toEqual([]);
  });

  it("规范化配置按类型丢弃无关字段并 trim；默认值标签归一", () => {
    expect(
      normalizeInspirationSourceConfig("seedance_cases", {
        casesUrl: "  https://a.example/cases  ",
        taxonomyUrl: "https://a.example/tax",
        feedUrl: "https://ignored.example/feed",
      }),
    ).toEqual({ casesUrl: "https://a.example/cases", taxonomyUrl: "https://a.example/tax" });
    expect(
      normalizeInspirationSourceConfig("rss_atom", { feedUrl: "  https://a.example/rss  ", casesUrl: "x" }),
    ).toEqual({ feedUrl: "https://a.example/rss" });

    expect(
      normalizeInspirationSourceDefaults({
        mode: "text",
        category: "  分类  ",
        tags: [" A ", "a", "B"],
        credit: " 作者 ",
        license: " CC-BY ",
      }),
    ).toEqual({ mode: "text", category: "分类", tags: ["A", "B"], credit: "作者", license: "CC-BY" });
  });

  it("haohaoxue_prompts 校验 pageUrl；规范化仅保留 pageUrl 并 trim", () => {
    expect(
      validateInspirationSourceInput(
        validInput({ kind: "haohaoxue_prompts", config: { pageUrl: "https://www.haohaoxue.com/prompts/" } }),
      ),
    ).toEqual([]);
    expect(
      validateInspirationSourceInput(validInput({ kind: "haohaoxue_prompts", config: {} })).map(
        (issue) => `${issue.field}:${issue.code}`,
      ),
    ).toEqual(["config.pageUrl:pageUrl_required"]);
    expect(
      validateInspirationSourceInput(
        validInput({ kind: "haohaoxue_prompts", config: { pageUrl: "https://u:p@haohaoxue.com/" } }),
      ).map((issue) => `${issue.field}:${issue.code}`),
    ).toEqual(["config.pageUrl:url_invalid"]);
    expect(
      normalizeInspirationSourceConfig("haohaoxue_prompts", {
        pageUrl: "  https://www.haohaoxue.com/prompts/  ",
        feedUrl: "https://ignored.example/feed",
        readmeUrls: ["https://ignored.example/readme"],
      }),
    ).toEqual({ pageUrl: "https://www.haohaoxue.com/prompts/" });
  });

  it("youmind_readmes 校验 1–5 个安全 URL 数组；规范化 trim 去重并丢弃无关字段", () => {
    const urlA = "https://raw.example/a/README_zh.md";
    const urlB = "https://raw.example/b/README_zh.md";
    expect(
      validateInspirationSourceInput(
        validInput({ kind: "youmind_readmes", config: { readmeUrls: [urlA, urlB] } }),
      ),
    ).toEqual([]);

    expect(
      validateInspirationSourceInput(validInput({ kind: "youmind_readmes", config: {} })).map(
        (issue) => `${issue.field}:${issue.code}`,
      ),
    ).toEqual(["config.readmeUrls:readmeUrls_required"]);
    expect(
      validateInspirationSourceInput(
        validInput({ kind: "youmind_readmes", config: { readmeUrls: [] } }),
      ).map((issue) => `${issue.field}:${issue.code}`),
    ).toEqual(["config.readmeUrls:readmeUrls_required"]);
    expect(
      validateInspirationSourceInput(
        validInput({ kind: "youmind_readmes", config: { readmeUrls: ["  ", ""] } }),
      ).map((issue) => `${issue.field}:${issue.code}`),
    ).toEqual(["config.readmeUrls:readmeUrls_required"]);
    expect(
      validateInspirationSourceInput(
        validInput({ kind: "youmind_readmes", config: { readmeUrls: urlA as never } }),
      ).map((issue) => `${issue.field}:${issue.code}`),
    ).toEqual(["config.readmeUrls:readmeUrls_invalid"]);
    expect(
      validateInspirationSourceInput(
        validInput({ kind: "youmind_readmes", config: { readmeUrls: [urlA, 1 as never] } }),
      ).map((issue) => `${issue.field}:${issue.code}`),
    ).toEqual(["config.readmeUrls:readmeUrls_invalid"]);

    const tooMany = Array.from({ length: 6 }, (_, i) => `https://raw.example/${i}/README_zh.md`);
    const tooManyIssues = validateInspirationSourceInput(
      validInput({ kind: "youmind_readmes", config: { readmeUrls: tooMany } }),
    );
    expect(tooManyIssues).toEqual([
      { field: "config.readmeUrls", code: "readmeUrls_too_many", params: { max: 5 } },
    ]);

    expect(
      validateInspirationSourceInput(
        validInput({ kind: "youmind_readmes", config: { readmeUrls: [urlA, "ftp://bad.example/readme"] } }),
      ).map((issue) => `${issue.field}:${issue.code}`),
    ).toEqual(["config.readmeUrls:url_invalid"]);
    expect(
      validateInspirationSourceInput(
        validInput({
          kind: "youmind_readmes",
          config: { readmeUrls: [`https://raw.example/${"a".repeat(2050)}`] },
        }),
      ).map((issue) => `${issue.field}:${issue.code}`),
    ).toEqual(["config.readmeUrls:url_too_long"]);

    expect(
      normalizeInspirationSourceConfig("youmind_readmes", {
        readmeUrls: [`  ${urlA}  `, "", "   ", urlB, urlA, 2 as never],
        pageUrl: "https://ignored.example/page",
        feedUrl: "https://ignored.example/feed",
      }),
    ).toEqual({ readmeUrls: [urlA, urlB] });
  });
});
