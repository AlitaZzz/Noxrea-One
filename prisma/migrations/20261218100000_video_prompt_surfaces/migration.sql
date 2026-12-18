-- 产物类型扩展 video，投放位置拆分为图片/视频各自的预设菜单与节点工具栏。
-- 既有投放按语义迁移：preset-menu → image-preset-menu，image-node-toolbar-quick → image-node-toolbar；
-- 内置反推模板 reverse（text）同时作为视频节点工具栏快捷按钮的初始占用者。
ALTER TABLE "prompt_templates" DROP CONSTRAINT "prompt_templates_output_type_check";
ALTER TABLE "prompt_templates" ADD CONSTRAINT "prompt_templates_output_type_check" CHECK ("output_type" IN ('image', 'text', 'video'));

ALTER TABLE "prompt_template_placements" DROP CONSTRAINT "prompt_template_placements_surface_check";
DROP INDEX "prompt_template_placements_quick_surface_key";

UPDATE "prompt_template_placements"
SET "surface" = CASE "surface"
  WHEN 'preset-menu' THEN 'image-preset-menu'
  WHEN 'image-node-toolbar-quick' THEN 'image-node-toolbar'
END
WHERE "surface" IN ('preset-menu', 'image-node-toolbar-quick');

INSERT INTO "prompt_template_placements" ("template_id", "surface")
SELECT 'reverse', 'video-node-toolbar'
WHERE EXISTS (SELECT 1 FROM "prompt_templates" WHERE "id" = 'reverse')
ON CONFLICT ("template_id", "surface") DO NOTHING;

ALTER TABLE "prompt_template_placements" ADD CONSTRAINT "prompt_template_placements_surface_check" CHECK ("surface" IN ('image-preset-menu', 'image-node-toolbar', 'video-preset-menu', 'video-node-toolbar'));

CREATE UNIQUE INDEX "prompt_template_placements_single_surface_key" ON "prompt_template_placements" ("surface") WHERE "surface" IN ('image-node-toolbar', 'video-node-toolbar');

COMMENT ON TABLE "prompt_template_placements" IS '画布提示词模板投放入口；surface 集合由代码固定，image-node-toolbar 与 video-node-toolbar 以条件唯一索引分别保证至多一个占用者。';
COMMENT ON COLUMN "prompt_templates"."output_type" IS '产物类型：image | text | video；创建后不可变。';
COMMENT ON COLUMN "prompt_template_placements"."surface" IS '投放入口：image-preset-menu | image-node-toolbar | video-preset-menu | video-node-toolbar。';
