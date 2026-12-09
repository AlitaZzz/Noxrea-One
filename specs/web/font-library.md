# Web 共享字体库（Font Library）

状态：已实现（2026-12-09 用户验收并确认改为「已实现」；实现与验证结果见「当前状态」。）

> 本文是 Web 共享字体库的权威 Spec：字体目录、授权核验、共享加载/构建与目录维护规则由本文定义；时间线文本 Spec 仅保留默认字体、文本样式请求、回退诊断/generation、导出就绪与选择器预览等时间线专有规则，并引用本文。2026-12-09 用户确认后，原 [canvas-timeline-text-track.md](../canvas/timeline/canvas-timeline-text-track.md) 业务规则 §5 中的通用字体规则已迁入本文。

## 目标

1. 将字体目录、字体资产注入、字体就绪与预览加载从时间线 feature 抽出为 Web 共享能力，供时间线及其它前端功能复用。
2. 共享层与时间线解耦：共享代码、资产路径、构建脚本和 i18n key 不再带 `timeline` 命名；时间线只保留默认字体、文本样式请求、回退诊断与 generation 等专有语义。
3. 保持现有字体产品能力不变：40 个字体目录、同源自托管、按需加载、许可证校验、预览可见行懒加载、预览/导出字体就绪与回退行为均不改变。
4. 为多用户公网部署建立明确边界：字体资产可安全缓存与失效；新增字体不破坏已持久化的字体 ID；共享层不允许运行期外部字体或用户上传。

## 范围

### 本 Spec 覆盖

1. 新增共享模块 `web/src/lib/fonts/`：目录、资产、加载、预览与公共入口。
2. 构建脚本由 `web/scripts/sync-timeline-fonts.mts` 迁移为 `web/scripts/sync-fonts.mts`；输出由 `web/public/fonts/timeline/<token>/` 迁移为 `web/public/fonts/<token>/`；日志、许可证标题与 `.gitignore` 同步更新。
3. 字体标签 i18n 由 `timeline.text.font.*` / `timeline.text.fontGroup.*` 迁移为 `fonts.family.*` / `fonts.group.*`；时间线 UI 自有 key 保留。
4. 时间线适配：新增/保留时间线字体包装层；`FontSelect`、文本排版、栅格化、渲染与导出改为从共享模块导入。
5. 测试、架构边界、构建校验、部署与验收标准。

### 非目标

1. 不改变当前 40 个字体清单、分组、授权排除项或字体选品；不新增字体。
2. 不改变文本轨、文本片段、排版、渲染、预览合成与导出的业务规则。
3. 不做用户上传、运行期字体目录、管理端字体库或外部网络字体。
4. 不把 `FontSelect` 抽成通用选择器；只有出现第二个真实使用方后再评估。
5. 不做时间线文档数据迁移；`fontFamily` 持久化 ID 保持不变。
6. 不实现 CDN、字体子集化算法或新的字体包获取流程；继续使用现有构建期 vendoring 与 Fontsource/官方包。

## 业务规则

### 1. 共享归属与依赖边界

1. 字体目录、资产注入、加载与预览的唯一实现位于 `web/src/lib/fonts/`。时间线及其它 feature 只能通过共享公共入口使用，不得保留第二份字体目录或加载实现。
2. 共享层属于 `shared`，禁止导入 `app/*`、`features/*`、`entities/*`、`providers/*`；依赖方向遵守 [web-module-contracts.md](web-module-contracts.md) 与 `web/AGENTS.md`。
3. 共享层不包含时间线业务语义：不得读取 `TimelineTextStyle` / `TimelineTextRangeStyle`，不得记录 `timeline.textFontFallback`，不得提升时间线 generation，不得定义时间线默认字体。
4. 时间线专有实现保留在 `web/src/features/canvas/timeline/text/`：`timelineTextFontRequestsOf`、回退诊断、generation、默认字体 `inter`、字体选择器 UI、文本布局/栅格化/渲染/导出字体就绪。

### 2. 命名与单一来源

1. 共享模块、导出名、资源路径、构建脚本、日志与许可证文档不得出现 `timeline`。推荐命名：
   - 目录：`web/src/lib/fonts/`
   - 脚本：`web/scripts/sync-fonts.mts`
   - 资源：`/fonts/<token>/index.css`
   - 日志：`[sync-fonts]`
   - 许可证：`web/FONT_LICENSES.md`，标题「字体许可证」
