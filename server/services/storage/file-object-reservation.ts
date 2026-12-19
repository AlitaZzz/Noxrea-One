/**
 * 文件对象写入预留（内容寻址对象的 GC 并发护栏）。
 *
 * 上传链路原先「先写字节，后 upsert file_objects」：GC 可能在字节写入与落库之间
 * 扫到旧孤儿行并删除内容 key，随后新上传的 upsert 重建行却指向已删对象。
 * 写入前先在 file_objects 预留/刷新行（updated_at 置为当前时间），GC 在事务中
 * 以 SELECT ... FOR UPDATE 锁行终检，并在同一事务内删除对象与行：
 * - 预留的 INSERT/UPDATE 与 GC 的行锁串行化，GC 能看到刷新的 updated_at 并跳过；
 * - GC 删除行后，预留的 UPDATE 影响 0 行并重试 INSERT，落库阶段由后续 upsert 补齐；
 * - 写字节失败时，仅清理本次新建且仍无引用（账本/Agent）占用的预留行，
 *   既有行与其他并发写入者刚刷新的行一律保留。
 */
import { Prisma } from "@server/core/database/generated/client";
import { prisma } from "@server/core/database/client";
import { logger } from "@server/core/logger";

export interface FileObjectWriteInput {
  userId: number;
  hash: string;
  size: number;
  mimeType: string;
  ext: string;
  source: string;
}

export interface FileObjectReservation {
  /** 本次预留是否新建了 file_objects 行（失败清理只针对新建行） */
  created: boolean;
  /** 本次写入的 updated_at 标记：清理时作为条件，避免误删其他写入者刚刷新的行 */
  reservedAt: Date;
}

const RESERVE_MAX_ATTEMPTS = 3;

/**
 * 预留/刷新文件对象行。先尝试 INSERT ... ON CONFLICT DO NOTHING，冲突则 UPDATE 刷新
 * updated_at；并发 GC 在两步之间删除行时 UPDATE 影响 0 行，重试即可重新插入。
 */
export async function reserveFileObject(input: FileObjectWriteInput): Promise<FileObjectReservation> {
  const reservedAt = new Date();
  for (let attempt = 0; attempt < RESERVE_MAX_ATTEMPTS; attempt += 1) {
    const inserted = await prisma.$queryRaw<Array<{ hash: string }>>(Prisma.sql`
      INSERT INTO file_objects (
        user_id, hash, size, mime_type, ext, source, width, height, duration,
        ref_count, created_at, updated_at
      )
      VALUES (
        ${input.userId}, ${input.hash}, ${BigInt(input.size)}, ${input.mimeType}, ${input.ext},
        ${input.source}, NULL, NULL, NULL, 0, ${reservedAt}, ${reservedAt}
      )
      ON CONFLICT (user_id, hash) DO NOTHING
      RETURNING hash
    `);
    if (inserted.length > 0) return { created: true, reservedAt };

    const updated = await prisma.$queryRaw<Array<{ hash: string }>>(Prisma.sql`
      UPDATE file_objects
      SET updated_at = ${reservedAt}
      WHERE user_id = ${input.userId} AND hash = ${input.hash}
      RETURNING hash
    `);
    if (updated.length > 0) return { created: false, reservedAt };
  }
  throw new Error(`Failed to reserve file object ${input.userId}/${input.hash}`);
}

/**
 * 写入字节失败时撤销新建预留（尽力而为，失败留待 GC 宽限期后回收）。
 * 条件删除保证只清理本次新建且未被引用的行：updated_at 已被其他请求刷新、
 * ref_count 已非零、账本或 Agent 消息引用出现时一律保留。
 */
export async function abandonFileObjectReservation(
  input: Pick<FileObjectWriteInput, "userId" | "hash">,
  reservation: FileObjectReservation,
): Promise<void> {
  if (!reservation.created) return;
  try {
    await prisma.$executeRaw(Prisma.sql`
      DELETE FROM file_objects fo
      WHERE fo.user_id = ${input.userId}
        AND fo.hash = ${input.hash}
        AND fo.updated_at = ${reservation.reservedAt}
        AND fo.ref_count <= 0
        AND NOT EXISTS (
          SELECT 1 FROM file_refs fr WHERE fr.user_id = fo.user_id AND fr.hash = fo.hash
        )
        AND NOT EXISTS (
          SELECT 1 FROM agent_messages am WHERE am.ref_images LIKE '%' || fo.hash || '%'
        )
    `);
  } catch (err: unknown) {
    logger.warn(
      { err, user: input.userId, hash: input.hash },
      "file object reservation cleanup failed; gc will reclaim",
    );
  }
}

/** 预留并写入内容对象：写字节失败时撤销本次新建预留后原样上抛 */
export async function reserveAndWriteFileObject(
  input: FileObjectWriteInput,
  writeObject: () => Promise<void>,
): Promise<void> {
  const reservation = await reserveFileObject(input);
  try {
    await writeObject();
  } catch (err: unknown) {
    await abandonFileObjectReservation(input, reservation);
    throw err;
  }
}
