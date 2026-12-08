/**
 * 时间线字体资产构建脚本。
 *
 * 从 Fontsource / 官方包把字体目录声明的 CSS 与 WOFF2 复制到
 * `public/fonts/timeline/<token>/`，并生成 `FONT_LICENSES.md`。构建期校验：
 *
 * 1. 目录条目数量、token 唯一性、中文/非中文数量与排除 token；
 * 2. 每个 CSS 文件只引用同源相对 WOFF2，字体族名与目录一致；
 * 3. 声明的每个字重/样式都有对应 face；
 * 4. 许可证文件存在且来源、版本与目录一致。
 *
 * 生成目录由本脚本独占，`predev` / `prebuild` 会自动运行；不要手工修改。
 */
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  EXCLUDED_TIMELINE_TEXT_FONT_FAMILIES,
  TIMELINE_TEXT_FONT_FAMILIES,
  type TimelineTextFontEntry,
  type TimelineTextFontStyle,
  validateTimelineTextFontCatalog,
} from "../src/features/canvas/timeline/text/font-catalog.ts";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = resolve(webRoot, "..");
const outputRoot = join(webRoot, "public", "fonts", "timeline");
const licenseDocPath = join(webRoot, "FONT_LICENSES.md");

const EXCLUDED_REASONS: Record<
  (typeof EXCLUDED_TIMELINE_TEXT_FONT_FAMILIES)[number],
  string
> = {
  "alibaba-puhuiti":
    "阿里巴巴普惠体官方声明禁止上传/转载、修改/转换、出售/出租/转让",
  "harmonyos-sans":
    "HarmonyOS Sans 自定义许可仅允许未修改副本随软件再分发，禁止修改与子集化/WOFF2 转换",
  misans: "MiSans 官方许可禁止改编/二次开发及再分发字体文件",
  opposans: "OPPOSans 免费商用但禁止改编/二次开发及提供其他下载渠道",
  "dingtalk-jinbuti": "钉钉进步体仅限指定官方渠道，限制第三方转载",
};

interface PlannedFile {
  readonly target: string;
  readonly source: string;
  readonly size: number;
}

interface PlannedText {
  readonly target: string;
  readonly text: string;
}

interface ParsedFace {
  readonly style: TimelineTextFontStyle;
  readonly weightMin: number;
  readonly weightMax: number;
}

interface FontPlan {
  readonly entry: TimelineTextFontEntry;
  readonly css: string;
  readonly files: readonly PlannedFile[];
  readonly licenses: readonly PlannedText[];
}

function packageDirOf(packageName: string): string {
  const candidates = [
    join(repoRoot, "node_modules", ...packageName.split("/")),
    join(webRoot, "node_modules", ...packageName.split("/")),
  ];
  for (const candidate of candidates) {
    if (existsSync(join(candidate, "package.json"))) return candidate;
  }
  throw new Error(`找不到字体来源包 ${packageName}，请先安装依赖`);
}

function weightRangeOf(raw: string, context: string): [number, number] {
  const parts = raw.trim().split(/\s+/).map(Number);
  if (
    parts.length === 0 ||
    parts.length > 2 ||
    parts.some((weight) => !Number.isInteger(weight) || weight < 100 || weight > 1000)
  ) {
    throw new Error(`${context}: 非法 font-weight "${raw}"`);
  }
  if (parts.length === 1) return [parts[0], parts[0]];
  if (parts[0] > parts[1]) throw new Error(`${context}: font-weight 范围倒置 "${raw}"`);
  return [parts[0], parts[1]];
}

function entryWeightValues(entry: TimelineTextFontEntry): number[] {
  const parts = entry.weights.trim().split(/\s+/).map(Number);
  if (entry.variable) {
    if (parts.length !== 2) {
      throw new Error(`${entry.id}: 可变字体应声明字重范围，实际 "${entry.weights}"`);
    }
    const values: number[] = [];
    for (let weight = parts[0]; weight <= parts[1]; weight += 100) values.push(weight);
    return values;
  }
  return parts;
}