2. 字体目录是唯一白名单与唯一数据源：`FONT_FAMILIES` 是共享目录内部数据源，公共入口导出 `FontFamily`、`FontEntry`、`fontGroups()` 等派生 API；构建脚本直接读取目录内部数据，运行时不得复制清单。
3. 时间线专有名称保留：`timelineTextFontRequestsOf`、`timeline.textFontFallback`、`DEFAULT_TIMELINE_TEXT_FONT_FAMILY`、`data-timeline-font-preview` 等只属于时间线的名称不变。
4. 字体 `id` 是文档中的持久化标识，`token` 是资产目录名。当前 40 个条目的 `id` 与 `token` 相同，均为既有 kebab-case 值（例如 `noto-sans-sc`、`inter`）；本次迁移不得改变两者。持久化值由时间线文档保存，只增不改规则见 §9.3；新增/重命名 `id` 或 `token` 需要独立的数据迁移 Spec。

### 3. 无兼容层

1. 不保留旧通用导出：`TIMELINE_TEXT_FONT_GROUP_ORDER`、`TIMELINE_TEXT_FONT_GROUP_LABEL_KEYS`、`TIMELINE_TEXT_FONT_FAMILIES`、`TimelineTextFont*` 类型，以及 `timelineTextFontEntry` / `timelineTextFontStack` / `timelineTextFontFaceFamily` / `timelineTextFontWeights` / `timelineTextFontSupportsStyle` / `timelineTextFontNearestWeight` / `timelineTextFontGroups` / `timelineTextFontStylesheetUrl` / `timelineTextFontPreview*` 等旧通用函数；同时不保留旧路径 `/fonts/timeline/*`、旧 i18n key `timeline.text.font.*` / `timeline.text.fontGroup.*`、旧 DOM 标记 `data-timeline-text-font`、旧脚本名或旧日志名。时间线专有的 `timelineTextFontRequestsOf`、`timelineTextFontGeneration`、`DEFAULT_TIMELINE_TEXT_FONT_FAMILY` 与 `TIMELINE_TEXT_FONT_SIZE_*` 不属于旧通用导出，继续保留。
2. 所有调用方、测试、构建脚本、文档与 Spec 在一次变更中同步迁移；不得通过 alias、re-export、旧路径转发或双写维持兼容。
3. 时间线文档中已持久化的 `fontFamily` 值保持不变，因此不产生数据迁移；这只是数据稳定性，不是代码兼容层。

### 4. 职责拆分

1. 共享加载器只负责：注入字体样式表、等待 `document.fonts.load`、按 `fontFamily` / `spec+text` 去重与缓存、返回成功/失败。它不记录业务诊断、不提升 generation、不决定回退策略。
2. 时间线包装层负责：从块级样式与选区样式推导字体请求、调用共享加载器、失败时每个字体族记录一次 `timeline.textFontFallback`、提升 generation 使布局/位图缓存失效、提供测试 reset。
3. 预览加载由共享预览模块负责：注入同一字体样式表、等待样本文本、按字体缓存；失败静默，不记录 `timeline.textFontFallback`、不提升 generation、不影响文档字体请求。
4. 共享加载器在 `document` 或 `FontFace` 不可用时视为无需等待（单字体/批量加载返回成功）；预览在同样环境返回失败（无法预览），不得抛异常。
5. 加载失败结果在本次会话内缓存，不自动重试；下一次页面加载重新尝试。成功注入的样式表在会话内复用，不重复插入 `<link>`。

### 5. 选择器与预览

1. `FontSelect` 仍属于时间线 feature；它使用共享目录、共享预览模块与共享字体栈；分组、可见行懒加载、样本揭示、限高与定位等行为沿用 [canvas-timeline-text-track.md](../canvas/timeline/canvas-timeline-text-track.md) §5.2 第 5 条与确认决策 10，不在本 Spec 重复。
2. 只有出现第二个真实使用方时，才评估把字体选择器抽到共享 UI 层；不得为“以后可能用”提前建立通用选择器公共 API。
3. 预览样本的选择、字重与失败隐藏行为沿用 [canvas-timeline-text-track.md](../canvas/timeline/canvas-timeline-text-track.md) §5.2 第 5 条与确认决策 10；共享预览模块只提供通用加载机制，不定义产品文案或选择器布局。

### 6. i18n 与许可证

