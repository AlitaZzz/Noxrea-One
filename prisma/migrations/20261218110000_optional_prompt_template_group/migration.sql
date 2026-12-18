-- 预设菜单分组与组内排序改为可选：仅投放到预设菜单入口的模板需要分组与排序；
-- 仅投放到节点工具栏或完全未投放的模板不占用分组引用，group_id 与 sort_order 必须同时为空。
ALTER TABLE "prompt_templates" ALTER COLUMN "group_id" DROP NOT NULL;
ALTER TABLE "prompt_templates" ALTER COLUMN "sort_order" DROP NOT NULL;

-- 清理当前未投放到任何预设菜单入口的模板（如仅工具栏的内置 reverse、未投放的内容模板）：
-- 它们的分组与排序不再有意义，必须置空以免阻止删除旧分组。
UPDATE "prompt_templates" AS t
SET "group_id" = NULL,
    "sort_order" = NULL
WHERE NOT EXISTS (
  SELECT 1
  FROM "prompt_template_placements" AS p
  WHERE p."template_id" = t."id"
    AND p."surface" IN ('image-preset-menu', 'video-preset-menu')
);

-- group_id 与 sort_order 只能同时为空或同时有值（非空 sort_order 仍由既有 CHECK >= 1 约束）。
ALTER TABLE "prompt_templates" ADD CONSTRAINT "prompt_templates_group_order_pair_check" CHECK (
  ("group_id" IS NULL AND "sort_order" IS NULL)
  OR ("group_id" IS NOT NULL AND "sort_order" IS NOT NULL)
);

COMMENT ON TABLE "prompt_templates" IS '画布提示词模板：id/output_type/is_builtin 创建后不可变；出现位置由 placements 显式决定；分组与排序仅对预设菜单投放有意义；内置模板不可删除。';
COMMENT ON COLUMN "prompt_templates"."id" IS '模板 id（内置模板为迁移播种的稳定 ID，自定义模板为服务端生成的 tpl_<随机串>；不可变）。';
COMMENT ON COLUMN "prompt_templates"."output_type" IS '产物类型：image | text | video；决定画布使用形态与派生节点类型，不限制投放位置；创建后不可变。';
COMMENT ON COLUMN "prompt_templates"."group_id" IS '预设菜单分组 id（可空）：仅投放到预设菜单入口时必填，仅工具栏/未投放时为空；ON DELETE RESTRICT。';
COMMENT ON COLUMN "prompt_templates"."sort_order" IS '组内排序（可空，非空时 ≥ 1）：仅与 group_id 同时存在，取消全部预设菜单投放后置空。';
