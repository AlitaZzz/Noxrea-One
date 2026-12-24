/**
 * 管理后台写操作上下文：操作者与来源 IP（service 写操作统一入参形态）。
 */
export interface AdminWriteContext {
  operatorId: string;
  ip: string | null;
}
