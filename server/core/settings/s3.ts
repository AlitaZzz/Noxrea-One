/**
 * S3 连接必填键判定的纯值实现（specs/storage/storage-s3-backend.md 规则 2）。
 * 启动构建后端、设置快照刷新校验与管理端保存校验共用同一份键清单，
 * 避免跨 core → services 依赖；services/storage/service.ts 的 missingS3Settings()
 * 以当前快照组装参数后委托到这里。
 */
export interface S3ConnectionSettings {
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
}

/** 任一必填值为空（仅空白视同未配置）时返回 `storage.s3.*` 形式的缺失键名 */
export function missingS3ConnectionSettings(values: S3ConnectionSettings): string[] {
  return (
    [
      ["endpoint", values.endpoint],
      ["bucket", values.bucket],
      ["region", values.region],
      ["access_key_id", values.accessKeyId],
      ["secret_access_key", values.secretAccessKey],
    ] as Array<[string, string]>
  )
    .filter(([, value]) => value.trim() === "")
    .map(([key]) => `storage.s3.${key}`);
}