1. 字体标签使用共享命名空间 `fonts.family.<id>`（每个目录字体一个）与 `fonts.group.<category>`（每个分组一个），数量与本 Spec §10.1 的目录一致；必须同时存在于 `zh-CN` 与 `en-US`，且非空；标签不得等于内部 `id`。
2. 时间线 UI 文案（如 `timeline.text.fontFamily`、`timeline.text.mixed`）保留在 `timeline.text.*`，不因字体目录迁移而改变。
3. `web/FONT_LICENSES.md` 由构建脚本根据共享目录生成/校验，标题改为「字体许可证」；许可证与来源必须逐项可追溯，未核验或不允许再分发的字体不得进入目录。
4. 字体授权与排除项见本 Spec §10.2；目录只增不改见 §9.3；时间线只保留文档持久化值与数据迁移规则。

### 7. 资产所有权与构建

1. `web/scripts/sync-fonts.mts` 是 `web/public/fonts/` 的唯一写入者；其它脚本、feature 或运行期代码不得向该根目录写入字体资产。
2. 构建脚本在 `predev` / `prebuild` 中运行，顺序为 `sync-signalsmith-worklet.mjs` 之后；构建期从固定版本的 Fontsource/官方包复制 CSS 与 WOFF2，输出 `web/public/fonts/<token>/`。字体资产在构建期确定，构建产物必须自包含，不得在运行时从 Google Fonts/CDN 拉取。
3. 生成目录 `web/public/fonts/` 由 `.gitignore` 忽略；`web/FONT_LICENSES.md` 纳入版本控制。
4. 构建校验：token/id 唯一、40 个字体（12 中文 + 28 非中文）与 9 个分组、包版本、声明的字重/样式都有对应 face、字体文件同源且可访问、许可证与来源可追溯；校验失败阻断构建。必须先校验后写入/清理，任一失败退出非零，不删除已有有效资产。
5. 复制必须幂等：内容未变化时不重写文件；重复执行应报告 0 写入。构建脚本清理不再计划的 token 目录；产品目录本身只做加法（§9.3），不得借清理删除仍被引用的 token。
6. 运行期禁止外部网络字体；CSS 与字体文件必须同源。CJK 字体体积大，新增中文族必须单独评估体积与 unicode-range 分片；优先使用 Fontsource 的 CJK 分片包，非 Fontsource 字体在构建期完成子集化，不得直接发布完整 TTF。

### 8. 缓存与部署

1. 字体资源必须支持安全失效：不得在无版本 URL 上配置不可变长缓存。当前迁移采用稳定路径 `/fonts/<token>/`，部署层必须对 `/fonts/*` 使用可重新验证的缓存（ETag/revalidate），不得设置 `immutable`。
2. 若未来引入 CDN 或长缓存，必须升级为版本化 URL（版本化目录或查询参数），并保证已打开页面在发布后仍能加载其引用的旧版本资源；旧版本清理策略需单独确认。
3. `web/public/fonts/` 是构建产物；部署必须先执行 `npm run build`（触发 `prebuild`）或等价的同步脚本，再启动 `next start`。Docker 镜像必须包含生成后的字体目录。
4. 字体资产体积（当前构建记录约 52.1 MiB）是部署体积，不是单用户下载量；运行期只请求实际使用的字体 CSS 与命中的 unicode-range 分片。

### 9. 扩展与维护

1. 维护主体：字体目录只由开发者维护；用户只能选择目录内字体，不能上传、新增、删除或替换字体。本 Spec 不实现用户上传、运行期字体目录、管理端字体库或外部网络字体。
2. 新增字体步骤：先核验许可证允许自托管、子集化/格式转换与再分发；在目录增加条目（token、字体族名、字重/样式、类别、回退栈、许可证、来源）；在中英文 i18n 增加标签并加入分组；更新构建校验、回归测试与 `FONT_LICENSES.md`；重新构建部署。不修改文档 schema，不做数据迁移。
3. 目录只做加法：不得重命名、复用或删除既有 `id` / token；既有文档不受影响，不需要数据迁移。新 token 需要包含该条目的应用版本才能解析；更早版本按未知 token 拒绝。需要重命名时另立数据迁移 Spec。
4. 若以后要求不发版扩展字体，另立「运行时字体清单」或「用户上传字体」Spec；不得以动态 CSS family、外部 CDN 或运行期目录绕过当前契约。

## 字体目录（40 个）

### 10.1 目录清单

字体目录是 `fontFamily` 的唯一白名单。首版 40 个 token，中文优先：