function parseCssFace(
  entry: TimelineTextFontEntry,
  packageDir: string,
  cssFile: string,
  block: string,
): { css: string; faces: ParsedFace[]; files: PlannedFile[] } {
  const context = `${entry.id}/${cssFile}`;
  const family = block.match(/font-family:\s*['"]([^'"]+)['"]/)?.[1];
  if (!family) throw new Error(`${context}: @font-face 缺少 font-family`);
  if (family !== entry.family) {
    throw new Error(`${context}: font-family "${family}" 与目录 "${entry.family}" 不一致`);
  }

  const styleRaw = block.match(/font-style:\s*([^;]+);/)?.[1]?.trim() ?? "normal";
  if (styleRaw !== "normal" && styleRaw !== "italic") {
    throw new Error(`${context}: 不支持的 font-style "${styleRaw}"`);
  }
  const style: TimelineTextFontStyle = styleRaw;

  const weightRaw = block.match(/font-weight:\s*([^;]+);/)?.[1] ?? "400";
  const [weightMin, weightMax] = weightRangeOf(weightRaw, context);

  const src = block.match(/src:\s*([^;]+);/)?.[1];
  if (!src) throw new Error(`${context}: @font-face 缺少 src`);
  if (/\blocal\s*\(/i.test(src)) throw new Error(`${context}: 不允许 local() 字体来源`);

  const urls = [...src.matchAll(/url\(\s*(['"]?)([^)'"]+)\1\s*\)/g)].map((match) => match[2]);
  if (urls.length === 0) throw new Error(`${context}: src 中没有字体 URL`);
  for (const url of urls) {
    if (/^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(url) || url.startsWith("data:")) {
      throw new Error(`${context}: 字体 URL 必须同源相对路径，实际 "${url}"`);
    }
  }
  const woff2Urls = urls.filter((url) => /\.woff2(?:[?#].*)?$/i.test(url));
  if (woff2Urls.length !== 1) {
    throw new Error(`${context}: 每个 @font-face 必须且只能引用一个 WOFF2，实际 ${woff2Urls.length}`);
  }

  const sourcePath = resolve(packageDir, woff2Urls[0]);
  const relativePath = relative(packageDir, sourcePath);
  if (relativePath.startsWith("..") || isAbsolute(relativePath)) {
    throw new Error(`${context}: 字体文件越出来源包目录 "${woff2Urls[0]}"`);
  }
  if (!existsSync(sourcePath) || !statSync(sourcePath).isFile()) {
    throw new Error(`${context}: 字体文件不存在 "${relativePath}"`);
  }

  const targetName = basename(sourcePath);
  const target = `files/${targetName}`;
  const normalizedBlock = block.replace(
    /src:\s*[^;]+;/,
    `src: url("./${target}") format("woff2");`,
  );
  const faces: ParsedFace[] = [{ style, weightMin, weightMax }];
  let css = normalizedBlock;

  if (entry.normalStyleAlias) {
    if (!/font-style:\s*[^;]+;/.test(normalizedBlock)) {
      throw new Error(`${context}: normalStyleAlias 字体缺少 font-style，无法生成 normal face`);
    }
    css += `\n${normalizedBlock.replace(/font-style:\s*[^;]+;/, "font-style: normal;")}`;
    faces.push({ style: "normal", weightMin, weightMax });
  }

  return {
    css,
    faces,
    files: [{ target, source: sourcePath, size: statSync(sourcePath).size }],
  };
}

function processCssFile(
  entry: TimelineTextFontEntry,
  packageDir: string,
  cssFile: string,
): { css: string; faces: ParsedFace[]; files: PlannedFile[] } {
  const cssPath = join(packageDir, cssFile);
  if (!existsSync(cssPath)) throw new Error(`${entry.id}: 缺少 CSS 文件 "${cssFile}"`);
  const sourceCss = readFileSync(cssPath, "utf8");
  const faces: ParsedFace[] = [];
  const files: PlannedFile[] = [];
  let cursor = 0;
  let output = "";

  for (const match of sourceCss.matchAll(/@font-face\s*\{[^}]*\}/g)) {
    const index = match.index ?? 0;
    output += sourceCss.slice(cursor, index);
    const parsed = parseCssFace(entry, packageDir, cssFile, match[0]);
    output += parsed.css;
    faces.push(...parsed.faces);
    files.push(...parsed.files);
    cursor = index + match[0].length;
  }
  output += sourceCss.slice(cursor);

  if (faces.length === 0) throw new Error(`${entry.id}/${cssFile}: 没有 @font-face`);
  return { css: output, faces, files };
}

function validateFaces(entry: TimelineTextFontEntry, faces: readonly ParsedFace[]): void {
  for (const face of faces) {
    if (!entry.styles.includes(face.style)) {
      throw new Error(`${entry.id}: CSS 存在未声明的 ${face.style} face`);
    }
  }
  const expectedWeights = entryWeightValues(entry);
  for (const style of entry.styles) {
    const styleFaces = faces.filter((face) => face.style === style);
    if (styleFaces.length === 0) {
      throw new Error(`${entry.id}: 目录声明了 ${style}，但没有任何对应 face`);
    }
    for (const weight of expectedWeights) {
      if (!styleFaces.some((face) => weight >= face.weightMin && weight <= face.weightMax)) {
        throw new Error(`${entry.id}: ${style} 缺少字重 ${weight}`);
      }
    }
  }
}

function licenseTextOf(entry: TimelineTextFontEntry, packageDir: string): PlannedText[] {
  const licensePath = join(packageDir, entry.source.licenseFile);
  if (!existsSync(licensePath)) {
    throw new Error(`${entry.id}: 缺少许可证文件 "${entry.source.licenseFile}"`);
  }
  const license = readFileSync(licensePath, "utf8");
  const texts: PlannedText[] = [
    {
      target: "LICENSE.txt",
      // LXGW 包的 OFL.txt 不含官方版权头，构建产物补上官方版权与附加许可。
      text: entry.id === "lxgw-wenkai" ? `${entry.source.copyright}\n\n${license}` : license,
    },
  ];
  if (entry.source.packageLicenseFile) {
    const packageLicensePath = join(packageDir, entry.source.packageLicenseFile);
    if (!existsSync(packageLicensePath)) {
      throw new Error(`${entry.id}: 缺少包许可证文件 "${entry.source.packageLicenseFile}"`);
    }
    texts.push({ target: "PACKAGE-LICENSE.txt", text: readFileSync(packageLicensePath, "utf8") });
  }
  return texts;
}

function planFont(entry: TimelineTextFontEntry): FontPlan {
  const packageDir = packageDirOf(entry.source.package);
  const packageJson = JSON.parse(
    readFileSync(join(packageDir, "package.json"), "utf8"),
  ) as { version?: string };
  if (packageJson.version !== entry.source.version) {
    throw new Error(
      `${entry.id}: 目录记录版本 ${entry.source.version}，实际安装 ${packageJson.version ?? "未知"}`,
    );
  }

  let css = `/* Generated by web/scripts/sync-timeline-fonts.mts from ${entry.source.package}@${entry.source.version}. Do not edit. */\n`;
  const faces: ParsedFace[] = [];
  const filesByTarget = new Map<string, PlannedFile>();

  for (const cssFile of entry.cssFiles) {
    const processed = processCssFile(entry, packageDir, cssFile);
    css += `\n/* ${cssFile} */\n${processed.css}\n`;
    faces.push(...processed.faces);
    for (const file of processed.files) {
      const existing = filesByTarget.get(file.target);
      if (existing && existing.source !== file.source) {
        throw new Error(`${entry.id}: 文件名冲突 "${file.target}"`);
      }
      filesByTarget.set(file.target, file);
    }
  }

  validateFaces(entry, faces);
  return {
    entry,
    css,
    files: [...filesByTarget.values()],
    licenses: licenseTextOf(entry, packageDir),
  };
}

function writeIfChanged(path: string, content: string): boolean {
  if (existsSync(path) && readFileSync(path, "utf8") === content) return false;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  return true;
}

function copyIfNeeded(file: PlannedFile, targetPath: string): boolean {
  if (existsSync(targetPath)) {
    const targetStat = statSync(targetPath);
    const sourceStat = statSync(file.source);
    if (targetStat.size === sourceStat.size && targetStat.mtimeMs >= sourceStat.mtimeMs) {
      return false;
    }
  }
  mkdirSync(dirname(targetPath), { recursive: true });
  copyFileSync(file.source, targetPath);
  return true;
}

function markdownCell(value: string): string {
  return value.replace(/\|/g, "\\|").replace(/\r?\n/g, "<br>");
}

function renderLicenseDoc(): string {
  const lines: string[] = [
    "# 时间线字体许可证",
    "",
    "本文件由 `web/scripts/sync-timeline-fonts.mts` 根据 `font-catalog.ts` 生成，请勿手工修改。",
    "",
    "字体资产在 `predev` / `prebuild` 从依赖包同步到 `web/public/fonts/timeline/<token>/`；",
    "运行时只从同源静态目录加载，不访问 Google Fonts 或 CDN。字体文件原样复制，",
    "CSS 只保留 WOFF2 引用，不做格式转换或重命名。",
    "",
    "2026-12-08 已逐项核验下列字体均为 SIL OFL-1.1 且允许自托管与再分发。",
    "",
    "## 目录字体（40）",
    "",
    "| token | 字体族 | 类别 | 来源 | 许可证 | 版权 |",
    "| --- | --- | --- | --- | --- | --- |",
  ];

  for (const entry of TIMELINE_TEXT_FONT_FAMILIES) {
    lines.push(
      `| \`${entry.id}\` | ${markdownCell(entry.family)} | \`${entry.category}\` | \`${entry.source.package}@${entry.source.version}\` | [OFL-1.1](${entry.source.licenseUrl}) | ${markdownCell(entry.source.copyright)} |`,
    );
  }

  lines.push(
    "",
    "## 排除字体",
    "",
    "以下 token 的许可证不允许自托管与子集化，不得进入字体目录：",
    "",
    "| token | 排除原因 |",
    "| --- | --- |",
  );
  for (const token of EXCLUDED_TIMELINE_TEXT_FONT_FAMILIES) {
    lines.push(`| \`${token}\` | ${markdownCell(EXCLUDED_REASONS[token])} |`);
  }

  lines.push(
    "",
    "## Reserved Font Name 处理",
    "",
    "- `smiley-sans`：使用官方发布的 WOFF2（与 Fontsource 包内文件一致），原样使用，不修改、不改名。",
    "- `lxgw-wenkai`：使用官方 OFL 附加许可明确允许的 Web 子集化文件；仅用于网页字体交付，不作为可安装桌面字体提供。",
    "- 其余字体：使用 Fontsource 已发布文件，不自行改名、不再子集化。",
    "",
    "## 资产与许可证文件",
    "",
    "- 每个 token 的目录包含 `index.css`、`files/*.woff2` 与来源许可证 `LICENSE.txt`。",
    "- 来源包另有独立许可证时（目前为 `lxgw-wenkai-webfont`），同时保留 `PACKAGE-LICENSE.txt`。",
    "- 字体资产目录由构建脚本生成，已在 `.gitignore` 中忽略；`FONT_LICENSES.md` 纳入版本控制。",
    "",
  );
  return lines.join("\n");
}

function main(): void {
  const catalogErrors = validateTimelineTextFontCatalog();
  if (catalogErrors.length > 0) {
    throw new Error(`字体目录校验失败:\n${catalogErrors.join("\n")}`);
  }

  const plans = TIMELINE_TEXT_FONT_FAMILIES.map(planFont);
  const plannedIds = new Set(plans.map((plan) => plan.entry.id));

  mkdirSync(outputRoot, { recursive: true });
  for (const dirent of readdirSync(outputRoot, { withFileTypes: true })) {
    if (dirent.isDirectory() && !plannedIds.has(dirent.name)) {
      rmSync(join(outputRoot, dirent.name), { recursive: true, force: true });
    }
  }

  let copied = 0;
  let skipped = 0;
  let bytes = 0;
  for (const plan of plans) {
    const fontRoot = join(outputRoot, plan.entry.id);
    if (writeIfChanged(join(fontRoot, "index.css"), plan.css)) copied += 1;
    else skipped += 1;
    for (const file of plan.files) {
      if (copyIfNeeded(file, join(fontRoot, file.target))) {
        copied += 1;
        bytes += file.size;
      } else {
        skipped += 1;
      }
    }
    for (const license of plan.licenses) {
      if (writeIfChanged(join(fontRoot, license.target), license.text)) copied += 1;
      else skipped += 1;
    }
  }

  const licenseDocChanged = writeIfChanged(licenseDocPath, renderLicenseDoc());
  if (licenseDocChanged) copied += 1;
  else skipped += 1;

  console.log(
    `[sync-timeline-fonts] ${plans.length} fonts, ${copied} files written (${(bytes / 1024 / 1024).toFixed(1)} MiB), ${skipped} unchanged`,
  );
}

try {
  main();
} catch (error) {
  console.error(
    `[sync-timeline-fonts] ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
}
