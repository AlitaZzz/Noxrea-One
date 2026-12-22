/**
 * 平台渠道配置读取（用户目录、任务执行与 Agent 共用）。
 * 读取原始渠道连接（含明文凭据，仅供服务端运行时写入执行快照或发起上游请求），
 * 以及解析后的渠道 / 渠道模型 / 对外模型领域记录。
 */
import {
  maskApiKey,
  type ChannelHeader,
  type ChannelRecord,
  type ChannelModelRecord,
  type PublicModelRecord,
} from "@leosa/shared/channels";

import { prisma } from "@server/core/database/client";
import { Prisma } from "@server/core/database/generated/client";
import {
  parseHeaders,
  toChannelModelRecord,
  toChannelRecord,
  toPublicModelRecord,
} from "@server/utils/channel-config";

export interface RuntimeChannelConnection {
  id: string;
  baseUrl: string;
  apiKey: string;
  headers: ChannelHeader[];
  proxyUrl: string;
}

export interface RuntimeCatalogGraph {
  channels: ChannelRecord[];
  channelModels: ChannelModelRecord[];
  models: PublicModelRecord[];
  /** 渠道 id → 原始连接配置（仅内部执行使用，禁止进入任何接口响应或日志） */
  connections: Record<string, RuntimeChannelConnection>;
}

export const PUBLIC_MODEL_INCLUDE = {
  options: {
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    include: {
      executionRoutes: {
        orderBy: [{ priority: "desc" }, { id: "asc" }],
      },
    },
  },
} satisfies Prisma.PublicModelInclude;

export async function loadRuntimeCatalogGraph(): Promise<RuntimeCatalogGraph> {
  const [channelRows, channelModelRows, publicModelRows] = await prisma.$transaction(
    async (tx) => {
      const channels = await tx.channel.findMany({
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      });
      const channelModels = await tx.channelModel.findMany({
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      });
      const models = await tx.publicModel.findMany({
        orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
        include: PUBLIC_MODEL_INCLUDE,
      });
      return [channels, channelModels, models] as const;
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );

  const connections: Record<string, RuntimeChannelConnection> = {};
  for (const row of channelRows) {
    connections[row.id] = {
      id: row.id,
      baseUrl: row.baseUrl,
      apiKey: row.apiKey,
      headers: parseHeaders(row.headers),
      proxyUrl: row.proxyUrl,
    };
  }

  return {
    channels: channelRows.map((row) => toChannelRecord(row, maskApiKey)),
    channelModels: channelModelRows.map((row) => toChannelModelRecord(row)),
    models: publicModelRows.map((row) => toPublicModelRecord(row)),
    connections,
  };
}