- 中文黑体/无衬线（3）：`noto-sans-sc`（思源黑体）、`wdxl-lubrifont-sc`（WDXL Lubrifont SC）、`smiley-sans`（得意黑）
- 中文宋体/衬线（2）：`noto-serif-sc`（思源宋体）、`zcool-xiaowei`（站酷小薇）
- 中文手写/楷体（5）：`lxgw-wenkai`（霞鹜文楷）、`ma-shan-zheng`（马善政毛笔楷书）、`zhi-mang-xing`（志莽行书）、`long-cang`（龙藏体）、`liu-jian-mao-cao`（刘建毛草）
- 中文展示（2）：`zcool-kuaile`（站酷快乐体）、`zcool-qingke-huangyou`（站酷庆科黄油体）
- 无衬线（9）：`inter`（Inter）、`dm-sans`（DM Sans）、`montserrat`（Montserrat）、`poppins`（Poppins）、`lato`（Lato）、`roboto`（Roboto）、`open-sans`（Open Sans）、`work-sans`（Work Sans）、`space-grotesk`（Space Grotesk）
- 衬线（6）：`playfair-display`（Playfair Display）、`lora`（Lora）、`merriweather`（Merriweather）、`dm-serif-display`（DM Serif Display）、`fraunces`（Fraunces）、`abril-fatface`（Abril Fatface）
- 展示（6）：`bebas-neue`（Bebas Neue）、`anton`（Anton）、`oswald`（Oswald）、`archivo-black`（Archivo Black）、`alfa-slab-one`（Alfa Slab One）、`staatliches`（Staatliches）
- 手写（4）：`caveat`（Caveat）、`dancing-script`（Dancing Script）、`pacifico`（Pacifico）、`lobster`（Lobster）
- 等宽（3）：`jetbrains-mono`（JetBrains Mono）、`roboto-mono`（Roboto Mono）、`space-mono`（Space Mono）

合计 12 个中文 + 28 个非中文 = 40 个 token；全部为 SIL OFL-1.1（2026-12-08 已逐项核验，见 `FONT_LICENSES.md`）。选择器先展示「中文」分组，中文内部按黑体/宋体/手写/展示排序；非中文按无衬线/衬线/展示/手写/等宽分组。中文标签在 zh-CN 使用中文名称（如「思源黑体」），en-US 至少保留可识别的英文名或中英并列，不得只显示内部 token。

### 10.2 授权核验与排除项

授权核验排除（2026-12-08）：`alibaba-puhuiti`、`harmonyos-sans`、`misans`、`opposans`、`dingtalk-jinbuti` 的许可证不允许自托管与子集化，不得加入目录：阿里巴巴普惠体官方声明禁止上传/转载及修改/转换；HarmonyOS Sans 仅允许未修改副本随软件再分发并禁止修改；MiSans 官方许可禁止改编/二次开发及再分发字体文件；OPPOSans 禁止改编/二次开发及提供其他下载渠道；钉钉进步体仅限指定官方渠道。若取得版权方书面许可，须先更新本 Spec 与许可证清单。

含 Reserved Font Name 的字体不得以原名称发布自行修改或子集化的版本，除非许可证给出额外许可。本期 `smiley-sans` 使用官方发布的 WOFF2（与 Fontsource 包内文件一致），`lxgw-wenkai` 使用官方 OFL 附加许可明确允许的 Web 子集化；其余字体使用 Fontsource 已发布文件，不自行改名或再子集化。

### 10.3 条目字段与构建约束

每个条目至少声明：token、字体族名、可加载字重与样式、类别（`chinese-sans` / `chinese-serif` / `chinese-handwriting` / `chinese-display` / `sans-serif` / `serif` / `display` / `handwriting` / `monospace`）、回退栈、许可证与来源。许可证与来源必须逐项核验并写入清单；未核验或不允许再分发的字体不得进入目录。

可变字体优先；非可变字体只提供其真实存在的字重。CJK 字体体积大，新增中文族必须单独评估体积与 unicode-range 分片；优先使用 Fontsource 的 CJK 分片包，非 Fontsource 字体在构建期完成子集化，不得直接发布完整 TTF。

## 接口契约

### 1. 模块结构

```text
web/src/lib/fonts/
  index.ts     // 共享公共入口，显式命名导出
  catalog.ts   // 字体目录、类型、分组、字重/样式助手、校验
  assets.ts    // 字体样式表 URL 与 <link> 注入
  loader.ts    // ensureFont / ensureFonts，纯加载与缓存
  preview.ts   // 预览样本、预览就绪与缓存
```

### 2. 公共类型与函数

