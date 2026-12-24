/**
 * 系统设置注册表：键集合、校验规则与默认值的唯一定义（specs/platform/system-settings-db.md）。
 * 启动时按此表把缺失的键以默认值写入 system_settings；值统一以规范化文本存储。
 */
import {
  ADMIN_STORAGE_BACKENDS,
  ADMIN_STORAGE_UPSTREAM_REF_DELIVERIES,
} from "@leosa/shared/admin";
import { DEFAULT_STORAGE_QUOTA_MB, MAX_QUOTA_MB } from "@leosa/shared/quota";
import { isHttpUrl } from "@leosa/shared/url";
import {
  DEFAULT_UPLOAD_MAX_BATCH_FILES,
  DEFAULT_UPLOAD_MAX_FILE_MB,
} from "@leosa/shared/upload";
import { z } from "zod";
import {
  MS_PER_HOUR,
  MS_PER_MINUTE,
  MS_PER_SECOND,
  SECONDS_PER_DAY,
  maxSafeUnits,
} from "@server/core/duration";
import {
  formatPlainDecimal,
  parseDecimalText,
  parseIntegerText,
} from "@leosa/shared/numeric-text";
import { isValidTrustedProxyCidrs } from "@server/core/ratelimit/client-ip";

/** 生效方式：hot = 保存后热更新（快照刷新）；restart = 仅重启后生效（不参与热刷新） */
export type SettingApplyMode = "hot" | "restart";
/** 管理端控件类型（由注册表单一来源声明，设置页据此渲染） */
export type SettingKind = "boolean" | "number" | "enum" | "text";

/**
 * 数值型设置的约束元数据：与注册表 schema 的校验范围逐一对应（管理端输入控件据此即时校验）。
 * 整数只接受安全整数；下界默认闭区间，`minExclusive` 为 true 时表示开区间（如正小数 > 0）。
 */
export interface SettingNumericConstraints {
  readonly integer: boolean;
  readonly min: number;
  readonly minExclusive?: boolean;
  readonly max: number;
}

/** 逐键元数据：生效方式与密钥标记（管理端界面标注、脱敏与刷新测试的单一来源） */
export interface SettingMeta {
  readonly apply?: SettingApplyMode;
  readonly secret?: boolean;
}

/**
 * 单个设置的 schema、默认值与元数据。`SETTING_DEFS` 的导出值类型引用它，因此随注册表一起导出：
 * 公开契约中的命名类型必须可命名（specs/platform/server-crud-service-boundary.md）。
 */
export interface SettingDef<T> {
  readonly schema: z.ZodType<T, z.ZodTypeDef, unknown>;
  readonly default: T;
  readonly apply: SettingApplyMode;
  readonly secret: boolean;
  readonly kind: SettingKind;
  /** 枚举型设置的合法取值（供管理端下拉渲染） */
  readonly options?: readonly string[];
  /** 数值型设置的约束元数据（仅 kind === "number"） */
  readonly numeric?: SettingNumericConstraints;
}

const RESTART: SettingMeta = { apply: "restart" };
const SECRET: SettingMeta = { secret: true };

interface SettingExtra {
  readonly options?: readonly string[];
  readonly numeric?: SettingNumericConstraints;
}

function define<T>(
  schema: z.ZodType<T, z.ZodTypeDef, unknown>,
  defaultValue: T,
  kind: SettingKind,
  meta?: SettingMeta,
  extra?: SettingExtra,
): SettingDef<T> {
  return {
    schema,
    default: defaultValue,
    kind,
    apply: meta?.apply ?? "hot",
    secret: meta?.secret ?? false,
    ...(extra?.options ? { options: extra.options } : {}),
    ...(extra?.numeric ? { numeric: extra.numeric } : {}),
  };
}

const bool = (value: boolean, meta?: SettingMeta): SettingDef<boolean> =>
  define(
    z.enum(["true", "false"]).transform((v) => v === "true"),
    value,
    "boolean",
    meta,
  );

// 数值只接受规范化的十进制文本：z.coerce.number() 会把空串 / 空白当成 0、把 "Infinity" 当成有效值，
// 与「非法值启动失败」相悖。整数 / 小数的文本形态与整数安全域统一由 numeric-text 判定，
// 与 env 引导配置共用同一规则；判定与取值在同一次转换内完成，避免先校验再 Number 的两次解析
const int = (
  value: number,
  min = 1,
  max = Number.MAX_SAFE_INTEGER,
  meta?: SettingMeta,
): SettingDef<number> =>
  define(
    z
      .string()
      .transform((v, ctx) => {
        const parsed = parseIntegerText(v);
        if (!parsed.ok) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message:
              parsed.reason === "unsafe-integer"
                ? "must be an integer within the safe integer range"
                : "must be an integer written as plain digits",
          });
          return z.NEVER;
        }
        return parsed.value;
      })
      .pipe(z.number().min(min).max(max)),
    value,
    "number",
    meta,
    { numeric: { integer: true, min, max } },
  );

