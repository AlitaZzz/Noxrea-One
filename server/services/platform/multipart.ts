/**
 * 发送端 multipart/form-data 文件资源与流式请求体（specs/platform/admin-channels-multipart-request.md 规则 5）。
 *
 * 文件类参考素材在提交闸门前打开为可重开句柄，请求体工厂按 Part 计划生成流式 multipart 请求体：
 * 不整份读入内存、不转 Base64、不签发存储签名 URL；资源释放覆盖所有失败与取消路径。
 */
import type { Readable } from "node:stream";

import { isStorageKey } from "@leosa/shared/url";
import type { MultipartPartPlan, RefSourceKey } from "@leosa/shared/channels";

import { fetchWithTimeout } from "@server/core/http-client";
import { validateChannelTarget } from "./outbound";

const CHUNK_SIZE = 64 * 1024;
const MAX_REDIRECTS = 20;
const DEFAULT_CONTENT_TYPE = "application/octet-stream";
const MEDIA_TYPE_RE = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+\/[A-Za-z0-9!#$%&'*+.^_`|~-]+$/;

const MIME_BY_EXT: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp",
  gif: "image/gif", avif: "image/avif", bmp: "image/bmp",
  mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm", m4v: "video/x-m4v",
  mp3: "audio/mpeg", wav: "audio/wav", m4a: "audio/mp4", ogg: "audio/ogg", flac: "audio/flac",
};

const EXT_BY_MIME: Record<string, string> = {
  "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif",
  "image/avif": "avif", "image/bmp": "bmp",
  "video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm", "video/x-m4v": "m4v",
  "audio/mpeg": "mp3", "audio/wav": "wav", "audio/x-wav": "wav", "audio/mp4": "m4a",
  "audio/ogg": "ogg", "audio/flac": "flac",
  "text/plain": "txt", "application/pdf": "pdf", "application/json": "json", "image/svg+xml": "svg",
  "application/octet-stream": "bin",
};

function extFromName(name: string): string {
  const idx = name.lastIndexOf(".");
  return idx >= 0 ? name.slice(idx + 1).toLowerCase() : "";
}

function extFromMime(contentType: string): string {
  const mapped = EXT_BY_MIME[contentType];
  if (mapped) return mapped;
  const sub = contentType.split("/")[1]?.split("+")[0] ?? "";
  return sub.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 12);
}

function mimeByExt(name: string): string {
  return MIME_BY_EXT[extFromName(name)] ?? DEFAULT_CONTENT_TYPE;
}

/** 归一化 Content-Type 媒体类型（取分号前基础类型并校验语法，拒绝参数注入与非法值） */
function parseContentType(value: string | null | undefined): string | null {
  if (!value) return null;
  const base = value.split(";")[0]?.trim().toLowerCase() ?? "";
  return MEDIA_TYPE_RE.test(base) ? base : null;
}

function contentTypeOrFallback(value: string | null | undefined, fallback = DEFAULT_CONTENT_TYPE): string {
  return parseContentType(value) ?? fallback;
}

function urlPathBasename(value: string): string {
  try {
    const segment = new URL(value).pathname.split("/").filter(Boolean).pop() ?? "";
    try {
      return decodeURIComponent(segment);
    } catch {
      return segment;
    }
  } catch {
    return value.split(/[\\/]/).filter(Boolean).pop() ?? "";
  }
}

function basenameOf(value: string): string {
  return urlPathBasename(value).replace(/[^\w.-]+/g, "_").slice(0, 128) || "ref";
}

function validatePercentEncoding(data: string): void {
  for (let i = data.indexOf("%"); i >= 0; i = data.indexOf("%", i + 1)) {
    if (!/^[0-9A-Fa-f]{2}$/.test(data.slice(i + 1, i + 3))) {
      throw new Error("Invalid data URL escape");
    }
  }
}

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

function parseDataUrl(value: string): { contentType: string; data: string; isBase64: boolean } {
  if (!/^data:/i.test(value)) throw new Error("Invalid data URL");
  const comma = value.indexOf(",");
  if (comma < 0) throw new Error("Invalid data URL");
  const header = value.slice(5, comma);
  if (hasControlChars(header)) throw new Error("Invalid data URL");
  const segments = header.split(";");
  const rawType = (segments[0] ?? "").trim();
  const params = segments.slice(1).map((segment) => segment.trim()).filter(Boolean);
  const contentType = rawType ? parseContentType(rawType) : DEFAULT_CONTENT_TYPE;
  if (!contentType) throw new Error("Invalid data URL media type");
  const isBase64 = params.some((param) => param.toLowerCase() === "base64");
  const data = value.slice(comma + 1);
  if (isBase64) {
    const compact = data.replace(/\s+/g, "");
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(compact) || compact.length % 4 === 1) {
      throw new Error("Invalid base64 data URL");
    }
  } else {
    validatePercentEncoding(data);
  }
  return { contentType, data, isBase64 };
}

