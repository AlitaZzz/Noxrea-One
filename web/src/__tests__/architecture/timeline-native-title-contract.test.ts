/**
 * 时间线编辑器原生 title 提示契约（specs/canvas/timeline/canvas-timeline-node.md 10.19）。
 *
 * 默认生成标签（视频轨 N/音频轨 N、未命名时间线回退）不得以原生 title 出现；
 * 需要补充说明的自定义名称与截断文本统一使用 components/ui Tooltip。
 * 行为回归见 `TimelineHeader.test.tsx`、`TimelineTracks.test.tsx`、
 * `TimelineInspector.test.tsx`、`TimelineSourceBin.test.tsx`；本测试锁定源码：
 * 1. 内建 JSX 元素上的 `title` 属性一律禁止（组件 prop 如 `ConfirmModal title` 允许）；
 * 2. 禁止 `setAttribute("title", …)` 设置提示；
 * 3. 扫描器自检保证历史形态必命中，防止扫描面静默失效。
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const SRC = path.join(fileURLToPath(new URL("../../../", import.meta.url)), "src");
const TIMELINE_DIR = path.join(SRC, "features", "canvas", "timeline");

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory()
      ? walk(full)
      : /\.(ts|tsx)$/.test(name) ? [full] : [];
  });
}

interface TitleScan {
  intrinsicTitleAttributes: string[];
  setAttributeTitles: string[];
}

function scanSource(fileName: string, source: string): TitleScan {
  const scriptKind = fileName.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    true,
    scriptKind,
  );
  const at = (node: ts.Node) =>
    `${fileName}:${sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1}`;
  const result: TitleScan = {
    intrinsicTitleAttributes: [],
    setAttributeTitles: [],
  };

  const visit = (node: ts.Node): void => {
    if (ts.isJsxAttribute(node) && node.name.getText(sourceFile) === "title") {
      const attributes = node.parent;
      const element = attributes.parent;
      if (ts.isJsxOpeningElement(element) || ts.isJsxSelfClosingElement(element)) {
        const tag = element.tagName.getText(sourceFile);
        // 小写开头 = 内建 DOM 元素；大写开头是组件 prop（如 ConfirmModal）。
        if (/^[a-z]/.test(tag)) {
          result.intrinsicTitleAttributes.push(`${at(node)} <${tag}>`);
        }
      }
    }

    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "setAttribute"
    ) {
      const name = node.arguments[0];
      if (name !== undefined && ts.isStringLiteralLike(name) && name.text === "title") {
        result.setAttributeTitles.push(`${at(node)} ${node.getText(sourceFile)}`);
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return result;
}

const scans = walk(TIMELINE_DIR).map((file) => ({
  file: path.relative(SRC, file),
  result: scanSource(path.relative(SRC, file), readFileSync(file, "utf8")),
}));

describe("时间线编辑器原生 title 提示契约（规则 10.19）", () => {
  it("扫描器自检：内建元素 title 与 setAttribute 必命中，组件 prop 不误报", () => {
    const sample = [
      "const a = <div title=\"视频轨 1\" />;",
      "const b = <ConfirmModal title=\"移除轨道\" />;",
      "const c = <TrackHeadCell tooltip=\"主画面\" />;",
      "el.setAttribute(\"title\", \"主画面\");",
    ].join("\n");
    const result = scanSource("<self-check>.tsx", sample);

    expect(result.intrinsicTitleAttributes).toHaveLength(1);
    expect(result.intrinsicTitleAttributes[0]).toContain("<div>");
    expect(result.setAttributeTitles).toHaveLength(1);
  });

  it("生产代码不使用原生 DOM title 提示", () => {
    const intrinsic = scans.flatMap((scan) => scan.result.intrinsicTitleAttributes);
    const imperative = scans.flatMap((scan) => scan.result.setAttributeTitles);
    // 扫描面自检：默认标签若重新加回原生 title，在这里失败而不是静默零命中
    expect(intrinsic).toEqual([]);
    expect(imperative).toEqual([]);
  });
});