const positive = (value: number, max: number, meta?: SettingMeta): SettingDef<number> =>
  define(
    z
      .string()
      .transform((v, ctx) => {
        const parsed = parseDecimalText(v);
        if (parsed === null) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: "must be a finite number written as plain digits with an optional fraction",
          });
          return z.NEVER;
        }
        return parsed;
      })
      .pipe(z.number().positive().max(max)),
    value,
    "number",
    meta,
    { numeric: { integer: false, min: 0, minExclusive: true, max } },
  );

/**
 * 换算成定时器延迟的时长上限：1 天。系统内的超时、轮询间隔、等待时限都远低于此；
 * 同时保证代码里的倍数换算（如排空时限 ×3、轮询退避 ×2）仍远小于 Node 定时器上限
 * 2^31-1 ms（约 24.8 天）——超出该上限时 setTimeout 不报错，而是把延迟改成 1ms。
 */
const MAX_TIMER_SECONDS = SECONDS_PER_DAY;

/** 秒值上限：换算毫秒后仍在 Number 安全域；只约束数值正确性，不设业务窗口上限 */
const MAX_SECONDS_WITHIN_SAFE_MS = maxSafeUnits(MS_PER_SECOND);

/** 分钟值上限：换算毫秒后仍在 Number 安全域（租约 / 凭据有效期共用） */
const MAX_MINUTES_WITHIN_SAFE_MS = maxSafeUnits(MS_PER_MINUTE);

/** 小时值上限：换算毫秒后仍在 Number 安全域（TTL / 宽限期等按龄阈值共用） */
const MAX_HOURS_WITHIN_SAFE_MS = maxSafeUnits(MS_PER_HOUR);

/** GC 单轮扫描上限：防止误配置成超大 LIMIT 后退化为单个长事务 */
const MAX_GC_BATCH_SIZE = 10_000;

/** 用作定时器延迟的秒数；integer 为 true 时只接受整数秒 */
const timerSeconds = (
  value: number,
  { integer = false, ...meta }: { integer?: boolean } & SettingMeta = {},
): SettingDef<number> =>
  integer
    ? int(value, 1, MAX_TIMER_SECONDS, meta)
    : positive(value, MAX_TIMER_SECONDS, meta);

const text = (value = "", meta?: SettingMeta): SettingDef<string> =>
  define(z.string(), value, "text", meta);

/** 留空表示未配置；非空必须是 http(s) URL，错误在启动期暴露而不是首次出站请求时 */
const httpUrlOrEmpty = (meta?: SettingMeta): SettingDef<string> =>
  define(
    z.string().refine((v) => v === "" || isHttpUrl(v), "must be empty or an http(s) URL"),
    "",
    "text",
    meta,
  );

const cidrList = (): SettingDef<string> =>
  define(
    z.string().refine(isValidTrustedProxyCidrs, "must be comma-separated IP/CIDR values"),
    "",
    "text",
  );

/** 枚举文本设置（后端选择、分发模式等有限值域） */
const enumText = <T extends string>(
  values: readonly T[],
  value: T,
  meta?: SettingMeta,
): SettingDef<T> => define(z.enum(values as [T, ...T[]]), value, "enum", meta, { options: values });

