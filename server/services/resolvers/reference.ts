/**
 * 参考图解析。
 * 将用户传入的参考图路径或 URL 解析为可访问的资源，并做路径穿越防护。
 */

import { isStorageKey, buildManagedFileUrl, stripTrailingSlash } from "@leosa/shared/url";
import { logEvent } from "@server/core/logger/utils";
import { getSetting } from "@server/core/settings";

import fs from "fs/promises";
import path from "path";
import { StorageTraversalError } from "@server/services/storage/backend";
import { acquireMediaFile } from "@server/services/storage/media-source";
import { getStorageBackend } from "@server/services/storage/service";
import { CAPABILITY_URL_TTL_SECONDS } from "@server/services/storage/signing";
import { signFileUrlParams } from "@server/services/storage/file-url-signature";
import { mimeByExt } from "@server/services/storage/mime";
import { GenerationFailureError } from "@server/services/tasks/failure";

/** 规则 12 交付失败统一错误码：参考素材无法按选定形态交付上游（落库供失败分类与统计） */
const REFERENCE_UNAVAILABLE = "generation.reference_unavailable";

/** 参考素材发送方式（快照内已把 inherit 解析为 url / base64） */
export type RefDeliveryMode = "url" | "base64";

async function readSelfBytes(
  storageKey: string,
  maxBytes?: number,
  label = "参考素材",
): Promise<{ data: Buffer; mime: string }> {
  let file: Awaited<ReturnType<typeof acquireMediaFile>>;
  try {
    file = await acquireMediaFile(storageKey);
  } catch (err) {
    if (err instanceof StorageTraversalError) {
      logEvent("resolver.reference", {
        stage: "path_traversal_blocked",
        path: storageKey.slice(0, 80),
      });
    }
    throw new GenerationFailureError(
      `参考素材读取失败: ${storageKey}`,
      REFERENCE_UNAVAILABLE
    );
  }

  try {
    let data: Buffer;
    try {
      data = await fs.readFile(file.path);
    } catch (err) {
      logEvent("resolver.reference", {
        stage: "self_file_read_failed",
        path: storageKey.slice(0, 80),
        error: (err as Error).message,
      });
      throw new GenerationFailureError(
        `参考素材读取失败: ${storageKey}`,
        REFERENCE_UNAVAILABLE
      );
    }

    if (maxBytes !== undefined && data.byteLength > maxBytes) {
      throw new GenerationFailureError(`${label}超过允许的大小上限`, REFERENCE_UNAVAILABLE);
    }
    const ext = path.extname(storageKey).toLowerCase();
    return { data, mime: mimeByExt(ext) };
  } finally {
    await file.release();
  }
}

/**
 * 将存储 key 引用的素材转为完整的 data: URL（base64）。
 * local 后端直接读存储文件；S3 后端先下载到工作区再读（base64 整体上传属重操作）。
 */
async function readSelfFile(storageKey: string, maxBytes?: number, label = "参考素材"): Promise<string> {
  const { data, mime } = await readSelfBytes(storageKey, maxBytes, label);
  return `data:${mime};base64,${data.toString("base64")}`;
}

/**
 * 签发不能成立的统一出口：记 signed_url_failed 日志、抛 GenerationFailureError
 * （统一错误码 + 指明配置动作，并统一携带「或改 base64」备选动作）。
 * 三类签发失败共用，「一律明确失败」契约的单一实现。
 */
function signedUrlFailure(key: string, reason: unknown, hint: string): never {
  logEvent("resolver.reference", {
    stage: "signed_url_failed",
    key: key.slice(0, 80),
    error: reason instanceof Error ? reason.message : String(reason),
  });
  throw new GenerationFailureError(
    `参考素材签名失败: ${key}（${hint}，或将线路的参考素材发送方式改为内嵌 Base64）`,
    REFERENCE_UNAVAILABLE,
  );
}

/**
 * 规则 12：引用 key 即时签发为短期签名 URL。
 * - S3 后端：presignGet 直连 bucket（前提端点对上游可达，见规则 12）；
 * - local 后端：应用层 HMAC 签名 + public_base_url 拼绝对地址。
 * 交付形态由线路 executionConfig.refDelivery 决定（inherit 时跟随系统设置
 * storage.upstream_ref_delivery，快照生成时解析为 url / base64）；signed-url 模式下
 * 签发不能成立（S3 签名故障 / local 未配 public_base_url / 签名操作故障）
 * 一律明确失败——与读取失败同一哲学：不静默改变载荷契约，错误信息指明配置动作。
 * TTL 使用 `CAPABILITY_URL_TTL_SECONDS`（常量 1h，覆盖上游拉取窗口；
 * 浏览器读路径的 4h 寿命不适用于上游能力凭据）。
 * 这是**能力型凭据**：签发即用，不传签名窗口（`windowSeconds`）——浏览器读路径的长窗口
 * 只服务于 URL 缓存稳定性，能力凭据没有复用诉求，不应继承缓存寿命方案；后端缺省的
 * TTL/4 对齐窗口保持原语义，`expiresIn` 恒为 TTL、窗口不延长有效期
 * （specs/storage/storage-signed-direct-delivery.md 规则 4.6）。
 */
