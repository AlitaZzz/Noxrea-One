/**
 * Spec 链接检查：校验 specs/ 下 Markdown 相对链接，以及全仓文本中的 specs 目录 .md 路径引用。
 * 用法：npm run check:spec-links；存在失效目标时退出码 1。
 */
import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import path from "node:path";

const repoRoot = path.resolve(import.meta.dirname, "../..");

const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
  cwd: repoRoot,
  maxBuffer: 64 * 1024 * 1024,
})
  .toString("utf8")
  .split("\0")
  .filter((file) => file.length > 0 && !file.startsWith(".claude/") && !file.startsWith(".git/"));
const fileSet = new Set(files);

const linkPattern = /\[[^\]]*\]\(([^)]+)\)/g;
const mentionPattern = /specs\/[A-Za-z0-9._/-]+\.md/g;
const missingKeys = new Set<string>();
const missing: string[] = [];
let linksChecked = 0;
let mentionsChecked = 0;

function report(file: string, line: number, kind: string, target: string): void {
  const key = `${file}:${line}:${target}`;
  if (missingKeys.has(key)) return;
  missingKeys.add(key);
  missing.push(`${file}:${line} [${kind}] -> ${target}`);
}

function targetExists(target: string): boolean {
  if (target.startsWith("..") || path.isAbsolute(target)) return false;
  if (fileSet.has(target)) return true;
  try {
    return statSync(path.join(repoRoot, target)).isDirectory();
  } catch {
    return false;
  }
}

function checkLink(file: string, line: number, rawDestination: string): void {
  let destination = rawDestination.trim();
  if (destination.startsWith("<") && destination.endsWith(">")) {
    destination = destination.slice(1, -1);
  }
  destination = destination.replace(/\s+"[^"]*"$/, "");
  if (
    !destination ||
    destination.startsWith("#") ||
    /^[a-z][a-z0-9+.-]*:/i.test(destination) ||
    destination.startsWith("//")
  ) {
    return;
  }

  const pathEnd = destination.search(/[#?]/);
  const pathWithLine = pathEnd === -1 ? destination : destination.slice(0, pathEnd);
  if (!pathWithLine) return;

  let decoded: string;
  try {
    decoded = decodeURIComponent(pathWithLine);
  } catch {
    return;
  }
  decoded = decoded.replace(/:\d+(?:-\d+)?$/, "");
  if (decoded.endsWith("/")) return;

  const target = decoded.startsWith("/")
    ? path.posix.normalize(decoded.slice(1))
    : path.posix.normalize(path.posix.join(path.posix.dirname(file), decoded));
  linksChecked++;
  if (!targetExists(target)) report(file, line, "link", target);
}

for (const file of files) {
  let buffer: Buffer;
  try {
    buffer = readFileSync(path.join(repoRoot, file));
  } catch {
    continue;
  }
  if (buffer.length > 4 * 1024 * 1024 || buffer.includes(0)) continue;
  const text = buffer.toString("utf8");

  if (file.startsWith("specs/") && file.endsWith(".md")) {
    linkPattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = linkPattern.exec(text)) !== null) {
      const line = text.slice(0, match.index).split(/\r?\n/).length;
      checkLink(file, line, match[1]);
    }
  }

  const lines = text.split(/\r?\n/);
  for (const [index, line] of lines.entries()) {
    const withoutUrls = line.replace(/https?:\/\/\S+/g, "");
    mentionPattern.lastIndex = 0;
    let mention: RegExpExecArray | null;
    while ((mention = mentionPattern.exec(withoutUrls)) !== null) {
      const target = mention[0];
      mentionsChecked++;
      if (!targetExists(target)) report(file, index + 1, "mention", target);
    }
  }
}

if (missing.length > 0) {
  console.error(`Spec 链接检查失败：${missing.length} 处目标不存在`);
  for (const item of missing) console.error(item);
  process.exitCode = 1;
} else {
  console.log(`Spec 链接检查通过：Markdown 链接 ${linksChecked} 条，路径引用 ${mentionsChecked} 处`);
}