export const SETTING_DEFS = {
  // 认证
  "auth.registration_enabled": bool(true),
  "auth.token_ttl_minutes": int(1440, 1, MAX_MINUTES_WITHIN_SAFE_MS),

  // 限流（Redis 滑动窗口，多副本共享同一配额；登录/注册按 IP，生成/媒体编辑按用户，公开灵感只读按 IP）。
  // 窗口用整数秒：写入 Redis 前换算成毫秒，PEXPIRE 只接受整数毫秒，小数秒会因浮点尾差报错
  "rate_limit.login_ip_max_requests": int(5),
  "rate_limit.login_window_seconds": int(60, 1, MAX_SECONDS_WITHIN_SAFE_MS),
  "rate_limit.register_ip_max_requests": int(3),
  "rate_limit.register_window_seconds": int(3600, 1, MAX_SECONDS_WITHIN_SAFE_MS),
  "rate_limit.generate_user_max_requests": int(20),
  "rate_limit.generate_window_seconds": int(60, 1, MAX_SECONDS_WITHIN_SAFE_MS),
  "rate_limit.media_edit_user_max_requests": int(20),
  "rate_limit.media_edit_window_seconds": int(60, 1, MAX_SECONDS_WITHIN_SAFE_MS),
  "rate_limit.public_inspiration_ip_max_requests": int(600),
  "rate_limit.public_inspiration_window_seconds": int(60, 1, MAX_SECONDS_WITHIN_SAFE_MS),

  // 网络
  /** 可信反向代理网段（逗号分隔 IP/CIDR）；只有直连 peer 命中时才解析 X-Forwarded-For */
  "network.trusted_proxy_cidrs": cidrList(),
  /** SSRF 防护放行的内网主机（逗号分隔），留空表示禁止访问内网 */
  "network.ssrf_allowed_internal_hosts": text(),
  "network.outbound_proxy_enabled": bool(false),
  "network.outbound_proxy_url": httpUrlOrEmpty(SECRET),
  /** 对外可访问的服务根地址；local 后端 signed-url 交付（上游引用签名 URL）的拼接基址，未配置时签名明确失败 */
  "network.public_base_url": httpUrlOrEmpty(),

  // 上传（批次总大小上限 UPLOAD_BATCH_MAX_MB 与 Next 代理层共用，保留在 env）
  "upload.max_file_mb": int(DEFAULT_UPLOAD_MAX_FILE_MB),
  "upload.batch_max_files": int(DEFAULT_UPLOAD_MAX_BATCH_FILES),
  /** 单个用户同时处理的上传批次数 */
  "upload.batch_max_concurrent": int(1),
  /** 单个用户上传批次等待队列深度上限；超额立即 429 */
  "upload.batch_max_pending": int(10),
  // 媒体处理并发门（specs/media/media-processing-concurrency.md）：
  // ffmpeg 重型 / ffmpeg 轻型 / sharp 三个独立池，重型池两级准入（个人名额 → 全局槽位）
  /** 全站同时运行的重型 ffmpeg 任务数（整段解码 / 重编码，所有用户合计） */
  "media.ffmpeg_heavy_max_concurrency": int(2),
  /** 全站重型任务排队上限（已拿到个人名额、在等全局槽位的请求） */
  "media.ffmpeg_heavy_max_pending": int(4, 0),
  /** 重型请求从到达到开始运行的最长等待（个人排队与全局排队合计，秒） */
  "media.ffmpeg_heavy_max_wait_seconds": timerSeconds(60),
  /** 每个用户同时运行的重型任务数；大于等于全局上限时个人限额失去作用 */
  "media.ffmpeg_heavy_user_max_concurrency": int(1),
  /** 每个用户在个人队列里排队的重型请求数上限 */
  "media.ffmpeg_heavy_user_max_pending": int(2, 0),
  /** 全站同时运行的轻型 ffmpeg 任务数（海报母版、截帧、流拷贝） */
  "media.ffmpeg_light_max_concurrency": int(2),
  /** 全站轻型任务排队上限 */
  "media.ffmpeg_light_max_pending": int(16, 0),
  /** 轻型任务的最长排队时间（秒） */
  "media.ffmpeg_light_max_wait_seconds": timerSeconds(10),
  /** 媒体产物渲染 worker 并发（代理 / 雪碧图，独立于任务队列 worker.max_concurrency；热更新调容） */
  "media.rendition_worker_concurrency": int(2, 1),
  /** 配方更新后旧 digest 产物的保留宽限期（小时）；清扫器回收前至少保留该时长 */
  "media.rendition_superseded_ttl_hours": int(168, 1, MAX_HOURS_WITHIN_SAFE_MS),
  /** 同时运行的受控 sharp 缩放任务数上限 */
  "media.sharp_max_concurrency": int(2),
  /** sharp 缩放的排队上限 */
  "media.sharp_max_pending": int(64, 0),
  /** sharp 缩放的最长排队时间（秒） */
  "media.sharp_max_wait_seconds": timerSeconds(10),

  // Worker（specs/platform/task-queue-bullmq.md：派发由 BullMQ 驱动，无进程内轮询间隔键）
  "worker.max_concurrency": int(10),
  "worker.api_timeout_seconds": timerSeconds(240, { integer: true }),
  /** 租约判定阈值（分钟）：执行段经心跳/闸门/下载持续推进 updatedAt，
   *  轮询段由 tick 持续推进 nextPollAt；这里只兜「执行者真的挂了」 */
  "worker.stuck_timeout_minutes": int(15, 1, MAX_MINUTES_WITHIN_SAFE_MS),
  "worker.zombie_scan_interval_seconds": timerSeconds(60, { integer: true }),
  "worker.max_retries": int(2, 0),
  "worker.drain_timeout_seconds": timerSeconds(15, { integer: true }),
  "worker.async_poll_interval_seconds": timerSeconds(3),
  "worker.async_poll_max_attempts": int(120),
  "worker.async_poll_initial_delay_seconds": timerSeconds(0.5),

  // 出站 HTTP 超时
  "http.download_timeout_seconds": timerSeconds(45),
  "http.poll_timeout_seconds": timerSeconds(15),
  "http.api_timeout_seconds": timerSeconds(120),
  /** fetchWithTimeout 的默认 body idle 超时：响应体内相邻数据块的最大空闲 */
  "http.body_idle_timeout_seconds": timerSeconds(60),
  /** 单次结果下载总时长上限：防慢滴漏响应长期占用下载与 Worker 槽位 */
  "http.download_total_timeout_seconds": timerSeconds(600),

  // 存储引用 GC 与保留策略
  /** 引用归零后的保留宽限期，覆盖撤销 / 恢复等短暂重引用场景 */
  "storage.gc_grace_hours": int(48, 1, MAX_HOURS_WITHIN_SAFE_MS),
  /** 试运行模式：只扫描报告不删除；确认扫描结果无误后再关闭 */
  "storage.gc_dry_run": bool(true),
  /** GC 周期（整数秒定时器，受 1 天上限约束）；默认每日一次 */
  "storage.gc_interval_seconds": timerSeconds(SECONDS_PER_DAY, { integer: true }),
  /** 启动后首次 GC 延迟（整数秒），避开启动高峰 */
  "storage.gc_startup_delay_seconds": timerSeconds(60, { integer: true, apply: "restart" }),
  /** 单轮引用回收扫描上限：孤儿数量异常膨胀时分多轮消化，避免长事务 */
  "storage.gc_batch_size": int(500, 1, MAX_GC_BATCH_SIZE),
  /** 按龄派生产物（`_cache` / `_posters`）统一存活时间；按龄清扫，不是定时器延迟 */
  "storage.derived_ttl_hours": int(30 * 24, 1, MAX_HOURS_WITHIN_SAFE_MS),
  /** 直传 staging 超龄清扫阈值；完成流程很短，默认 24h 覆盖中断场景 */
  "storage.staging_max_age_hours": int(24, 1, MAX_HOURS_WITHIN_SAFE_MS),

  // 存储后端选择与 S3 连接（specs/storage/storage-s3-backend.md 规则 1/2）。
  // 全部标记为重启生效（apply: "restart"），永不参与快照热刷新；backend=s3 时必填键的
  // 跨项联合校验由快照刷新 / 管理端保存复用 missingS3Settings() 的纯值判定（core/settings/s3.ts）
  /** 存储后端：local（默认）| s3；切换须停写 + 迁移脚本 */
  "storage.backend": enumText(ADMIN_STORAGE_BACKENDS, "local", RESTART),
  "storage.s3.endpoint": httpUrlOrEmpty(RESTART),
  "storage.s3.bucket": text("", RESTART),
  "storage.s3.region": text("", RESTART),
  /** 凭据明文存库（与渠道 API Key 相同的密钥处理基准）；后台默认掩码展示 */
  "storage.s3.access_key_id": text("", { ...RESTART, ...SECRET }),
  "storage.s3.secret_access_key": text("", { ...RESTART, ...SECRET }),
  /**
   * 提供方 profile（specs/storage/storage-provider-portability.md 规则 1）：决定寻址风格
   * 候选与能力基线，`generic` 由启动探测决定寻址。业务代码只读能力位，不读本键。
   */
  "storage.s3.provider": enumText(
    ["minio", "aws", "r2", "oss", "cos", "generic"] as const,
    "generic",
    RESTART,
  ),
  /** 对象 key 统一前缀（bucket 复用）；存储层内部映射，接口层 key 不含前缀 */
  "storage.s3.prefix": text("", RESTART),
  /** 上游 AI 引用下发形态（唯一开关）：signed-url（默认，签发不能成立时明确失败）| base64 */
  "storage.upstream_ref_delivery": enumText(
    ADMIN_STORAGE_UPSTREAM_REF_DELIVERIES,
    "signed-url",
  ),
  // 存储配额（specs/storage/storage-user-quota.md）：MB 与同族 upload.max_file_mb 同口径，读取时换算字节
  /** 普通用户存储配额（MB，全局默认，20 GB = 20480 MB）；0 = 不限量。单用户覆盖见 users.quota_bytes。上限保证换算字节后仍在 Number 安全域 */
  "storage.quota.default_mb": int(DEFAULT_STORAGE_QUOTA_MB, 0, MAX_QUOTA_MB),
};

export type SettingKey = keyof typeof SETTING_DEFS;
export type SettingValue<K extends SettingKey> = (typeof SETTING_DEFS)[K]["default"];

/**
 * 设置的规范存储文本：数值用十进制展开（String(1e-7) 会变成科学计数法，
 * 与「只接受规范十进制文本」的解析口径冲突），其余值直接 String()。
 * 播种、读取默认值与管理端保存共用同一序列化口径。
 */
export function settingValueText(value: unknown): string {
  return typeof value === "number" ? formatPlainDecimal(value) : String(value);
}