async function upstreamSignedUrl(key: string): Promise<string> {
  const backend = getStorageBackend();
  if (backend.presignGet) {
    try {
      return await backend.presignGet(key);
    } catch (err) {
      signedUrlFailure(key, err, "请检查 storage.s3 凭据与签名配置");
    }
  }
  const base = stripTrailingSlash(getSetting("network.public_base_url"));
  if (!base) {
    signedUrlFailure(key, "network.public_base_url 未配置", "请配置 network.public_base_url");
  }
  try {
    const { expires, signature } = signFileUrlParams(key, CAPABILITY_URL_TTL_SECONDS);
    const query = new URLSearchParams({ expires: String(expires), signature });
    return `${base}${buildManagedFileUrl(key)}?${query.toString()}`;
  } catch (err) {
    signedUrlFailure(key, err, "请检查服务端签名密钥配置");
  }
}

/**
 * 参考素材通用解析（对齐 Python resolve_refs 三档策略 + storage-s3-backend 规则 12 双凭据）：
 * 1) data: URL → 直接透传
 * 2) 存储 key（任务 ref* 列持久化的托管引用形态）→ 按快照内的交付形态：
 *    signed-url 即时签发短期签名 URL（S3 直连 bucket，local 拼 public_base_url）；
 *    base64 读本机磁盘转 data URL。交付形态由线路 executionConfig.refDelivery 决定
 *    （inherit 时跟随系统设置 storage.upstream_ref_delivery，快照生成时解析），
 *    signed-url 模式下签发不能成立（S3 签名故障 / local 未配 public_base_url /
 *    签名操作故障）一律明确失败，绝不静默回退另一形态。
 * 3) 外链 URL → 透传原串
 * 本地素材读取失败时抛 GenerationFailureError，外链透传不涉及读取、不会失败。
 * 签名 URL 不入库不持久化：解析发生在每次提交/重试时，天然即时重签。
 *
 * 契约：返回数组与输入严格等长同序（1:1）——任一 URL 解析失败即抛错，绝不静默跳过。
 * 消费方（如 Agent 的 resolveMessageImages）依赖此契约按下标对位回写，非空断言因此成立。
 */
const DATA_URL_BASE64_PATTERN = /^[A-Za-z0-9+/_-]*={0,2}$/;

/** 校验并压缩 data URL 的 base64 载荷；非法字符或不可能的长度返回 null。 */
function normalizeBase64Payload(payload: string): string | null {
  const compact = payload.replace(/\s/g, "");
  if (compact.length % 4 === 1) return null;
  if (!DATA_URL_BASE64_PATTERN.test(compact)) return null;
  return compact;
}

function dataUrlByteSize(url: string): number | null {
  const match = /^data:([^,]*),(.*)$/s.exec(url);
  if (!match) return null;
  const meta = match[1]!;
  const payload = match[2]!;
  if (meta.split(";").some((part) => part.trim().toLowerCase() === "base64")) {
    const b64 = normalizeBase64Payload(payload);
    if (b64 === null) return null;
    const padding = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
    return Math.max(0, Math.floor((b64.length * 3) / 4) - padding);
  }
  try {
    return Buffer.byteLength(decodeURIComponent(payload), "utf8");
  } catch {
    return null;
  }
}

async function resolveRefList(
  urls: string[],
  delivery: RefDeliveryMode,
  maxBytes?: number,
  label = "参考素材",
): Promise<string[]> {
  if (!urls || urls.length === 0) return [];

  const resolved: string[] = [];

  for (const url of urls) {
    // 已经是 data: URL → 校验结构 / base64 后透传（按字节大小上限校验）
    if (url.startsWith("data:")) {
      const size = dataUrlByteSize(url);
      if (size === null) {
        throw new GenerationFailureError(`${label} data URL 无效`, REFERENCE_UNAVAILABLE);
      }
      if (maxBytes !== undefined && size > maxBytes) {
        throw new GenerationFailureError(`${label}超过允许的大小上限`, REFERENCE_UNAVAILABLE);
      }
      resolved.push(url);
      continue;
    }

    // 存储 key：按线路快照的 refDelivery 解析；签发 / 读取不能成立一律明确失败
    if (isStorageKey(url)) {
      if (delivery === "url") {
        resolved.push(await upstreamSignedUrl(url));
        continue;
      }
      resolved.push(await readSelfFile(url, maxBytes, label));
      continue;
    }

    // 外链 → 透传
    resolved.push(url);
  }

  return resolved;
}

