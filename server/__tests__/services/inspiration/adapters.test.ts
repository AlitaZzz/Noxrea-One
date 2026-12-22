import { describe, expect, it, vi } from "vitest";

import {
  emptyInspirationSourceDefaults,
  INSPIRATION_SYNC_MAX_ENTRIES,
  type InspirationSourceDefaults,
} from "@leosa/shared/inspirations";

import { runInspirationAdapter } from "@server/services/inspiration/adapters";
import {
  extractHaohaoxuePromptItems,
  HAOHAOXUE_CATEGORY_LABELS,
  runHaohaoxuePromptsAdapter,
} from "@server/services/inspiration/adapters/haohaoxue";
import {
  parseTaxonomyAssignments,
  runSeedanceCasesAdapter,
  SEEDANCE_CATEGORY_LABELS,
} from "@server/services/inspiration/adapters/seedance";
import { runJsonFeedAdapter } from "@server/services/inspiration/adapters/json-feed";
import {
  assertSafeXmlDocument,
  runRssAtomAdapter,
} from "@server/services/inspiration/adapters/rss-atom";
import {
  parseYoumindReadme,
  runYoumindReadmesAdapter,
} from "@server/services/inspiration/adapters/youmind";
import { InspirationFetchError } from "@server/services/inspiration/errors";

function defaults(overrides: Partial<InspirationSourceDefaults> = {}): InspirationSourceDefaults {
  return { ...emptyInspirationSourceDefaults(), ...overrides };
}

function failingFetcher() {
  return vi.fn(async (): Promise<never> => {
    throw new InspirationFetchError("fetch_failed");
  });
}

function stubDeps() {
  return {
    fetchJson: failingFetcher(),
    fetchXml: failingFetcher(),
    fetchHtml: failingFetcher(),
    fetchText: failingFetcher(),
  };
}

function jsonDeps(payloads: Record<string, unknown>) {
  const fetchJson = vi.fn(async (url: string) => {
    if (!(url in payloads)) throw new InspirationFetchError("fetch_failed");
    return payloads[url];
  });
  return { ...stubDeps(), fetchJson };
}

function htmlDeps(html: string) {
  return {
    ...stubDeps(),
    fetchHtml: vi.fn(async () => html),
  };
}

function readmeDeps(readmes: Record<string, string>) {
  return {
    ...stubDeps(),
    fetchText: vi.fn(async (url: string) => {
      if (!(url in readmes)) throw new InspirationFetchError("fetch_failed");
      return readmes[url];
    }),
  };
}

