/**
 * 生成设置（genSettings）的归一化规则。
 *
 * 设计约定：
 * - 选中 / 查看节点不得修改节点数据，归一化只在数据层执行：
 *   写入入口（writeGenSettings）与画布级目录 / 连线变化时统一处理；
 * - 只纠正「已持久化的非法值」，不为未持久化的字段物化默认值
 *   （modelKey 在创建 / 归一化边界物化为具体模型并写回节点，提交与展示只读节点值；
 *   videoMode 仍由展示与提交侧按回退链解析）；
 * - 规则：
 *   空 / 悬空 modelKey → 回退链并写回节点；字段值不属当前选项 schema options → 字段默认值；
 *   数值字段越界夹取、非有限数字回退默认值；开关字段非布尔回退默认值；
 *   非法 videoMode → 当前素材可用的视频模式
 *   （无可用模式时不写破坏值，由界面提示并禁用生成）；
 *   空节点占位框跟随当前模型默认比例（仅在目录变化 / 生效模型变化时触发，
 *   且尺寸确有差异才返回，避免打开项目即产生无意义写入）。
 *
 * 本模块不读写 store；模型回退链经 last-model 读取设备级「上次使用模型」偏好
 * （localStorage），其余为纯计算。store 入口见 shared/gen-settings.ts。
 */

import {
  parameterFieldsOf,
  resolveDisplayVideoMode,
  videoMaterialCounts,
} from "@leosa/shared/channels";

import { normalizeParamFieldValue } from "@/components/model/param-fields";
import type { AnyNode } from "@/features/canvas/types";

import { genKindOfNode, mediaNodeHasContent } from "./gen-settings-node";
import { resolveModelKey } from "./last-model";
import type { CatalogModelOption } from "./model-catalog";
import { ratioToNodeSize } from "./ratio-size-pure";
import { collectLiveRefs } from "./ref-order";

export interface GenSettingsContext {
  /** 该能力的模型目录（modelsForCapability 构建，保持目录顺序） */
  models: readonly CatalogModelOption[];
  /** 画布全量节点 / 连线（视频模式的素材数量推导用） */
  nodes: readonly AnyNode[];
  edges: ReadonlyArray<{ source: string; target: string }>;
}

interface GenSettingsNormalization {
  /** 归一化后的完整 genSettings；仅在实际变化时存在 */
  genSettings?: Record<string, unknown>;
  /**
   * 需要跟随到空节点占位框的比例。
   * 已包含「节点有内容 / 尺寸未变化」守卫，调用方只需落尺寸。
   */
  applyRatio?: string;
}

interface NormalizeGenSettingsOptions {
  /**
   * 是否按当前模型默认比例校正空节点占位框：
   * - true：模型目录变化时的画布级归一化；
   * - false：仅连线变化（只纠偏设置值，不重排用户调整过的占位框）；
   * - 省略：写入入口按「生效模型是否变化」判断（需提供 previous）。
   */
  placeholder?: boolean;
  /** 写入前的 genSettings（写入入口判断生效模型是否变化） */
  previous?: Record<string, unknown>;
}

/**
 * 归一化单个生成节点的 genSettings。
 * 无任何变化返回 null；返回的 genSettings 是完整合并结果，调用方直接整体写回。
 */