/** 解析参考图列表；maxImageBytes 仅用于文本模型图片输入的大小校验。 */
export function resolveRefImages(urls: string[], delivery: RefDeliveryMode, maxImageBytes?: number): Promise<string[]> {
  return resolveRefList(urls, delivery, maxImageBytes, "参考图片");
}

/** 解析参考音频列表 */
export function resolveRefAudio(urls: string[], delivery: RefDeliveryMode, maxAudioBytes?: number): Promise<string[]> {
  return resolveRefList(urls, delivery, maxAudioBytes, "参考音频");
}

/** 解析参考视频列表 */
export function resolveRefVideo(urls: string[], delivery: RefDeliveryMode, maxVideoBytes?: number): Promise<string[]> {
  return resolveRefList(urls, delivery, maxVideoBytes, "参考视频");
}

function audioFormatOfMime(mime: string): "wav" | "mp3" | null {
  const normalized = mime.trim().toLowerCase();
  if (normalized === "audio/wav" || normalized === "audio/x-wav" || normalized === "audio/wave" || normalized === "audio/vnd.wave") {
    return "wav";
  }
  if (normalized === "audio/mpeg" || normalized === "audio/mp3") return "mp3";
  return null;
}

function parseAudioDataUrl(url: string): { data: string; format: "wav" | "mp3" } {
  const match = /^data:([^,]*),(.*)$/s.exec(url);
  if (!match) throw new GenerationFailureError("音频 data URL 无效", REFERENCE_UNAVAILABLE);
  const meta = match[1]!;
  const parts = meta.split(";");
  const mime = parts[0]!.trim().toLowerCase();
  const isBase64 = parts.slice(1).some((part) => part.trim().toLowerCase() === "base64");
  const format = audioFormatOfMime(mime);
  if (!format) throw new GenerationFailureError("音频格式不受支持（仅支持 wav / mp3）", REFERENCE_UNAVAILABLE);
  let bytes: Buffer;
  if (isBase64) {
    const payload = normalizeBase64Payload(match[2]!);
    if (payload === null) throw new GenerationFailureError("音频 data URL 无效", REFERENCE_UNAVAILABLE);
    bytes = Buffer.from(payload, "base64");
  } else {
    try {
      bytes = Buffer.from(decodeURIComponent(match[2]!), "utf8");
    } catch {
      throw new GenerationFailureError("音频 data URL 无效", REFERENCE_UNAVAILABLE);
    }
  }
  if (bytes.byteLength === 0) throw new GenerationFailureError("音频 data URL 无效", REFERENCE_UNAVAILABLE);
  return { data: bytes.toString("base64"), format };
}

/** 解析文本模型 input_audio：存储 key / 内部 data URL 读取原始字节，外链 URL 明确拒绝。 */
export async function resolveRefAudioInput(
  urls: string[],
  maxAudioBytes?: number,
): Promise<Array<{ data: string; format: "wav" | "mp3" }>> {
  const out: Array<{ data: string; format: "wav" | "mp3" }> = [];
  for (const url of urls) {
    if (url.startsWith("data:")) {
      const parsed = parseAudioDataUrl(url);
      const size = Buffer.from(parsed.data, "base64").byteLength;
      if (maxAudioBytes !== undefined && size > maxAudioBytes) {
        throw new GenerationFailureError("参考音频超过允许的大小上限", REFERENCE_UNAVAILABLE);
      }
      out.push(parsed);
      continue;
    }
    if (isStorageKey(url)) {
      const { data, mime } = await readSelfBytes(url, maxAudioBytes, "参考音频");
      const format = audioFormatOfMime(mime);
      if (!format) throw new GenerationFailureError("音频格式不受支持（仅支持 wav / mp3）", REFERENCE_UNAVAILABLE);
      out.push({ data: data.toString("base64"), format });
      continue;
    }
    throw new GenerationFailureError("input_audio 不支持外部音频 URL，请使用已上传的音频或 audio_url 方言", REFERENCE_UNAVAILABLE);
  }
  return out;
}