describe("seedance_cases 适配器", () => {
  it("分类标签映射含原型 23 项", () => {
    expect(Object.keys(SEEDANCE_CATEGORY_LABELS)).toHaveLength(23);
    expect(SEEDANCE_CATEGORY_LABELS["cinematic-narrative-short"]).toBe("电影叙事");
  });

  it("兼容数组列表与对象映射两种 assignments 形态", () => {
    const fromArray = parseTaxonomyAssignments([
      ["slug-a", "anime-style-lock"],
      { slug: "slug-b", templateId: "pet-animal" },
      ["", "x"],
    ]);
    expect(fromArray.get("slug-a")).toBe("anime-style-lock");
    expect(fromArray.get("slug-b")).toBe("pet-animal");
    expect(fromArray.has("")).toBe(false);

    const fromObject = parseTaxonomyAssignments({ "slug-c": "sports-extreme" });
    expect(fromObject.get("slug-c")).toBe("sports-extreme");
  });

  it("归一化条目：缺封面仍收录、分类映射、标签去重、不安全地址丢弃", async () => {
    const casesUrl = "https://seedance.example/cases.json";
    const taxonomyUrl = "https://seedance.example/taxonomy.json";
    const deps = jsonDeps({
      [casesUrl]: {
        cases: [
          {
            slug: "case-1",
            title: "<b>城市场景</b>",
            promptFull: "A cinematic 16:9 shot\nSecond line",
            posterUrl: "javascript:alert(1)",
            sourceUrl: "https://origin.example/post/1?token=secret",
            sourcePublishedAt: "2026-01-02T03:04:05Z",
            creator: "Cre@tor",
            tags: ["Anime", "anime", "tag2"],
            models: ["seedance-1", "seedance-2"],
            summary: "摘要 &amp; 说明",
          },
          { slug: "case-2", promptFull: "Prompt without title or cover" },
          { slug: "case-3", promptFull: "" },
          { slug: "", promptFull: "No slug" },
          { slug: "case-1", promptFull: "Duplicate slug" },
          "not-an-object",
        ],
      },
      [taxonomyUrl]: { assignments: [["case-1", "anime-style-lock"]] },
    });

    const result = await runSeedanceCasesAdapter({
      kind: "seedance_cases",
      sourceName: "Seedance",
      config: { casesUrl, taxonomyUrl },
      defaults: defaults({ license: "CC-BY", credit: "默认作者" }),
      deps,
    });

    expect(result.total).toBe(6);
    expect(result.accepted).toBe(2);
    expect(result.truncated).toBe(false);
    expect(result.skipped).toBe(4);

    const [first, second] = result.entries;
    expect(first).toMatchObject({
      externalId: "case-1",
      mode: "video",
      title: "城市场景",
      prompt: "A cinematic 16:9 shot\nSecond line",
      originalImageUrl: null,
      category: "动漫风格",
      ratio: "16:9",
      credit: "Cre@tor",
      license: "CC-BY",
      sourceUrl: "https://origin.example/post/1?token=secret",
      publishedAt: "2026-01-02T03:04:05.000Z",
      description: "摘要 & 说明",
    });
    // 标签去重且只取首个 model
    expect(first.tags).toEqual(["Anime", "tag2", "seedance-1"]);

    expect(second).toMatchObject({
      externalId: "case-2",
      category: "未分类",
      ratio: null,
      credit: "默认作者",
      originalImageUrl: null,
      title: "未分类视频提示词",
    });
  });

  it("单次有效条目超过 500 条时截断并报告 truncated", async () => {
    const casesUrl = "https://seedance.example/cases.json";
    const taxonomyUrl = "https://seedance.example/taxonomy.json";
    const cases = Array.from({ length: INSPIRATION_SYNC_MAX_ENTRIES + 3 }, (_, index) => ({
      slug: `slug-${index}`,
      promptFull: `Prompt ${index}`,
      posterUrl: `https://img.example/${index}.jpg`,
    }));
    const deps = jsonDeps({
      [casesUrl]: { cases },
      [taxonomyUrl]: { assignments: {} },
    });
    const result = await runSeedanceCasesAdapter({
      kind: "seedance_cases",
      sourceName: "Seedance",
      config: { casesUrl, taxonomyUrl },
      defaults: defaults(),
      deps,
    });
    expect(result.total).toBe(INSPIRATION_SYNC_MAX_ENTRIES + 3);
    expect(result.accepted).toBe(INSPIRATION_SYNC_MAX_ENTRIES + 3);
    expect(result.entries).toHaveLength(INSPIRATION_SYNC_MAX_ENTRIES);
    expect(result.truncated).toBe(true);
    expect(result.skipped).toBe(3);
    expect(result.entries[0].originalImageUrl).toBe("https://img.example/0.jpg");
  });

  it("payload 结构异常或缺配置抛 invalid_payload / invalid_url", async () => {
    await expect(
      runSeedanceCasesAdapter({
        kind: "seedance_cases",
        sourceName: "S",
        config: {},
        defaults: defaults(),
        deps: jsonDeps({}),
      }),
    ).rejects.toMatchObject({ code: "invalid_url" });

    const deps = jsonDeps({
      "https://a.example/cases": { cases: "nope" },
      "https://a.example/tax": {},
    });
    await expect(
      runSeedanceCasesAdapter({
        kind: "seedance_cases",
        sourceName: "S",
        config: { casesUrl: "https://a.example/cases", taxonomyUrl: "https://a.example/tax" },
        defaults: defaults(),
        deps,
      }),
    ).rejects.toMatchObject({ code: "invalid_payload" });
  });
});

