/**
 * 一次性清理已退场的旧媒体产生根 `_sprite/`、`_proxy/`
 * （specs/media/media-rendition-pipeline.md「部署与迁移」）。
 *
 * 前置条件：所有服务端实例与前端已升级到 `_renditions` 登记产物管线；旧根在升级后
 * 不再被读取或构造。本脚本只删除这两个旧根，不触碰 `_renditions`、`_cache`、`_posters`、
 * 临时区与源文件；幂等，可重复执行。
 * 属于可再生成的产物清理，但仍为破坏性操作，执行前需用户明确确认。
 *
 * 用法：npm run storage:purge-legacy-renditions
 * 任一枚举失败或存在删除失败键时退出码 1（可重试）。
 */
import { LEGACY_DERIVED_ROOT_PREFIXES } from "@server/services/storage/derived-keys";
import { getStorageBackend } from "@server/services/storage/service";
import { bootstrapCliStorage } from "./cli-bootstrap.mts";

async function main(): Promise<void> {
  await bootstrapCliStorage();
  const backend = getStorageBackend();

  let scanned = 0;
  let deleted = 0;
  const failed: Array<{ key: string; error: string }> = [];

  for (const prefix of LEGACY_DERIVED_ROOT_PREFIXES) {
    const entries = await backend.list(prefix);
    scanned += entries.length;
    for (const entry of entries) {
      try {
        await backend.delete(entry.key);
        deleted += 1;
      } catch (err: unknown) {
        failed.push({ key: entry.key, error: err instanceof Error ? err.message : String(err) });
      }
    }
  }

  console.log(
    [
      `旧根=${LEGACY_DERIVED_ROOT_PREFIXES.join(",")}`,
      `扫描=${scanned}`,
      `删除=${deleted}`,
      `失败=${failed.length}`,
    ].join(" | "),
  );
  for (const failure of failed) {
    console.error(`DELETE_FAILED ${failure.key}: ${failure.error}`);
  }

  if (failed.length > 0) process.exit(1);
}

main().catch((err) => {
  console.error("旧媒体产物清理失败：", err instanceof Error ? err.message : err);
  process.exit(1);
});