export function normalizeGenSettings(
  node: AnyNode,
  genSettings: Record<string, unknown>,
  ctx: GenSettingsContext,
  options: NormalizeGenSettingsOptions = {},
): GenSettingsNormalization | null {
  const kind = genKindOfNode(node);
  if (!kind) return null;
  const { models } = ctx;
  // 模型目录未就绪：保持现状，等目录到达后由画布级归一化处理
  if (models.length === 0) return null;

  let next = genSettings;
  const ensureClone = () => {
    if (next === genSettings) next = { ...genSettings };
  };
  const assign = (key: string, value: unknown) => {
    if (Object.is(next[key], value)) return;
    ensureClone();
    next[key] = value;
  };
  // 1. modelKey：空值或失效值都物化为回退链解析出的具体模型并写回节点（单一事实源）
  const persistedKey = typeof next.modelKey === "string" ? next.modelKey : "";
  if (!persistedKey || !models.some((m) => m.value === persistedKey)) {
    const resolved = resolveModelKey(undefined, kind, models);
    if (resolved) assign("modelKey", resolved);
  }

  const effectiveModelKey = (value: Record<string, unknown>) =>
    resolveModelKey(
      typeof value.modelKey === "string" ? value.modelKey : undefined,
      kind,
      models,
    );
  const modelKey = effectiveModelKey(next);
  const entry = models.find((m) => m.value === modelKey);
  const fields = entry ? parameterFieldsOf(entry.schema) : [];
  const hasContent = mediaNodeHasContent(node);
  const isMedia = kind === "image" || kind === "video";
  const sizeDiffers = (ratio: string): boolean => {
    const size = ratioToNodeSize(ratio);
    return !!size && (node.style?.width !== size.width || node.style?.height !== size.height);
  };

  let applyRatio: string | undefined;

  // 2. 按当前选项 schema 字段语义纠偏已持久化值：选项越界 / 数值越界或非法 / 开关非布尔
  for (const field of fields) {
    const current = next[field.key];
    if (current === undefined) continue;
    const normalized = normalizeParamFieldValue(field, current);
    if (Object.is(normalized, current)) continue;
    assign(field.key, normalized);
    // 比例被纠偏时，空节点占位框同步落位（与面板 setField("ratio") 的既有行为一致）
    if (field.key === "ratio" && isMedia && !hasContent && typeof normalized === "string" && sizeDiffers(normalized)) {
      applyRatio = normalized;
    }
  }

  // 3. 视频模式：非法 videoMode 收敛为当前素材可用的视频模式。
  //    未持久化时不物化默认值，由面板展示 / 提交侧按 resolveDisplayVideoMode 解析。
  if (kind === "video" && entry) {
    const hasPersistedVideoMode = Object.prototype.hasOwnProperty.call(next, "videoMode") && next.videoMode !== undefined;
    if (hasPersistedVideoMode) {
      const persistedMode = typeof next.videoMode === "string" && next.videoMode !== ""
        ? next.videoMode
        : undefined;
      const live = collectLiveRefs(ctx.nodes, ctx.edges, node.id);
      const counts = videoMaterialCounts({
        refImages: live.refOrder,
        refVideos: live.refVideoOrder,
        refAudios: live.refAudioOrder,
      });
      const resolved = resolveDisplayVideoMode(entry.videoModes, persistedMode, counts);
      if (resolved !== null) assign("videoMode", resolved);
    }
  }

  // 3.1 文本思考档位：非法 / 当前模型不支持的持久化档位回 auto
  if (kind === "text" && entry && next.thinkingLevel !== undefined) {
    const levels = entry.textCapabilities?.thinking.levels ?? [];
    const current = next.thinkingLevel;
    const valid = current === "auto" || (typeof current === "string" && (levels as readonly string[]).includes(current));
    if (!valid) assign("thinkingLevel", "auto");
  }

  // 4. 空节点占位框：未设置 ratio 时跟随当前模型默认比例（与建节点工厂同一规则）。
  //    仅在目录变化或生效模型变化时触发；尺寸一致则不产生写入。
  if (isMedia && !hasContent && !next.ratio) {
    const ratioDefault = fields.find((f) => f.key === "ratio")?.default;
    if (typeof ratioDefault === "string") {
      const applyPlaceholder = options.placeholder
        ?? (options.previous !== undefined && effectiveModelKey(options.previous) !== modelKey);
      if (applyPlaceholder && !applyRatio && sizeDiffers(ratioDefault)) {
        applyRatio = ratioDefault;
      }
    }
  }

  // 写入入口：合法比例变更同样要让空节点占位框跟随（归一化器是唯一决定者，
  // 面板不再二次调用）；最终比例与写入前一致时不重复落尺寸。
  if (options.previous !== undefined && isMedia && !hasContent && typeof next.ratio === "string") {
    const previousRatio = typeof options.previous.ratio === "string" ? options.previous.ratio : undefined;
    applyRatio = next.ratio !== previousRatio && sizeDiffers(next.ratio) ? next.ratio : undefined;
  }

  if (next === genSettings && applyRatio === undefined) return null;
  return {
    genSettings: next === genSettings ? undefined : next,
    applyRatio,
  };
}
