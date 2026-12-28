/**
 * 画布内容保存传输（原始 Response）。
 * 项目元数据接口归 `entities/project`；这里只承载画布 operations 保存协议。
 * （specs/canvas/canvas-save-operations-sync.md 规则 1、3；旧整快照 PUT 与
 * 卸载 keepalive 增量 PATCH 已下线，不保留兼容路径。）
 */
import { apiRaw } from "@/lib/api/client";

/**
 * 保存一批画布 operations：`PATCH /api/canvas/projects/{id}/operations`。
 * 请求体由保存器按请求合同序列化（`mutationId` / `baseRevision` / `lease` / `operations`）；
 * 不做 keepalive（本地保存记录是「不丢」的根，页面卸载不发网络请求）。
 */
export function saveProjectOperationsRaw(
  id: string | number,
  body: string,
  signal?: AbortSignal,
): Promise<Response> {
  return apiRaw(`/api/canvas/projects/${id}/operations`, {
    method: "PATCH",
    body,
    signal,
  });
}
