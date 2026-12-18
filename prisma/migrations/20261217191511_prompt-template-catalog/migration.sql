-- CreateTable
CREATE TABLE "prompt_template_groups" (
    "id" TEXT NOT NULL,
    "label_zh" TEXT NOT NULL,
    "label_en" TEXT NOT NULL,
    "column" INTEGER NOT NULL,
    "sort_order" INTEGER NOT NULL,
    "is_builtin" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "prompt_template_groups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "prompt_templates" (
    "id" TEXT NOT NULL,
    "output_type" TEXT NOT NULL,
    "group_id" TEXT NOT NULL,
    "label_zh" TEXT NOT NULL,
    "label_en" TEXT NOT NULL,
    "description_zh" TEXT NOT NULL,
    "description_en" TEXT NOT NULL,
    "icon_key" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL,
    "template" TEXT NOT NULL,
    "is_builtin" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "prompt_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "prompt_template_placements" (
    "template_id" TEXT NOT NULL,
    "surface" TEXT NOT NULL,

    CONSTRAINT "prompt_template_placements_pkey" PRIMARY KEY ("template_id","surface")
);

-- CreateTable
CREATE TABLE "feature_prompts" (
    "id" TEXT NOT NULL,
    "template" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "feature_prompts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "prompt_template_groups_column_sort_order_id_idx" ON "prompt_template_groups"("column", "sort_order", "id");

-- CreateIndex
CREATE INDEX "prompt_templates_group_id_sort_order_id_idx" ON "prompt_templates"("group_id", "sort_order", "id");

-- CreateIndex
CREATE INDEX "prompt_template_placements_surface_idx" ON "prompt_template_placements"("surface");

-- AddForeignKey
ALTER TABLE "prompt_templates" ADD CONSTRAINT "prompt_templates_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "prompt_template_groups"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prompt_template_placements" ADD CONSTRAINT "prompt_template_placements_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "prompt_templates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Check constraints
ALTER TABLE "prompt_template_groups" ADD CONSTRAINT "prompt_template_groups_column_check" CHECK ("column" >= 1);
ALTER TABLE "prompt_template_groups" ADD CONSTRAINT "prompt_template_groups_sort_order_check" CHECK ("sort_order" >= 1);
ALTER TABLE "prompt_templates" ADD CONSTRAINT "prompt_templates_output_type_check" CHECK ("output_type" IN ('image', 'text'));
ALTER TABLE "prompt_templates" ADD CONSTRAINT "prompt_templates_sort_order_check" CHECK ("sort_order" >= 1);
ALTER TABLE "prompt_templates" ADD CONSTRAINT "prompt_templates_template_nonempty_check" CHECK (btrim("template") <> '');
ALTER TABLE "prompt_template_placements" ADD CONSTRAINT "prompt_template_placements_surface_check" CHECK ("surface" IN ('preset-menu', 'image-node-toolbar-quick'));
ALTER TABLE "feature_prompts" ADD CONSTRAINT "feature_prompts_template_nonempty_check" CHECK (btrim("template") <> '');

-- 单模板入口条件唯一索引：同一时间最多一个模板占用图片节点工具栏快捷按钮
CREATE UNIQUE INDEX "prompt_template_placements_quick_surface_key" ON "prompt_template_placements" ("surface") WHERE "surface" = 'image-node-toolbar-quick';

-- 内置保护触发器：分组不可删除内置行，任何行不可改 id / is_builtin
CREATE FUNCTION "prompt_template_groups_guard"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW."id" IS DISTINCT FROM OLD."id" THEN
      RAISE EXCEPTION 'prompt_template_groups.id is immutable';
    END IF;
    IF NEW."is_builtin" IS DISTINCT FROM OLD."is_builtin" THEN
      RAISE EXCEPTION 'prompt_template_groups.is_builtin is immutable';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD."is_builtin" THEN
    RAISE EXCEPTION 'builtin prompt_template_groups rows cannot be deleted';
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "prompt_template_groups_guard_trigger" BEFORE UPDATE OR DELETE ON "prompt_template_groups" FOR EACH ROW EXECUTE FUNCTION "prompt_template_groups_guard"();

-- 内置保护触发器：模板不可删除内置行，任何行不可改 id / is_builtin / output_type
CREATE FUNCTION "prompt_templates_guard"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW."id" IS DISTINCT FROM OLD."id" THEN
      RAISE EXCEPTION 'prompt_templates.id is immutable';
    END IF;
    IF NEW."is_builtin" IS DISTINCT FROM OLD."is_builtin" THEN
      RAISE EXCEPTION 'prompt_templates.is_builtin is immutable';
    END IF;
    IF NEW."output_type" IS DISTINCT FROM OLD."output_type" THEN
      RAISE EXCEPTION 'prompt_templates.output_type is immutable';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD."is_builtin" THEN
    RAISE EXCEPTION 'builtin prompt_templates rows cannot be deleted';
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "prompt_templates_guard_trigger" BEFORE UPDATE OR DELETE ON "prompt_templates" FOR EACH ROW EXECUTE FUNCTION "prompt_templates_guard"();

-- 功能提示词触发器：不可改 id，任何行不可删除
CREATE FUNCTION "feature_prompts_guard"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW."id" IS DISTINCT FROM OLD."id" THEN
      RAISE EXCEPTION 'feature_prompts.id is immutable';
    END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'feature_prompts rows cannot be deleted';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "feature_prompts_guard_trigger" BEFORE UPDATE OR DELETE ON "feature_prompts" FOR EACH ROW EXECUTE FUNCTION "feature_prompts_guard"();

-- Seed builtin groups
INSERT INTO "prompt_template_groups" ("id", "label_zh", "label_en", "column", "sort_order", "is_builtin") VALUES ('view', '多视图', 'Multi-View', 1, 1, true);
INSERT INTO "prompt_template_groups" ("id", "label_zh", "label_en", "column", "sort_order", "is_builtin") VALUES ('storyboard', '分镜', 'Storyboard', 1, 2, true);
INSERT INTO "prompt_template_groups" ("id", "label_zh", "label_en", "column", "sort_order", "is_builtin") VALUES ('light', '光影', 'Lighting', 2, 3, true);
INSERT INTO "prompt_template_groups" ("id", "label_zh", "label_en", "column", "sort_order", "is_builtin") VALUES ('timeline', '画面推演', 'Frame Prediction', 2, 4, true);
INSERT INTO "prompt_template_groups" ("id", "label_zh", "label_en", "column", "sort_order", "is_builtin") VALUES ('prompt', '提示词', 'Prompt', 1, 5, true);

-- Seed builtin templates
INSERT INTO "prompt_templates" ("id", "output_type", "group_id", "label_zh", "label_en", "description_zh", "description_en", "icon_key", "sort_order", "template", "is_builtin") VALUES ('characterFaceThreeView', 'image', 'view', '角色面部三视图', 'Character Face Three-View', '三视角面部特写参考，风格一致', 'Three-angle face close-ups in a consistent style', 'character-face', 1, 'Create a clean three-view facial reference sheet for the character in the source image against a uniform solid gray background. Arrange a front portrait, a side portrait, and a 45-degree three-quarter portrait in sequence. Keep the character''s facial features, expression, and art style identical across all views. Render the facial details fully and consistently.', true);
INSERT INTO "prompt_templates" ("id", "output_type", "group_id", "label_zh", "label_en", "description_zh", "description_en", "icon_key", "sort_order", "template", "is_builtin") VALUES ('characterThreeView', 'image', 'view', '角色三视图', 'Character Three-View', '面部特写与全身多视角角色参考图', 'Face close-ups plus multi-angle full-body reference sheet', 'character-three-view', 2, 'Create a character reference sheet against a uniform solid gray background, preserving the character''s defining traits from the source image. In the top row, show close-ups of the face from the front, the side, and a 45-degree three-quarter angle. In the bottom row, show three full-body views with the head above the chin omitted, displaying only the body and torso. Keep the character''s facial features, expression, proportions, and art style consistent across all views. Render facial details fully and keep the sheet clean and legible.', true);
INSERT INTO "prompt_templates" ("id", "output_type", "group_id", "label_zh", "label_en", "description_zh", "description_en", "icon_key", "sort_order", "template", "is_builtin") VALUES ('characterFourView', 'image', 'view', '角色四视图', 'Character Four-View', '左侧大幅头肩照，右侧颈线以下正、侧、背三面并排', 'Large head-and-shoulders portrait plus neck-to-toe front, side and back views', 'character-four-view', 3, 'Create ONE landscape character reference sheet of the same subject. Use four views in a single horizontal strip, never a 2x2 grid. LEFT, about 40% of the sheet: one large frontal head-and-shoulders portrait, from crown to collarbones, with the entire head, hair silhouette and face clearly readable. This is the only head anywhere on the sheet. RIGHT, the remaining 60%: three equal-width wardrobe views, in this exact order: front, true 90-degree side, back. Frame each from the base of the neck to the soles of both shoes. Use a clean photographic crop at the neckline, like a wardrobe catalogue: the head is simply outside each frame, not removed from the body. No faces, hair or head silhouettes in the three right panels. Align necklines and soles across all three; keep the feet fully visible.

Use the source character as the identity and wardrobe reference. Match facial structure, age, skin tone, body proportions, garment construction, colors, materials, shoes and asymmetric accessories; do not mirror left and right. Keep the same relaxed pose, uniform solid gray background, soft even light and the source''s rendering style. No secondary portraits, duplicate limbs, captions, labels, frames or watermark.', true);
INSERT INTO "prompt_templates" ("id", "output_type", "group_id", "label_zh", "label_en", "description_zh", "description_en", "icon_key", "sort_order", "template", "is_builtin") VALUES ('productThreeView', 'image', 'view', '产品三视图', 'Product Three-View', '产品的正面、侧面与背面三视图展示', 'Front, side and back three-view sheet for the product', 'product-three-view', 4, 'Generate a clean three-view product reference sheet from the source image.

Output requirements:
- Show front, side, and back/alternate view of the same product.
- Preserve materials, silhouette, proportions, and key details.
- Use a clean product reference layout with neutral presentation.
- Final output must be a three-view sheet.', true);
INSERT INTO "prompt_templates" ("id", "output_type", "group_id", "label_zh", "label_en", "description_zh", "description_en", "icon_key", "sort_order", "template", "is_builtin") VALUES ('cinematicLightCorrection', 'image', 'light', '电影级光影校正', 'Cinematic Light Correction', '电影级优化光影层次与氛围，构图内容不变', 'Cinematic lighting polish while keeping framing and content intact', 'light-correction', 5, 'Cinematically refine the source image lighting.

Output requirements:
- Improve light hierarchy, shadow structure, exposure balance, and atmosphere.
- Preserve the source image aspect ratio, canvas dimensions, and orientation exactly.
- Keep the same scene, same characters, and same camera framing.
- Do not turn the image into a different composition.
- Fill the whole existing canvas; do not add black bars, borders, or letterboxing.
- Final output must remain a single frame with no collage, UI, watermark, or text.', true);
INSERT INTO "prompt_templates" ("id", "output_type", "group_id", "label_zh", "label_en", "description_zh", "description_en", "icon_key", "sort_order", "template", "is_builtin") VALUES ('nineGridScene', 'image', 'storyboard', '多机位九宫格', 'Scene Multi-Camera 3×3 Grid', '同一场景的九个机位电影级画面', 'Nine cinematic camera views of the same scene', 'nine-grid', 6, 'Create a 3 x 3 scene reference sheet with nine separate, complete panels. Every panel must depict the exact same scene from the reference image: the same architectural subject, spatial layout, structures, props and their positions, materials, textures, colors, and environment. Change only camera position, direction, height, and the framing required by each shot size. Do not add, remove, resize, rearrange, or redesign any scene object.

Use these nine fixed camera views and cinematic shot sizes in reading order:
1. Extreme long shot (ELS), front eye-level view. Place the camera directly in front of the subject at normal eye height. Show the complete, clearly recognizable structure at a smaller scale within a broad environment.
2. Long shot (LS), front-right 45-degree view. Place the camera about 45 degrees to the front-right at eye level or near normal sight height. Show the complete subject and its surroundings.
3. Medium long shot (MLS), right side 90-degree view. Shoot from directly to the right. Keep the entire subject visible and prominent, with some surrounding space; do not crop the building.
4. Medium shot (MS), front-left 45-degree view. Shoot from about 45 degrees to the front-left at normal eye height. Emphasize the subject and its spatial relationships while keeping the subject fully visible.
5. Medium close-up (MCU), aerial top-down view. Shoot downward from a high position above the scene. Use MCU only to control the subject''s share of the frame: never crop the building or isolate a detail. Show the complete scene subject and primary layout.
6. Close-up (CU), rear-right 45-degree view. Shoot from about 45 degrees to the rear-right with tighter framing, but still show the complete building or scene subject. Do not crop or show only a detail.
7. Extreme close-up (ECU), left side 90-degree view. Shoot from directly to the left. For architecture or a large scene, ECU means a stronger visual emphasis and a larger subject in the frame, not an actual crop or a detail-only view. Show the entire subject.
8. Low-angle shot, rear-left 45-degree view. Shoot from about 45 degrees to the rear-left with a lower camera looking upward. Convey cinematic depth while keeping the entire architectural subject visible.
9. High-angle shot, rear eye-level view. Place the camera directly behind the scene at a slightly higher-than-normal eye height. Show the complete back of the building and surrounding environment without cropping.

Maintain the same cinematic photographic style, coherent perspective, lighting direction, atmosphere, color grading, time of day, and weather throughout all nine panels. Render cinematic image quality, realistic materials, rich detail, and sharp architectural visualization. Keep panels distinct: no merging, overlap, swapped views, or scene reconstruction. Shot size changes affect only composition and the subject''s visual share of the frame, never the subject''s actual size, proportions, structure, or object positions. Except for the aerial and low-angle shots, keep camera distance and perspective as similar as the prescribed shot sizes allow.

Place a separate, uniform light-gray storyboard caption band directly below each panel, matching the grid background. Center each caption beneath its own panel in the same clean, professional, legible font and size. Do not let captions cover the subject or enter the scene image. Use exactly these captions in panel order:
1. ELS | Front Eye-Level
2. LS | Front-Right 45°
3. MLS | Right Side 90°
4. MS | Front-Left 45°
5. MCU | Aerial Top-Down
6. CU | Rear-Right 45°
7. ECU | Left Side 90°
8. Low Angle | Rear-Left 45°
9. High Angle | Rear Eye-Level

Each caption must match its panel exactly, with no misplaced, duplicated, missing, or garbled labels. Captions belong only in their separate bands. No text, logos, or watermarks inside any scene image. The final result is one consistent scene shown in nine distinct professional cinematic views with their captions below.', true);
INSERT INTO "prompt_templates" ("id", "output_type", "group_id", "label_zh", "label_en", "description_zh", "description_en", "icon_key", "sort_order", "template", "is_builtin") VALUES ('storyboard25', 'image', 'storyboard', '25宫格剧情分镜', '25-Grid Storyboard', '25 帧完整故事分镜，含每格情节说明', '25-frame storyboard of a complete story with per-frame captions', 'storyboard-25', 7, 'Create a complete 25-frame visual storyboard that develops the reference image into a coherent story with an introduction, development, turning point, and resolution. Put a brief description of each story beat below its frame. Distribute close-ups, medium shots, wide shots, and high- and low-angle views across the 25 frames for visual variety. Keep the art style strictly consistent with the reference image throughout.', true);
INSERT INTO "prompt_templates" ("id", "output_type", "group_id", "label_zh", "label_en", "description_zh", "description_en", "icon_key", "sort_order", "template", "is_builtin") VALUES ('storyboard4', 'image', 'storyboard', '剧情推演四宫格', '4-Grid Storyboard', '四格连贯叙事分镜', 'Four-panel sequential storyboard', 'storyboard-4', 8, 'Create a four-panel sequential storyboard showing the story''s dynamic progression across four connected frames. Place a brief description of each story beat below its panel. Keep every panel strictly consistent with the reference image''s art style.', true);
INSERT INTO "prompt_templates" ("id", "output_type", "group_id", "label_zh", "label_en", "description_zh", "description_en", "icon_key", "sort_order", "template", "is_builtin") VALUES ('forward3s', 'image', 'timeline', '画面推演 - 3S后', 'Frame Prediction - 3S Later', '推演参考图约 3 秒后的画面', 'Generate the frame about 3 seconds after the reference', 'predict-forward', 9, 'Generate the next frame of the scene approximately 3 seconds after the reference image. Infer the most plausible changes to character positions, movements, props, and the environment from the current frame. Depict a subsequent moment, not a preceding shot. Preserve the reference image''s color palette, lighting, line work, materials, and overall art style. Ensure narrative and physical continuity without abrupt or inconsistent visual elements.', true);
INSERT INTO "prompt_templates" ("id", "output_type", "group_id", "label_zh", "label_en", "description_zh", "description_en", "icon_key", "sort_order", "template", "is_builtin") VALUES ('back5s', 'image', 'timeline', '画面推演 - 5S前', 'Frame Prediction - 5S Earlier', '回溯参考图约 5 秒前的画面', 'Generate the frame about 5 seconds before the reference', 'predict-back', 10, 'Generate a preceding frame of the scene approximately 5 seconds before the reference image. Infer the most plausible earlier character positions, prop states, and events from the current frame. Preserve the reference image''s color palette, lighting, line work, materials, and overall art style. Ensure narrative and physical continuity without abrupt or inconsistent visual elements.', true);
INSERT INTO "prompt_templates" ("id", "output_type", "group_id", "label_zh", "label_en", "description_zh", "description_en", "icon_key", "sort_order", "template", "is_builtin") VALUES ('reverse', 'text', 'prompt', '反推提示词', 'Reverse Prompt', '从参考图反推生成提示词', 'Derive a generation prompt from the reference image', 'reverse-prompt', 11, 'Analyze the reference image and write a prompt suitable for an image-generation model. Output only the finished prompt, without explanations. Describe the subject, composition, style, lighting, colors, materials, camera, and atmosphere in enough detail to generate a similar image. Write it as a complete, directly usable image-generation prompt in English.', true);
INSERT INTO "prompt_templates" ("id", "output_type", "group_id", "label_zh", "label_en", "description_zh", "description_en", "icon_key", "sort_order", "template", "is_builtin") VALUES ('expand', 'text', 'prompt', '扩写提示词', 'Expand Prompt', '把简短提示词扩写成完整细节', 'Expand a brief prompt with full detail', 'wand', 12, 'Expand the brief image-generation prompt provided in the text above into a detailed, directly usable prompt. Infer reasonable details for the subject''s appearance, composition, lighting, colors, atmosphere, and camera while staying faithful to the original subject and intent. Do not introduce content that contradicts the original prompt. Output only the finished expanded prompt, without explanations.', true);

-- Seed builtin placements
INSERT INTO "prompt_template_placements" ("template_id", "surface") VALUES ('characterFaceThreeView', 'preset-menu');
INSERT INTO "prompt_template_placements" ("template_id", "surface") VALUES ('characterThreeView', 'preset-menu');
INSERT INTO "prompt_template_placements" ("template_id", "surface") VALUES ('characterFourView', 'preset-menu');
INSERT INTO "prompt_template_placements" ("template_id", "surface") VALUES ('productThreeView', 'preset-menu');
INSERT INTO "prompt_template_placements" ("template_id", "surface") VALUES ('cinematicLightCorrection', 'preset-menu');
INSERT INTO "prompt_template_placements" ("template_id", "surface") VALUES ('nineGridScene', 'preset-menu');
INSERT INTO "prompt_template_placements" ("template_id", "surface") VALUES ('storyboard25', 'preset-menu');
INSERT INTO "prompt_template_placements" ("template_id", "surface") VALUES ('storyboard4', 'preset-menu');
INSERT INTO "prompt_template_placements" ("template_id", "surface") VALUES ('forward3s', 'preset-menu');
INSERT INTO "prompt_template_placements" ("template_id", "surface") VALUES ('back5s', 'preset-menu');
INSERT INTO "prompt_template_placements" ("template_id", "surface") VALUES ('reverse', 'preset-menu');
INSERT INTO "prompt_template_placements" ("template_id", "surface") VALUES ('reverse', 'image-node-toolbar-quick');
INSERT INTO "prompt_template_placements" ("template_id", "surface") VALUES ('expand', 'preset-menu');

-- Seed builtin feature prompts
INSERT INTO "feature_prompts" ("id", "template") VALUES ('lighting', 'Rerender the lighting of the reference image while preserving its subject, scene content, and composition. Position the key light {{direction}}, {{elevation}}. Use {{color}} with {{strength}} overall intensity. Change only the lighting mood and light-shadow relationships; do not alter the scene content or framing.');
INSERT INTO "feature_prompts" ("id", "template") VALUES ('angle', 'Keep the subject, scene, and art style identical to the reference image. Move the camera to {{viewpoint}}, {{pitch}}, with {{distance}} framing. {{note}}Change only camera position, direction, and perspective; preserve the subject''s appearance, proportions, and scene content.');

-- Comments
COMMENT ON TABLE "prompt_template_groups" IS '画布提示词模板全局分组（specs/canvas/prompt-template-catalog.md）：不含产物类型与入口绑定；内置分组不可删除。';
COMMENT ON TABLE "prompt_templates" IS '画布提示词模板：id/output_type/is_builtin 创建后不可变；出现位置由 placements 显式决定；内置模板不可删除。';
COMMENT ON TABLE "prompt_template_placements" IS '画布提示词模板投放入口；surface 集合由代码固定，image-node-toolbar-quick 以条件唯一索引保证至多一个占用者。';
COMMENT ON TABLE "feature_prompts" IS '功能提示词正文（lighting/angle）：名称、说明、调用入口与占位符契约由服务端代码注册表定义；不可删除或修改 id。';
COMMENT ON COLUMN "prompt_template_groups"."id" IS '分组 id（稳定 slug 或服务端生成的不可变 ID）。';
COMMENT ON COLUMN "prompt_template_groups"."label_zh" IS '中文名称。';
COMMENT ON COLUMN "prompt_template_groups"."label_en" IS '英文名称。';
COMMENT ON COLUMN "prompt_template_groups"."column" IS '菜单列号（≥ 1）。';
COMMENT ON COLUMN "prompt_template_groups"."sort_order" IS '列内排序（≥ 1，同值按 id 稳定兜底）。';
COMMENT ON COLUMN "prompt_template_groups"."is_builtin" IS '是否内置分组；内置分组不可删除，不可修改该字段。';
COMMENT ON COLUMN "prompt_template_groups"."created_at" IS '创建时间。';
COMMENT ON COLUMN "prompt_template_groups"."updated_at" IS '更新时间。';
COMMENT ON COLUMN "prompt_templates"."id" IS '模板 id（稳定 slug；不可变；lighting/angle 为功能提示词保留 ID）。';
COMMENT ON COLUMN "prompt_templates"."output_type" IS '产物类型：image | text；创建后不可变。';
COMMENT ON COLUMN "prompt_templates"."group_id" IS '所属全局分组 id（外键，ON DELETE RESTRICT）。';
COMMENT ON COLUMN "prompt_templates"."label_zh" IS '中文名称。';
COMMENT ON COLUMN "prompt_templates"."label_en" IS '英文名称。';
COMMENT ON COLUMN "prompt_templates"."description_zh" IS '中文说明。';
COMMENT ON COLUMN "prompt_templates"."description_en" IS '英文说明。';
COMMENT ON COLUMN "prompt_templates"."icon_key" IS '展示图标键（现有画布图标集合，未知键渲染回退 wand）。';
COMMENT ON COLUMN "prompt_templates"."sort_order" IS '组内排序（≥ 1，同值按 id 稳定兜底）。';
COMMENT ON COLUMN "prompt_templates"."template" IS '模板正文（非空，保留原始换行与空白）。';
COMMENT ON COLUMN "prompt_templates"."is_builtin" IS '是否内置模板；内置模板不可删除，不可修改该字段。';
COMMENT ON COLUMN "prompt_templates"."created_at" IS '创建时间。';
COMMENT ON COLUMN "prompt_templates"."updated_at" IS '更新时间。';
COMMENT ON COLUMN "prompt_template_placements"."template_id" IS '模板 id（外键，ON DELETE CASCADE）。';
COMMENT ON COLUMN "prompt_template_placements"."surface" IS '投放入口：preset-menu | image-node-toolbar-quick。';
COMMENT ON COLUMN "feature_prompts"."id" IS '功能提示词 id（固定为 lighting / angle；不可变）。';
COMMENT ON COLUMN "feature_prompts"."template" IS '当前提示词正文（非空，插值占位符 {{name}}）。';
COMMENT ON COLUMN "feature_prompts"."created_at" IS '创建时间。';
COMMENT ON COLUMN "feature_prompts"."updated_at" IS '更新时间。';
COMMENT ON COLUMN "admin_audit_logs"."action" IS '审计动作：settings.save | user.disable | user.enable | user.role_change | user.quota_override_set | user.quota_override_clear | user.revoke_sessions | prompt_template.create | prompt_template.update | prompt_template.delete | prompt_template_group.create | prompt_template_group.update | prompt_template_group.delete | prompt_feature_prompt.update。';
COMMENT ON COLUMN "admin_audit_logs"."target_type" IS '操作对象类型：settings | user | prompt_template | prompt_template_group | prompt_feature_prompt。';