```ts
export type FontStyle = "normal" | "italic";
export type FontWeight = 100 | 200 | 300 | 400 | 500 | 600 | 700 | 800 | 900;
export type FontFamily = (typeof FONT_FAMILIES)[number]["id"];
export type FontCategory =
  | "chinese-sans" | "chinese-serif" | "chinese-handwriting" | "chinese-display"
  | "sans-serif" | "serif" | "display" | "handwriting" | "monospace";

export interface FontEntry {
  id: FontFamily;
  token: string;
  family: string;
  stack: string;
  category: FontCategory;
  variable: boolean;
  weights: readonly FontWeight[];
  styles: readonly FontStyle[];
  labelKey: `fonts.family.${string}`;
}

export interface FontGroup {
  category: FontCategory;
  labelKey: `fonts.group.${string}`;
  fonts: readonly FontEntry[];
}

export interface FontRequest {
  fontFamily: FontFamily;
  fontWeight: number;
  fontStyle: FontStyle;
  fontSize: number;
  text: string;
}

export function isFontFamily(value: unknown): value is FontFamily;
export function fontEntry(id: FontFamily): FontEntry;
export function fontStack(id: FontFamily): string;
export function fontFaceFamily(id: FontFamily): string;
export function fontNearestWeight(id: FontFamily, weight: number): number;
export function fontSupportsStyle(id: FontFamily, style: FontStyle): boolean;
export function fontGroups(): readonly FontGroup[];
export function validateFontCatalog(): void;

export function ensureFontStylesheet(id: FontFamily): Promise<boolean>;
export function ensureFont(request: FontRequest): Promise<boolean>;
export function ensureFonts(requests: readonly FontRequest[]): Promise<boolean>;

export function fontPreviewSample(id: FontFamily): string;
export function ensureFontPreview(id: FontFamily): Promise<boolean>;
export function isFontPreviewReady(id: FontFamily): boolean;
```

1. 公共入口 `index.ts` 只做显式命名导出，不使用 `export *`；内部文件之间可以使用相对导入。
2. `fontEntry` 对未知 id 抛出错误；调用方必须在解析/入口处校验，不得把未知 id 传给加载器。
3. `FontEntry` 的包名、CSS 文件、许可证、来源等构建字段可以保留在目录内部；公共接口至少提供上述字段。消费者不得依赖构建内部字段。
4. 测试专用 reset（`resetFontAssetStateForTests`、`resetFontLoaderStateForTests`、`resetFontPreviewStateForTests`）只供测试使用，不属于产品公共 API；可由内部模块导出。

### 3. 时间线包装接口

```ts
export type TimelineTextFontRequest = FontRequest;

export function timelineTextFontRequestsOf(input: {
  readonly text: string;
  readonly style: TimelineTextStyle;
  readonly ranges?: readonly TimelineTextRangeStyle[];
}): TimelineTextFontRequest[];

export function timelineTextFontGeneration(): number;

export function ensureTimelineTextFont(
  request: TimelineTextFontRequest,
): Promise<boolean>;

export function ensureTimelineTextFonts(
  requests: readonly TimelineTextFontRequest[],
): Promise<boolean>;

export function resetTimelineTextFontStateForTests(): void;
```

1. 包装层位于 `web/src/features/canvas/timeline/text/`，负责调用共享 `ensureFont` / `ensureFonts` 并在失败时记录一次 `timeline.textFontFallback`、提升 generation。
2. 包装层保留当前去重语义：块级样式 + 各选区叠加后的 `fontFamily + fontWeight + fontStyle` 唯一；请求的 `text` 使用片段文本。
3. 时间线默认字体 `DEFAULT_TIMELINE_TEXT_FONT_FAMILY = "inter"` 留在时间线模型/默认值；共享目录不提供跨功能默认字体。

### 4. 资产 URL

```text
/fonts/<token>/index.css
/fonts/<token>/files/<fontsource-or-official-file>.woff2
```

1. 共享 `assets.ts` 只拼接 `/fonts/<token>/index.css`，不得包含 `/timeline`。
2. 样式表 `<link>` 标记为 `data-font-stylesheet="<id>"`；时间线预览的 `data-timeline-font-preview` 属于 UI 层，保持不变。
3. 若未来采用版本化 URL，统一改为 `/fonts/<fontAssetVersion>/<token>/...`；加载器、构建脚本与测试同步更新，不保留旧路径。

## 数据流

