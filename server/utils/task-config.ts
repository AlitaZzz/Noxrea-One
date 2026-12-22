/**
 * 任务 config 对外投影（specs/platform/admin-channels-models.md 规则 13/14）。
 * config 只能暴露用户参数（含 videoMode）；历史任务 config 中可能残留的内部
 * providerId / model 字段必须剥离，快照与任何渠道/线路/凭据信息不得出现。
 */
const INTERNAL_CONFIG_KEYS: ReadonlySet<string> = new Set(["providerId", "model"]);

export function publicTaskConfig(
  config: unknown,
): Record<string, unknown> | undefined {
  if (!config || typeof config !== "object" || Array.isArray(config)) return undefined;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(config as Record<string, unknown>)) {
    if (INTERNAL_CONFIG_KEYS.has(key)) continue;
    out[key] = value;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}
