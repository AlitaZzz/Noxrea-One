import { describe, expect, it, vi } from "vitest";

import { TextureLru } from "@/features/canvas/timeline/compositor/backends/texture-lru";

describe("TextureLru", () => {
  it("reuses current entries and evicts the least recently used entry", () => {
    const onEvict = vi.fn();
    const lru = new TextureLru<string>({ maxBytes: 20, onEvict });
    lru.set("a", "texture-a", 10);
    lru.set("b", "texture-b", 10);
    lru.touch("a");
    lru.set("c", "texture-c", 10);
    expect(onEvict).toHaveBeenCalledExactlyOnceWith("texture-b");
    expect(lru.peek("a")).toBe("texture-a");
    expect(lru.peek("c")).toBe("texture-c");
    expect(lru.byteLength).toBe(20);
  });

  it("releases every texture on clear", () => {
    const onEvict = vi.fn();
    const lru = new TextureLru<string>({ maxBytes: 20, onEvict });
    lru.set("a", "texture-a", 10);
    lru.set("b", "texture-b", 10);
    lru.clear();
    expect(onEvict).toHaveBeenCalledTimes(2);
    expect(lru.size).toBe(0);
    expect(lru.byteLength).toBe(0);
  });
});