1. **构建期**：`web/src/lib/fonts/catalog.ts` + 已安装字体包 → `sync-fonts.mts` 校验 → 复制 CSS/WOFF2 到 `web/public/fonts/<token>/` → 生成/更新 `web/FONT_LICENSES.md`。
2. **运行期文档字体**：时间线文本样式 → `timelineTextFontRequestsOf` → `ensureTimelineTextFonts` → 共享 `ensureFonts` → 注入 `/fonts/<token>/index.css` → 浏览器加载命中 unicode-range 的 WOFF2 → `document.fonts.load` 成功 → 布局/绘制。
3. **运行期预览**：字体选择器可见行 → `ensureFontPreview` → 共享样式表注入 → 样本文本字形就绪 → 揭示样本；失败只隐藏样本。
4. **失败路径**：共享加载器返回 `false` → 时间线包装层记录一次 `timeline.textFontFallback`、提升 generation → 绘制使用目录回退栈；预览失败不进入该路径。

## 异常与边界

1. 构建期目录不合法、包版本/face/资产/许可证不一致：构建失败，退出非零，不产生半成品；不得吞掉错误继续发布。
2. 未知字体 id：解析/入口处拒绝；`fontEntry` 抛错。不得在运行期回退到任意 CSS family。
3. 字体样式表加载失败：共享加载器缓存 `false`；时间线回退并记录一次诊断；预览静默隐藏样本；本次会话不自动重试。
4. `document.fonts.load(spec, text)` 因文本无该字体字形返回空数组：必须再用默认字符探测 face 是否存在；face 可用则视为成功，不得误报回退。
5. 字体不支持请求的字重/样式：调用方必须先用 `fontNearestWeight` / `fontSupportsStyle` 归一化；共享加载器不静默改写请求。时间线选择器的现有复位/就近规则不变。
6. 服务端/无 `document`/无 `FontFace`：单字体与批量加载返回成功（无需等待）；预览返回失败（不可预览）；不得在模块加载期访问 DOM。
7. 同一字体被多个消费者请求：共享层按 `fontFamily` 复用同一个样式表 Promise 与 `<link>`；按 `spec+text` 复用加载 Promise，避免重复网络请求。
8. 预览与文档加载并发：两者共享样式表，但加载缓存与失败处理隔离；预览失败不得污染文档字体状态或 generation。
9. 发布与缓存：稳定路径不得配置不可变长缓存；已打开页面不得因发布删除其仍需加载的字体资源。采用版本化 URL 时必须保留必要的旧版本。
10. 测试 reset 只清理内存缓存与注入的 `<link>`，不得修改文档数据或全局持久化状态。

## 技术影响

| 模块 | 变更 |
| --- | --- |
| 新增 `web/src/lib/fonts/*` | 共享目录、资产注入、加载、预览与公共入口 |
| `web/src/features/canvas/timeline/text/font-catalog.ts` | 迁移到共享目录；删除时间线命名的类型/函数 |
| `font-assets.ts` / `font-loader.ts` / `font-preview.ts` | 通用部分迁入共享；时间线包装层保留回退/generation/请求推导 |
| `FontSelect.tsx` / `TextFields.tsx` / `TextInlineEditor.tsx` | 改为从共享入口导入；UI 与 i18n 时间线 key 保留 |
| `text-layout.ts` / `text-rasterizer.ts` / `text-renderer.ts` / `export/render.ts` / `model.ts` | 更新字体类型与辅助函数导入 |
| `web/scripts/sync-fonts.mts` | 由 `sync-timeline-fonts.mts` 迁移；输出 `public/fonts/<token>/`；日志/许可证标题通用化 |
| `web/package.json` | `predev` / `prebuild` 改用新脚本 |
| `web/src/lib/i18n/zh-CN.json` / `en-US.json` | 40 个字体标签 + 9 个分组标签迁到 `fonts.*` |
| `.gitignore` | `web/public/fonts/` |
| `web/FONT_LICENSES.md` | 标题通用化；内容由共享目录生成/校验 |
| 测试 | 字体目录/资产/加载/预览测试迁移或拆分；时间线包装、i18n、架构边界与选择器测试更新 |
| Spec | 本 Spec；迁移完成后更新时间线文本 Spec 与技术影响表 |

## 验收标准

