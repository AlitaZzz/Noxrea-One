/**
 * 画布相关 API 封装：提示词模板等配置下发接口。
 */
import { api } from "@/lib/api/client";

export interface PromptTemplateResult {
  type: string;
  template: string;
}

/**
 * 拉取指定类型的提示词模板（服务端读库，管理后台保存后下一次请求即生效）。
 * @param params 额外参数（如光照面板的 intensity/azimuth/elevation/kelvin/color），
 *               以 query 追加，由后端模板插值成成稿提示词。
 */
export async function getPromptTemplate(
  type: string,
  params?: Record<string, string | number>
): Promise<string | null> {
  const search = new URLSearchParams({ type });
  for (const [key, value] of Object.entries(params ?? {})) search.set(key, String(value));
  try {
    const data = await api<PromptTemplateResult>(
      `/api/canvas/prompt-template?${search.toString()}`,
      { method: "GET" }
    );
    return data?.template ?? null;
  } catch {
    return null;
  }
}
