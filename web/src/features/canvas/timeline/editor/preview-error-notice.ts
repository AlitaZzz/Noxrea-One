/** 预览错误横幅的身份：资源错误与提交结果分属不同命名空间。 */
export type TimelinePreviewErrorNotice =
  | { kind: "resource"; message: string }
  | { kind: "commit"; engineEpoch: number; id: number; message: string };

export function resourcePreviewError(message: string): TimelinePreviewErrorNotice {
  return { kind: "resource", message };
}

export function commitPreviewError(
  engineEpoch: number,
  id: number,
  message: string,
): TimelinePreviewErrorNotice {
  return { kind: "commit", engineEpoch, id, message };
}

export function clearCommitPreviewError(
  current: TimelinePreviewErrorNotice | null,
  engineEpoch: number,
  id: number,
): TimelinePreviewErrorNotice | null {
  if (current?.kind !== "commit" || current.engineEpoch !== engineEpoch || current.id !== id) {
    return current;
  }
  return null;
}
