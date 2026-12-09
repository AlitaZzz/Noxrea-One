/**
 * 共享字体就绪：预览/导出绘制前必须等待字体 CSS 与 `document.fonts.load`。
 *
 * 字体 CSS 按需注入，字体文件随应用同源发布；本模块只负责就绪等待与
 * 成功/失败缓存，不记录业务诊断、不提升 generation、不决定回退策略。
 */
import { ensureFontStylesheet } from "./assets";
import { fontFaceFamily, type FontFamily, type FontStyle } from "./catalog";

export interface FontRequest {
  readonly fontFamily: FontFamily;
  readonly fontWeight: number;
  readonly fontStyle: FontStyle;
  readonly fontSize: number;
  readonly text: string;
}

const loaded = new Map<string, Promise<boolean>>();

function fontSpecOf(request: FontRequest): string {
  return `${request.fontStyle} ${request.fontWeight} ${request.fontSize}px "${fontFaceFamily(request.fontFamily)}"`;
}

/** 等待单个字体与样本文本对应的字形就绪；失败结果在本次会话内缓存。 */
export async function ensureFont(input: FontRequest): Promise<boolean> {
  if (typeof document === "undefined" || !document.fonts) return true;
  if (!(await ensureFontStylesheet(input.fontFamily))) return false;
  const spec = fontSpecOf(input);
  const key = `${spec}\u0000${input.text}`;
  let pending = loaded.get(key);
  if (!pending) {
    pending = Promise.resolve()
      .then(async () => {
        if ((await document.fonts.load(spec, input.text)).length > 0) return true;
        // 文本没有该字体覆盖的字形时 load(spec, text) 会返回空数组；用默认
        // 空白字符探测 face 本身是否可用，避免把按字形回退误判为加载失败。
        return (await document.fonts.load(spec)).length > 0;
      })
      .catch(() => false);
    loaded.set(key, pending);
  }
  return pending;
}

/** 批量等待；`document.fonts.ready` 覆盖 CSS 已声明但尚未完成的字体。 */
export async function ensureFonts(requests: readonly FontRequest[]): Promise<boolean> {
  if (typeof document === "undefined" || !document.fonts) return true;
  const results = await Promise.all(requests.map(ensureFont));
  await document.fonts.ready;
  return results.every(Boolean);
}

/** 测试专用：清空字体就绪缓存；已注入的 CSS 由 assets 的 reset 负责。 */
export function resetFontLoaderStateForTests(): void {
  loaded.clear();
}
