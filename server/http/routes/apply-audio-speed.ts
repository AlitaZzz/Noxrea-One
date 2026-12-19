/**
 * 音频变速路由。
 * 对整条音频应用变速（ffmpeg atempo 链式滤镜，保留音调），重编码为 m4a，
 * 落盘去重后返回可访问地址。产物走流式哈希与文件拷贝落盘；
 * 客户端断开经 request.signal 传导到 ffmpeg SIGKILL。
 */
import { Hono } from "hono";
import { z } from "zod";
import { changeAudioSpeed } from "@server/services/storage/media-ops";
import { ok } from "@server/core/response";
import { createMediaEditRoute, persistDerived } from "./media-edit";
import { AUDIO_SPEED_MIN, AUDIO_SPEED_MAX } from "@leosa/shared/media-edit";
import { mimeByExt } from "@server/services/storage/mime";
import path from "path";

/** 产物固定重编码为 m4a（atempo 保留音调） */
const OUT_EXT = ".m4a";

const applyAudioSpeedSchema = z.object({
  audio_key: z.string().min(1),
  /** 变速倍率（保留音调）：范围见 shared/media-edit.ts，超出部分由服务端拒绝 */
  speed: z.number().finite().min(AUDIO_SPEED_MIN).max(AUDIO_SPEED_MAX),
});

const router = new Hono();

router.post(
  "/api/files/apply-audio-speed",
  createMediaEditRoute({
    schema: applyAudioSpeedSchema,
    resolveKey: (d) => d.audio_key,
    name: "audio_speed",
    failureCode: "speed.failed",
    async run({ c, data, sourceInput, userId, signal, tmpDir }) {
      const result = await changeAudioSpeed(
        sourceInput,
        path.join(await tmpDir(), `speed${OUT_EXT}`),
        data.speed,
        userId,
        signal,
      );

      const mime = mimeByExt(OUT_EXT);
      const stored = await persistDerived({
        userId,
        tmpPath: result.path,
        ext: OUT_EXT,
        mime,
      });

      return c.json(ok({ ...stored, ext: OUT_EXT, mime }));
    },
  }),
);

export { router as applyAudioSpeedRouter };
