# 画布角色四视图提示词预设

状态：已确认（2026-12-05 用户明确回复「按推荐确认并实现」，四项待确认事项全部按推荐通过：四视图语义与提示词按参考项目照搬；使用 `characterFourView` / 「角色四视图」/ `Character Four-View`；分组改为「多视图 / Multi-View」；新增专属图标。用户在实现中追加要求菜单顺序放在角色三视图下方、改用与三视图相近的人物图标，并把背景改为三视图同款 `uniform solid gray background`；`order` 调整为 3，后续 preset 顺延。此确认不等同于授权提交或推送。）

> 本 Spec 为画布提示词目录新增「角色四视图」预设定义业务契约与验收标准。不复制 `AGENTS.md` 的通用规则，也不重复其它 Spec 的条款。

## 目标

在画布图片生成的预设菜单、图片节点工具条「创作」菜单中新增「角色四视图」条目，使用户可像现有「角色三视图」一样一键选用该提示词，生成一张包含大幅头肩照与正/侧/背三个服装视图的角色参考图。

## 范围

- 服务端提示词目录资源：`server/resources/prompt-template.json`。
- 服务端目录与单条模板接口：`GET /api/canvas/prompt-templates`、`GET /api/canvas/prompt-template?type=...`（仅复用，不改路由逻辑）。
- 前端预设菜单与令牌展开（复用现有实现，不新增业务流程）。
- 相关自动化断言更新。

## 非目标

- 不新增产品四视图或其它多视图预设。
- 不改生成模型、比例参数、图片节点或生成链路。
- 不改提示词目录的数据格式，不引入数据库表或迁移。
- 不修改 Docker 镜像入口脚本的播种策略；仅在交付说明中提示已有数据卷需要同步文件。

## 术语与已验证事实

- 「四视图」在本 Spec 中特指参考项目的 `character_four_view` 构图：**左侧一张大幅正面头肩肖像 + 右侧颈线以下正、90° 正侧、背三个服装视图**，横向一条、不是 2×2 宫格，也不是四个全身视角。证据：`G:\open-ai-canvas-main\backend\internal\tools\seed\tools.json:1542-1554`。
- NoxreaOne 现有提示词目录是文件资源 `server/resources/prompt-template.json`，由 `server/http/routes/canvas.ts:65-67` 通过 `loadJson` 加载；`GET /api/canvas/prompt-templates` 只返回 `kind === "preset"` 条目并按 `order` 排序（`server/http/routes/canvas.ts:73-89`）。
- 前端从同一接口取目录，`target: "image"` 条目自动进入图片生成面板与图片节点工具条「创作」菜单；未知 id 的图标回退为 `Wand2`（`web/src/features/canvas/shared/prompt-presets.ts:62-76`）。
- 服务端测试硬编码了全部 preset id 与 order：`server/__tests__/services/canvas/prompt-template.test.ts:23-30`、`server/__tests__/http/routes/canvas.test.ts:41-43,166`。
- `server/resources/prompt-template.json` 中模板文本必须为英文（测试断言：`server/__tests__/services/canvas/prompt-template.test.ts:33`）。
- 当前仓库不存在角色四视图预设或相关源码；源码中的「四宫格」是分镜、「四视角截图」是全景截图，均不相关。

## 业务规则

### 1. 四视图定义

新增条目的 `template` 必须使用下列英文提示词，不得翻译或做其它改写。文字以参考项目 `tools.json:1547` 为基础，唯一差异是按用户 2026-12-05 要求把背景改为三视图现有的 `uniform solid gray background`（见 `server/resources/prompt-template.json` 的 `characterFaceThreeView`、`characterThreeView`），不再使用 `neutral backdrop`：

```text
Create ONE landscape character reference sheet of the same subject. Use four views in a single horizontal strip, never a 2x2 grid. LEFT, about 40% of the sheet: one large frontal head-and-shoulders portrait, from crown to collarbones, with the entire head, hair silhouette and face clearly readable. This is the only head anywhere on the sheet. RIGHT, the remaining 60%: three equal-width wardrobe views, in this exact order: front, true 90-degree side, back. Frame each from the base of the neck to the soles of both shoes. Use a clean photographic crop at the neckline, like a wardrobe catalogue: the head is simply outside each frame, not removed from the body. No faces, hair or head silhouettes in the three right panels. Align necklines and soles across all three; keep the feet fully visible.

Use the source character as the identity and wardrobe reference. Match facial structure, age, skin tone, body proportions, garment construction, colors, materials, shoes and asymmetric accessories; do not mirror left and right. Keep the same relaxed pose, uniform solid gray background, soft even light and the source's rendering style. No secondary portraits, duplicate limbs, captions, labels, frames or watermark.
```

### 2. 目录条目契约

1. `id` 使用 `characterFourView`；`kind` 为 `preset`；`target` 为 `image`。
2. `label` 使用中文「角色四视图」/ 英文 `Character Four-View`；`description` 使用中文「左侧大幅头肩照，右侧颈线以下正、侧、背三面并排」/ 英文 `Large head-and-shoulders portrait plus neck-to-toe front, side and back views`。
3. `group` 使用现有 `view` 组；为满足「放在角色三视图下面」的菜单顺序要求，`order` 为 `3`（紧随 `characterThreeView` 的 `2`），既有 `productThreeView` 及之后的 preset 顺序整体 +1。
4. 参考项目的 `ratio: "16:9"` 不写入本目录：NoxreaOne 目录无比例字段，比例由生成参数控制。

### 3. 分组展示

`view` 组的中英文标签由「三视图 / Three-View」改为「多视图 / Multi-View」，使四视图与三视图同组时名称不冲突。该改动只影响菜单分组标题，不改 `group.id`、`column` 或 `order`。

