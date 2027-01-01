# 文本模型输入能力与文本参数收敛（Model Input Capabilities）

状态：已废弃（2027-01-01 被 [text-model-capabilities.md](text-model-capabilities.md) 取代；本文仅保留取代索引，不再作为实现依据）

## 取代说明

- 原文本模型能力配置规则（规则 1「输入能力数据模型与校验」、规则 3「公开目录与选项级聚合」、规则 4「文本生成提交与任务运行时」、规则 5「Agent 图片输入门控」、规则 6「管理后台界面」、规则 7「迁移与清理」）统一由 [text-model-capabilities.md](text-model-capabilities.md) 的 `textCapabilities` 契约承接（规则 1「统一文本模型能力数据模型」至规则 7「迁移与清理」）。
- 原规则 2「文本模型移除前台生成参数」已并入 [text-model-capabilities.md](text-model-capabilities.md) 规则 9「文本模型移除前台生成参数」。
- 已应用的 `20270101090000_add_model_input_capabilities` 迁移保留不修改；列重命名、数据重写与新增字段见 [text-model-capabilities.md](text-model-capabilities.md) 规则 7「迁移与清理」。
- 实现、验证与复核记录见 [text-model-capabilities.md](text-model-capabilities.md)「当前状态」。
