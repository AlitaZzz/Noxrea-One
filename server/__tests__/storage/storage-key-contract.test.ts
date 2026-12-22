/**
 * 存储 key 统一的源码断言（specs/storage/storage-reference-key-unification.md 验收标准）。
 *
 * DB 与画布数据中的托管文件引用一律为存储 key；`/api/files/` URL 只能出现在
 * DTO 派生与路由注册，不得成为入库契约。本测试做静态扫描锁定该不变量：
 * 1. Prisma schema 中托管文件引用列已 key 化（AssetItem.file_key / CanvasProject.cover_key），
 *    对应模型不存在承载托管 URL 的列；
 * 2. server / shared / web 源码中旧托管字段名（sourceUrl / coverUrl）已从非灵感域源码消灭
 *    （灵感域的 `sourceUrl` 是外部原帖地址、`coverUrl` 是封面 API 派生地址，不属托管文件引用，
 *    见 specs/platform/inspiration-hub.md）；
 * 3. crud 层（唯一 DB 写入层）不出现托管 URL 字面量——URL 形态进不了 DB 写路径。
 * web 端 `isManagedMediaValue`（托管 URL / 存储 key 的形态识别，用于下载参数判定
 * 与缩略参数派生）是渲染期读取侧逻辑，不属于写入路径。
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();

function walk(dir: string, skip: (name: string) => boolean): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (skip(name)) continue;
    const full = path.join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) out.push(...walk(full, skip));
    else if (/\.(mts|ts|tsx)$/.test(name)) out.push(full);
  }
  return out;
}

const SKIP = (name: string) => name === "__tests__" || name === "node_modules" || name === ".next";
const serverFiles = walk(path.join(ROOT, "server"), SKIP);
const sharedFiles = walk(path.join(ROOT, "shared"), SKIP);
const webFiles = walk(path.join(ROOT, path.join("web", "src")), SKIP);
const sourceFiles = [...serverFiles, ...sharedFiles, ...webFiles];

function modelBlock(schema: string, name: string): string {
  const match = new RegExp(`model ${name} \\{[\\s\\S]*?\\n\\}`).exec(schema);
  if (!match) throw new Error(`model ${name} not found`);
  return match[0];
}

// 灵感域的 sourceUrl / coverUrl 不属于托管文件引用，豁免旧托管字段名扫描；Prisma 生成代码不算业务源码
function isInspirationUrlFile(file: string): boolean {
  const normalized = file.split(path.sep).join("/");
  return (
    normalized.includes("/server/core/database/generated/") ||
    normalized.endsWith("/shared/inspirations.ts") ||
    normalized.includes("/server/services/inspiration/") ||
    normalized.endsWith("/server/services/admin/inspirations.ts") ||
    normalized.includes("/web/src/features/inspiration/") ||
    normalized.includes("/web/src/features/admin/inspirations/")
  );
}

describe("存储 key 源码断言（URL 不入库）", () => {
  it("Prisma schema 中托管文件引用列已 key 化改名（resultUrls 已存 key 按 Spec 不动；baseUrl 为外部配置非托管引用）", () => {
    const schema = readFileSync(path.join(ROOT, "prisma", "schema.prisma"), "utf8");
    const assetItem = modelBlock(schema, "AssetItem");
    expect(assetItem).toContain("file_key");
    expect(assetItem).not.toMatch(/\bsource_url\b/i);
    const canvasProject = modelBlock(schema, "CanvasProject");
    expect(canvasProject).toContain("cover_key");
    expect(canvasProject).not.toMatch(/\bcover_url\b/i);
  });

  it("旧托管 URL 契约字段名（sourceUrl / coverUrl）在非灵感域源码中已消灭", () => {
    const offenders = sourceFiles.filter((file) => {
      if (isInspirationUrlFile(file)) return false;
      const content = readFileSync(file, "utf8");
      return /\bsourceUrl\b|\bcoverUrl\b/.test(content);
    });
    expect(offenders).toEqual([]);
  });

  it("crud 层（DB 写入层）不出现托管 URL 字面量", () => {
    const crudDir = path.join(ROOT, "server", "crud");
    const offenders = walk(crudDir, SKIP).filter((file) => {
      const content = readFileSync(file, "utf8");
      return content.includes("/api/files/") || content.includes("MANAGED_FILE_PATH");
    });
    expect(offenders).toEqual([]);
  });
});