/** 非 base64 data URL 按字节解码：%XX 为单字节，其余字面文本按 UTF-8 编码 */
function decodeDataUrlBytes(data: string): Buffer {
  const chunks: Buffer[] = [];
  let literalStart = 0;
  for (let i = data.indexOf("%"); i >= 0; i = data.indexOf("%", i + 1)) {
    if (i > literalStart) chunks.push(Buffer.from(data.slice(literalStart, i), "utf8"));
    chunks.push(Buffer.from([parseInt(data.slice(i + 1, i + 3), 16)]));
    i += 2;
    literalStart = i + 1;
  }
  if (literalStart < data.length) chunks.push(Buffer.from(data.slice(literalStart), "utf8"));
  return Buffer.concat(chunks);
}

function streamFromBuffer(buffer: Uint8Array): ReadableStream<Uint8Array> {
  let offset = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= buffer.length) {
        controller.close();
        return;
      }
      const end = Math.min(offset + CHUNK_SIZE, buffer.length);
      controller.enqueue(buffer.subarray(offset, end));
      offset = end;
    },
  }, { highWaterMark: 1 });
}

async function* iterateStreamChunks(
  stream: Readable | ReadableStream<Uint8Array>,
): AsyncGenerator<Uint8Array> {
  if ("getReader" in stream) {
    const reader = stream.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) yield value;
      }
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
    return;
  }
  const node = stream as Readable;
  try {
    for await (const chunk of node) {
      yield typeof chunk === "string" ? Buffer.from(chunk, "utf8") : new Uint8Array(chunk);
    }
  } finally {
    node.destroy();
  }
}