1. **共享边界**：`web/src/lib/fonts/*` 不导入 `app/*`、`features/*`、`entities/*`、`providers/*`；架构测试与 ESLint 通过。
2. **命名**：共享模块、资源路径、构建脚本、日志与许可证标题不含 `timeline`；时间线专有名称仍只出现在时间线 feature/包装层。
3. **目录**：目录与本 Spec §10.1 一致（40 个：12 中文 + 28 非中文；9 个分组）；id/token 唯一；两个语言均有与目录条目/分组数量一致的 `fonts.family.*` / `fonts.group.*` 非空标签；未知 id 被拒绝。
4. **构建**：`sync-fonts.mts` 在 `predev` / `prebuild` 成功执行；生成 `web/public/fonts/<token>/` 与 `web/FONT_LICENSES.md`；重复执行 0 写入；校验失败时构建失败且不破坏已有资产；生成目录被 `.gitignore` 忽略。
5. **运行期加载**：只加载实际使用的字体；打开选择器只加载可见行预览；选择字体只请求该字体 CSS 与命中 unicode-range 分片；不访问网络字体；字体样式表与加载 Promise 去重。
6. **回退与预览**：时间线回退与 generation 按 [canvas-timeline-text-track.md](../canvas/timeline/canvas-timeline-text-track.md) §5.2 第 2–3 条；共享层额外要求空字形数组不被误判为失败、预览失败不污染文档字体状态且不提升 generation（§4.3、§4.5）。
7. **时间线行为不变**：字体选择器 9 组 40 项、中文标签、字重就近、斜体复位、背景/描边/阴影、预览/导出字体就绪与纯文本导出均按 [canvas-timeline-text-track.md](../canvas/timeline/canvas-timeline-text-track.md) §5.2 与验收 8/9/11/14 通过。
8. **无兼容残留**：仓库中不存在旧导出、旧路径、旧 i18n key、旧 DOM 标记、旧脚本名或旧日志名（生成产物与历史 Spec 记录除外）；所有调用方已迁移。
9. **缓存与部署**：`/fonts/*` 未配置不可变长缓存；部署先 build/sync 再 start；Docker 镜像包含生成的字体目录；`next start` 可正确返回 CSS/WOFF2。
10. **自动化**：web Vitest（单 worker）、`tsc --noEmit`、ESLint、root Vitest、`npm run check:spec-links` 通过；新增/更新字体目录、资产、加载、预览、i18n 与架构边界测试。
11. **浏览器走查**：在 dev 环境完成字体选择器可见行加载、中文字体样本/标签、文档字体加载、回退路径（可用失败注入或单测覆盖）、文本预览/导出字体就绪；记录步骤与证据。

## 确认决策（2026-12-09）

用户确认「确认方案」，按以下推荐方案定稿：

1. **缓存/版本策略**：本次迁移保持稳定路径 `/fonts/<token>/` + 部署 revalidate；版本化 URL 与旧版本保留策略作为后续 CDN/长缓存升级项，不在本次实现。
2. **公共入口**：采用 `web/src/lib/fonts/index.ts` 作为唯一公共入口，内部文件之间可相对导入。
3. **字体规则迁移**：用户确认本 Spec 时立即将原时间线文本 Spec §5 的通用字体目录、授权、构建与维护规则迁入本文；时间线 Spec 改为引用。
4. **通用选择器**：本次不抽通用 `FontSelect`；等第二个真实使用方出现后再评估。
5. **共享加载器失败信号**：保持 `boolean` 返回值，不改为结果对象。
6. **字体包依赖位置**：字体包继续固定在 `web/package.json`，不抽独立 workspace 包。

### 迁移自时间线文本 Spec 的字体决策

- **字体目录（原决策 1）**：40 个 token（12 中文 + 28 非中文），自托管随应用同源发布，按需加载，附许可证与跨平台回退；运行时不访问网络字体。最终 12 个中文字体为 Noto Sans SC、WDXL Lubrifont SC、Smiley Sans、Noto Serif SC、ZCOOL XiaoWei、ZCOOL KuaiLe、ZCOOL QingKe HuangYou、LXGW WenKai、Ma Shan Zheng、Zhi Mang Xing、Long Cang、Liu Jian Mao Cao。
- **字体扩展方式（原决策 8）**：目录只增不改；新增字体通过字体文件/清单/许可证随版本发布，既有 token 不变、无需数据迁移；更早版本按未知 token 拒绝。字体目录只由开发者维护，用户不能上传、新增或删除字体；不做运行期字体目录或管理 UI。若以后要求不发版扩展，另立运行时字体清单或用户上传字体 Spec。
- **字体方案参考（原决策 9）**：架构与维护流程参考 OpenReel（自托管、单一清单、构建期 vendoring、按需加载、字体加载失败/缺失处理）；中文选品与目录形态参考即梦（开发者维护的固定中文目录，中文优先，不做用户上传）；不采用 OpenCut 的运行时 Google Fonts/千款字体方案。

## 后续评估

