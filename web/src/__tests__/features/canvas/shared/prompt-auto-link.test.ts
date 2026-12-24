import { describe, expect, it } from "vitest";

import { createAutoLinkMatcher } from "@/features/canvas/shared/prompt-auto-link";
import type { ReferenceItem } from "@/features/canvas/shared/reference";

const imageA: ReferenceItem = { src: "images/a.png", index: 0, kind: "image" };
const imageB: ReferenceItem = { src: "images/b.png", index: 1, kind: "image" };
const videoA: ReferenceItem = { src: "videos/v.mp4", index: 0, kind: "video" };
const audioA: ReferenceItem = { src: "audios/a.mp3", index: 0, kind: "audio", label: "旁白" };

const references = [imageA, imageB, videoA, audioA];
const matcher = createAutoLinkMatcher(references);

describe("提示词智能引用别名与内联匹配", () => {
  it("按类型与 index 匹配中文规范别名、英文别名（大小写不敏感）", () => {
    expect(matcher.findInline("参考图片2", "，")).toEqual({
      reference: imageB,
      query: "图片2",
      start: 2,
      end: 5,
    });
    expect(matcher.findInline("参考视频1", "")?.reference).toBe(videoA);
    expect(matcher.findInline("参考音频1", "")?.reference).toBe(audioA);

    for (const query of ["Image 1", "image 1", "IMAGE 1", "image1", "Image1"]) {
      const match = matcher.findInline(`使用 ${query}`, " ");
      expect(match?.reference).toBe(imageA);
      expect(match?.query).toBe(query);
    }
    expect(matcher.findInline("Video 1", "")?.reference).toBe(videoA);
    expect(matcher.findInline("audio1", "")?.reference).toBe(audioA);
  });

  it("图片短别名 图N 要求前置空白/标点，且不命中词尾汉字", () => {
    expect(matcher.findInline("，图1", "。")?.reference).toBe(imageA);
    expect(matcher.findInline(" 图2", "")?.reference).toBe(imageB);
    expect(matcher.findInline("图1", "")?.reference).toBe(imageA);
    for (const text of ["截图1", "地图1", "把图1", "参考图1"]) {
      expect(matcher.findInline(text, "")).toBeNull();
    }
  });

  it("拒绝部分数字、英文标识符粘连、@ 前缀与普通数字", () => {
    expect(matcher.findInline("图片1", "0")).toBeNull();
    expect(matcher.findInline("图片10", "")).toBeNull();
    expect(matcher.findInline("图1", "0")).toBeNull();
    expect(matcher.findInline("myimage1", "")).toBeNull();
    expect(matcher.findInline("image1", "a")).toBeNull();
    expect(matcher.findInline("image10", "")).toBeNull();
    expect(matcher.findInline("@图片1", "")).toBeNull();
    expect(matcher.findInline("@图1", "")).toBeNull();
    expect(matcher.findInline("约2秒", "")).toBeNull();
    expect(matcher.findInline("2", "")).toBeNull();
    expect(matcher.findInline("旁白", "")).toBeNull();
  });

  it("最长别名优先", () => {
    const imageTen: ReferenceItem = { src: "images/j.png", index: 9, kind: "image" };
    const longMatcher = createAutoLinkMatcher([imageA, imageTen]);
    expect(longMatcher.findInline("图片10", "")?.reference).toBe(imageTen);
    expect(longMatcher.findInline("图片1", "")?.reference).toBe(imageA);
  });

  it("歧义别名整条剔除；preset 与空 src 不参与匹配", () => {
    const ambiguous: ReferenceItem[] = [
      { src: "images/a.png", index: 0, kind: "image" },
      { src: "images/other.png", index: 0, kind: "image" },
      { src: "images/c.png", index: 2, kind: "image" },
    ];
    const ambiguousMatcher = createAutoLinkMatcher(ambiguous);
    expect(ambiguousMatcher.findInline("图片1", "")).toBeNull();
    expect(ambiguousMatcher.findInline("图1", "")).toBeNull();
    expect(ambiguousMatcher.findInline("image1", "")).toBeNull();
    expect(ambiguousMatcher.findInline("图片3", "")?.reference.src).toBe("images/c.png");

    const excludedMatcher = createAutoLinkMatcher([
      { src: "  ", index: 0, kind: "image" },
      { src: "", index: 0, kind: "preset", presetId: "sample" },
    ]);
    expect(excludedMatcher.findInline("图片1", "")).toBeNull();
  });
});

describe("提示词智能引用整篇文本匹配", () => {
  it("从左到右匹配重复与多种别名，保留普通文本", () => {
    const text = "图片1在前景，图1退后；旁白可见。";
    const matches = matcher.findMatches(text);
    expect(matches.map((match) => text.slice(match.start, match.end))).toEqual(["图片1", "图1"]);
    expect(matches.every((match) => match.reference === imageA)).toBe(true);
  });

  it("遵守两侧边界：数字、英文粘连、短别名前置与普通数字均不匹配", () => {
    const text = "图片10 约2秒 20 截图1 地图1 把图1 myimage1 image1a image10 2";
    expect(matcher.findMatches(text)).toEqual([]);
  });

  it("跳过 @[preset:...] 令牌文本，其余部分照常匹配", () => {
    const text = "前缀@[preset:image1]图片1与image1";
    const matches = matcher.findMatches(text);
    expect(matches.map((match) => text.slice(match.start, match.end))).toEqual(["图片1", "image1"]);
    expect(matcher.findMatches("@[preset:image1]")).toEqual([]);
  });

  it("相邻与重复指代各自匹配；短别名在文本起点与标点后生效", () => {
    const adjacent = "图片1图片1";
    expect(matcher.findMatches(adjacent)).toHaveLength(2);
    const mixed = "Image 1和image1";
    expect(matcher.findMatches(mixed).map((match) => mixed.slice(match.start, match.end))).toEqual(["Image 1", "image1"]);
    const shortAliases = "图1，图2";
    expect(matcher.findMatches(shortAliases).map((match) => match.reference)).toEqual([imageA, imageB]);
    expect(matcher.findMatches("图1在图2")).toHaveLength(1);
  });

  it("多类型及歧义别名遵循与内联一致的规则", () => {
    const text = "视频1和Video 1，音频1和audio1";
    expect(matcher.findMatches(text).map((match) => match.reference)).toEqual([videoA, videoA, audioA, audioA]);

    const ambiguousMatcher = createAutoLinkMatcher([
      { src: "images/a.png", index: 0, kind: "image" },
      { src: "images/other.png", index: 0, kind: "image" },
    ]);
    expect(ambiguousMatcher.findMatches("图片1和image1")).toEqual([]);
  });
});
