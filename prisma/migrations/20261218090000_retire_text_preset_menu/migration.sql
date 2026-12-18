-- 文本节点生成面板不再提供预设菜单，preset-menu 只接受图片模板。
-- 清理既有文本模板（内置 reverse / expand 及自定义模板）的 preset-menu 投放；
-- 文本模板仍保留在目录中，仅可投放到节点工具条快捷按钮或保持未投放。
DELETE FROM "prompt_template_placements" AS placement
USING "prompt_templates" AS template
WHERE placement."template_id" = template."id"
  AND placement."surface" = 'preset-menu'
  AND template."output_type" = 'text';