describe("json_feed 适配器", () => {
  it("映射 JSON Feed 1.x 字段并跳过无效条目", async () => {
    const feedUrl = "https://feed.example/feed.json";
    const deps = {
      ...stubDeps(),
      fetchJson: vi.fn(async () => ({
        items: [
          {
            id: "item-1",
            title: "标题",
            content_text: "Line one\n\nLine two",
            summary: "简介",
            url: "https://origin.example/1",
            image: "https://img.example/1.png",
            date_published: "2026-03-01T00:00:00Z",
            tags: ["A", "a", "B", "C", "D", "E", "F", "G"],
            authors: [{ name: "作者甲" }],
          },
          {
            url: "https://origin.example/2",
            content_html: "<p>HTML prompt</p><script>evil()</script>",
            summary: "回退",
            attachments: [
              { type: "video/mp4", url: "https://video.example/1.mp4" },
              { type: "image/webp", url: "https://img.example/2.webp" },
            ],
            authors: ["作者乙"],
            date_modified: "2026-03-02T00:00:00Z",
          },
          { id: "no-prompt", title: "缺正文" },
          { content_text: "缺 id 与 url" },
        ],
      })),
    };

    const result = await runJsonFeedAdapter({
      kind: "json_feed",
      sourceName: "JSON 来源",
      config: { feedUrl },
      defaults: defaults({ mode: "text", category: "精选", credit: "默认署名", license: "CC0" }),
      deps,
    });

    expect(result.total).toBe(4);
    expect(result.accepted).toBe(2);
    expect(result.skipped).toBe(2);
    expect(result.entries).toHaveLength(2);
    expect(result.entries[0]).toMatchObject({
      externalId: "item-1",
      mode: "text",
      title: "标题",
      prompt: "Line one\n\nLine two",
      description: "简介",
      originalImageUrl: "https://img.example/1.png",
      category: "精选",
      credit: "作者甲",
      license: "CC0",
      sourceUrl: "https://origin.example/1",
      publishedAt: "2026-03-01T00:00:00.000Z",
    });
    expect(result.entries[0].tags).toEqual(["A", "B", "C", "D", "E", "F"]);

    expect(result.entries[1]).toMatchObject({
      externalId: "https://origin.example/2",
      title: "HTML prompt",
      originalImageUrl: "https://img.example/2.webp",
      credit: "作者乙",
      publishedAt: "2026-03-02T00:00:00.000Z",
    });
    expect(result.entries[1].prompt).not.toContain("evil");
    expect(result.entries[1].description).toBe("回退");
  });

  it("content_text 做实体解码与换行归一", async () => {
    const result = await runJsonFeedAdapter({
      kind: "json_feed",
      sourceName: "S",
      config: { feedUrl: "https://feed.example" },
      defaults: defaults(),
      deps: {
        ...stubDeps(),
        fetchJson: vi.fn(async () => ({
          items: [{ id: "entity-1", content_text: "A &amp; B\nLine&#10;two" }],
        })),
      },
    });
    expect(result.entries[0].prompt).toBe("A & B\nLine\ntwo");
  });

  it("无 items 数组或非法 JSON 形态抛 invalid_payload", async () => {
    await expect(
      runJsonFeedAdapter({
        kind: "json_feed",
        sourceName: "S",
        config: { feedUrl: "https://feed.example" },
        defaults: defaults(),
        deps: { ...stubDeps(), fetchJson: vi.fn(async () => ({})) },
      }),
    ).rejects.toMatchObject({ code: "invalid_payload" });
  });
});

const RSS_XML = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <channel>
    <title>Feed</title>
    <item>
      <guid>rss-1</guid>
      <title>RSS &amp; Title</title>
      <link>https://origin.example/rss-1</link>
      <description><![CDATA[<p>Fallback description</p>]]></description>
      <content:encoded><![CDATA[<p>Line one<br>Line two &amp; more</p><script>bad()</script>]]></content:encoded>
      <author>作者R</author>
      <pubDate>Tue, 03 Mar 2026 08:00:00 GMT</pubDate>
      <category>TagA</category>
      <category>taga</category>
      <enclosure url="https://img.example/rss.jpg" type="image/jpeg" length="100" />
    </item>
    <item>
      <guid>rss-2</guid>
      <title>No prompt</title>
      <description></description>
    </item>
    <item>
      <guid>rss-1</guid>
      <description>Duplicate guid</description>
    </item>
  </channel>
