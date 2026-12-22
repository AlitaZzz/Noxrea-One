/**
 * 前后端契约一致性测试（T8a/T8b）。
 *
 * 前后端分离部署，跨包契约由 shared/（@leosa/shared）单一数据源 + 本测试守护：
 * 1. 任务状态：shared/index.ts 的 taskStatusSchema 单源，web 不得本地声明字面量
 *    联合，也不得经中间模块转出，直接从 @leosa/shared 导入
 * 2. 错误码：server/core/errors/codes.ts 的 ERROR_CODES ↔ web i18n error 命名空间
 *    （codes.ts 头部约定：每个登记码必须有 zh-CN / en-US 双语文案，否则前端退回
 *    通用兜底并在开发环境告警）
 * 3. 能力名与协议：@leosa/shared/channels 的能力全集 / 协议目录 ↔ web types/models.ts 转发
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { ERROR_CODES } from "@server/core/errors/codes";
import {
  MODEL_CAPABILITIES as CHANNEL_CAPABILITIES,
  PROTOCOL_CATALOG,
  MODEL_CAPABILITY_META,
  liveVideoModeKeys,
} from "@leosa/shared/channels";
import { TASK_STATUSES } from "@leosa/shared";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../../..");
const webSrc = (...p: string[]) => readFileSync(path.join(repoRoot, "web/src", ...p), "utf-8");

describe("前后端契约一致性", () => {
  it("TASK_STATUSES 与 web TaskStatus 完全一致", () => {
    // 单一来源已在 shared 落地并经类型检查守护；此处守护「web 不再自行声明
    // 字面量联合」，防止有人绕开单源重新引入本地副本
    const src = webSrc("lib/types/canvas.ts");
    expect(
      /export type TaskStatus\s*=[^;]+;/.test(src),
      "web types/canvas.ts 不得本地声明 TaskStatus，应直接导入 @leosa/shared"
    ).toBe(false);
    expect(
      /import type \{ TaskStatus \} from "@leosa\/shared";/.test(src),
      "web types/canvas.ts 应从 @leosa/shared 直接导入 TaskStatus"
    ).toBe(true);

    // 运行时全集来自 zod schema 派生，钉住语义
    expect([...TASK_STATUSES]).toEqual([
      "pending",
      "processing",
      "completed",
      "failed",
      "cancelled",
    ]);
  });

  it("每个错误码在 zh-CN / en-US 的 error 命名空间都有文案", () => {
    for (const locale of ["zh-CN", "en-US"] as const) {
      const tree = JSON.parse(
        readFileSync(path.join(repoRoot, `web/src/lib/i18n/${locale}.json`), "utf-8")
      ) as Record<string, unknown>;
      const errorNs = tree["error"] as Record<string, unknown> | undefined;
      expect(errorNs, `${locale} 缺少 error 命名空间`).toBeTruthy();

      const missing = ERROR_CODES.filter((code) => {
        let node: unknown = errorNs;
        for (const part of code.split(".")) {
          if (typeof node !== "object" || node === null || !(part in node)) return true;
          node = (node as Record<string, unknown>)[part];
        }
        return typeof node !== "string" || node.length === 0;
      });
      expect(missing, `${locale} 缺少文案的错误码`).toEqual([]);
    }
  });

  it("web 模型类型仅转发 shared 能力与目录契约，不本地重复声明", () => {
    const src = webSrc("lib/types/models.ts");
    // web 不得本地声明能力联合，能力全集由 shared 单一来源提供
    expect(
      /export type ModelCapability\s*=/.test(src),
      "web types/models.ts 不得本地声明 ModelCapability，应从 @leosa/shared 转发"
    ).toBe(false);
    expect(
      /export type \{[^}]*\bModelCapability\b[^}]*\} from "@leosa\/shared\/channels";/s.test(src),
      "web types/models.ts 应从 @leosa/shared/channels 转发能力类型"
    ).toBe(true);
    expect([...CHANNEL_CAPABILITIES].sort()).toEqual(["image", "text", "video"]);
    expect(Object.keys(MODEL_CAPABILITY_META).sort()).toEqual(["image", "text", "video"]);
  });

  it("live 协议每个能力恰有一个；前台视频模式仅暴露 live 子集", () => {
    for (const capability of CHANNEL_CAPABILITIES) {
      const live = PROTOCOL_CATALOG.filter(
        (protocol) => protocol.capability === capability && protocol.status === "live",
      );
      expect(live.map((protocol) => protocol.id)).toHaveLength(1);
    }
    expect(
      PROTOCOL_CATALOG.filter((protocol) => protocol.status === "live")
        .map((protocol) => protocol.id)
        .sort(),
    ).toEqual(["openai-chat", "openai-image", "openai-video"]);
    expect(
      liveVideoModeKeys({
        supported: ["video_extend", "text_to_video", "image_to_video", "video_edit"],
        default: "text_to_video",
        limits: {},
      }),
    ).toEqual(["text_to_video", "image_to_video"]);
  });
});