1. 引入 CDN/长缓存时，升级为版本化 URL，并确定旧版本保留期。
2. 第二个前端功能使用字体选择器时，评估是否抽取共享 UI 组件。
3. 若字体包被 Web 以外的运行端复用，再评估独立 workspace 包。

## 当前状态

- 2026-12-09 用户确认「确认方案」，状态改为「已确认」；开始实现。
- 迁移前实现：40 个字体目录、CSS 注入、加载与预览位于 `web/src/features/canvas/timeline/text/`；构建脚本为 `web/scripts/sync-timeline-fonts.mts`，输出 `web/public/fonts/timeline/<token>/`；i18n 为 `timeline.text.font.*` / `timeline.text.fontGroup.*`。
- 2026-12-09 实现完成并已提交（eb48c6b1）：新增 `web/src/lib/fonts/`（`catalog.ts` / `assets.ts` / `loader.ts` / `preview.ts` / `index.ts`）；删除时间线通用字体模块 `font-assets.ts` / `font-catalog.ts` / `font-preview.ts`；时间线保留 `text/font-loader.ts` 包装层、默认字体 `inter` 与 `FontSelect`；`FontSelect`、`TextFields`、`TextInlineEditor`、`text-layout.ts`、`text-renderer.ts`、`model.ts` 全部改用共享入口；`sync-fonts.mts` 输出 `public/fonts/<token>/`；40 个字体标签 + 9 个分组标签迁入 `fonts.*`；旧导出、旧路径、旧脚本、旧日志与旧 DOM 标记无残留。
- 已验证事实（2026-12-09）：
  - `id` / `token` 保持既有 kebab-case 值（如 `noto-sans-sc`、`inter`），未做数据迁移。
  - `npx tsx scripts/sync-fonts.mts` 生成 40 个字体、1,584 个文件、52.1 MiB；重复执行 0 写入。
  - 自动化：web Vitest 333 个文件 / 3,175 个用例通过（`--maxWorkers=1`）；`tsc --noEmit` 通过；web ESLint 0 error（6 个既有 `<img>` warning）；root server Vitest 串行 118 个文件 / 1,343 个用例通过（另有 3 个文件 / 14 个用例 skipped）；`check:spec-links` 通过（439 条链接 / 1,267 处路径引用）。
  - 浏览器走查（dev 项目 `mtxij9lscl5m0a`）：文本面板添加默认文本并打开字体选择器，得到 40 个选项 / 9 个分组；中文样本「永」、非中文样本「Aa」；打开时只对可见行注入预览 CSS（9 个 `<link>`，不是 40）；选择「思源黑体」后 combobox 显示「思源黑体」，注入 `/fonts/noto-sans-sc/index.css`，`document.fonts.check('16px "Noto Sans SC Variable"', '永')` 为 `true`、`document.fonts.status` 为 `loaded`。走查后删除文本轨，项目恢复为 1 视频轨 + 1 音频轨。
  - 迁移中间态的 HMR 曾在旧页面报 `isTimelineTextFontFamily is not defined`；刷新后不再出现，源码中已无该标识。
- 未验证 / 缺口：
  - 导出字体就绪与回退注入未做浏览器实弹复验，由单测覆盖（批量就绪、回退只诊断一次、generation）。
  - 未执行生产构建与部署；`/fonts/*` 的 revalidate 缓存头、Docker 镜像包含生成目录、`next start` 返回 CSS/WOFF2 均未验证。`sync-fonts.mts` 已手动运行，`predev` / `prebuild` 仅确认脚本接线。
  - root 全量测试第一次并行运行时 `server/__tests__/crud/user.test.ts` 的「并发首注册」失败 1 次；隔离运行与 `--maxWorkers=1` 全量运行均通过，判定为负载相关抖动，未定位到代码缺陷。
  - 2026-12-09 用户验收并确认改为「已实现」；实现代码已随 eb48c6b1 提交并推送至 main；未验证条目保留为已知缺口，不阻塞「已实现」。

## 相关文档与 Spec

- [canvas-timeline-text-track.md](../canvas/timeline/canvas-timeline-text-track.md)：时间线文本轨；其 §5 只保留时间线专有字体规则并引用本文，通用字体目录/授权/构建/维护规则以本文为准。
- [web-module-contracts.md](web-module-contracts.md)：前端模块契约、依赖边界与跨模块公共入口。
- [web/AGENTS.md](../../web/AGENTS.md)：前端分层与实现规范（共享层不得反向依赖 feature/entity/app）。