</rss>`;

const ATOM_XML = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Atom Feed</title>
  <entry>
    <id>atom-1</id>
    <title type="html">Atom &lt;b&gt;Title&lt;/b&gt;</title>
    <link rel="alternate" href="https://origin.example/atom-1" />
    <link rel="enclosure" type="image/png" href="https://img.example/atom.png" />
    <summary>Atom summary</summary>
    <content type="html">&lt;p&gt;Atom prompt&lt;/p&gt;</content>
    <published>2026-03-04T00:00:00Z</published>
    <author><name>作者A</name></author>
    <category term="Cat1" />
  </entry>
  <entry>
    <id>atom-2</id>
    <title>Second</title>
    <content>Second prompt</content>
  </entry>
  <entry>
    <id>atom-3</id>
    <title>Empty</title>
  </entry>
</feed>`;

describe("rss_atom 适配器", () => {
  it("解析 RSS 2.0 条目（CDATA、实体解码、去脚本、标签去重、日期）", async () => {
    const result = await runRssAtomAdapter({
      kind: "rss_atom",
      sourceName: "RSS 来源",
      config: { feedUrl: "https://rss.example/feed.xml" },
      defaults: defaults({ mode: "image", category: "分类", credit: "默认" }),
      deps: { ...stubDeps(), fetchXml: vi.fn(async () => RSS_XML) },
    });
    expect(result.total).toBe(3);
    expect(result.accepted).toBe(1);
    expect(result.skipped).toBe(2);
    const [entry] = result.entries;
    expect(entry).toMatchObject({
      externalId: "rss-1",
      title: "RSS & Title",
      description: "Fallback description",
      originalImageUrl: "https://img.example/rss.jpg",
      credit: "作者R",
      sourceUrl: "https://origin.example/rss-1",
      publishedAt: "2026-03-03T08:00:00.000Z",
      category: "分类",
      tags: ["TagA"],
    });
    expect(entry.prompt).toContain("Line one");
    expect(entry.prompt).toContain("Line two & more");
    expect(entry.prompt).not.toContain("bad()");
  });

  it("解析 Atom 条目（alternate 链接、enclosure 图片、author name、published）", async () => {
    const result = await runRssAtomAdapter({
      kind: "rss_atom",
      sourceName: "Atom 来源",
      config: { feedUrl: "https://rss.example/atom.xml" },
      defaults: defaults({ mode: "video", category: "视频" }),
      deps: { ...stubDeps(), fetchXml: vi.fn(async () => ATOM_XML) },
    });
    expect(result.total).toBe(3);
    expect(result.accepted).toBe(2);
    const [first, second] = result.entries;
    expect(first).toMatchObject({
      externalId: "atom-1",
      mode: "video",
      title: "Atom Title",
      originalImageUrl: "https://img.example/atom.png",
      sourceUrl: "https://origin.example/atom-1",
      credit: "作者A",
      publishedAt: "2026-03-04T00:00:00.000Z",
      tags: ["Cat1"],
    });
    expect(first.prompt).toBe("Atom prompt");
    expect(first.description).toBe("Atom summary");
    expect(second).toMatchObject({ externalId: "atom-2", prompt: "Second prompt" });
  });

  it("Atom 无 alternate 链接时 source_url 置空，不把 enclosure 图片地址当来源链接或 externalId", async () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <id>atom-image-only</id>
    <title>仅图片链接</title>
    <content>Prompt text</content>
    <link rel="enclosure" type="image/png" href="https://img.example/only.png" />
  </entry>
  <entry>
    <title>缺 id 且无 alternate</title>
    <content>Prompt text 2</content>
    <link rel="enclosure" type="image/png" href="https://img.example/no-id.png" />
  </entry>
</feed>`;
    const result = await runRssAtomAdapter({
      kind: "rss_atom",
      sourceName: "Atom",
      config: { feedUrl: "https://rss.example/atom.xml" },
      defaults: defaults(),
      deps: { ...stubDeps(), fetchXml: vi.fn(async () => xml) },
    });
    expect(result.total).toBe(2);
    expect(result.accepted).toBe(1);
    expect(result.entries[0]).toMatchObject({
      externalId: "atom-image-only",
      originalImageUrl: "https://img.example/only.png",
      sourceUrl: null,
    });
  });

  it("RSS / Atom 署名仅解码 XML 实体一次，不因回退链重复解码", async () => {
    const rss = `<rss version="2.0"><channel><item>
      <guid>credit-rss</guid><title>t</title><description>prompt</description>
      <author>Alice &amp;amp;amp; Bob</author>
    </item></channel></rss>`;
    const rssResult = await runRssAtomAdapter({
      kind: "rss_atom",
      sourceName: "RSS",
      config: { feedUrl: "https://rss.example/feed.xml" },
      defaults: defaults(),
      deps: { ...stubDeps(), fetchXml: vi.fn(async () => rss) },
    });
    expect(rssResult.entries[0].credit).toBe("Alice &amp; Bob");

    const atom = `<feed xmlns="http://www.w3.org/2005/Atom"><entry>
      <id>credit-atom</id><title>t</title><content>prompt</content>
      <author><name>甲 &amp;amp;amp; 乙</name></author>
    </entry></feed>`;
    const atomResult = await runRssAtomAdapter({
      kind: "rss_atom",
      sourceName: "Atom",
      config: { feedUrl: "https://rss.example/atom.xml" },
      defaults: defaults(),
      deps: { ...stubDeps(), fetchXml: vi.fn(async () => atom) },
    });
    expect(atomResult.entries[0].credit).toBe("甲 &amp; 乙");
  });

  it("拒绝 DOCTYPE / ENTITY，结构异常抛 invalid_payload", async () => {
    expect(() => assertSafeXmlDocument("<!DOCTYPE x [<!ENTITY a 'b'>]><rss/>")).toThrow();
    expect(() => assertSafeXmlDocument("<rss/>")).not.toThrow();

    const run = (xml: string) =>
      runRssAtomAdapter({
        kind: "rss_atom",
        sourceName: "S",
        config: { feedUrl: "https://rss.example/feed.xml" },
        defaults: defaults(),
        deps: { ...stubDeps(), fetchXml: vi.fn(async () => xml) },
      });

    await expect(run('<!DOCTYPE rss SYSTEM "x"><rss><channel/></rss>')).rejects.toMatchObject({
      code: "xml_unsafe",
    });
    await expect(run("<rss></rss>")).rejects.toMatchObject({ code: "invalid_payload" });
    await expect(run("<html><body/></html>")).rejects.toMatchObject({ code: "invalid_payload" });
  });

  it("runInspirationAdapter 按来源类型分发", async () => {
    const json = { items: [{ id: "1", content_text: "hello" }] };
    const result = await runInspirationAdapter({
      kind: "json_feed",
      sourceName: "S",
      config: { feedUrl: "https://feed.example" },
      defaults: defaults(),
      deps: { ...stubDeps(), fetchJson: vi.fn(async () => json) },
    });
    expect(result.entries[0].externalId).toBe("1");
  });
});

describe("haohaoxue_prompts 适配器", () => {
  const pageUrl = "https://www.haohaoxue.com/prompts/";
  const zhPrompt =
    "生成一张电影感城市夜景海报，霓虹灯反射在湿润街道上，主角背影，35mm 胶片质感，细节丰富，超清画质。";

  function sampleHtml(): string {
    const payload = {
      props: {
        pageProps: {
          prompts: [
            {
              id: "p-1",
              title_zh: "<b>霓虹海报</b>",
              title: "Neon",
              description_zh: "描述 &amp; 说明",
              prompt: "A long English prompt ".repeat(8),
              prompt_zh: zhPrompt,
              category: "poster",
              tags: ["海报", "海报", "Night"],
              ratio: "9：16",
              author: "作者甲",
            },
            {
              id: "p-2",
              title: "Fallback Title",
              prompt: "Prompt fallback 16:9 ".repeat(8),
              category: "unknown",
              ratio: "bad",
            },
            { id: "", title: "No id", prompt: "Another long prompt ".repeat(8) },
            { id: "p-short", prompt: "short prompt" },
            { id: "p-1", prompt: "Duplicate duplicate ".repeat(8) },
            { id: "p-blank", prompt: " ".repeat(70) },
          ],
        },
      },
    };
    return [
      "<html><head>",
      '<script type="application/json">{"noPrompts":true}</script>',
      '<script type="application/json">{not valid json}</script>',
      `<script type="application/json">${JSON.stringify(payload)}</script>`,
      "</head><body></body></html>",
    ].join("\n");
  }

  it("分类标签映射含 11 项", () => {
    expect(Object.keys(HAOHAOXUE_CATEGORY_LABELS)).toHaveLength(11);
    expect(HAOHAOXUE_CATEGORY_LABELS.poster).toBe("海报设计");
    expect(HAOHAOXUE_CATEGORY_LABELS["3d"]).toBe("3D 渲染");
  });

  it("从首个含候选的 JSON 块提取提示词对象并跳过非法 JSON 块", () => {
    const items = extractHaohaoxuePromptItems(sampleHtml());
    expect(items).toHaveLength(5);
    expect(items[0].id).toBe("p-1");
    expect(extractHaohaoxuePromptItems("<html></html>")).toEqual([]);
  });

  it("归一化字段：中文译稿优先、分类映射、固定封面、标签 / 比例 / 署名与跳过计数", async () => {
    const result = await runHaohaoxuePromptsAdapter({
      kind: "haohaoxue_prompts",
      sourceName: "好好学 AI",
      config: { pageUrl },
      defaults: defaults({ category: "默认分类", credit: "默认作者", license: "授权登记" }),
      deps: htmlDeps(sampleHtml()),
    });

    expect(result.total).toBe(5);
    expect(result.accepted).toBe(2);
    expect(result.skipped).toBe(3);
    expect(result.truncated).toBe(false);
    const [first, second] = result.entries;
    expect(first).toMatchObject({
      externalId: "p-1",
      mode: "image",
      title: "霓虹海报",
      description: "描述 & 说明",
      prompt: zhPrompt,
      originalImageUrl: "https://www.haohaoxue.com/images/prompts/p-1.webp",
      category: "海报设计",
      tags: ["海报", "Night"],
      ratio: "9:16",
      credit: "作者甲",
      license: "授权登记",
      sourceUrl: pageUrl,
      publishedAt: null,
    });
    expect(second).toMatchObject({
      externalId: "p-2",
      mode: "image",
      title: "Fallback Title",
      description: "Fallback Title",
      category: "默认分类",
      ratio: "16:9",
      credit: "默认作者",
      originalImageUrl: "https://www.haohaoxue.com/images/prompts/p-2.webp",
      sourceUrl: pageUrl,
    });
    expect(second.prompt.startsWith("Prompt fallback 16:9")).toBe(true);
  });

  it("缺配置抛 invalid_url，页面无内嵌提示词数据抛 invalid_payload", async () => {
    await expect(
      runHaohaoxuePromptsAdapter({
        kind: "haohaoxue_prompts",
        sourceName: "S",
        config: {},
        defaults: defaults(),
        deps: htmlDeps(sampleHtml()),
      }),
    ).rejects.toMatchObject({ code: "invalid_url" });

    await expect(
      runHaohaoxuePromptsAdapter({
        kind: "haohaoxue_prompts",
        sourceName: "S",
        config: { pageUrl },
        defaults: defaults(),
        deps: htmlDeps('<html><script type="application/json">{}</script></html>'),
      }),
    ).rejects.toMatchObject({ code: "invalid_payload" });
  });

  it("runInspirationAdapter 可分发 haohaoxue_prompts", async () => {
    const result = await runInspirationAdapter({
      kind: "haohaoxue_prompts",
      sourceName: "S",
      config: { pageUrl },
      defaults: defaults(),
      deps: htmlDeps(sampleHtml()),
    });
    expect(result.accepted).toBe(2);
  });
});

describe("youmind_readmes 适配器", () => {
  const url1 = "https://raw.example/one/README_zh.md";
  const url2 = "https://raw.example/two/README_zh.md";

  function readmeOne(): string {
    return [
      "# Prompts",
      "## Categories",
      "- [摄影](https://youmind.com/prompts?categories=photography)",
      "- [插画](https://youmind.com/prompts?categories=illustration)",
      "",
      "### No. 1: 摄影 - 海边日落",
      "#### 📖 描述",
      "金色阳光洒在海面，远处有灯塔。",
      "#### 📝 提示词",
      "```text",
      "A cinematic 16:9 shot of a lighthouse at sunset with dramatic clouds and glowing sea.",
      "```",
      "#### 🖼️ 生成图片",
      '<img src="https://img.example/1.webp" alt="cover">',
      "#### 📌 详情",
      "- **作者:** [Alice](https://youmind.com/u/alice)",
      "- **来源:** [Original](https://youmind.com/prompts/abc?id=101&utm=x)",
      "- **发布时间:** 2026年3月5日",
      "",
      "### No. 2: 未登记分类 - 标题里的连字符 - 保留",
      "#### 📝 提示词",
      "```",
      "Second prompt without registered category",
      "```",
      '<img src="https://img.example/2.webp">',
      "- **作者:** [Bob](https://youmind.com/u/bob)",
      "- **来源:** [Original](https://origin.example/2)",
      "- **提示词:** [YouMind](https://youmind.com/prompts/x?id=102)",
      "- **发布时间:** 2026年2月30日",
      "",
      "### No. 3: 摄影 - 缺 ID",
      "#### 📝 提示词",
      "```",
      "Prompt for entry without id",
      "```",
      '<img src="https://img.example/3.webp">',
      "",
      "### No. 4: 摄影 - 非法图片",
      "#### 📝 提示词",
      "```",
      "Prompt for entry with invalid image",
      "```",
      '<img src="javascript:alert(1)">',
      "- **来源:** [Bad](https://youmind.com/prompts/x?id=104)",
    ].join("\n");
  }

  function readmeTwo(): string {
    return [
      "# Prompts 2",
      "- [摄影](https://youmind.com/prompts?categories=photography)",
      "",
      "### No. 1: 摄影 - 另一标题",
      "#### 📝 提示词",
      "```",
      "Duplicate id prompt",
      "```",
      '<img src="https://img.example/dup-id.webp">',
      "- **来源:** [Original](https://youmind.com/prompts/x?id=101)",
      "",
      "### No. 2: 摄影 - 海边日落",
      "#### 📝 提示词",
      "```",
      "Duplicate title prompt",
      "```",
      '<img src="https://img.example/dup-title.webp">',
      "- **来源:** [Original](https://youmind.com/prompts/x?id=202)",
      "",
      "### No. 3: 摄影 - 新条目",
      "#### 📖 描述",
      "<b>新描述</b>",
      "#### 📝 提示词",
      "```",
      "<p>New prompt line one</p><script>evil()</script>",
      "line two 4:5",
      "```",
      '<img src="https://img.example/303.webp">',
      "- **作者:** [Carol](https://youmind.com/u/carol)",
      "- **来源:** [Original](https://origin.example/303?ref=abc)",
      "- **提示词:** [YouMind](https://youmind.com/prompts/x?id=303)",
      "- **发布时间:** 2026年6月7日",
      "",
      "### No. 4: 摄影 - 缺正文",
      '<img src="https://img.example/missing-prompt.webp">',
      "- **来源:** [Original](https://youmind.com/prompts/x?id=404)",
    ].join("\n");
  }

  it("解析单文件：分类前缀拆分、描述 / 提示词 / 作者 / 来源 / 日期与缺字段跳过", () => {
    const parsed = parseYoumindReadme(readmeOne());
    expect(parsed.blockCount).toBe(4);
    expect(parsed.items).toHaveLength(2);
    expect(parsed.items[0]).toMatchObject({
      id: "101",
      title: "海边日落",
      categoryLabel: "摄影",
      publishedAt: "2026-03-05T00:00:00.000Z",
    });
    expect(parsed.items[1]).toMatchObject({
      id: "102",
      title: "未登记分类 - 标题里的连字符 - 保留",
      categoryLabel: "",
      publishedAt: null,
    });
  });

  it("归一化字段、跨 README 按 ID 与标题去重、清洗与跳过计数", async () => {
    const deps = readmeDeps({ [url1]: readmeOne(), [url2]: readmeTwo() });
    const result = await runYoumindReadmesAdapter({
      kind: "youmind_readmes",
      sourceName: "YouMind",
      config: { readmeUrls: [url1, url2] },
      defaults: defaults({ category: "默认分类", license: "CC BY 4.0" }),
      deps,
    });

    expect(deps.fetchText).toHaveBeenCalledTimes(2);
    expect(result.total).toBe(8);
    expect(result.accepted).toBe(3);
    expect(result.skipped).toBe(5);
    expect(result.entries.map((entry) => entry.externalId)).toEqual(["101", "102", "303"]);

    const [first, second, third] = result.entries;
    expect(first).toMatchObject({
      externalId: "101",
      mode: "image",
      title: "海边日落",
      description: "金色阳光洒在海面，远处有灯塔。",
      prompt: "A cinematic 16:9 shot of a lighthouse at sunset with dramatic clouds and glowing sea.",
      originalImageUrl: "https://img.example/1.webp",
      category: "摄影",
      tags: [],
      ratio: "16:9",
      credit: "Alice",
      license: "CC BY 4.0",
      sourceUrl: "https://youmind.com/prompts/abc?id=101&utm=x",
      publishedAt: "2026-03-05T00:00:00.000Z",
    });
    expect(second).toMatchObject({
      externalId: "102",
      title: "未登记分类 - 标题里的连字符 - 保留",
      description: "Second prompt without registered category",
      category: "默认分类",
      ratio: null,
      credit: "Bob",
      sourceUrl: "https://origin.example/2",
      publishedAt: null,
    });
    expect(third).toMatchObject({
      externalId: "303",
      title: "新条目",
      description: "新描述",
      originalImageUrl: "https://img.example/303.webp",
      category: "摄影",
      ratio: "4:5",
      credit: "Carol",
      sourceUrl: "https://origin.example/303?ref=abc",
      publishedAt: "2026-06-07T00:00:00.000Z",
    });
    expect(third.prompt).toContain("New prompt line one");
    expect(third.prompt).toContain("line two 4:5");
    expect(third.prompt).not.toContain("evil()");
  });

  it("缺配置 / 空 README / 缺条目抛 invalid_url 或 invalid_payload，抓取失败原样上抛", async () => {
    await expect(
      runYoumindReadmesAdapter({
        kind: "youmind_readmes",
        sourceName: "S",
        config: {},
        defaults: defaults(),
        deps: stubDeps(),
      }),
    ).rejects.toMatchObject({ code: "invalid_url" });

    await expect(
      runYoumindReadmesAdapter({
        kind: "youmind_readmes",
        sourceName: "S",
        config: { readmeUrls: [url1] },
        defaults: defaults(),
        deps: readmeDeps({ [url1]: "# no entries" }),
      }),
    ).rejects.toMatchObject({ code: "invalid_payload" });

    await expect(
      runYoumindReadmesAdapter({
        kind: "youmind_readmes",
        sourceName: "S",
        config: { readmeUrls: [url1, url2] },
        defaults: defaults(),
        deps: readmeDeps({ [url1]: readmeOne(), [url2]: "# no entries" }),
      }),
    ).rejects.toMatchObject({ code: "invalid_payload" });

    await expect(
      runYoumindReadmesAdapter({
        kind: "youmind_readmes",
        sourceName: "S",
        config: { readmeUrls: [url1] },
        defaults: defaults(),
        deps: stubDeps(),
      }),
    ).rejects.toMatchObject({ code: "fetch_failed" });

    const invalidOnly = [
      "### No. 1: 摄影 - 图片地址含凭据",
      "#### 📝 提示词",
      "```",
      "Valid prompt body",
      "```",
      '<img src="https://user:pass@img.example/bad.webp">',
      "- **来源:** [Original](https://youmind.com/prompts/x?id=999)",
    ].join("\n");
    await expect(
      runYoumindReadmesAdapter({
        kind: "youmind_readmes",
        sourceName: "S",
        config: { readmeUrls: [url1] },
        defaults: defaults(),
        deps: readmeDeps({ [url1]: invalidOnly }),
      }),
    ).rejects.toMatchObject({ code: "invalid_payload" });
  });

  it("runInspirationAdapter 可分发 youmind_readmes", async () => {
    const result = await runInspirationAdapter({
      kind: "youmind_readmes",
      sourceName: "S",
      config: { readmeUrls: [url1] },
      defaults: defaults(),
      deps: readmeDeps({ [url1]: readmeOne() }),
    });
    expect(result.accepted).toBe(2);
  });
});
