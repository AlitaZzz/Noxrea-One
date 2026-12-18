-- 移除不再需要的内置「扩写提示词」模板（expand），全新库与既有库升级后都不再包含该默认模板。
-- 内置保护触发器会拒绝删除 is_builtin = true 的行，本迁移在事务内临时停用触发器完成清理
-- （其 placements 由外键 ON DELETE CASCADE 清理），随后立即恢复，继续保护其余内置模板。
ALTER TABLE "prompt_templates" DISABLE TRIGGER "prompt_templates_guard_trigger";

DELETE FROM "prompt_templates" WHERE "id" = 'expand' AND "is_builtin" = true;

ALTER TABLE "prompt_templates" ENABLE TRIGGER "prompt_templates_guard_trigger";
