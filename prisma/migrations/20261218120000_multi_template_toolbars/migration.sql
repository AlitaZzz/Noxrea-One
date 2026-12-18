-- 节点工具栏快捷按钮支持多模板投放：
-- 四项投放入口统一为普通多对多关系，移除单模板入口条件唯一索引并更新表注释。
DROP INDEX "prompt_template_placements_single_surface_key";

COMMENT ON TABLE "prompt_template_placements" IS '画布提示词模板投放入口；四项入口均为普通多对多投放，同一入口可由多个模板同时投放；surface 集合由共享契约固定。';
