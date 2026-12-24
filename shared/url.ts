import { UUID_PATTERN_SOURCE } from "./uuid";

/** 前后端共同使用的托管文件 URL 前缀。 */
export const MANAGED_FILE_PATH = "/api/files/";

/**
 * 提取站内托管文件 URL 的 pathname，忽略 query 与 hash。
 *
 * 托管值只有一个形态：站内相对路径 `"/api/files/…"`。唯一产出方是服务端
 * `buildManagedFileUrl`（上传、派生、编辑产物全部返回相对路径），Web 以 rewrites
 * 同源代理 `/api/*`，浏览器侧拿到的托管地址也始终是相对路径。
 *
 * 绝对 URL 一律不属于托管值：即便路径恰好形如 `/api/files/…`，它也可能是别的源
 * （外部引用），按路径前缀猜归属会把它改写成本站地址、令外部引用失效。同源判定
 * 需要运行期 origin，shared 层（服务端同样消费本模块）没有可靠来源，因此不做
 * 「绝对 URL 是否本站」的推断——值域按形态收敛，而不是按前缀猜测。
 */
function getManagedFilePathname(url: string | null | undefined): string | null {
  if (typeof url !== "string" || !url.startsWith(MANAGED_FILE_PATH)) return null;
  const end = url.search(/[?#]/);
  return end === -1 ? url : url.slice(0, end);
}

/**
 * 托管 URL → 存储 key（pathname 前缀之后的解码值）。
 *
 * 「是否托管」的唯一判定：非托管值、畸形百分号编码（如 `/api/files/%zz`）与空 key
 * 一律返回 null。URL 派生层（`withManagedFileWidth`）与访问解析层的值域分流共用本函数，
 * 避免两处对同一输入给出不同结论。
 */
export function getManagedStorageKey(url: string | null | undefined): string | null {
  const pathname = getManagedFilePathname(url);
  if (!pathname) return null;
  try {
    const key = decodeURIComponent(pathname.slice(MANAGED_FILE_PATH.length));
    return key.length > 0 ? key : null;
  } catch {
    return null;
  }
}

/** 去掉 URL 末尾的一个或多个斜杠。 */
export function stripTrailingSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

/** 内容键的 hash 对片段（`hash[:2]/hash`）：整键与 stem 两种形态由同一片段派生，防双份正则漂移 */
const STORAGE_KEY_HASH_PAIR = "([0-9a-f]{2})/([0-9a-f]{64})";

/**
 * 存储 key 的严格形态：`{userId}/{hash[:2]}/{hash}{ext}`。
 * userId 为规范小写 UUID，hash 为 64 位十六进制 SHA256，扩展名可有可无（含前导点）。
 * 这是托管文件在数据库与画布数据中的唯一持久化形态；`/api/files/` URL 一律为
 * 派生物（DTO 与前端渲染时由 buildManagedFileUrl 构造），不得入库。
 * 捕获组供 hashFromStorageKey 提取 hash，key 段结构知识单点于此。
 */
export const STORAGE_KEY_PATTERN = new RegExp(
  `^(?:${UUID_PATTERN_SOURCE})/${STORAGE_KEY_HASH_PAIR}(?:\\.[A-Za-z0-9]+)?$`,
);

/**
 * 存储 key 去扩展名的 stem（`{userId}/{hash[:2]}/{hash}`）：派生 key 内嵌源键
 * 与派生删除联动共用。扩展名结构知识单点于此。
 */
export function storageKeyStem(key: string): string {
  return key.replace(/\.[^.]+$/, "");
}

/**
 * 存储 key 的 stem 形态（内容键去掉扩展名，捕获组 1 = 属主 UUID，组 2 = hash 前两位，组 3 = hash）：
 * 派生 key 内嵌源键与归属解析共用；内容键整键经 storageKeyStem 归一后同判。
 */
export const STORAGE_KEY_STEM_PATTERN = new RegExp(
  `^(${UUID_PATTERN_SOURCE})/${STORAGE_KEY_HASH_PAIR}$`,
);

/** 判断值是否为存储 key 严格形态（外部 URL、data: URL、blob: URL 均不匹配）。 */
export function isStorageKey(value: unknown): value is string {
  return typeof value === "string" && STORAGE_KEY_PATTERN.test(value);
}

/**
 * 引用值 → 存储 key 的单点归一：严格 key 形态原样返回，其余值域（外部 http(s)、
 * data:、blob:、空值）返回 null。
 *
 * 只接受 key 的接口（媒体编辑 / 雪碧图 / 代理）以此判定能否发起请求；调用方不得
 * 再自行编写 isStorageKey 三元式，避免同一门控规则多处漂移。
 */
export function storageKeyOf(value: string | null | undefined): string | null {
  return isStorageKey(value) ? value : null;
}

/**
 * 从存储 key 中提取 64 位内容 hash（file_objects PK 的构成要素）。
 * 仅识别 key 严格形态：外部 URL 与非法值返回 null（与外部 URL 不入账本的语义一致）。
 * 中段 2 位是 hash 前缀冗余（hash[:2]），完整 hash 即末段扩展名前部分，由捕获组 2 提取。
 */
export function hashFromStorageKey(value: string): string | null {
  const m = STORAGE_KEY_PATTERN.exec(value);
  return m ? m[2] : null;
}

/** 外部文件引用：他源 http(s) URL（画布节点与资产的长期支持值域，不入引用账本）。 */
export function isExternalFileUrl(value: string): boolean {
  return /^https?:\/\//i.test(value);
}

/**
 * 托管文件引用值的入库值域（资产 fileKey 等写入边界的唯一校验规则）：
 * 存储 key 严格形态，或外部 http(s) URL（原样保留、不入引用账本）。
 * 头像 avatarKey 按产品值域仅存储 key（specs/storage/storage-reference-key-unification.md），
 * 不走本谓词（isStorageKey 判别）。
 * data: / blob: 仅存在于渲染期，不持久化，不在入库值域。
 */
export function isFileRefValue(value: string): boolean {
  return isStorageKey(value) || isExternalFileUrl(value);
}

/** 由存储 key 构造托管文件的访问路径（`/api/files/{key}`）。key 必须通过 isStorageKey 校验。 */
export function buildManagedFileUrl(key: string): string {
  return `${MANAGED_FILE_PATH}${key}`;
}

/** 托管逻辑 URL 的查询参数：宽度、下载与附件名的语义单一来源。 */
export interface ManagedFileQuery {
  /** 派生图 / 缩略宽度（`w`）；原图不传 */
  width?: number;
  /** 下载语义（`download=1`）；附件名只在下载时生效 */
  download?: boolean;
  /** 下载附件名（仅 `download` 为真时输出） */
  filename?: string;
}

/**
 * 由存储 key 构造带查询参数的托管逻辑 URL。
 *
 * 描述接口的 local 分支与前端 `stream` 形态共用本函数：两处必须产出**字节一致**
 * 的地址，否则同一对象会因参数顺序或转义差异形成两份缓存与两套失败路径。
 * 规则：参数顺序固定 `w` → `download` → `filename`；`filename` 只在下载时输出。
 */
export function buildManagedFileQueryUrl(key: string, query: ManagedFileQuery = {}): string {
  const params = new URLSearchParams();
  if (query.width !== undefined) params.set("w", String(query.width));
  if (query.download) {
    params.set("download", "1");
    if (query.filename) params.set("filename", query.filename);
  }
  const search = params.toString();
  return `${buildManagedFileUrl(key)}${search ? `?${search}` : ""}`;
}

/**
 * 引用值 → 访问 URL 的唯一规则（前后端 DTO/渲染共用）：
 * 存储 key 派生 `/api/files/{key}`；其余值域（外部 http(s)、data:、blob:）原样透传。
 * key 的判别内聚于此，调用方不得再自行 isStorageKey 分流。
 */
export function resolveFileUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  return isStorageKey(value) ? buildManagedFileUrl(value) : value;
}

/** 是否为语法合法的 http(s) URL（拒绝畸形串与其他协议；DNS/内网校验由 SSRF 防护负责） */
export function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}
