/**
 * 适配器出站抓取依赖构造：试抓取与同步共用同一受控 fetch 实现
 * （SSRF 校验、重定向上限、超时、响应体上限与编码探测均复用 http.ts）。
 */
import { INSPIRATION_FEED_MAX_BYTES } from "@leosa/shared/inspirations";

import type { AdapterFetchDeps } from "./adapters/types";
import { INSPIRATION_FEED_TIMEOUT_MS } from "./constants";
import { InspirationFetchError } from "./errors";
import { fetchInspirationText } from "./http";

export function createInspirationAdapterDeps(signal: AbortSignal): AdapterFetchDeps {
  const fetchDecoded = (
    url: string,
    kind: "json" | "xml" | "text",
    accept: string,
  ): Promise<string> =>
    fetchInspirationText(url, {
      kind,
      maxBytes: INSPIRATION_FEED_MAX_BYTES,
      timeoutMs: INSPIRATION_FEED_TIMEOUT_MS,
      signal,
      accept,
    });

  return {
    fetchJson: async (url: string): Promise<unknown> => {
      const text = await fetchDecoded(url, "json", "application/json, application/feed+json, */*");
      try {
        return JSON.parse(text) as unknown;
      } catch {
        throw new InspirationFetchError("invalid_payload", "Upstream JSON could not be parsed");
      }
    },
    fetchXml: (url: string): Promise<string> =>
      fetchDecoded(
        url,
        "xml",
        "application/rss+xml, application/atom+xml, application/xml, text/xml, */*",
      ),
    fetchHtml: (url: string): Promise<string> =>
      fetchDecoded(url, "text", "text/html, application/xhtml+xml, */*"),
    fetchText: (url: string): Promise<string> =>
      fetchDecoded(url, "text", "text/plain, text/markdown, */*;q=0.9"),
  };
}
