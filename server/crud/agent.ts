import { prisma } from "@server/core/database/client";
import { stringifyJson, parseJsonArray, parseJsonObjectArray } from "./json-column";
/**
 * Agent 会话 CRUD。
 * 管理按画布工程隔离的 Agent 会话与消息的创建与读取。
 * assistant 消息的工具调用（toolCalls）以 JSON 持久化，续流时原样回填上游。
 */
import type { AgentSession, AgentMessage } from "@server/core/database/generated/client";

export type AgentRole = "user" | "assistant" | "tool";

/** 持久化的工具调用（assistant 消息） */
export interface PersistedToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

// ── Session ──

export async function createSession(data: {
  userId: string;
  projectId?: string | null;
  title?: string;
}) {
  // 项目存在性与归属在同一个事务内判定，避免 route 层 check/create 竞态
  // 留下跨用户或已删除项目的会话。
  return prisma.$transaction(async (tx) => {
    if (data.projectId != null) {
      const project = await tx.canvasProject.findFirst({
        where: { id: data.projectId, userId: data.userId },
        select: { id: true },
      });
      if (!project) return null;
    }

    const session = await tx.agentSession.create({
      data: {
        userId: data.userId,
        projectId: data.projectId ?? null,
        title: data.title ?? "",
      },
    });
    return deserializeSession(session);
  });
}

export async function listSessions(userId: string, projectId?: string | null) {
  const sessions = await prisma.agentSession.findMany({
    where: { userId, projectId: projectId ?? null },
    orderBy: { updatedAt: "desc" },
  });
  return sessions.map(deserializeSession);
}

export async function getSession(id: number, userId: string) {
  const session = await prisma.agentSession.findFirst({
    where: { id, userId },
  });
  return session ? deserializeSession(session) : null;
}

export async function setSessionGenerationMode(
  id: number,
  userId: string,
  mode: "manual" | "auto" | null,
) {
  const result = await prisma.agentSession.updateMany({
    where: { id, userId },
    data: { agentGenerationMode: mode },
  });
  return result.count === 1;
}

export async function getUserGenerationMode(userId: string): Promise<"manual" | "auto"> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { agentGenerationMode: true },
  });
  return user?.agentGenerationMode === "auto" ? "auto" : "manual";
}

export async function setUserGenerationMode(userId: string, mode: "manual" | "auto") {
  await prisma.user.update({
    where: { id: userId },
    data: { agentGenerationMode: mode },
  });
}

export async function renameSession(id: number, userId: string, title: string) {
  const session = await prisma.agentSession.updateMany({
    where: { id, userId },
    data: { title, updatedAt: new Date() },
  });
  return session.count === 1;
}

export async function deleteSession(id: number, userId: string) {
  return prisma.agentSession.deleteMany({
    where: { id, userId },
  });
}

export async function touchSession(id: number) {
  await prisma.agentSession.update({
    where: { id },
    data: { updatedAt: new Date() },
  });
}

// ── Message ──

export async function createMessage(data: {
  sessionId: number;
  role: AgentRole;
  content: string;
  reasoning?: string;
  refImages?: string[];
  refVideos?: string[];
  refAudios?: string[];
  toolCallId?: string | null;
  toolName?: string | null;
  /** assistant 消息携带的工具调用，JSON 持久化 */
  toolCalls?: PersistedToolCall[];
}) {
  const msg = await prisma.agentMessage.create({
    data: {
      sessionId: data.sessionId,
      role: data.role,
      content: data.content,
      reasoning: data.reasoning?.trim() ? data.reasoning : null,
      refImages: data.refImages?.length ? stringifyJson(data.refImages) : null,
      refVideos: data.refVideos?.length ? stringifyJson(data.refVideos) : null,
      refAudios: data.refAudios?.length ? stringifyJson(data.refAudios) : null,
      toolCallId: data.toolCallId ?? null,
      toolName: data.toolName ?? null,
      toolCalls: data.toolCalls?.length ? stringifyJson(data.toolCalls) : null,
    },
  });
  return deserializeMessage(msg);
}

export async function listMessages(sessionId: number) {
  const messages = await prisma.agentMessage.findMany({
    where: { sessionId },
    // 按自增 id 排序保证严格插入序；createdAt 只有毫秒精度，
    // 同一毫秒落库的多条 tool 结果会乱序
    orderBy: { id: "asc" },
  });
  return messages.map(deserializeMessage);
}

// ── 反序列化 ──

function deserializeSession(session: AgentSession) {
  return { ...session };
}

function deserializeMessage(message: AgentMessage) {
  return {
    ...message,
    refImages: parseJsonArray(message.refImages),
    refVideos: parseJsonArray(message.refVideos),
    refAudios: parseJsonArray(message.refAudios),
    toolCalls: parseJsonObjectArray<PersistedToolCall>(message.toolCalls),
  };
}