### 4. 图标

新增 `CharacterFourViewIcon`，在 `web/src/components/ui/AppIcon.tsx` 导出，并在 `web/src/features/canvas/shared/prompt-presets.ts` 建立 `characterFourView` 映射；图标采用与 `CharacterThreeViewIcon` 相近的填充人物/头像风格（左侧头肩、右侧三栏身体视图），遵循 `currentColor`、`className`、`style` 契约。

### 5. 提交与展开

新条目与其它 preset 完全一致：选择后写入 `@[preset:characterFourView]` 令牌或在有源图时派生节点；提交前由既有 `expandPresetTokens` 展开为规则 1 的完整英文提示词。不得为新条目添加特殊分支。

## 技术影响

- `server/resources/prompt-template.json`：新增一条 `entries`，并按规则 3 决定是否改 `groups[0].label`。
- `server/__tests__/services/canvas/prompt-template.test.ts`：更新 id 列表与 order 数组。
- `server/__tests__/http/routes/canvas.test.ts`：更新 `selectableIds` 与 order 数组。
- `web/src/components/ui/icons/canvas/CharacterFourViewIcon.tsx`、`web/src/components/ui/AppIcon.tsx`、`web/src/features/canvas/shared/prompt-presets.ts`：仅在规则 4 选「推荐」时改动。
- 无 Prisma schema、无迁移、无接口形状变化；服务端路由与前端菜单组件无需修改。
- 部署提示：`docker-entrypoint.sh:118-125` 以 `cp -rn` 播种资源，已有 `/data/resources/prompt-template.json` 的数据卷不会被镜像内新文件覆盖；升级已有部署时需同步更新该文件。此项仅作为交付说明，不在本 Spec 中改部署脚本。

## 异常与边界

- 模板文本保持纯英文，避免触发现有中文断言。
- `order: 3` 与既有 1、2 不冲突；服务端排序与前端 target 投影均保序，既有 3–11 顺延为 4–12。
- 若目录未加载或条目被禁用，现有 `expandPresetTokens` 会拒绝提交并显示「Preset unavailable」；新条目不绕过该保护。
- 文档中「四视图」仅指规则 1 的构图；不得据此新增「前/后/左/右」或「四个全身视角」的隐含语义。

## 验收标准

1. `GET /api/canvas/prompt-templates` 返回 `characterFourView` 条目，字段满足规则 2，且 `template` 与规则 1 逐字一致。
2. `GET /api/canvas/prompt-template?type=characterFourView` 返回同一模板全文。
3. 图片生成面板与图片节点「创作」菜单的 `view` 组可见「角色四视图」；文本生成面板不可见。
4. 在图片生成面板选择该预设后，令牌可正确生成、chip 显示正常、提交时展开为规则 1 的全文；不出现「预设已移除」。
5. 服务端 `prompt-template.test.ts` 与 `canvas.test.ts` 更新后通过；相关类型检查/lint 不因本改动失败。
6. 若选择规则 4 推荐项，新图标在明暗主题下均可见且不改变菜单布局；若选择回退项，菜单显示 `Wand2` 图标。

## 已确认决策

1. 四视图语义采用规则 1 的「一大头肩 + 三服装视图，而非四个全身视角」，提示词按参考项目照搬；用户追加要求后背景改为与三视图一致的 `uniform solid gray background`。
2. 采用规则 2 的 id、双语标签与描述；用户追加要求后，`order` 最终为 `3`。
3. 分组按规则 3 改为「多视图 / Multi-View」。
4. 图标按规则 4 新增专属 `CharacterFourViewIcon`，不使用 `Wand2` 回退；用户追加要求改为与三视图相近的人物风格图标。

## 当前状态

- 2026-12-05：用户明确回复「按推荐确认并实现」，状态由待确认转为已确认；实现与验证尚未开始。
- 2026-12-05：只读调查完成。已验证现有目录、接口、前端菜单链路、硬编码测试与参考项目提示词位置；已确认仓库内无同名预设、无数据库迁移需求。

## 实现与验证记录（2026-12-05）

- 已在 `server/resources/prompt-template.json` 新增 `characterFourView`，位于 `characterThreeView` 之后（`order: 3`），后续 preset 顺序顺延；`view` 组更名为「多视图 / Multi-View」。
- 模板以参考项目为基础，按用户要求将 `neutral backdrop` 改为现有三视图使用的 `uniform solid gray background`；其余约束未改动。
- 已新增人物风格 `CharacterFourViewIcon` 并从 `AppIcon` 导出、在 `prompt-presets.ts` 建立映射；未复用 `Wand2` 兜底。
- 已更新两个服务端硬编码目录测试：新增四视图 id、新顺序、分组标题、背景约束与单条模板接口断言。
- 验证通过：服务端相关测试 2 文件/30 用例；`npm run lint:server`、`npm run typecheck`、`npm -w web run lint`（仅存量 6 个 `<img>` warning）；web 相关测试 4 文件/59 用例；`git diff --check` 无输出。
- 未完成的验证：浏览器预览因 3000 端口被另一个聊天的 dev server 占用而无法启动，本会话未做浏览器走查。全量 web 测试存在 7 个文件/18 个用例失败；已在 stash 掉本次改动后的干净树上复核 `DirectorOverlay.test.tsx`、`canvas-clipboard-format.test.ts`，同类失败仍存在，属于本次改动前已有的问题，未修改这些无关文件。
- 未提交、未推送；Spec 保持「已确认」，待用户完成浏览器走查并授权提交后再按项目规则改为「已实现」。
