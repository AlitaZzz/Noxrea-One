/**
 * 灵感封面宽高回填（specs/platform/inspiration-hub.md 规则 5）。
 * 2026-12-25 瀑布流修订（specs/web/inspiration-hall-layout.md D16）新增 cover_width / cover_height 后，
 * 为 cover_status = ready、cover_key 非空但宽高缺失的历史条目读取存储中的封面 WebP 元数据并回填。
 * 幂等：仅处理宽高缺失的条目；对象缺失或不可解码的条目跳过并计数（交由孤立封面清理 / 下次同步处理）。
 * 用法：npm run inspirations:backfill-cover-dims
 */
import sharp from "sharp";

import { prisma } from "@server/core/database/client";
import { getStorageBackend } from "@server/services/storage/service";
import { bootstrapCliStorage } from "../storage/cli-bootstrap.mts";

interface BackfillOutcome {
  keys: number;
  updated: number;
  failed: number;
}

async function readCoverDimensions(coverKey: string): Promise<{ width: number; height: number }> {
  const stream = await getStorageBackend().get(coverKey);
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : (chunk as Buffer));
  }
  const meta = await sharp(Buffer.concat(chunks)).metadata();
  const width = Number(meta.width ?? 0);
  const height = Number(meta.height ?? 0);
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new Error("封面元数据缺少有效宽高");
  }
  return { width, height };
}

async function backfillInspirationCoverDimensions(): Promise<BackfillOutcome> {
  const rows = await prisma.inspirationEntry.findMany({
    where: {
      coverStatus: "ready",
      coverKey: { not: null },
      OR: [{ coverWidth: null }, { coverHeight: null }],
    },
    select: { id: true, coverKey: true },
  });
  const idsByKey = new Map<string, string[]>();
  for (const row of rows) {
    if (!row.coverKey) continue;
    const ids = idsByKey.get(row.coverKey);
    if (ids) ids.push(row.id);
    else idsByKey.set(row.coverKey, [row.id]);
  }

  let updated = 0;
  let failed = 0;
  for (const [coverKey, ids] of idsByKey) {
    try {
      const { width, height } = await readCoverDimensions(coverKey);
      const result = await prisma.inspirationEntry.updateMany({
        where: { id: { in: ids }, coverStatus: "ready", coverKey },
        data: { coverWidth: width, coverHeight: height },
      });
      updated += result.count;
    } catch (err) {
      failed += 1;
      console.error(
        `跳过 ${coverKey}：${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  return { keys: idsByKey.size, updated, failed };
}

async function main(): Promise<void> {
  await bootstrapCliStorage();
  const outcome = await backfillInspirationCoverDimensions();
  console.log(
    `封面宽高回填完成：处理封面 ${outcome.keys} 个，回填条目 ${outcome.updated} 条，失败 ${outcome.failed} 个`,
  );
  if (outcome.failed > 0) {
    console.error("存在未能回填的封面，请人工核对后重跑");
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error("封面宽高回填失败：", err instanceof Error ? err.message : err);
  process.exit(1);
});