/** 逐跳校验后打开受控外链 GET；不携带渠道凭据与自定义头，仅使用系统出站代理 */
async function openControlledExternalUrl(
  url: string,
  signal?: AbortSignal,
): Promise<{ response: Response; contentType: string; filename: string }> {
  let current = url;
  for (let redirects = 0; ; redirects += 1) {
    await validateChannelTarget(current);
    const response = await fetchWithTimeout(current, {
      method: "GET",
      redirect: "manual",
      scene: "dl",
      signal,
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      await response.body?.cancel().catch(() => {});
      if (!location || redirects >= MAX_REDIRECTS) throw new Error("External redirect failed");
      const next = new URL(location, current);
      if (next.protocol !== "http:" && next.protocol !== "https:") throw new Error("External redirect invalid");
      current = next.toString();
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new Error("External reference not available");
    }
    const contentType = contentTypeOrFallback(
      response.headers.get("content-type"),
      mimeByExt(urlPathBasename(current)),
    );
    const filename = basenameOf(current);
    return { response, contentType, filename };
  }
}

export interface MultipartFileHandleOptions {
  signal?: AbortSignal;
}

export interface MultipartFileHandle {
  filename: string;
  contentType: string;
  captureSource: string;
  openStream(signal?: AbortSignal): Promise<Readable | ReadableStream<Uint8Array>>;
  dispose(): Promise<void>;
}

/**
 * 按原始参考值与来源类别打开文件句柄：仅做预检（stat / 受控 GET 首跳 / data URL 校验），
 * 实际内容在写入 multipart 时按流读取；每次 openStream() 返回独立流以支持 307/308 重放。
 */
export async function openMultipartFileHandle(
  source: RefSourceKey,
  index: number,
  rawValue: string,
  options: MultipartFileHandleOptions = {},
): Promise<MultipartFileHandle> {
  const suffix = index + 1;
  const kind = source === "refImages" ? "image" : source === "refVideos" ? "video" : "audio";

  if (isStorageKey(rawValue)) {
    const { getStorageBackend } = await import("@server/services/storage/service");
    const backend = getStorageBackend();
    const stat = await backend.stat(rawValue);
    if (!stat) throw new Error(`Multipart file reference not found: ${kind} #${suffix}`);
    const filename = `ref-${suffix}.${extFromName(rawValue) || "bin"}`;
    const contentType = mimeByExt(filename);
    return {
      filename,
      contentType,
      captureSource: `[storage-ref ${kind} #${suffix}: file-part omitted]`,
      async openStream(signal) {
        const reqSignal = signal ?? options.signal;
        return await backend.get(rawValue, reqSignal ? { signal: reqSignal } : undefined);
      },
      async dispose() {},
    };
  }

  if (/^data:/i.test(rawValue)) {
    const { contentType, data, isBase64 } = parseDataUrl(rawValue);
    const ext = extFromMime(contentType);
    return {
      filename: `ref-${suffix}${ext ? `.${ext}` : ""}`,
      contentType,
      captureSource: "[data-url omitted]",
      async openStream() {
        if (isBase64) return streamFromBuffer(Buffer.from(data.replace(/\s+/g, ""), "base64"));
        return streamFromBuffer(decodeDataUrlBytes(data));
      },
      async dispose() {},
    };
  }

  const preflight = await openControlledExternalUrl(rawValue, options.signal);
  await preflight.response.body?.cancel().catch(() => {});
  return {
    filename: preflight.filename,
    contentType: preflight.contentType,
    captureSource: rawValue,
    async openStream(signal) {
      const opened = await openControlledExternalUrl(rawValue, signal ?? options.signal);
      return opened.response.body ?? streamFromBuffer(new Uint8Array());
    },
    async dispose() {},
  };
}

function escapePartHeaderValue(value: string): string {
  if (/[\r\n]/.test(value)) throw new Error("Invalid multipart header value");
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

/**
 * 按 Part 计划生成流式 multipart/form-data 请求体；boundary 由调用方在 contentType 中提供。
 * createStream 每次调用生成独立流，供 307/308 重放时重新打开文件源；pull 驱动逐块读取
 * 形成背压，内存占用只与单块大小相关。dispose 会中止所有在途流并释放文件句柄。
 */
export function createMultipartRequestBody(
  parts: readonly MultipartPartPlan[],
  handles: ReadonlyMap<string, MultipartFileHandle>,
  contentType: string,
): {
  createStream: () => ReadableStream<Uint8Array>;
  dispose: () => Promise<void>;
} {
  const boundary = contentType.match(/boundary=(.+)$/i)?.[1] ?? "";
  if (!boundary) throw new Error("Missing multipart boundary");
  const encoder = new TextEncoder();
  const activeStreams = new Set<AbortController>();
  const createStream = () => {
    const abort = new AbortController();
    activeStreams.add(abort);
    const release = (): void => {
      activeStreams.delete(abort);
    };
    async function* generate(): AsyncGenerator<Uint8Array> {
      try {
        for (const part of parts) {
          yield encoder.encode(`--${boundary}\r\n`);
          if (part.type === "text") {
            yield encoder.encode(`Content-Disposition: form-data; name="${escapePartHeaderValue(part.name)}"\r\n\r\n`);
            yield encoder.encode(part.value);
            yield encoder.encode("\r\n");
          } else {
            const handle = handles.get(`${part.source}:${part.index}`);
            if (!handle) throw new Error("Missing multipart file source");
            yield encoder.encode(
              `Content-Disposition: form-data; name="${escapePartHeaderValue(part.name)}"; filename="${escapePartHeaderValue(handle.filename)}"\r\n` +
              `Content-Type: ${contentTypeOrFallback(handle.contentType)}\r\n\r\n`,
            );
            const fileStream = await handle.openStream(abort.signal);
            for await (const chunk of iterateStreamChunks(fileStream)) {
              if (abort.signal.aborted) return;
              yield chunk;
            }
            yield encoder.encode("\r\n");
          }
        }
        yield encoder.encode(`--${boundary}--\r\n`);
      } finally {
        release();
      }
    }
    const chunks = generate();
    return new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const { done, value } = await chunks.next();
          if (abort.signal.aborted) {
            controller.error(new Error("Multipart request body aborted"));
            return;
          }
          if (done) controller.close();
          else controller.enqueue(value);
        } catch (error) {
          controller.error(error);
        }
      },
      cancel() {
        abort.abort();
        release();
        void chunks.return(undefined).catch(() => {});
      },
    }, { highWaterMark: 1 });
  };
  let disposed = false;
  return {
    createStream,
    dispose: async () => {
      if (disposed) return;
      disposed = true;
      for (const abort of activeStreams) abort.abort();
      activeStreams.clear();
      await Promise.all([...handles.values()].map((handle) => handle.dispose()));
    },
  };
}
