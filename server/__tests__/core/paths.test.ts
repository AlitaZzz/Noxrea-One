import path from "path";
import { describe, expect, it } from "vitest";

import { isPathWithinBase } from "@server/core/paths";

describe("isPathWithinBase", () => {
  const base = path.resolve("sandbox", "files");

  it("允许 base 内普通路径与以 .. 开头的隐藏文件/目录名", () => {
    expect(isPathWithinBase(base, path.join(base, "a.png"))).toBe(true);
    expect(isPathWithinBase(base, path.join(base, "..hidden", "a.png"))).toBe(true);
    expect(isPathWithinBase(base, path.join(base, "..data.png"))).toBe(true);
  });

  it("拒绝 base 自身、父目录、兄弟前缀目录与隐藏越界路径", () => {
    expect(isPathWithinBase(base, base)).toBe(false);
    expect(isPathWithinBase(base, path.resolve(base, ".."))).toBe(false);
    expect(
      isPathWithinBase(base, path.resolve(base, "..", "files-private", "a.png")),
    ).toBe(false);
    expect(
      isPathWithinBase(base, path.resolve(base, "..", "..hidden-outside", "a.png")),
    ).toBe(false);
  });
});
