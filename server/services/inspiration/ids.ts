/** 灵感域主键生成（前缀区分来源 / 条目 / 运行） */
import { randomBytes } from "node:crypto";

import {
  INSPIRATION_ENTRY_ID_PREFIX,
  INSPIRATION_RUN_ID_PREFIX,
  INSPIRATION_SOURCE_ID_PREFIX,
} from "@leosa/shared/inspirations";

function randomSuffix(): string {
  return randomBytes(12).toString("base64url");
}

export function newInspirationSourceId(): string {
  return `${INSPIRATION_SOURCE_ID_PREFIX}${randomSuffix()}`;
}

export function newInspirationEntryId(): string {
  return `${INSPIRATION_ENTRY_ID_PREFIX}${randomSuffix()}`;
}

export function newInspirationRunId(): string {
  return `${INSPIRATION_RUN_ID_PREFIX}${randomSuffix()}`;
}
