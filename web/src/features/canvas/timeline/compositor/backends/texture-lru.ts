/**
 * GPU 纹理 LRU：按纹理签名限制驻留字节，驱逐时由调用方删除 GPU 资源。
 */
interface TextureLruEntry<T> {
  readonly bytes: number;
  readonly value: T;
  lastUsedAt: number;
}

export class TextureLru<T> {
  private readonly entries = new Map<string, TextureLruEntry<T>>();
  private maxBytes: number;
  private bytes = 0;
  private clock = 0;
  private readonly onEvict: (value: T) => void;

  constructor(options: { maxBytes: number; onEvict(value: T): void }) {
    if (!Number.isFinite(options.maxBytes) || options.maxBytes <= 0) {
      throw new Error("texture LRU budget must be positive");
    }
    this.maxBytes = options.maxBytes;
    this.onEvict = options.onEvict;
  }

  get size(): number {
    return this.entries.size;
  }

  get byteLength(): number {
    return this.bytes;
  }

  peek(key: string): T | null {
    return this.entries.get(key)?.value ?? null;
  }

  touch(key: string): void {
    const entry = this.entries.get(key);
    if (!entry) return;
    entry.lastUsedAt = ++this.clock;
  }

  setMaxBytes(maxBytes: number): void {
    if (!Number.isFinite(maxBytes) || maxBytes <= 0) {
      throw new Error("texture LRU budget must be positive");
    }
    this.maxBytes = maxBytes;
    while (this.bytes > this.maxBytes) {
      const oldest = [...this.entries.entries()]
        .sort((a, b) => a[1].lastUsedAt - b[1].lastUsedAt)[0];
      if (!oldest) break;
      this.entries.delete(oldest[0]);
      this.bytes -= oldest[1].bytes;
      this.onEvict(oldest[1].value);
    }
  }

  set(key: string, value: T, bytes: number): void {
    if (!Number.isFinite(bytes) || bytes <= 0 || bytes > this.maxBytes) {
      throw new Error("texture exceeds LRU budget");
    }
    const existing = this.entries.get(key);
    if (existing) {
      this.bytes -= existing.bytes;
      this.onEvict(existing.value);
      this.entries.delete(key);
    }
    this.entries.set(key, {
      value,
      bytes,
      lastUsedAt: ++this.clock,
    });
    this.bytes += bytes;
    while (this.bytes > this.maxBytes) {
      const oldest = [...this.entries.entries()]
        .sort((a, b) => a[1].lastUsedAt - b[1].lastUsedAt)[0];
      if (!oldest || oldest[0] === key) break;
      this.entries.delete(oldest[0]);
      this.bytes -= oldest[1].bytes;
      this.onEvict(oldest[1].value);
    }
  }

  clear(): void {
    for (const entry of this.entries.values()) this.onEvict(entry.value);
    this.entries.clear();
    this.bytes = 0;
  }
}
