/**
 * 时间线导出视频编码配置的源码断言（specs/canvas/timeline/canvas-timeline-node.md 10.17.4）。
 *
 * 「探测通过、导出渲染失败」的根因是探测参数与 `CanvasSource` 编码配置分叉
 * （探测默认硬件加速、编码强制 `prefer-hardware`）。行为回归见
 * `export-encoding.test.ts`；本测试锁定调用点不得绕过共享配置：
 * 1. `CanvasSource` 只能由 `export/encoding.ts` 的 `createTimelineVideoSource` 构造；
 * 2. `canEncodeVideo("avc", …)` 的能力参数只能来自 `timelineVideoCapabilityOptions`；
 * 3. `hardwareAcceleration` 赋值只能出现在 `export/encoding.ts` 且只能引用
 *    `TIMELINE_VIDEO_HARDWARE_ACCELERATION`；
 * 4. 生产代码不得出现 `prefer-hardware` 字面量（注释天然不计入）。
 * 调用点计数基线防止扫描面静默失效（helper 更名后计数归零会直接失败）。
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const SRC = path.join(fileURLToPath(new URL("../../../", import.meta.url)), "src");
const TIMELINE_DIR = path.join(SRC, "features", "canvas", "timeline");
const ENCODING_FILE = path.join("features", "canvas", "timeline", "export", "encoding.ts");
/**
 * 生产代码 `canEncodeVideo("avc", …)` 调用点基线：全部探测（编辑器矩阵、确认探测、
 * 导出预检）共用 `export/render.ts` 的 `canEncodeTimelineVideo` 一处（新增时同步更新）。
 */
const CAPABILITY_CALLS = 1;
/** `new CanvasSource(...)` 调用点基线：只允许编码工厂一处 */
const CANVAS_SOURCE_CREATIONS = 1;

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory()
      ? walk(full)
      : /\.(ts|tsx)$/.test(name) ? [full] : [];
  });
}

function calleeName(expression: ts.Expression): string | undefined {
  if (ts.isIdentifier(expression)) return expression.text;
  if (ts.isPropertyAccessExpression(expression)) return expression.name.text;
  return undefined;
}

function propertyNameOf(name: ts.PropertyName | undefined): string | undefined {
  if (!name) return undefined;
  return ts.isIdentifier(name) || ts.isStringLiteralLike(name) ? name.text : undefined;
}

interface ScanResult {
  canvasSourceCreations: string[];
  /** `canEncodeVideo("avc", …)` 第二个实参不是 `timelineVideoCapabilityOptions(...)` */
  capabilityParamOffenses: string[];
  capabilityCalls: number;
  /** `hardwareAcceleration` 赋值的文件与位置 */
  accelerationAssignments: string[];
  /** `hardwareAcceleration` 未引用共享常量 */
  accelerationOffenses: string[];
  /** `prefer-hardware` 字面量 */
  accelerationLiterals: string[];
}

function scanSource(fileName: string, source: string): ScanResult {
  const sourceFile = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true);
  const at = (node: ts.Node) =>
    `${fileName}:${sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1}`;
  const result: ScanResult = {
    canvasSourceCreations: [],
    capabilityParamOffenses: [],
    capabilityCalls: 0,
    accelerationAssignments: [],
    accelerationOffenses: [],
    accelerationLiterals: [],
  };

  const visit = (node: ts.Node): void => {
    if (ts.isNewExpression(node) && calleeName(node.expression) === "CanvasSource") {
      result.canvasSourceCreations.push(at(node));
    }

    if (ts.isCallExpression(node) && calleeName(node.expression) === "canEncodeVideo") {
      result.capabilityCalls += 1;
      const params = node.arguments[1];
      const fromHelper =
        params !== undefined &&
        ts.isCallExpression(params) &&
        calleeName(params.expression) === "timelineVideoCapabilityOptions";
      if (!fromHelper) {
        result.capabilityParamOffenses.push(`${at(node)} ${params?.getText(sourceFile) ?? "<missing>"}`);
      }
    }

    if (
      (ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node)) &&
      propertyNameOf(node.name) === "hardwareAcceleration"
    ) {
      result.accelerationAssignments.push(`${at(node)} ${fileName}`);
      const fromConstant =
        ts.isPropertyAssignment(node) &&
        ts.isIdentifier(node.initializer) &&
        node.initializer.text === "TIMELINE_VIDEO_HARDWARE_ACCELERATION";
      if (!fromConstant) {
        result.accelerationOffenses.push(`${at(node)} ${node.getText(sourceFile)}`);
      }
    }

    if (ts.isStringLiteralLike(node) && node.text === "prefer-hardware") {
      result.accelerationLiterals.push(`${at(node)} ${node.text}`);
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

describe("时间线导出视频编码配置契约（探测与编码同源）", () => {
  it("扫描器自检：历史分叉形态必命中，合规调用不误报", () => {
    const sample = [
      "import { CanvasSource } from 'mediabunny';",
      "const probe = await canEncodeVideo('avc', { width, height, frameRate: 30 });",
      "const ok = await canEncodeVideo('avc', timelineVideoCapabilityOptions(width, height, bitrate));",
      "const source = new CanvasSource(canvas, { hardwareAcceleration: 'prefer-hardware' });",
      "const shared = new CanvasSource(canvas, { hardwareAcceleration: TIMELINE_VIDEO_HARDWARE_ACCELERATION });",
      "// canEncodeVideo('avc', { width }) 与 prefer-hardware 在注释中不算",
    ].join("\n");
    const result = scanSource("<self-check>.ts", sample);

    expect(result.canvasSourceCreations).toHaveLength(2);
    expect(result.capabilityCalls).toBe(2);
    expect(result.capabilityParamOffenses).toHaveLength(1);
    expect(result.capabilityParamOffenses[0]).toContain("{ width, height, frameRate: 30 }");
    expect(result.accelerationAssignments).toHaveLength(2);
    expect(result.accelerationOffenses).toHaveLength(1);
    expect(result.accelerationOffenses[0]).toContain("prefer-hardware");
    expect(result.accelerationLiterals).toHaveLength(1);
  });

  it("CanvasSource 只能由编码工厂构造", () => {
    expect(scans.flatMap((scan) => scan.result.canvasSourceCreations)).toHaveLength(
      CANVAS_SOURCE_CREATIONS,
    );
    const creations = scans.filter((scan) => scan.result.canvasSourceCreations.length > 0);
    expect(creations.map((scan) => scan.file)).toEqual([ENCODING_FILE]);
  });

  it("编解码能力探测只使用共享档位参数", () => {
    const calls = scans.reduce((total, scan) => total + scan.result.capabilityCalls, 0);
    // 扫描面自检：helper 更名或扫描器失明时在这里失败，而不是静默零命中
    expect(calls).toBe(CAPABILITY_CALLS);
    expect(scans.flatMap((scan) => scan.result.capabilityParamOffenses)).toEqual([]);
  });

  it("hardwareAcceleration 只经共享常量赋值，禁止 prefer-hardware", () => {
    const declared = scans.filter((scan) => scan.result.accelerationAssignments.length > 0);
    expect(declared.map((scan) => scan.file)).toEqual([ENCODING_FILE]);
    expect(scans.flatMap((scan) => scan.result.accelerationOffenses)).toEqual([]);
    expect(scans.flatMap((scan) => scan.result.accelerationLiterals)).toEqual([]);
  });
});
