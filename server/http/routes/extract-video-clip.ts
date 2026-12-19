/**
 * 视频片段截取路由。
 * 从视频里按 [start, end] 区间截出一段，落盘去重后返回可访问地址。
 *
 * 同步长请求（前端用节点忙浮层反馈），客户端断开经 request.signal 传导到
 * ffmpeg SIGKILL。路由只做校验、派发与落盘。
 */
import { Hono } from "hono";
import { z } from "zod";
import { extractVideoClip } from "@server/services/storage/media-ops";
import { ok, failCode } from "@server/core/response";
import { createMediaEditRoute, persistDerived, validateClipRange } from "./media-edit";
import path from "path";

const extractClipSchema = z
  .object({
    video_key: z.string().min(1),
    start: z.number().finite().min(0),
    end: z.number().finite(),
  })
  .refine((d) => d.end > d.start, { message: "invalid range" });

const router = new Hono();

router.post(
  "/api/files/extract-clip",
  createMediaEditRoute({
    schema: extractClipSchema,
    resolveKey: (d) => d.video_key,
    name: "clip",
    failureCode: "clip.extract_failed",
    async run({ c, data, sourceInput, userId, signal, tmpDir }) {
      const rangeError = validateClipRange(data.start, data.end);
      if (rangeError) return failCode(422, rangeError);

      const clip = await extractVideoClip(
        sourceInput,
        path.join(await tmpDir(), "clip.mp4"),
        { start: data.start, end: data.end },
        userId,
        signal,
      );

      const stored = await persistDerived({
        userId,
        tmpPath: clip.path,
        ext: clip.ext,
        mime: clip.mime,
      });

      return c.json(ok({ ...stored, ext: clip.ext, mime: clip.mime }));
    },
  }),
);

export { router };
