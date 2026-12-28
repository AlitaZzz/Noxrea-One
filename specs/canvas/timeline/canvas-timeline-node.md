# Canvas Timeline Node（画布时间线节点）

状态：已实现（主文档于 2026-12-01 经用户确认验收并设为「已实现」（实现提交 `b8baf050`/`e361f0f2`）；部分条款已废弃，由后续 Spec 取代，不再作为实现依据；10.34 修订为「已确认」，实现已随 `4819aed6`/`ebe755ea` 提交并推送，待用户验收，未纳入「已实现」范围。2026-12-04 起按 `specs/canvas/timeline/timeline-media-engine-architecture.md` 的目标架构替代本文 5.1–5.12 预览引擎、10.9.4 暂停态 seek 帧门控、10.14.1 重定位单飞、10.15 胶片条、10.20 播放态绘制等预览/轨道图/拖动/解码实现约束；该 Spec 已于 2026-12-06 全部验收通过后由用户设为「已实现」，实现进度、验收结果与遗留事项以其自身记录为准。2026-12-06 起，预览直接编辑、片段视觉变换/不透明度、预览视图控制与数据契约以 `specs/canvas/timeline/canvas-timeline-preview-editing.md` 为唯一权威；2026-12-07 起数据契约升为 v6，只接受 v6、v5 及更早整包拒绝，片段 `blendMode` 与版本策略以 `specs/canvas/timeline/canvas-timeline-blend-mode.md` 为权威。本文冲突条款已按上述 Spec 修订；历史记录中的 v5 表述保留。数据模型、节点形态、导出产物、快捷键、指针会话等仍保留有效。2026-12-07 帧率对齐后：本文所有以固定 30 fps、`1/fps`、`1/30` 或 `TIMELINE_FPS` 表达的现行时间量化、最短片段、时间码、标尺、预览帧索引与导出帧率条款，均由 `specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 1、3、4、5、7 取代；`fps` 一律指文档 `data.fps`，时间基为 120000 ticks/秒，文档版本为 v7（v6 读取迁移，v5 及更早拒绝）。历史记录中的固定 30 fps 表述保留，不再作为实现依据。2026-12-07 片段变速实现后：文档版本升为 v8（v7→v8 仅改版本、v6→v7→v8 链式迁移、v5 及更早拒绝），片段 `retime`、速率范围、时长派生、源时间映射与变速编辑以 `specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 1、2、3、4、6、7 为唯一权威；本文所有以 `out - in` 直接表示时间线时长或以 `in + 时间线偏移` 直接表示源时间的现行公式，均由该 Spec 的 rate 映射取代，rate 1 时退化为本文原公式。历史记录中的 v7 表述保留。）

> 2026-12-13 预览代理方案（已确认）：用户回复「确认推荐方案」，`specs/canvas/timeline/timeline-preview-proxy.md` 定稿预览定位（暂停拖动/标尺 seek/settle）代理优先，短代理整包 Blob、长代理 Range，未就绪/失败回退原源；播放、音频、导出与图片预览不变。非目标、5.8、10.15.6.1/4、验收 13 与关系段中「预览监视器不请求代理」的表述已按此修订（本条中「播放、音频、导出与图片预览不变」仅指当日预览代理方案的范围；2026-12-13 用户「按推荐定稿」后，播放/音频/波形改为代理优先，见下条）。

> 2026-12-13 代理优先方案（已确认）：用户回复「按推荐定稿」，`specs/canvas/timeline/timeline-proxy-first-media.md` 确认时间线视频源的预览、播放、音频、波形与胶片条统一代理优先，短代理共享 Blob、长代理 Range，未就绪/失败回退原源，播放会话开始固定变体、播放中不热切换；导出、图片与纯音频 m4a 保持原源。代理配方升级为编辑档（短边 720、CRF28、AAC 128k、1s GOP）。本文非目标、5.8、10.15.1.1、10.15.3.6、10.15.6.1/4、验收 13/56 与关系段中「播放仍使用源文件」「播放不请求代理」的表述已按此修订。本条与上条中的「未就绪/失败回退原源」「播放固定变体」已由下条取代。

> 2026-12-13 单一代理编辑源（已确认）：用户确认 `specs/canvas/timeline/timeline-proxy-only-editing.md`，上两条的「代理优先 + 未就绪/失败回退原源 + 播放固定变体」由该 Spec 取代：时间线编辑期预览、播放、音频、波形与胶片条统一使用单一代理编辑源，未就绪/失败显示占位，原源只用于导出与用户显式手动降级；代理生成触发前移到「视频源加入时间线」，编辑器打开补缺。本文非目标、5.8、10.15.1.1、10.15.3.6、10.15.6.1/4、验收 13/56 与关系段中的「回退原源」「播放固定变体」表述已按该 Spec 修订。

> 2026-11-27 用户要求：视频片段缺块时按块几何逐块重复显示同一张封面，而不是一张连续大图；先讨论 B 方案（单层 `repeat-x` 背景），随后用户选择 NLE 逐块。新增 10.15.12（状态「待确认」），并据此修订 10.15.1、10.15.2.7、10.15.3.2.3–4、10.15.3.3.3、10.15.3.3.5–6、10.15.3.4.3、10.15.5.4、10.15.6.1、10.15.6.4、10.15.7、10.15.8.1、10.15.8.3、10.15.9 第 51/52/57/59 条与 10.15.11 的相关表述，不采用单层背景。确认前不改业务代码。

> 2026-11-29 新增 10.25「导出能力探测失败与不可判定状态」，用户已于同日明确确认三态、独立文案与「不自动重试」，状态为「已确认」；不改变第 1–10 节其它已确认条款。组件级三态回归与 i18n 键一致性已通过自动化检查，真实浏览器探测异常尚未构造，因此代码状态不标「已实现」。
>
> 2026-12-02 新增 10.27「视频轨可见性（OpenCut 对齐）」，用户先要求“按 OpenCut 来，先写 Spec”，随后明确“确认并实现”；按 OpenCut classic 语义：所有视频轨提供小眼睛切换，隐藏轨道不参与预览与导出，音频轨不提供可见性切换。2026-12-02 用户指示“补齐走查”，浏览器复验完成后本节状态「已实现」，证据见 10.27 第 13 条。
>
> 2026-12-02 新增 10.28「取消素材数量与文档体积限制」，用户指示“先写 Spec，去掉素材 50 和 32kb 限制”，随后明确“确认并实现”。2026-12-02 用户指示“补齐走查”，浏览器复验完成后本节状态「已实现」，证据见 10.28.8；别名：本节亦称“时间线上限移除”（timeline-limit-removal）修订。
>
> 2026-12-02 新增 10.29「可视轨左裁剪端点语义」：用户反馈图片片段左边缘向左拖动时改为从尾部增长，要求参考 OpenCut 先讨论后写 Spec（“不要改代码，先讨论”），随后回复“按此确认”。规则为覆盖轨左边缘跟随指针、右边缘固定；主轨左拖不从尾部增长、左把手仅支持向右拖动的涟漪缩短；音频轨维持现状。状态「已确认」，决策见 10.29.8；实现已完成（工作区未提交），自动化检查与浏览器视频/主轨走查通过，详见 10.29.9。同日按用户反馈补充修复可视裁剪松手后预览停留在边缘帧的问题（10.11.3.7 / 10.15.9 第 52 条），提交与取消均恢复播放头帧；同轮根因修复覆盖轨右裁剪的 tick/秒单位混用，并补齐音频左拖、主轨图片涟漪与覆盖轨右裁剪回归用例，见 10.29.9。
>
> 2026-12-02 快捷键删除目标修正（用户反馈“素材箱点击添加到轨道后片段已选中，删除按钮可用但 Delete 无效”，确认按方案 A 修复）：`Delete/Backspace` 改为选区级命令，只在文本编辑目标内让位，按钮/Tabs/滑杆/菜单等非文本控件不再拦截；其余快捷键的目标判定不变。修订 10.8.3.7、10.8.9.9 与 10.8.11.5 测试清单，新增编辑器级回归用例。
>
> 2026-12-02 添加后的焦点交接（用户反馈“焦点回到添加按钮、外圈标亮”，确认按方案 A 实现）：指针激活的已导入/画布资产添加成功后，焦点交回时间线轨道视口（可程序化聚焦，不显示焦点环）；键盘/辅助技术激活保留焦点在添加按钮，支持连续添加。新增 10.8.2.12，补充 10.8.11.5 测试清单。
>
> 2026-12-11 焦点与键位所有权根因修订（用户反馈“点击播放按钮、暂停、拖动播放头后按方向键，焦点仍在播放按钮上导致快捷键失效”，并要求从根因解决、不考虑工作量、不向后兼容）：时间线快捷键不再把普通按钮/链接视为全键所有者；普通按钮只保留 Space/Enter，方向键与字母键归时间线；文本编辑与复合控件保留原生键位；新增时间线/预览/检查器/素材面板四个焦点分区与 pointerdown 焦点交接。10.8.3.7、10.8.9.9、10.11.4、10.11.10 第 41 条由 `specs/canvas/timeline/canvas-timeline-shortcuts.md` 规则 2/5 取代或同步改写。修订稿已获用户确认并进入实现；实现与验证记录见该 Spec「当前状态」。
>
> 2026-12-11 动作按钮指针焦点追加修订（用户反馈“点击任意按钮后按钮仍显示焦点框，Space 直接激活按钮而不是快捷键”，回复“按你的来”确认）：动作按钮的指针点击不再保留键盘焦点，焦点交回所属分区锚点（编辑器头部回退时间线），鼠标操作后 Space 归时间线；键盘 Tab 聚焦按钮时保留原生 Space/Enter 与焦点环；浮层关闭焦点归还保持标准行为。预览分区根调整为预览列卡片，锚点仍为预览舞台。10.8.3.7、10.8.9.9、10.8.10 第 26 条与 10.8.2.12 的焦点交接同步，权威规则见 `specs/canvas/timeline/canvas-timeline-shortcuts.md` 规则 5.2–5.4。
>
> 2026-12-11 Slider 尺寸对齐 nova（用户反馈时间线滑杆轨道粗、圆点大，先按「全局共享控件 / 小一档」确认，随后明确「只想改 slider」、不切换 vega 风格以免影响其他组件）：`components/ui` 的 `Slider` 按 shadcn `radix-nova` 同源尺寸调整——轨道 6→4px（横向 `h-1`、竖向 `w-1`）、圆点 16→12px（`size-3`），隐藏热区 `after:-inset-2`（与 nova 一致，实测 26px），hover/聚焦/按下环由 4px 收为 3px，圆点边框改用 `border-ring` 并移除阴影；保留项目的 `cursor-pointer`、`data-disabled` 与 thumb `aria-label` 传递。`Button` 与其他组件尺寸不变（`icon-sm` 仍 32×32）。实现与验证见「当前状态」。
>
> 2026-12-03 缩放控件新增对数滑杆（用户反馈“放大和缩小，可以用一个滑块儿代替吧”，随后追加“滑块左右加回按钮”并要求“挪动滑块的时候轨道就能变化”）：`TimelineTracks` 工具栏保留放大/缩小按钮与适配按钮，新增 20–200 px/s 对数滑杆与 `px/s` 读数；按钮每次点击按滑杆 ±1 档步进，滑杆每次 `onValueChange` 实时写一次比例并按 10.12.6 捕获一次锚点，不等 `onValueCommit`；适配产生的 4–20 值仍由适配按钮进入。修订 10.8.1.2、10.8.3.1、10.12.3、10.12.9、验收 46/47、技术影响与 i18n 键集合。状态「已确认」，实现与验证记录见「当前状态」。2026-12-06 用户确认按钮/键盘改为有效档位步进（跳过同值档位），见「当前状态」首条。
>
> 2026-12-03 布局分隔条迁移到 shadcn Resizable（用户指示“用 Resizable 吧，不要自研”，并按组件原生交互实现）：新增 `components/ui/resizable.tsx`（底层 `react-resizable-panels` v4），编辑器改用嵌套 `ResizablePanelGroup`，删除自研 `TimelineSplitter`。行为按组件原生：方向键 5% 步长、Home/End 到上下限、Enter 折叠/展开可折叠面板、双击复位、ARIA 按百分比；面板模式拖拽实时生效、`pointerup` 提交，`pointercancel`/窗口 `blur` 不回滚尺寸，Esc 不被组件消费（分隔条聚焦路由阻止 Dialog 关闭）；时间线双击仍恢复 `auto`（关闭原生双击并显式复位）。分隔条采用官方默认 Handle 样式：1px 线（`h-px`/`w-px`、`bg-border`，不覆盖 className、不使用抓手），自动高度与高度换算同步为 1px 分隔条口径。修订 10.3.2/10.3.3/10.3.8/10.4.3/10.6.2/10.6.4/10.6.7/10.8.3.7、验收 18 与技术影响。状态沿用本节「已实现」；实现与验证结果见「当前状态」2026-12-03 条目。同日根因修复迁移引入的缺陷（分隔条命中区 pointerdown 被 Radix 误判为内容区外按下，随后 click 关闭编辑器、第二击触发画布双击菜单）：`DialogContent` 按原始 DOM 目标校正外部关闭判定，见 10.3.3/10.6.8 与「当前状态」同日修复条目。2026-12-03 用户确认接受官方默认分隔线样式，验收 23 分隔条口径改为“可见 + 10px 命中区/悬停光标/焦点环”，不单独要求 UI 3:1（折叠面板与折叠态图标条仍按 3:1/4.5:1）。
>
> 2026-12-04 新增 10.30「时间线原声分离与 dB 片段音量」：按已确认的 `specs/canvas/timeline/timeline-audio-separation.md` 同步数据模型、音频轨源能力、片段音量单位、预览/导出筛选、工具栏/右键菜单/检查器入口与音频片段视觉；分离/恢复的业务规则以该 Spec 为单一权威，本文只保留引用与受影响条款的取代说明。状态随主 Spec「已实现」（2026-12-05，代码随 `ddfd49af` 提交）；实现与验收证据见主 Spec「当前状态」。
>
> 2026-12-05 片段总数上限由 50 调整为 400：用户就媒体引擎验收 10 的「400 片段」与模型上限冲突选择「提高上限」。`TIMELINE_MAX_CLIPS` 现为 400，上传/添加/分割/粘贴与 `parseTimelineData` 统一按 400 拒绝；中英文 `timeline.editError.clip-limit` 改为上限插值。本文条款与验收中的 50 已同步更新；10.28 及历史状态记录中的 50 为当时上限，现行规则以 400 为准。浏览器验证见 `specs/canvas/timeline/timeline-media-engine-architecture.md`「当前状态」2026-12-05 条目；本次代码改动已实现，已随 `6d0cdde3` 提交并推送。
>
> 2026-12-05 清理 180 秒遗留条款：按 `specs/canvas/timeline/canvas-timeline-model-revision.md` 第 1 节（取消固定编辑时长上限），删除/改写本文现行条款中残留的 180 秒校验、添加/移动/裁剪/粘贴钳制、吸附目标、导出前置校验与合成时长限制表。180 秒仅保留为长时测试/走查场景与历史状态记录，不再构成产品上限；代码本无 180 秒实现，本次不改业务代码。
>
> 2026-12-05 清理其他遗留条款：按 `specs/canvas/timeline/canvas-timeline-model-revision.md` 第 2、3 节与数据契约 v3/v4，删除本文现行条款中残留的 2+2 轨道上限、100 MB 输出产品上限与 schemaVersion 2 表述；轨道数改为无显式上限，导出改为 derived 授权且不设固定产品体积上限，文档版本按 v4（读取 v3 迁移、v2 及更早拒绝）。（2026-12-06 起为 v5，只接受 v5、v4 及更早拒绝，见 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §1.8。）同时移除错误清单中的 `track-limit`/`duration-limit`/“超过时长/输出过大”等失效原因，并把合成预设同步为 8 个比例预设；同步按主轨/覆盖轨修订 10.11 的序列不变量、helper 描述与相关验收口径。历史决策与状态记录保留原样；本次只改文档，未改业务代码。
>
> 2026-12-05 明确自动建轨边界并按主轨/覆盖轨复核编辑文案：按用户确认，建轨入口仍只由拖动热区提供；素材箱“+”、上传、画布候选在无同类轨道时由放置事务创建一条同类承载轨，音频分离在无可用音频轨时追加一条音频轨，二者均不创建空轨。同步把 §2.1 的类型统一为 v4 判别联合、10.24.1 的“自动建轨”非目标改写为素材箱热区建轨（归 10.23），并把 4.1/4.3/4.5、10.11.2.1/2.3/2.5、10.11.3.7、10.11.9 的裁剪/删除/序列文案限定到主轨，覆盖轨按绝对 `start` 不涟漪。仅改文档并补一条操作层回归，未改业务代码。
>
> 2026-12-05 新增 10.31「预览图层 contain 与预览视口裁剪」（已实现；2026-12-05 用户验收通过。10.31 主体已提交并推送（dfdd16ae），浏览器走查与端到端导出对照完成；透明 PNG 层内 alpha 走查发现并修复 WebGL2 半透明像素双重预乘，Canvas2D 与 WebGL2 已复验一致，修复已随 6436f3be 提交并推送）：用户反馈 16:9 合成插入 9:16 素材被拉伸、时间线增加轨道行后播放按钮被预览画面遮挡；经对照 OpenCut classic / OpenReel，用户确认预览区以 OpenCut classic 为结构主参考，并于 2026-12-05 确认 10.31（采用画布绝对定位的推荐方案）。第一阶段只修每层 `targetRect` 在合成画框内 contain、预览舞台裁剪与传输条隔离，不新增缩放/平移/全屏（第二阶段已由 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §7 纳入）；`RenderDescriptor` 坐标与每层 contain 的具体契约见 `specs/canvas/timeline/timeline-media-engine-architecture.md` §6 第 6–9 条。
>
> 2026-12-05 胶片几何与采样口径调整（用户反馈“咱们的胶片图是不是和实际的时间线没有对齐？”后回复“都调整吧”）：采样块高度按 10.24.6 单节点改造后的实际内容盒由 53px 修正为 62px；采样栅格由源时间 0 锚定改为片段起点锚定，采样点由块左边缘改为块中心，块 0 从 `clip.in` 起排，不再显示 `in` 之前的源帧；可见块与预览的时间偏差上界收敛为半个块时间跨度（另加 1 帧向下取整）；右裁剪时完全位于裁剪后范围内的块保留 tick，跨越新右端的末块位置与块宽不变、tick 夹取到新 `outTick − 1`（2026-12-05 走查后用户确认接受）。受影响条款：10.15.2.2/2.5、10.15.3.2.1–3、10.15.3.3.6、10.15.3.5.2、10.15.9 第 51/52/58 条、10.15.11 裁剪映射、10.15.12.3。实现与验证记录见「当前状态」。
>
> 2026-12-05 缩放补块与缺块占位修订（用户反馈拖动缩放滑块时补出的胶片块为灰色，要求按 A+B+C 先写 Spec，不改代码）：A. 显示计划按实时 `clipWidth` 生成，解码订阅仍按 150ms 防抖；B. 缺块回退优先复用同一条胶片当前解码计划中最近已解码块的 URL，只有没有已解码块时才使用视频海报，二者都不可用时不渲染；C. 仅 `clipWidth` 变化且解码尺寸（`displayTileWidth`/`decodeWidth`/`decodeHeight`）不变时不得重挂整层、不得清空已显示 URL 或卸载已有 `<img>`，`src`/`in`/`out`/有效 DPR/密度下限导致解码尺寸变化仍按新代次处理。新增 10.15.13，修订 10.15.1、10.15.2.7、10.15.3.2.3、10.15.3.3.3、10.15.3.4.3、10.15.8.1/3/4、10.15.9 第 51/52/57/59 条与 10.15.12.1/2/4/5/6/7/8/9。2026-12-05 用户回复「确认并实现」，状态由用户设为「已确认」；实现与验证记录见「当前状态」。2026-12-05 用户验收通过，代码随 04854473 提交并推送，10.15.12/10.15.13 标为「已实现」。
>
> 2026-12-05 分隔条可见线改为按交互状态显示（用户反馈“Resizable 的线平时不显示，hover 的时候显示更好吧”，随后回复“按此实现”）：`components/ui/resizable` 的 1px 线位默认透明，仅在分隔条 hover、拖拽（`data-separator="active"`）或键盘聚焦（`focus-visible`）时显示为 `bg-border`；显示状态由 `react-resizable-panels` v4 的 `data-separator` 驱动，不新增 JS 状态。6px 布局轨道、10px 命中区、3px 间距、ARIA/键盘/双击与高度提交换算不变。修订 10.3.2/10.3.3/10.4.3 与验收 18；实现与验证记录见「当前状态」。2026-12-05 用户验收通过，代码随 `9c365162` 提交（未推送），本修订与 10.3.9 的 12px 内缩一并标为「已实现」。
>
> 2026-12-05 时间线空态初始跨度修订（用户反馈“时间线上来不应该就直接有一个10s的长度吧？”，对照 OpenCut classic / OpenReel 后指示“按推荐方案”）：移除固定 10 秒最小可视跨度，有效跨度改为 `max(文档派生终点, 泳道可视跨度, 拖动预览/放置候选终点)`，泳道可视跨度 = `max(0, (W − 2 × TIMELINE_GUTTER_PX) / pxPerSecond)`；标尺、内容层宽度、播放头跟随、指针换算与 seek 使用同一有效跨度，空时间线打开即按 24 px/s 覆盖整个可视泳道（W≈1493 时约 61.2 秒），文档内容时长仍只由片段终点派生（空为 0）。适配改为按实际合成时长 `D`（含拖动候选）计算，移除 `TIMELINE_FIT_MIN_SPAN_SECONDS = 10`；空内容时保持禁用。修订 10.12.1.1/1.3/2.3/4.1/4.3/5.1/5.2/10.1/10.2、验收 46/47/48 与技术影响。状态「已确认」，实现与验证记录见「当前状态」。
>
> 2026-11-29 第三次修订（已确认，实现与验证已完成）：移动模式（同轨、跨轨、新建轨）起拖阈值改为水平内容位移 ≥5px 或纵向指针位移 ≥5px，不再要求先产生水平位移；裁剪把手仍只按水平内容位移判定。受影响条款：10.11.3.1、10.11.3.2、10.11.3.5、10.11.3.7、10.24.2.6、10.24.3.1、10.24.4.3/4。用户已指示更新 Spec，并随后指示“确认并实现”，本修订转为「已确认」并完成实现；验证见 10.24.5。
>
> 2026-11-29 第四次修订（已确认，实现与验证已完成）：移动片段（同轨、跨轨、新建轨）的水平落点以被拖片段原始起点为锚点，使用 `placedSeconds = startSeconds + deltaPixels / pxPerSecond` 并保留按下点相对片段起点的抓取偏移；落点统一钳制、帧量化并按吸附设置吸附。跨轨/新建轨的插入下标、插入标线、浮层水平位置与提交值使用同一落点；此前直接取指针内容位置作为片段起点，导致浮层与落点相差一个抓取偏移。主轨序列重排与素材箱 HTML5 拖入不受影响。受影响条款：10.11.3.2、新增 10.11.3.10、10.24.2.2/3、10.24.3.1/2、10.24.4.3/4。用户 2026-11-29 反馈“放置的位置应该跟随素材开始位置”并指示参考 OpenCut，随后指示“按推荐实现”，本修订转为「已确认」并完成实现；验证见 10.24.5。
>
> 2026-11-29 第五次修订（已确认，实现中）：用户反馈“吸附开关感觉不到”和“新轨道往后移会回弹”；诊断确认移动落点被已提交跨度上界钳制，且同轨覆盖轨的可见浮层未跟随吸附值。拟在拖动期间使用有效跨度（`specs/canvas/timeline/canvas-timeline-model-revision.md` 1.9–1.11），并让移动吸附同时比较起点/终点、显示参考线、同轨浮层与提交同源。受影响条款（主要包括）：4.3、10.11.1.5、10.11.2.1/2.3、10.11.3.5/3.7/3.10、10.11.5.5、10.11.7.2/7、10.12.1/2/4/5/6/7、10.23.2/3/4/6、10.24.2/3/4/5。用户已指示“确认并实现”，开始实现。
>
> 2026-12-08 10.24 第五次修订「可视覆盖层定位插入」（待确认）：用户讨论与 OpenCut 对齐轨道逻辑后选择「统一覆盖层」，视频/图片与文本片段共用一套覆盖层定位插入，文本轨不再固定顶层、可按拖放位置与视频覆盖轨交错分轨；音频与素材箱拖入保持现规则。本文 10.24 与 `specs/canvas/timeline/canvas-timeline-model-revision.md` §3、`specs/canvas/timeline/canvas-timeline-text-track.md`、`specs/canvas/timeline/canvas-timeline-multi-selection.md` G6 已同步起草；2026-12-08 用户确认「确认修订」，修订转为「已确认」并开始实现。
>
> 2026-12-08 文本裁剪预览不跟随边缘帧（用户询问「文本拉时长，你倾向预览是否需要跟随，说出理由」，采纳推荐方案并回复「按这个方案改」）：视频/图片裁剪保持由预览文档定位到拖动边缘帧；文本裁剪只把预览文档换成待提交裁剪结果，引擎按当前播放头重绘，不 seek 到边缘，提交/取消仍恢复播放头帧。修订 10.11.3.7 与验收第 52 条，实现与验证见「当前状态」。
>
> 2026-12-10 新增 10.33「时间线图标替换为多轨剪辑视图」（已实现；用户看过候选对比后明确选择用户提供的 SVG，要求起草修订并回复「确认修订」；实现与预览走查后用户验收通过，代码随 `5625e7c3` 提交并推送）。图标表达多轨片段边界与中间时间刻度，取代当前 Lucide `film` 胶片图标；只改图标组件内部 SVG 几何与注释，不改节点行为、数据模型或 i18n。
>
> 2026-12-14 新增 10.34「导出画质档位与自定义视频码率」（已确认）：用户先要求讨论 OpenReel 式导出设置，明确「入点/出点范围导出不做」，随后确认「这一版就带自定义码率」，并于同日回复「按建议定稿」，确认档位码率、自定义范围、闸门与探测口径。本节在 10.17 的分辨率档位基础上增加画质三档（高画质/标准/小体积）与自定义视频码率，并在导出前显示预计大小；输出仍固定 mp4（H.264 + AAC）、帧率跟随文档、整条时间线、会话选项不落存储。范围导出、格式/编码器/帧率/音频/平台预设与保存自定义预设均为非目标；档位码率、自定义范围、闸门与探测口径按 10.34.9 已确认决策执行。同日用户确认自定义码率采用「滑块 + 数字输入联动」。状态「已确认」，按本节实现；实现已随 `4819aed6`/`ebe755ea` 提交并推送，待用户验收。

## 10.33 时间线图标替换为多轨剪辑视图（已实现）

状态：已实现（2026-12-10 用户先选定图形并要求起草修订，随后明确「确认修订」；实现、自动化检查与预览走查完成后用户验收通过，代码随 `5625e7c3` 提交并推送）。

1. **目标与范围**

   1.1 将画布时间线节点、节点工具栏、画布右键创建菜单和节点类型显示元数据中使用的当前胶片图标，替换为用户选定的多轨剪辑视图 SVG：左右两侧表达轨道/片段边界，中间竖向刻度表达播放头或时间刻度，语义从「影片素材」调整为「多轨视频编辑」。
   1.2 沿用现有图标组件 `web/src/components/ui/icons/canvas/TimelineFilmIcon.tsx` 与 `AppIcon` 导出路径；本次替换组件内部几何和注释，不新增重复图标模块，不修改业务调用方的导入路径。
   1.3 保留现有 `data-icon="timeline-film"` 渲染锚点、`1em` 尺寸和 `currentColor` 主题跟随，避免无必要的公共契约和测试锚点变更；该锚点仅表示时间线图标，不表示图形仍是胶片。
   1.4 非目标：不改时间线编辑器行为、节点形态、数据模型/schema、i18n、检查器或导出逻辑；不提交、不推送。

2. **图形契约**

   2.1 采用用户选定的 `viewBox="0 0 48 48"` SVG 几何，保留原图的左右分区、折角线条和五段中间竖刻度；实现时以项目既有图标组件的 `1em` 缩放方式渲染。
   2.2 图标使用 `currentColor` 填充并跟随 `font-size` 缩放，支持画布节点标题 15px、常规控件 16/24px 与空/非法时间线大图标 40px 场景；不硬编码明暗主题颜色。
   2.3 原 SVG 以 `<mask>` 生成镂空图形，且 mask id 为固定值 `SVG0AnyqdZV`。组件被多个时间线节点或菜单同时渲染时，硬编码 id 会在同一 DOM 文档中冲突。实现必须使用 React `useId()` 或等价机制为每个实例生成唯一 id，并让 `mask` 与 `url(#id)` 使用同一值；不得保留跨实例共享的固定 id。
   2.4 图形内部使用的灰色遮罩权重（原 `#555`）与白色线条（原 `#fff`）属于 mask 的透明度构造，不是最终显示色；最终可见像素只由 `currentColor` 决定。

3. **受影响模块与调用链**

   3.1 `web/src/components/ui/icons/canvas/TimelineFilmIcon.tsx`：替换 SVG 内部结构，更新组件注释；保持组件名、默认导出和 `AppIcon` 的 re-export 不变。
   3.2 `web/src/features/canvas/NodeTypeDisplayMeta.tsx`、`web/src/features/canvas/controls/CanvasContextMenu.tsx`、`web/src/features/canvas/nodes/NodeToolbar.tsx`、`web/src/features/canvas/nodes/TimelineNode.tsx`：现有调用方无需改动。
   3.3 `web/src/__tests__/features/canvas/CanvasContextMenu.test.tsx`、`web/src/__tests__/features/canvas/NodeToolbar.test.tsx`：继续以 `svg[data-icon="timeline-film"]` 作为时间线图标锚点，无需修改；如实现时改变公开锚点，必须同步所有调用方和测试，且需重新确认。
   3.4 对比用临时 HTML 文件 `.claude/timeline-icon-options.html`、`.claude/timeline-video-edit-icons.html` 只用于候选展示，不属于产品实现范围。

4. **验收标准**

   4.1 新建或打开时间线节点后，节点标题、节点工具栏、右键创建菜单与节点类型显示元数据均显示用户选定的多轨剪辑视图，不残留胶片几何。
   4.2 在 15px 节点标题与 16/24/40px 预览场景中，图形轮廓、左右片段边界和中间刻度可辨识，不出现明显糊化、裁切或布局位移。
   4.3 明暗主题下颜色均由 `currentColor` 跟随文字色，不出现固定灰/白描边。
   4.4 同时渲染多个时间线图标实例时，各实例 mask id 唯一，图形不因 id 冲突出现空白或互相覆盖。
   4.5 组件与调用方的类型检查、相关测试及浏览器预览走查通过；不引入新的 i18n key 或数据模型变更。

## 目标

在画布内新增「时间线节点」，把现有视频/音频/图片节点、上传素材组织为多片段、多轨道的粗剪时间线，支持画布内预览与客户端导出 mp4，导出产物作为新的视频节点回到画布。对齐即梦公开能力中的「时间线节点 / 多轨粗剪」（官方称「时间轴编排与视频粗剪」）的核心闭环：拼接视频与图片片段、裁剪、配乐/旁白、预览、导出。

v1 以「桌面浏览器客户端合成」为边界：不新增服务端多输入渲染、不新增异步媒体任务、不新增数据库表；时间线文档随画布 `canvasData` 持久化，导出走现有派生上传链路。

## 范围

- 新增画布节点类型 `timeline-node`，固定尺寸卡片，持有时间线文档；卡片只显示首个视觉片段的海报/标题/时长/片段数，不常驻 `<video>`。
- 全屏时间线编辑器：预览监视器、传输控制、时间标尺、轨道区、素材箱/素材面板、片段检查器、合成设置。
- 轨道与片段：默认 1 视频轨 + 1 音频轨，轨道数不设显式上限（`specs/canvas/timeline/canvas-timeline-model-revision.md` 第 3 节）；视频轨承载视频与图片片段，音频轨承载音频片段；素材箱、片段添加、移动、左右裁剪、分割、删除、吸附、轨道/片段音量与静音。
- 素材来源：当前画布中的视频/音频/图片节点、编辑器内上传（经既有上传链路）、时间线素材箱内已有源；仅接受受管存储 key，拒绝外链。
- 预览：多轨同步播放、拖动定位、静音/音量、视频/图片画面合成；最多 8 个会话级视频/音频媒体元素（每个活动轨当前 + 预取各一个），图片使用独立解码缓存。
- 导出：客户端 WebCodecs/Mediabunny 合成 mp4（H.264 + AAC），上传为派生文件，创建新的视频节点；支持进度与取消。
- 持久化：时间线文档写入 `canvasData`；编辑器使用本地草稿，显式保存为一个撤销步骤；剪贴板、分组、删除等画布行为沿用现有机制。
- 文件引用：时间线素材箱的 `sources[].src` 纳入受管文件引用台账，防止 GC 误删。
- 测试、i18n、节点显示元数据与既有 UI 约定同步。

## 非目标

- 转场、滤镜、调色、关键帧、画中画、变速、淡入淡出、字幕/文本轨。片段级位置/缩放/旋转/不透明度已由 `specs/canvas/timeline/canvas-timeline-preview-editing.md` 纳入，不再属于本节非目标；画中画（独立小窗/多画面合成）仍为非目标。
- 图片裁剪/旋转/翻转/Ken Burns、图片序列/逐帧动画、动态图播放（预览/导出按首帧静态处理；卡片与 Explorer 缩略沿用既有图片节点显示，不作为时间线播放）、图片专属转场。
- 同轨片段重叠、多轨嵌套时间线、时间线模板。
- 服务端多输入渲染、异步媒体任务、任务进度事件、BullMQ 媒体队列、新的数据库表或迁移。
- 直接调用资产库选择器添加素材（v1 先插入画布或上传；素材箱解决复用）。
- 导出后自动存入资产库、批量导出、分享链接。
- 外部 HTTP/blob/data URL 作为片段源；源文件重新链接；生成任务绑定。
- 时间线节点之间或与其它节点之间的连线/引用边；Agent 自动创建时间线节点；多人实时协作。
- 画布节点卡片内直接播放时间线；卡片始终是静态海报。
- 预览不为代理单独预热或新增生成入口（代理生成触发为视频源加入时间线时与编辑器打开补缺，占用服务端媒体队列，属于已确认取舍）；预览定位、播放、音频与波形按 `timeline-proxy-only-editing.md` 使用单一代理编辑源（未就绪/失败显示占位，不自动回退原源；手动降级例外）；胶片条以同一代理派生的统一雪碧图为基线、代理解码为回退（`timeline-sprite-filmstrip.md` 规则 3）；导出、图片预览与纯音频 m4a 保持原源/既有 sharp `?w=` 缩放缓存；不新增雪碧图配方。

## 背景与现状

- 即梦画布把时间线作为与图片/视频/音频并列的节点；时间线节点/多轨编辑器可在画布内拼接片段、加字幕/配乐、调节奏、预览导出，官方定位为「时间轴编排与视频粗剪」，更精细剪辑转剪映。该能力有官方文档与更新日志支撑；具体轨道数、导出规格与会员限制未逐项核实。
- 本项目现有媒体编辑是单节点、单输入：片段截取、画面裁剪、分离音轨、音频变速、音频片段截取；客户端优先（Mediabunny + WebCodecs），服务端同能力路由兜底；产物一律是新的派生节点，源节点不变（`specs/media/client-video-editing.md`）。
- 现有片段面板只保存面板内 in/out 比例，确认后生成派生节点；没有多片段、多轨、时间线文档或主时钟（`web/src/features/canvas/editing/ClipStripPanel.tsx`、`AudioClipStripPanel.tsx`）。
- 画布已有图片节点：主图引用为 `data.src`，`naturalWidth/naturalHeight` 可能是服务端探测值、客户端探测值或 600×默认内容高度占位值；`rotation/flipH/flipV` 当前没有渲染消费方，旋转/翻转/裁剪/切分/标注等动作会烘焙成新的派生图片节点（`web/src/features/canvas/nodes/ImageNode.tsx`、`web/src/features/canvas/editing/CropPanel.tsx`、`web/src/lib/load-media-image.ts`）。时间线读取源文件 key，不读取图片节点的显示变换。
- 现有播放是每节点一个媒体元素：视频节点在 hover/编辑/裁剪/忙碌会话中挂载 `<video>`，静态态只有海报；音频节点使用离屏 `<audio>`；没有跨节点主时钟、混音或合成器（`web/src/features/canvas/nodes/VideoNode.tsx`、`lib/use-audio-element.ts`、`video-playback-registry.ts`）。
- 服务端没有 concat/filter_complex/amix 或多输入渲染路由；媒体编辑同步执行，重型池每用户 1 并发（`server/http/app.ts`、`server/services/storage/media-ops.ts`、`specs/media/media-processing-concurrency.md`）。
- 受管文件引用台账使用显式字段清单，并由 `specs/canvas/canvas-file-ref-ledger-coverage.md` 规则 1 单一维护；新增持久化引用字段必须同步该 Spec 与测试（`server/utils/canvas-hashes.ts`）。
- 单文件上传上限来自运行期设置 `upload.max_file_mb`（默认 100），批次受 `UPLOAD_BATCH_MAX_MB` 约束；派生编辑产物经 `POST /api/files/upload?source=derived` 入库；客户端媒体任务在前台运行，关闭标签页即中止（`web/src/features/canvas/editing/client-media/client-video.ts`、`specs/media/client-video-editing.md`、`specs/platform/system-settings-db.md`）。

## 术语

| 术语 | 含义 |
| --- | --- |
| 时间线节点 / timeline node | 画布节点，持有时间线文档；不是播放器实例 |
| 时间线文档 | 持久化在节点 `data` 中的素材箱、轨道、片段与合成设置 |
| 素材箱 / source bin | 时间线文档中持久化的受管源列表；片段引用素材，删除片段不删除素材 |
| 轨道 / track | 一条视觉或音频泳道；视觉轨（`kind: "video"`）承载视频与图片片段，按在数组中的相对顺序自下而上叠放；音频轨只承载音频片段 |
| 视觉片段 / visual clip | 视频片段或图片片段；两者都占用视频轨的画面层 |
| 图片素材 / still image | 没有固有时长的图片源；图片片段的时长由其 `out` 表示（`in` 恒为 0） |
| 片段 / clip | 对素材箱某个源的引用，含源内 in/out、时间线起点、音量与可选 `retime`（视频/音频）；图片片段的 `out` 是片段时长 |
| 合成时长 | `max(clip.start + 派生时长)`，派生时长按 `specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 2.2（图片为 `out`），空时间线为 0 |
| 草稿 | 编辑器内未提交到节点数据的时间线副本 |
| 导出 | 客户端把时间线渲染为 mp4、上传并创建视频节点的完整动作 |

## 业务规则

### 1. 节点形态与入口

1. 节点类型字面量为 `timeline-node`，新增 `NODE_TYPE.TIMELINE`；节点固定尺寸 `480 × 300`，不提供缩放手柄；工厂函数创建空时间线（1 视频轨 + 1 音频轨，1920×1080，30 fps）。
2. 卡片显示：第一个视觉片段（视频或图片）的源海报（渲染期派生 `?w=480`，不持久化）、标题、合成时长、片段数/轨道数；无视觉片段时显示音频/空状态图标。首个视觉片段按 `start` 最早选取，同 `start` 取最上层视频轨（`tracks` 数组靠后），再同按轨道内 `clips` 数组顺序；卡片与 Explorer 必须复用同一纯函数。卡片不挂载 `<video>`，不播放时间线；图片海报用 `<img>` 显示，动态图缩略沿用现有图片节点行为（可能动画），不作为时间线预览。
3. 创建入口仅限：画布空白右键菜单「新建时间线」与添加节点入口。**不提供**「拖线到空白处建节点」入口，因为时间线节点不参与连线。
4. 时间线节点 **没有输入/输出端口，不参与任何连线**；参与选择、分组、布局、复制/粘贴、删除、撤销/重做；不暴露给 Agent 创建。
5. 编辑器是覆盖画布的全屏模态对话框，只对当前单选的时间线节点打开；打开期间画布交互与画布撤销/重做被阻断，编辑器内使用自己的撤销/重做。选择变化/节点删除时编辑器按宿主校验关闭或提示。
6. 打开编辑器时暂停画布上正在播放的视频/音频，避免与预览混音。
7. 只有时间线文档进入节点 `data`；播放位置、播放状态、缩放、选中片段、草稿历史等只存在于编辑器会话，不写入节点、不进入保存/剪贴板/引用台账。

### 2. 时间线数据模型

1. `TimelineNodeData`（以下为 v8 结构摘要；版本、时间基与 `fps` 以 `specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 1 为权威，`retime` 字段、rate 范围与派生时长以 `specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 1–2 为权威，其余字段契约、默认值、范围、序列化顺序与解析不变量以 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §1 与 `specs/canvas/timeline/canvas-timeline-blend-mode.md` §1 为权威）：
   ```ts
   type TimelineNodeData = {
     schemaVersion: 8;
     label: string;
     width: number;
     height: number;
     fps: { numerator: number; denominator: number };
     sources: TimelineSource[];
     tracks: TimelineTrack[];
   };

   type TimelineSourceBase = {
     id: string;
     src: string;              // 严格受管存储 key
     label: string;
     sourceNodeId?: string;    // 仅溯源，可为空/悬空
   };

   type TimelineVideoSource = TimelineSourceBase & {
     kind: "video";
     duration: number;         // 添加时探测得到的权威时长（秒）
     hasAudio: boolean;        // 是否有音轨
     channels: 0 | 1 | 2;      // 0（无音轨）或 1/2
     width: number;            // 显示方向宽度（旋转/像素宽高比归一后取整）
     height: number;           // 显示方向高度
   };

   type TimelineAudioSource = TimelineSourceBase & {
     kind: "audio";
     duration: number;         // 添加时探测得到的权威时长（秒）
     hasAudio: true;
     channels: 1 | 2;
   };

   type TimelineImageSource = TimelineSourceBase & {
     kind: "image";
     width: number;            // 显示方向宽度（EXIF 已归一）
     height: number;           // 显示方向高度（EXIF 已归一）
   };

   type TimelineSource =
     | TimelineVideoSource
     | TimelineAudioSource
     | TimelineImageSource;

   type TimelineClipBase = {
     id: string;
     sourceId: string;
     in: number;               // 源内起点（秒）；图片片段恒为 0
     out: number;              // 源内终点（秒）；图片片段为片段时长
     volume: number;           // 视频/音频片段：dB [-60,20]，默认 0；图片片段固定 0
     muted?: boolean;
     retime?: { rate: number; maintainPitch?: boolean }; // 仅视频/音频片段；rate ∈ [0.01,5]，缺省等价 1；maintainPitch 缺省 true（保持音高），仅 false 持久化；图片禁止；见变速 Spec 规则 1
   };

   type TimelineClipTransform = {
     positionX: number;        // 合成画布逻辑像素，相对画布中心；正方向右/下
     positionY: number;
     scaleX: number;           // 基础 contain 矩形上的乘数，默认 1
     scaleY: number;
     rotate: number;           // 角度制，顺时针为正，绕元素中心
   };

   type TimelineVisualClip = TimelineClipBase & {
     start: number;            // 时间线绝对起点（秒）；主轨连续、覆盖轨允许空隙；自 v3 起持久化
     sourceAudioEnabled?: boolean; // 仅视频轨有声视频片段；缺省 true，false 表示原声不参与混音
     transform: TimelineClipTransform;
     opacity: number;          // 0–1，默认 1
     blendMode: TimelineBlendMode; // 17 种模式，默认 "normal"；见混合模式 Spec
   };

   type TimelineAudioClip = TimelineClipBase & {
     start: number;            // 音频片段同样持久化绝对起点
   };

   type TimelineVideoTrack = {
     id: string;
     kind: "video";
     role: "primary" | "overlay";
     hidden: boolean;
     name?: string;
     volume: number;           // 轨道音量仍为 0–1，默认 1
     muted: boolean;
     clips: TimelineVisualClip[];
   };

   type TimelineAudioTrack = {
     id: string;
     kind: "audio";
     name?: string;
     volume: number;           // 轨道音量仍为 0–1，默认 1
     muted: boolean;
     clips: TimelineAudioClip[];
   };

   type TimelineTrack = TimelineVideoTrack | TimelineAudioTrack;
   type TimelineClip = TimelineVisualClip | TimelineAudioClip;
   ```
2. 不变量，由 `parseTimelineData` 唯一校验。`parseTimelineData` 必须先做完整运行时 shape 校验（对象/数组/字段类型/`source.kind` 判别联合/必填字段），再校验以下不变量；非法数据整包拒绝，不做静默修正：
   - `schemaVersion === 8`；读取 v7 时无损迁移为 v8，v6 链式迁移为 v8，v5 及更早整包拒绝；`fps` 为规范化有理数且属于首版支持集合（`specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 1.2–1.8；版本迁移见 `specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 1.4–1.5）；
   - `width/height` 必须属于预设集合（见 2.7），否则拒绝；
   - `sources` 为数组（视频/音频/图片合计，允许空；数量不设硬上限，见 10.28）；`tracks.length ≥ 1`，轨道数不设显式上限（模型修订第 3 节）；
   - source/clip/track 的 `id` 在文档内唯一（`crypto.randomUUID()`）；`sources` 的 `src` 在文档内唯一；`id` 与 `sourceNodeId` ≤ 64 字符；时间线标题与素材 `label` ≤ 240 UTF-8 字节（约 80 个中文字符），轨道名 ≤ 120 UTF-8 字节；
   - `src` 必须是严格存储 key（`isStorageKey`/`storageKeyOf`，形态 `{userId}/{hash[:2]}/{hash}{ext}`），不得使用允许外部 URL 的 `isAllowedMediaRef`，也不接受 `/api/files/` 派生 URL；归属由读取路由按 `specs/storage/file-access-ownership.md` 校验，客户端不新增写入边界校验；外链、`blob:`、`data:`、非严格 key 的裸路径与空串一律拒绝；
   - 视频/音频源的 `duration` 为有限正数；视频源 `hasAudio === (channels > 0)` 且 `channels ∈ {0,1,2}`，`width/height` 为正整数（显示方向尺寸，见 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §1.7）；音频源 `hasAudio === true` 且 `channels ∈ {1,2}`；图片源的 `width/height` 为正整数，长边 ≤ 8192 且 `width * height ≤ 40,000,000`；探测值与文档值的一致性在添加素材时保证（见 3.5），`parseTimelineData` 不做异步探测；
   - `clip.sourceId` 必须存在于 `sources`；音频轨只能引用「可提供音频的源」（`kind === "audio"` 的音频源，或 `hasAudio === true`、`channels` 为 1/2 的视频源），视频轨只能引用视频或图片源；片段角色由轨道 `kind` 决定（2026-12-04 起；见 10.30 与 `specs/canvas/timeline/timeline-audio-separation.md` §1 第 3 条）；
   - `start ≥ 0`；视频/音频片段：`0 ≤ in < out ≤ source.duration`，`out - in ≥ 1 tick`，且派生时间线时长 `round((outTick - inTick) / rate) ≥ 1 tick`；图片片段：`in === 0`，`out ≥ 1 tick`（解析下限；编辑最短片段为 1 个项目帧，见 `specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 3.3 与 `specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 1.6）；
   - `retime` 若存在必须是对象且只含合法 `rate`（有限数、`[0.01,5]`）；图片片段携带 `retime` 拒绝；缺失等价 `rate = 1`（`specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 1.2、1.6）；
   - 同一轨道内片段区间按派生时长 `[startTick, startTick + round((outTick - inTick) / rate))` 互不重叠；图片片段的区间为 `[start, start + out)`；
   - 轨道 `volume ∈ [0,1]`；视频/音频片段 `volume` 为 dB，范围 `[-60,20]`、默认 `0`；图片片段 `volume === 0`（0 dB，无音频）；`muted` 缺省或 false（2026-12-04 起片段音量改为 dB，见 10.30 与 `specs/canvas/timeline/timeline-audio-separation.md` §1 第 4/5 条）；
   - 每个可视片段必须完整包含 `transform`、`opacity` 与 `blendMode`，音频片段不得携带；`transform`/`opacity` 的字段类型、默认值、范围与旋转规范区间见 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §1.1–§1.4，`blendMode` 的模式集合与拒绝规则见 `specs/canvas/timeline/canvas-timeline-blend-mode.md` §1；
   - 片段总数 ≤ 400；合成时长不设固定上限，由片段实际终点派生；
   - `start`、`in`、`out` 对齐到 `1 / 120000` 秒的整数 tick（图片片段 `in === 0`）；所有时间边界比较必须换算为整数 tick，禁止浮点等值比较；视频/音频源可用时长上限为 `floorToTick(source.duration)`，添加/裁剪不得越过源时长（`specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 1.1、3.2、3.5）；
   - 序列化后的时间线文档不设固定 UTF-8 字节上限；`parseTimelineData` 继续校验结构、字段级长度、像素、时间与唯一性等不变量，不再以整文档 32 KB 拒绝数据（10.28）。
3. 视频叠放顺序取视频轨在 `tracks` 数组中的相对顺序：靠前的视频轨在最底层，靠后的在最上层；视频片段与图片片段同属视觉层，按所在视频轨的顺序叠放；音频轨不参与视频叠放。导出与预览都按此相对顺序绘制。音频轨按数组顺序混音，顺序不影响结果。编辑器 UI 中视频轨按顶层到最底层展示（视频轨相对顺序逆序），音频轨在视频轨下方按数组顺序展示。
4. 默认 1 视频 + 1 音频；轨道数不设显式上限（`specs/canvas/timeline/canvas-timeline-model-revision.md` 第 3 节）。视频轨可承载视频与图片片段，音频轨只承载音频片段；v1 不新增独立的图片轨。新增视频轨插入数组末尾（视频轨相对顺序的最上层）；视频轨菜单提供上移/下移，仅调整视频轨之间的相对顺序，一步本地历史；音频轨顺序不影响混音，v1 不提供音频轨重排。主轨不可删除且空轨保留；非主轨在最后一个片段被删除或移出后自动删除，UI 不提供删除轨道入口。
5. 轨道/片段标题：时间线标题的唯一改名入口是节点卡片标题（编辑器头部只读，见 10.9.1），不进入编辑器本地历史；轨道名称可编辑；片段标签来自素材源，v1 不支持逐片段重命名。素材标签取源节点标签时最多保留 80 个字符，并按 UTF-8 字节截断到 ≤ 240 字节；时间线标题与轨道名编辑分别限长 80/40 个字符，同时按 UTF-8 字节上限（240/120）截断。编辑器可产生的标题/标签必须满足 2.2 的字节上限，不得出现「编辑成功但保存被 `parseTimelineData` 拒绝」。
6. 素材箱与片段的删除语义：删除片段只移除引用，素材保留在素材箱；删除素材需确认并删除其全部片段；未被任何片段使用的素材仍计入台账，用户可手动「移出素材箱」释放引用。
7. 合成设置：默认 1920×1080 / 30 fps，帧率可按文档切换为 24/25/30/60/120（`specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 2）；比例预设为 16:9 1920×1080、9:16 1080×1920、1:1 1080×1080、4:3 1440×1080、3:4 1080×1440、3:2 1620×1080、2:3 1080×1620、2.39:1 1920×804（10.15.4.2 / 10.17；导出分辨率在导出设置中选择）。切换预设是一步本地历史；现有片段的 `in/out/start` 不变，预览/导出先按新画布 `contain` 得到基础矩形，再应用片段 `transform`/`opacity`（`specs/canvas/timeline/canvas-timeline-preview-editing.md` §2）；切换后清空图片预览缓存并按新显示档位重取；层内黑边透明，最终画布底色为黑（见 5.1/6.4）。
8. `parseTimelineData` 用于加载、剪贴板、编辑器打开、保存、导出前；非法数据不得静默修正。画布加载遇到非法时间线数据时，卡片显示「时间线数据无效」并禁用编辑/导出；剪贴板中的非法时间线节点整包拒绝。
9. `schemaVersion` 为 8；读取 v7 时迁移为 v8、v6 链式迁移，v5 及更早一律拒绝（同一「数据无效」路径），不猜测解析（`specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 1.6–1.9；`specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 1.5）。可视轨片段的 `start` 自 v3 起持久化（主轨连续、覆盖轨允许空隙），音频轨 `start` 同样必填（见 `specs/canvas/timeline/canvas-timeline-model-revision.md` 数据契约与第 4 节）。
10. 时间线文档不设固定 32 KB 体积上限；`parseTimelineData` 不再以整文档 UTF-8 字节数拒绝数据（10.28）。字段级 label/name 长度、像素尺寸、时间边界等既有校验不变；保存链路的历史快照、delta 与传输预算作为实现风险在 10.28 中单独约束，不伪装成时间线文档解析规则。

### 3. 素材来源与引用

1. 素材箱是时间线文档的一部分；素材面板展示素材箱条目，以及当前画布中尚未加入素材箱的视频/音频/图片节点。（10.8 已确认：画布资产标签展示全部候选，已加入项保留并标记「已添加」；见 10.8.2.3。）
2. 从画布节点添加：按 `src` 去重；若素材箱没有该 key，先探测并创建 `TimelineSource`，再加入片段；若已有，复用素材并加入新片段。记录 `sourceNodeId` 仅用于溯源。图片节点取其主图 `src`（多图节点不展开 `multiResultKeys`；外部 URL 的图片节点按 3.9 拒绝）；节点的 `naturalWidth`/`naturalHeight` 可能是 600×默认内容高度的占位值或客户端探测值，只作展示提示，时间线尺寸按 3.5 重新取得权威值；`rotation`/`flipH`/`flipV` 当前没有渲染消费方，时间线一律忽略；需要旋转/翻转后的画面时，先执行图片派生操作并添加派生节点。
3. 上传：复用既有上传链路（素材使用 `source=upload`，导出产物使用 `source=derived`）；上传前仍按片段 400 条上限预检，片段已满则不发起上传，避免产生未引用文件；素材数量不设上限，不再因素材箱 50 条拒绝上传（10.28）。上传完成后探测并创建草稿素材箱条目，再加入片段。图片上传沿用既有图片白名单；上传结果的服务端探测 `width/height`（EXIF 已归一）可直接作为图片源尺寸。草稿素材箱随节点保存后持久化；保存后删除片段仍可重新添加，不必重传。未保存即放弃草稿/关闭页面时，上传文件可能成为未引用对象，按既有 GC 宽限回收；同一编辑器会话内仍可复用，不重传。
4. v1 不直接打开资产库选择器；用户可先把资产插入画布，再从素材面板添加。
5. 添加/探测素材时，按 key 在会话内缓存权威元数据：`kind`、可解码性；视频/音频另缓存 `duration`/`hasAudio`/`channels`，图片另缓存 `width`/`height`。视频/音频探测使用 Mediabunny `Input` + 受管 URL（Range/签名由 `web/src/lib/file-access/` 解析），不依赖源节点 `data.duration`/`hasAudio` 的可选回填值；`data.duration` 只作展示兜底。图片尺寸只接受两类权威来源：本会话上传结果的服务端 `width/height`（EXIF 已归一），或对源 key 的原图探测（先经 `resolveMediaUrlWithRetry` 解析受管 URL，再用 `loadMediaDimensions` 读取尺寸，返回 0 视为失败）；图片节点的 `naturalWidth`/`naturalHeight` 只作展示提示，不作为时间线尺寸来源（创建/资产/生成节点可能含 600×默认内容高度占位、0 或客户端探测值）。尺寸探测成功不等于可解码；添加素材时还必须对同一源完成一次像素解码（`HTMLImageElement.decode()` 或小尺寸 `createImageBitmap`），失败拒绝添加。动态 GIF/APNG/动态 WebP/动态 AVIF 在预览与导出中一律按首帧静态处理，不得继续动画。探测失败、时长/尺寸不可得、容器/编码/图片不可解码或图片超过 2.2 的像素上限时拒绝添加并提示。写入 `TimelineSource` 的值直接取自本次权威来源；`parseTimelineData` 只校验内部一致性（见 2.2），不重新探测。导出前逐源复核：视频/音频可解码且实际音轨/声道一致，图片可解码且实际宽高与文档一致；不一致按源不可用阻断并提示重新添加。
6. 音频源超过 2 声道、视频源音轨超过 2 声道时拒绝添加（与客户端媒体编辑既有策略一致）并说明原因；图片源没有音轨，不适用声道限制。
7. 素材是对源 key 的快照引用：源节点之后换源、删除或改名，不改变已建素材与片段；旧 key 继续被台账计数。源文件被删除时素材标记缺失，见规则 8。
8. 同一源可在素材箱中只有一个条目，被多个片段引用；台账按节点对 key 去重。
9. 时间线文档不保存签名 URL、海报 URL、`?w=` 或任何渲染期派生地址。外链、`blob:`、`data:`、`/api/files/` URL 与非严格 key 的裸路径一律拒绝，只接受 `isStorageKey` 通过的内容 key。
10. 素材缺失/不可解码：素材与片段保留并标记缺失；预览占位、音频静音；图片解码失败/CORS 失败同样按缺失处理；导出阻断并列出缺失项；用户可删除片段/素材后继续。

### 4. 轨道与片段编辑

1. 添加片段：加入当前选中的同类轨道（视频轨接受视频/图片，音频轨接受可提供音频的源，含可提供音频的视频源；见 10.30）；优先放在播放头；若与已有片段重叠，则放在该轨道最后一个片段之后；片段总数已达 400 时拒绝添加。视频/音频片段使用源可用时长（`in = 0`、`out = floorToTick(source.duration)`）；图片片段默认时长 5 秒，`in = 0`、`out = 5`。若片段时长 `< 1 个项目帧` 则拒绝并提示（`specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 3.2–3.3）。无同类轨道时由放置事务创建一条同类承载轨后再插入，不创建空轨。新增片段不携带 `retime`（rate 1，`specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 4.8）。
2. 移动：水平拖动，视频/图片/文本片段落点按当前项目帧率对齐到最近 `1/fps`；音频片段落点、吸附目标与参考线按整数 tick 精确计算，不经过帧量化（`specs/canvas/timeline/canvas-timeline-audio-time-precision.md` 规则 2、4）；吸附播放头、片段边缘与时间线 0 点，阈值 8 CSS px（相对于时间线内容，不受画布缩放影响）；可在同类轨道之间移动（跨轨规则见 10.24；主轨按插入下标、覆盖轨/音频按绝对起点）。时间线时长为派生值 `round((out - in) / rate)`（图片片段为 `out`，`specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 2.2）；落点上界按 `specs/canvas/timeline/canvas-timeline-model-revision.md` 1.9 的有效跨度，不按固定时长钳制；与相邻片段重叠的位置不允许落点，拖动中显示无效状态。
3. 裁剪：左/右把手；音频左侧调整 `in` 与 `start`，右侧调整 `out`；主轨（视频/图片）右把手按 10.11.2.3 的序列涟漪裁剪，覆盖轨右把手只改源内 `out`、不移动后续片段；左把手按 10.29.3；主轨片段起点由顺序派生，覆盖轨左把手调整绝对起点。时间线 delta：视频/图片/文本先按项目帧率量化为新时间线时长，音频按整数 tick 计算（`specs/canvas/timeline/canvas-timeline-audio-time-precision.md` 规则 5）；rate ≠ 1 时源边界按 `specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 4.2 以新时间线时长乘以 rate 单次取整（右裁固定 `in`、左裁固定 `out`），下列直接加减 `in/out` 的公式与音频端点联动为 rate 1 的退化写法。
   - 音频（rate 1）：左侧 `in' = clamp(in + delta, 0, out - 1 个项目帧)`、`start' = start + (in' - in)`，若 `start' < 0` 或小于前一相邻片段结束则拒绝；右侧 `out' = clamp(out + delta, in + 1 个项目帧, floorToTick(source.duration))`，若 `out'` 大于后一相邻片段起点则拒绝。`delta` 按整数 tick 计，不经过帧量化（`specs/canvas/timeline/canvas-timeline-audio-time-precision.md` 规则 5）。rate ≠ 1 时源边界按变速 Spec 规则 4.2 计算，左裁保持右边缘、右裁保持起点，派生时长不足 1 个项目帧拒绝；不设 180 秒预算，拖动预览与提交的内容宽/标尺/滚动按 `specs/canvas/timeline/canvas-timeline-model-revision.md` 1.9 的有效跨度扩展。
   - 图片：主轨右把手按 10.11.2.3 的图片裁剪公式（`outTick' = max(1, outTick + deltaTicks)`，起点不变，不设 180 秒上界），主轨后续片段由序列涟漪；覆盖轨右把手只改 `out`、不移动后续片段；左把手按 10.29.3；不足 1 帧拒绝。
   主轨按 10.11.2.3 / 10.11.3.7 实时涟漪；覆盖轨只改源内 `out`，后续片段保持绝对 `start`；本节同轨重叠检查只约束音频轨。指针取消时恢复裁剪前状态。
4. 分割：在播放头处把选中片段切成两段，间隙为 0。视频/音频按 `specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 4.3：`cutTick = inTick + round((splitTick - startTick) * rate)` 只取整一次，前段保持 `in` 不变、`out = cut`，后段 `in = cut`、`out` 不变、`start` 取前段派生终点 `startTick + round((cutTick - inTick) / rate)`（不直接写播放头 `splitTick`）；两段保留同一 `retime`，源跨度守恒。图片无 `retime`：前段 `out = split - start`、后段 `out = start + out - split`、`in = 0`、`start = split`。播放头不在片段内部、任一侧不足 1 个项目帧，或片段总数已达 400 时禁用；分割产生新的 clip id，进入一步本地历史。
5. 删除：移除选中片段；主轨后续片段左移补位，覆盖轨与音频轨留下空隙；轨道与素材保留。
6. 吸附开关默认开启；v1 不提供网格吸附、磁性轨道、涟漪编辑或覆盖模式。
7. 时间轴缩放：手动 20–200 px/s，默认 24 px/s；适配按合成时长计算，可低于手动下限（4–200 px/s）。适配与手动缩放的滚动锚点、播放跟随、暂停态定位可见性与内容宽度按 10.12 执行。标尺随缩放切换秒/帧刻度；播放头可拖动定位；所有界面时间值按当前项目帧率 `1/fps` 量化（`specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 3.1、4.2）。
8. 轨道控制：静音、音量（0–1）；片段检查器提供片段音量与静音。视频/音频片段音量自 2026-12-04 起为 dB（`[-60,20]`，默认 0），轨道音量仍为 0–1（见 10.30）；视频轨的静音/音量只作用于该轨视频源的声音；图片片段没有音频，检查器不显示音量/静音。v1 不提供独奏、锁定。
9. 选中为单选；点击片段选中，Esc 清除；Delete/Backspace 删除；不做框选多选。
10. 快捷键（编辑器内）：Space 播放/暂停；←/→ 逐帧；Shift+←/→ 1 秒；Home/End 跳到 0/末尾；Ctrl/Cmd+Z 撤销、Ctrl/Cmd+Shift+Z 重做；S 在播放头分割。快捷键只在编辑器焦点内生效，文本输入框聚焦时不触发，不穿透画布。
11. 所有拖动/裁剪会话必须通过共享的 `startWindowPointerSession` 建立窗口级指针会话：仅主键启动、按 `pointerId` 过滤、`pointerup` 提交、`pointercancel`/`blur` 取消并恢复，卸载清理通过统一 cleanup；不得手写事件监听子集。
12. 每次离散编辑（添加、删除、移动提交、裁剪提交、分割、轨道增删/重排、静音/音量提交、合成设置）进入编辑器本地历史，一次用户动作对应一步；拖动中的连续位置不进入历史。标题改名只经节点卡片入口，不进入编辑器本地历史（见 10.9.1）。
13. 粘贴时间线节点：保留素材箱、轨道、片段与合成设置；图片片段同样受 1 个项目帧、同轨不重叠与总数限制（`specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 3.7）；若粘贴后片段总数 > 400，整包拒绝；非法载荷整包拒绝。粘贴不复制编辑器草稿或播放状态。

### 5. 预览与播放

1. 编辑器预览监视器按合成宽高比显示，最终底色黑；视频/图片片段先按源显示尺寸 `contain` 得到基础矩形，再应用片段 `transform` 与 `opacity` 绘制到透明层；变换后可超出画框并被预览视口裁剪（`specs/canvas/timeline/canvas-timeline-preview-editing.md` §2）。层内黑边透明，因此上层不会遮住下层，最终黑底只在最底层可见；图片保留 alpha，透明区域透出下层。
2. 主时钟优先为 `AudioContext.currentTime`；纯图片时间线（无视频/音频片段）不要求创建 AudioContext，直接使用 `performance.now()`；AudioContext/音频图不可用时也降级为 `performance.now()`（仅画面，无混音）。播放时：
   `timelineTime = anchorTimeline + (clock.now() - anchorClock)`；
   暂停/定位/从非 0 播放头开始/标签页恢复可见时重设 `anchorTimeline` 与 `anchorClock`。元素的源内时间换算为 `sourceTime = clip.in + (timelineTime - clip.start) * rate`，`rate = clip.retime?.rate ?? 1`（`specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 2.4）。降级时钟使用同一锚点公式，并与正常路径一样执行 5.6 的漂移检查与重定位；该模式没有音频可同步，漂移只约束视频/图片画面与播放头。`AudioContext` 在后续播放/定位时恢复可用则切回，不要求播放中热切换。播放中因音频图失效（如单个元素建源失败触发 5.10 静默降级）必须切换时基时，先按旧时基取当前 `timelineTime`，再在新时基重设锚点，保证时间连续；不得跳变，也不得因此判定播放结束。
3. 视频预览使用会话级 `<video>`：每个活动视频轨最多 2 个（当前片段 + 下一片段预取），全局最多 4 个；音频使用会话级 `<audio>`：每个活动音频轨最多 2 个，全局最多 4 个；视频/音频媒体元素总数 ≤ 8。只加载播放头附近的活动/相邻片段，离开后暂停并释放；不得为每个片段常驻媒体元素。预算不足时放弃预取，接受切点短暂加载空档。图片预览使用独立的会话级解码缓存（键为源 key + 档位）：每个活动视频轨最多 2 张（当前 + 下一片段），全局最多 4 张，同时驻留位图总字节 ≤ 256 MB（按 `width × height × 4` 估算），超出时先释放非当前片段；经 `withManagedFileWidth` 按 `contain` 后的显示宽度构造 `?w=` 逻辑 URL（服务端归一到档位表且不放大），由 `resolveMediaUrl`/`resolveMediaUrlWithRetry` 解析地址，`fetch` 时按 `credentialsForDelivery(delivery)` 设置凭据，再对响应字节用 `createImageBitmap` 解码（只取首帧、应用 EXIF 方向、保留 alpha），不得用会播放动画的 `<img>` 绘制；signed 地址失败时强制刷新描述一次。服务端对 APNG 不生成静态档位、`?w=` 会回退原图，首帧冻结由 `createImageBitmap` 保证。不为每张图片常驻原图；离开活动窗口后释放并 `close()`。图片不计入 8 个视频/音频媒体元素，但计入图片解码预算；预算不足时放弃预取。首次 `?w=` 派生受 sharp 池限流，加载中显示占位、不阻塞主时钟；503/429 按 5.10 的可重试错误处理（失败分类与重试上限见 10.15.4.1.8）。
4. 所有进入 WebAudio/画布绘制的媒体元素必须设置 `crossOrigin="anonymous"`（包括 `<audio>`），且 S3/MinIO 桶返回 ACAO；否则预览音频会被 WebAudio 静音。图片绘制必须经带 CORS 的 `fetch` + `createImageBitmap`（或等价解码）加载，否则 canvas 被污染、预览与导出都无法读像素；不得使用不带凭据模式的裸 `<img>` 读像素。视频元素保持 `muted = false`，通过 `MediaElementAudioSourceNode → 轨道/片段 GainNode → 主 GainNode → 输出` 控制可听性与音量；轨道/片段「静音」通过 GainNode 置 0 实现，不得使用 `element.muted` 代替。仅当 AudioContext/音频图不可用、需要无声降级时，才允许把元素 `muted = true` 并跳过 WebAudio；正常播放路径仍只用 GainNode。
5. 播放/暂停/定位：
   - 播放从播放头开始，所有活动视频/音频元素与图片层按主时钟对齐；
   - 用户显式定位（标尺点击/拖动、播放头拖动、键盘定位）在播放中或启动中先暂停预览，再按暂停态定位（10.20.1）；引擎内部定位（漂移修正、切点、可见性恢复、数据替换）不改变播放状态；
   - 暂停态定位时设置各活动元素 `currentTime`，等待可用帧后绘制（暂停态就绪判定见 10.9.4，播放态内部重定位的绘制门控见 10.13）；
   - 到达合成末尾自动暂停并回到末尾；
   - 播放头与进度通过 rAF + ref/DOM 写入，不逐帧写入 React 状态或画布 store。
6. 漂移：播放循环每帧比较元素源内时间与主时钟换算值，按 10.20.2 控制——一帧内不干预；超过一帧且不超过 150 ms 用播放速率伺服；超过 150 ms 或缓冲恢复后用单飞、带 seek 延迟补偿的重定位，`seeked` 后先呈现可绘制帧并冷却再评估。任何 seek 延迟下不得形成「`seeked` 后同一帧立即再次 seek」的自锁；缓冲期间不得靠 seek 恢复。稳态目标 ≤ 1 帧；定位/切点完成后 250 ms 内恢复连续绘制，残余偏差由速率伺服收敛。测量点为元素 `currentTime` 与主时钟换算值；图片层按主时钟直接绘制，不参与元素 `currentTime` 漂移测量。
7. 音频：轨道静音/音量、片段静音/音量实时生效；v1 不做响度归一化、淡入淡出或独奏。片段音量自 2026-12-04 起为 dB `[-60,20]`、默认 0，混音增益为 `track.volume * 10^(clip.volume/20)`，允许 `+20 dB` 与多轨叠加；2026-12-09 起预览与导出主输出均加限幅（−1 dBFS、20:1、0.98 headroom）防止硬削波，规则以 `specs/canvas/timeline/timeline-audio-separation.md` §5 第 8 条为单一权威（见 10.30 与 `specs/canvas/timeline/timeline-media-engine-architecture.md` §5 第 8 条）。
8. v1 视频预览（预览监视器）的暂停定位、播放、音频与波形按 `timeline-proxy-only-editing.md` 使用单一代理编辑源（短代理共享 Blob、长代理 Range，未就绪/失败显示占位，不自动回退原源；原源只用于导出与手动降级），导出、图片预览与纯音频 m4a 保持原源；代理生成触发为视频源加入时间线与编辑器打开补缺，预览不新增生成入口或第二套 ffmpeg/雪碧图配方（雪碧图沿用统一 `sprite.storyboard`，随同一 Bundle 生成）；视频胶片条按 10.15.3.6 以同一 Bundle 的统一雪碧图为基线、代理解码为回退，但使用独立 Worker/缓存；图片预览复用既有 `?w=` 缩放缓存（sharp 池），按合成尺寸解码，不常驻原图。视频片段块显示源海报/占位，图片片段块显示源图缩略/占位，不做多格胶片条；预览监视器与导出中的动态图按首帧静态显示（片段块缩略不作为时间线播放）。音频片段用客户端 peaks 绘制轻量波形（复用 `lib/audio-peaks` 缓存，不为每个片段创建 wavesurfer 实例）。
9. 打开编辑器时暂停画布媒体；关闭编辑器时不自动恢复播放。
10. 源缺失/解码失败/CORS 失败：该片段按不可用处理，不绘制该层的过期帧（监视器保留黑底或其它可用层，视为画面占位）、音频静音，监视器给出可关闭的错误提示；导出前统一阻断。图片解码/绘制失败、图片 CORS 失败或 canvas 被污染同样按不可用处理；图片 `?w=` 档位生成过载（503/429）按 10.15.4.1.8 有界重试并给出可重试提示，不视为源缺失，也不静默改请求原图；签名地址的 403/404 按存储规则 3.6 强制重描述一次。CORS 失败按源/桶作用域，同桶片段可能全部不可用，来自其他可用源的片段继续播放；带 `crossOrigin` 的媒体元素可能整体无法加载，不回退到无 CORS 的第二套元素（会污染画布/无法混音）。若仅 AudioContext/音频图不可用而元素可加载，视频仍可静默预览（按 5.4 的降级 `muted = true`）。
11. 浏览器不支持 WebCodecs/必要编码器时，预览可以降级为仅视频/图片画面（无混音，按 5.4 允许元素 `muted = true` 的无声降级；主时钟按 5.2 降级为 `performance.now()`），导出按钮禁用并说明原因。纯图片预览不依赖 WebCodecs/编码器，H.264/AAC 不可用只影响导出。
12. 仅音频时间线可以编辑、保存与预览；导出禁用（至少需要一个视觉片段：视频或图片）。纯图片时间线可编辑、保存、预览与导出；导出时没有可听音频，仍生成等长静音 AAC 轨。

### 6. 导出

1. 导出是显式动作。前置步骤：
   - 若草稿有未保存变更，先执行一次「提交草稿」：本地校验并写回节点 `data`（一个 `withHistoryBatch`），不关闭编辑器；本地校验失败则中止，节点删除按 7.7 关闭并丢弃草稿；
   - 校验非空、至少 1 个视觉片段（视频或图片）、所有素材源可用（视频/音频可解码，图片可解码且宽高有效）、片段数在上限内（素材数与轨道数无上限，10.28）、浏览器支持所需编解码能力：按导出设置的有效码率（10.34.3.4）探测 H.264 与 AAC——编辑器打开时按 10.34.4.1 的分辨率 × 预设画质矩阵，确认时按 10.34.4.4 对最终设置精确探测；AAC 按 48 kHz/双声道检查 `canEncodeAudio("aac", { sampleRate: 48000, numberOfChannels: 2 })`；能力与尺寸、帧率、码率、声道相关，不得只检查编解码器名称；逐源做一次解码预检（复用图片缓存或小尺寸派生），让 CORS/解码/尺寸错误在渲染前暴露；
   - 导出产物使用服务端签发的 derived 上传授权：以 `{ projectId, timelineNodeId, intentId }` 申请 `timeline-export` 用途授权，不套用普通素材上传的 `maxSizeMb`/`maxBatchBytes` 预检；授权失败、配额不足或上传中断时中止并保留具体原因。按「码率 × 合成时长 + 容器/AAC priming 开销」预估的输出大小只用于界面提示，不作为阻断条件；
   - 若存在配额查询接口，可在渲染前提示配额风险，但不阻断；complete 阶段仍以服务端配额为权威。
2. 输出规格：mp4，H.264 视频 + AAC 音频，视频帧率等于文档 `fps`（`specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 7.1–7.5），fastStart；分辨率取导出设置档位（1080p 按合成尺寸、720p 等比 2/3，见 10.17）；视频目标码率取导出设置的有效码率（预设档位或自定义，10.34.3.4）；音频 128 kbps、48 kHz、双声道。时间线导出不复用源码率封顶策略，以选定目标码率保证体积可预估。
3. AAC 编码路径：现有单节点管线使用 Mediabunny 的 `canEncodeAudio("aac")` + `AudioSampleSource({ codec: "aac" })`，不可用时回退服务端；时间线 v1 无服务端回退。目标桌面 Chrome/Edge 是否原生支持 WebCodecs AAC 编码未在仓库中验证，因此 v1 显式引入与当前安装的 Mediabunny 1.61.4 兼容（peer `mediabunny ^1.0.0`）的 `@mediabunny/aac-encoder`，按扩展文档用 `registerEncoder` 注册（实现 `CustomAudioEncoder`）；能力检查以注册后的 `canEncodeAudio("aac", { sampleRate: 48000, numberOfChannels: 2 })` 为唯一判定。该依赖是「不依赖浏览器原生 AAC」的保证，不是既有管线的必需条件；若实测目标矩阵原生可用，可在用户确认后降为可选（见「已确认决策」第 9 项）。视频按导出设置的有效码率与文档帧率探测（10.34.3.4 / 10.34.4；`specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 7.3 的帧率口径继续有效）。任一不可用则禁用导出并给出可本地化错误；v1 不做服务端兜底或 Opus/WebM 备选。注意：Mediabunny 的编码器注册是全局能力且无注销 API；导出模块应在首次加载时注册（建议由导出预检动态导入；若被编辑器静态引入，则打开编辑器即生效，需在回归中记录），注册后 `canEncodeAudio("aac")` 全局变为可用，原先回退服务端的非 AAC 转编/音频截取可能改走客户端；实施时必须回归这些既有用例并记录行为变化（见「技术影响」与「已确认决策」第 9 项）。
4. 渲染在客户端完成：
   - 画面：Mediabunny `Output` + `CanvasSource`；当前安装的 Mediabunny 1.61.4 `CanvasSource` 没有 duration 属性，输出时长由每帧 `add(frame / frameRateToNumber(fps), 1 / frameRateToNumber(fps))` 的末帧时长决定，末尾不足一帧按一帧处理（见本节第 4 条末项）；视频片段每个活动片段使用一个 `VideoSampleSink`/`CanvasSink` 顺序迭代器，按输出帧时间推进，不得每帧重建 sink；绘制顺序为先取帧/绘制、再 advance，最后一个视频帧保持到片段结束；视频 sink 必须产出与基础矩形等宽高比的画面（或从带 letterbox 的输出中取实际画面矩形），再按 `transform`/`opacity` 绘制，不得把带黑边的整幅输出画布当作元素矩形；图片片段使用图片解码缓存，先按源显示尺寸 `contain` 得到基础矩形，再应用片段 `transform` 与 `opacity` 绘制并保留 alpha；输出画布尺寸在初始化后固定，渲染中不得改变；不得跨层复用会被下一次绘制覆盖的池化画布；按轨道自底向上绘制，透明层 `contain`，最终画布填黑；无片段处为黑帧。
   - 图片解码：按原图 key 经 `resolveMediaUrlWithRetry` 解析受管 URL，按 `credentialsForDelivery(delivery)` `fetch`，再用 `createImageBitmap(blob, { imageOrientation: "from-image", resizeWidth, resizeHeight, resizeQuality: "high" })` 直接解码到基础 `contain` 矩形乘以 `max(1, scaleX, scaleY)` 的采样尺寸（保持基础矩形宽高比，受源分辨率与输出画布限制；取首帧、EXIF 已定向、保留 alpha），不经过 `?w=` 的 q75 WebP 中间派生，以保证导出画质；每个活动图片只保留一个位图，进入活动窗口时加载，离开/取消时 `close()`；不得为全部片段预加载原图。
   - 音频：`AudioBufferSink` 按视频/音频片段的派生布局与速率映射解码。不保持音高（`maintainPitch === false` 或 rate 1）时，源窗口 `sourceStart = clip.in + (windowStart - clipStart) * rate`、块时间线位置 `clipStart + (chunk.timestamp - clip.in) / rate`，节点 `playbackRate = rate`；保持音高时按 `specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 7.3/9/10 走流式 WSOLA，节点 `playbackRate = 1`，伸缩状态跨 5 秒分块复用（规则 7.3）；图片片段、`hasAudio === false` 或 `channels === 0` 的视频片段不参与音频混合；按 5 秒上限切块，用 `OfflineAudioContext`（48 kHz、双声道）混合片段/轨道增益与静音；**每个块（包括全静音块）都必须渲染为长度恰好等于该块时长的 buffer 并按序 `AudioBufferSource.add`**；块长 = `min(5s, 合成时长 - 已渲染时长)`，最后一块长度等于剩余时长（不补到 5 秒）、不越过合成末尾；不得跳过空块。全部块时长之和必须等于合成时长；无任何可听音频时仍生成等长静音 AAC 轨。
   - 输出时长等于合成时长；末尾不足一帧按一帧处理；音频不足补静音。
5. 音画同步：视频帧与时间线时钟对齐；导出音频起点允许因 AAC priming 产生约 40 ms 偏移，容差按绝对时间 `max(66.7 ms, 2 / fpsNumber)`，视频内部 `max(33.3 ms, 1 / fpsNumber)`（`specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 7.8）。
6. 进度：渲染 0–90%，上传 90–100%；进度口径复用 `mapFraction` 语义。支持取消；取消、节点删除/宿主失效、卸载、关闭标签页均中止渲染、释放解码器/编码器/图片解码缓存、丢弃产物，不提示成功、不回退服务端。清理必须显式调用迭代器 `return()`、Mediabunny `Input.dispose()` 与 `Output.cancel()`；取消后晚到的 `createImageBitmap` 结果必须立即 `close()`，不得挂入缓存。
7. 上传：`POST /api/files/upload?source=derived`；只把响应 `key` 写入节点数据，`url` 不持久化。上传失败（含授权失效、配额不足、中断或 complete 失败）不回退、不自动重试；保留具体原因，用户手动重试。渲染后不再按固定体积上限丢弃产物。
8. 成功：
   - 创建新的视频节点，`source: "derived"`，`src` 为导出 key，写入 `naturalWidth/naturalHeight/duration/fileSize`，标签为 `${时间线标题} 导出`；
   - 使用新的 `commitTimelineOutputNode`（或给 `commitDerivedNodes` 增加 `connect: false` 选项）在时间线节点附近做无碰撞放置，**不建立连线**，不改变当前选择；一个 `withHistoryBatch` 完成；
   - 编辑器保持打开，显示「已生成输出节点」通知；通知提供「定位输出节点」动作：关闭编辑器并选中输出节点（若导出后又有未保存修改，按 7.5 先确认）。时间线节点不因导出产物而追加修改；若导出前按 6.1 提交了草稿，节点数据已在导出前更新为草稿内容。
9. 导出不自动存资产库；用户可在输出节点上使用既有「存入资产」动作。
10. 重复导出创建新的输出节点；内容哈希去重由既有上传链路处理，不保证两次导出的字节完全一致。
11. 导出开始时暂停预览播放、停止预览 rAF/音频输出，并释放预览媒体元素与图片缓存；导出使用独立图片缓存，避免预览与导出两份位图并存。导出期间禁止再次导出、禁止保存/关闭编辑器（可取消导出后操作）；导出完成/取消后回到编辑器，预览按需重新加载，不自动恢复播放，用户可继续编辑或关闭。
12. 无视觉片段（仅音频或空时间线）时导出禁用，提示「至少需要一个视频或图片片段」；纯图片时间线允许导出。

### 7. 保存、撤销与关闭

> 本节第 2、3、4、5、6、10 条中与自动保存方案冲突的语义由 `specs/canvas/canvas-autosave-history-semantics.md` 规则 4、4.7、4.8、7 覆盖；第 1、7、8、9 条与原子提交约束继续有效，本文不复制覆盖条款正文。实现时按引用文件的「文件名 + 规则编号 + 规则标题」核对，不在两处各自维护同一规则。

1. 打开编辑器时用 `structuredClone`（或等价深拷贝）复制节点数据为草稿；编辑器内所有更新必须产生新的 `sources/tracks/clips` 对象（不可变更新），不得原地修改草稿、节点 data 或历史快照。实现必须补「编辑期间节点 data 与已入栈历史快照内容不变」回归测试。
2. 草稿编辑只改草稿和编辑器本地历史；编辑器本地撤销/重做上限 50 步，只覆盖本次草稿，关闭后清空。合法提交后的写回、合并画布历史、服务端保存与保存状态由 `specs/canvas/canvas-autosave-history-semantics.md` 规则 4 定义。
3. 自动写回：`parseTimelineData` 校验通过后写回节点 `data` 并标记画布脏；失败时按 `specs/canvas/canvas-autosave-history-semantics.md` 规则 4.7 处理。编辑器不再提供手动「保存」按钮。
4. 写回语义是「本地写回 + 交给画布保存状态」：`updateNodeData` 是同步写回，服务器落库由 SaveManager 异步完成；网络/5xx 失败不阻塞编辑器关闭，由 `canvas.save.unsaved` 常驻提示统一表达。编辑器只在本地可判定失败时保留草稿并提示：校验失败、保存前置条件不满足（如编辑器宿主失效）；节点已删除按 7.7 关闭并丢弃草稿。
5. 「取消/关闭」：关闭确认以当前时间线内容是否已同步到节点为准，不再使用「点击保存 / 未保存」基线判定；具体规则见 `specs/canvas/canvas-autosave-history-semantics.md` 规则 4.7。
6. 未同步的时间线内容必须接入 SaveManager 的单一 beforeunload 谓词：编辑器把节点同步状态写入统一 store，SaveManager 的 `hasUnsafeLocalChanges` 读取该状态；禁止新增第二个 `beforeunload` 监听。草稿不参与 `flushOnUnload` 的服务端保存；刷新后草稿丢失是 v1 已知限制。
7. 编辑器打开期间节点被删除（外部动作/程序化删除）时，关闭编辑器并丢弃草稿，给出提示；不得把草稿写回已删除节点。
8. 导出前的「提交草稿」遵循第 3 条同一写回路径，但不关闭编辑器；导出失败/取消时已提交的时间线数据保留，不自动回滚。
9. 选择变化时按 `use-canvas-panels` 的宿主校验关闭编辑器，关闭前按第 5 条处理未同步内容；节点删除时按第 7 条无条件关闭并丢弃草稿。模态打开期间画布选择不可变化。
10. **提交必须原子**：草稿控制器除 `commit` 外提供 `commitWithResult(updater)`，updater 在提交时读取最新草稿并返回 `{ data, result }`。放置、批量添加等需要「读取当前文档 → 计算 → 返回选区/结果」的操作必须经它执行；禁止在提交外捕获渲染前快照计算新文档。所有离散编辑（分割、裁剪、删除、换位、轨道/检查器操作）同样必须把操作函数交给该 updater 执行，不得在事件开始时用渲染快照预计算 `result.data` 后提交。连续/并发提交按调用顺序在前一次结果上重放，各自占用一步历史；失败返回既有错误码且不产生新快照。渲染值可能落后于已发布提交，导出、关闭等事件期决策必须读取控制器同步快照 `getSnapshot()`（`{ data, canUndo, canRedo }`），写回节点必须使用该快照的 `data`。

### 8. 文件引用、删除与配额

1. 受管文件台账按 `specs/canvas/canvas-file-ref-ledger-coverage.md` 规则 1 的单一权威维护；实现时必须把 `timeline-node` 的 `data.sources[].src` 加入该 Spec 的字段清单、`server/utils/canvas-hashes.ts` 与测试。`collectNodeRefs` 必须在现有 `directorState` 提前 return 之前处理 `data.sources[].src`；仅含图片素材、未使用片段或没有 directorState 的时间线也必须计入。本文不复制台账字段清单。
2. 已保存到节点数据的素材箱条目即使未被任何片段使用也计入引用；删除时间线节点或「移出素材箱」后，引用集合随画布保存更新，GC 按既有 48 小时宽限回收。
3. 源文件被资产库/其他入口删除且仍被时间线素材箱引用时，沿用既有引用保护与删除规则；若源已不可用，素材/片段标记缺失，预览占位、导出阻断，用户可删除后继续。
4. 源节点换源/删除不回写时间线素材；旧 key 继续计入引用，直到素材被移出素材箱或时间线节点被删除。
5. 导出产物是普通派生文件（`source: "derived"`），计入用户存储配额，不属于 `_cache/_posters/_renditions` 派生命名空间；删除输出节点/文件按既有派生删除与 GC 规则处理。
6. 时间线文档不复制源文件字节；同一源被多个片段/多个时间线引用时只计一个文件对象、多个引用。
7. 仅音频时间线可保存；导出按 6.12 禁用，不产生输出文件。纯图片时间线可保存并导出，导出产物为普通派生视频文件。

### 9. 限制与错误

| 限制 | v1 值 | 处理 |
| --- | --- | --- |
| 视频轨（承载视频/图片） | 无显式上限 | 受 400 片段、预览媒体预算与 UI 滚动能力约束，不另设轨道数错误 |
| 音频轨 | 无显式上限 | 同上 |
| 素材箱条目 | 无硬上限（视频/音频/图片合计） | 10.28 确认后允许继续添加/粘贴；仍按 `src` 去重 |
| 片段总数 | 400（含图片片段） | 拒绝添加/分割/粘贴 |
| 合成时长 | 无固定上限 | 由片段实际终点派生（`specs/canvas/timeline/canvas-timeline-model-revision.md` 第 1 节） |
| 图片片段默认时长 | 5 秒（可裁剪/延长） | 添加时使用 5 秒；不足 1 帧拒绝 |
| 导出的视觉片段 | 至少 1 个视频或图片 | 仅音频/空时间线禁用导出 |
| 输出分辨率 | 8 个预设，长边 ≤ 1920、短边 ≤ 1080（含竖屏/方形/宽银幕） | 预设外不可选 |
| 输出帧率 | 文档 `fps`（24/25/30/60/120） | 与文档一致；不支持时禁用导出，不回退 30 fps（`specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 7） |
| 输出大小 | 无固定产品上限 | 由 derived 授权与用户存储配额约束；体积预估仅提示，不阻断 |
| 普通素材单文件上传 | 运行时 `upload.max_file_mb`（默认 100） | 既有上传限制；不适用于 derived 导出产物 |
| 源音频声道 | ≤ 2（图片无音轨） | 添加时拒绝 |
| 图片源像素 | 长边 ≤ 8192 且总像素 ≤ 40 MP | 添加/粘贴/解析拒绝 |
| 最短片段 | 1 个项目帧（`ticksPerFrame`） | 裁剪/分割/添加/粘贴钳制或拒绝；解析下限为 1 tick（`specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 3.3） |
| 预览媒体元素 | ≤ 8 个视频/音频元素（每活动轨当前 + 预取） | 只加载活动/相邻片段；预算不足放弃预取 |
| 图片解码缓存 | ≤ 4 张（每活动视频轨当前 + 预取），总字节 ≤ 256 MB | 只加载活动/相邻图片；离开释放；超预算先驱逐非当前 |
| 时间线文档体积 | 无固定字节上限 | 10.28 确认后 `parseTimelineData` 不再按整文档 32 KB 拒绝；字段级限制不变 |

错误必须可区分并可本地化，至少覆盖：空时间线、仅音频不可导出、超过片段数、导出授权失败、配额不足、浏览器/编解码不支持（H.264/AAC）、导出能力探测失败、源缺失、源不可解码/截断、图片解码/绘制失败、图片尺寸不可得、图片像素/尺寸超限、图片缩放档位过载（503/429）、音频声道不支持、CORS/音频图不可用、上传失败、用户取消、保存校验失败、数据版本不支持。素材数量与整文档 32 KB 不再作为用户可见错误来源（10.28）。禁止用静默兜底或吞异常代替错误提示。导出能力探测失败的三态语义由 `canvas-timeline-node.md` 10.25「导出能力探测失败与不可判定状态」定义（已确认）。

### 10. 编辑器布局与面板（布局对齐修订，已确认）

> 2026-11-15 新增修订，本节状态「已确认」（用户 2026-11-15 明确确认）。第 1–9 节与现有实现继续有效；本节与既有布局描述冲突时以本节为准。本节只改编辑器工作区布局、面板行为与布局相关焦点规则，不改时间线文档、数据模型、编辑操作、预览引擎、保存/撤销/导出/剪贴板契约；v1 实现仍未提交（见「当前状态」）。2026-11-15 按用户反馈修订：不对齐即梦配色、优先复用 shadcn 组件；素材区维持现有两段式列表，不新增可折叠组；编辑器跟随应用明暗主题。阶段 A 已实现并通过浏览器走查（工作区未提交，见「当前状态」）；阶段 B 已实现并通过浏览器走查（工作区未提交，见「当前状态」）；阶段 C 实施需单独确认；commit/push 仍须单独确认。2026-11-15 新增 10.8 第二轮布局与操作对齐修订（状态「已确认」），取代 3.1 的候选展示口径、10.1.1 的「不采用分组规则」、10.2 阶段 B 的素材区与轨道头描述、10.3.6 的检查器默认展开、10.4.1、10.4.4 的 128px 轨道头、10.4.7 的「不预留筛选」，并调整验收 20/22 的口径；上述条款按 10.8 执行。

#### 10.1 目标与边界

1. 参照即梦可确认的能力（全屏编辑器、可调整高度的时间线编辑器、可调整宽度与可折叠的画布资产面板、播放/编辑工具栏）与通用 NLE 惯例，确定本项目的布局目标：预览优先、面板可调、资产栏可折叠、底部时间线随内容自适应；即梦的「已导入资产 / 画布资产」两个面板只作为能力证据，不采用为分组规则（见 10.4.1）。（10.8 已确认：采用「素材箱/画布资产」双标签，但标签语义是文档素材箱与画布候选，不等同于即梦的「已导入资产/画布资产」；见 10.8.2。）
2. 不声称复刻即梦未验证的配色、轨道位置或检查器形态（证据边界见「证据与未验证项」）。
3. 功能边界不变（见「非目标」）。本节不新增：文本/字幕轨、贴纸、特效、转场、AI 工具坞、导出到第三方剪辑软件、云端渲染、素材库管理、多选/波纹编辑/跨轨拖拽、节点卡片 Edit/View 双入口；预览缩放/平移/全屏已由 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §7 纳入，不再属于本节非目标。
4. 仍以桌面 Chrome/Edge 为目标，不新增移动断点或触屏布局。
5. 直接替换现有固定 42vh 时间线、常驻三栏与固定轨道头实现，不保留开关、特性标志或兼容层。
6. 控件实现遵循 web/AGENTS.md 八.4、九.2；不为对齐即梦改写组件皮肤或引入新配色体系。

#### 10.2 阶段划分

- **阶段 A（P0，先实施）**：顶部工具栏 48px；底部时间线自适应内容并可拖拽高度；资产栏可折叠；检查器可折叠；轨道头与片段区纵向滚动同步；布局相关焦点规则。
- **阶段 B（P1，阶段 A 验收通过后实施）**：素材区维持现有两段式列表（素材箱 + 当前画布可加入的媒体节点），不新增可折叠组；资产栏宽度可拖拽（240–360px）；轨道头 128px；时间线工具栏图标化并保留可访问名称。（10.8 已确认：素材区改为双标签/筛选/双列网格，轨道头收窄至 64px；见 10.8.2/10.8.4。）
- **阶段 C（P2，需单独确认）**：视觉收敛（连续工作区、去分隔带）；不对齐即梦配色，不引入固定深色。

#### 10.3 阶段 A 规则

1. 全屏模态保留（1.5 不变）；顶部工具栏高度 48px，现有控件尺寸与交互不变。
2. 底部时间线高度状态机（编辑器工作区与时间线由垂直 `ResizablePanelGroup` 承载，`height` 指 6px 分隔条与时间线面板高度之和）：
   - `auto`（初始）：高度 = 6px 分隔条布局轨道（中央 1px 线位 + 上下各 3px 留白）+ 36px 工具栏 + 28px 标尺 + 70px × 轨道数 + 预留横向滚动条高度（优先取运行时实测 `offsetHeight - clientHeight`，验收基准见第 17 条）；公式已含分隔条，不另计边框；
   - `manual`：用户拖拽或键盘调整分隔条后进入，轨道增删不改变高度，内容超出时纵向滚动；
   - 双击分隔条回到 `auto`，按当前轨道数重算；
   - 上下限：下限 `min(200px, 40vh)`，上限 `max(下限, 60vh)`；所有计算值钳制到该区间；
   - 时间线面板目标尺寸 = `height - 6px`，通过面板 ref 的 `resize()` 同步；程序化同步不视为用户交互，不改变 `auto/manual`；
   - 视口高度变化时，`auto` 重算，`manual` 重新钳制；关闭并重开编辑器恢复 `auto`。
3. 分隔条（`components/ui/resizable`，底层 `react-resizable-panels` v4）：
   - 垂直 `ResizablePanelGroup` 使用 `ResizableHandle` 作为独立 6px 行，沿用官方 Handle 结构（不使用 `withHandle` 抓手），1px 线位（`h-px`/`w-px`）由 `before` 绘制在分隔条中央，默认透明不显示，仅在 hover（`data-separator="hover"`）、拖拽（`data-separator="active"`）或键盘聚焦（`focus-visible`）时显示为 `bg-border`；显示状态由组件原生 `data-separator` 驱动，不新增 JS 状态；线位与相邻面板保持 3px 视觉间距（竖向分隔条左右留白 3px，横向分隔条上下留白 3px，即 2026-12-03 用户澄清的“竖线左右有边距，可以和 Card 分开；横线上下有边距”）；`resizeTargetMinimumSize.fine = 10px`（粗指针 20px）命中区不占布局；`role="separator"`、可聚焦、`aria-orientation="horizontal"`，ARIA 数值由组件按百分比输出；
   - 指针仅主键拖拽（组件原生 3px 起拖阈值），拖拽中实时改变面板尺寸；`pointerup` 后经 `onLayoutChanged` 且 `meta.isUserInteraction` 提交为 `manual`。提交高度必须由回调给出的新布局百分比与分组内容轴尺寸（组高减分隔条）换算，不得在回调内读取面板元素的像素尺寸：回调先于 DOM 应用新布局，像素读数滞后一步，会与 `resize()` 同步互相覆盖；
   - 取消语义按组件原生（面板模式）：`pointercancel`/窗口 `blur`/`pagehide` 结束拖拽会话但不回滚已实时应用的尺寸，面板模式没有取消事件，也不保证经 `onLayoutChanged` 提交（拖拽前的 `auto/manual` 状态不变）；Esc 不被组件消费，拖拽会话继续并在 `pointerup` 正常提交；分隔条聚焦（含拖拽中）时由 10.6.7 阻止 Dialog 关闭。该拖拽会话由 Resizable 组件自身管理，是 4.11 的唯一例外，业务代码不得再手写分隔条指针会话；
   - 键盘：ArrowUp/ArrowDown 或 Left/Right 按组件原生 5% 步长（相对分组尺寸）调整，Home/End 到上下限；面板不可折叠，Enter 无操作；F6 在分隔条之间移焦（组件原生）；
   - 双击恢复 `auto`：以 `disableDoubleClick` 关闭组件默认的 `defaultSize` 复位，并在双击处理器中显式复位（`auto` 高度随轨道数与滚动条变化，不能由挂载时的 `defaultSize` 表达）；两侧宽度分隔条保持组件默认双击复位；
   - 拖拽与键盘调整不产生编辑器历史步骤；拖拽光标、文本选择与布局提交由组件管理；
   - 分隔条聚焦时，Space、Home/End、Delete/Backspace、S 与方向键不触发时间线命令：方向键/Home/End 由组件消费，其余按键按 `specs/canvas/timeline/canvas-timeline-shortcuts.md` 规则 2「解析优先级与键位所有权」把分隔条归为复合控件让位；撤销/重做与 `Ctrl/Cmd+A` 仍按该规则先于复合控件守卫处理；
   - 分隔条上的指针按下只属于布局交互，不得让 Dialog 把内容区内的按下判为外部交互而关闭编辑器：双击高度分隔条恢复 `auto`、双击宽度分隔条恢复面板默认宽度时编辑器必须保持打开，且同一双击不得落到画布上触发画布双击创建菜单。`react-resizable-panels` 在 document 捕获阶段对分隔条命中区的 `pointerdown` 调用 `preventDefault()`；Radix Dialog 依赖 React 合成事件 `defaultPrevented` 的「树内按下」标记会因此被跳过，将内容区内的按下误判为外部并延迟到随后的 `click` 关闭。`DialogContent` 在 `onPointerDownOutside` 中以原始 DOM 事件目标是否位于内容区纠正该误判（真实外部按下仍正常关闭），不得在各分隔条调用方逐个打补丁。
4. 纵向滚动：轨道头列与片段泳道置于同一纵向滚动容器并共享唯一 `scrollTop`；标尺纵向固定、横向随片段区滚动——标尺不得放在泳道的 `overflow-y-hidden` 横向滚动容器内，应作为纵向容器外的独立行并用 `scrollLeft` 同步（隐藏其滚动条），或采用等价结构；轨道头列底部预留与实测横向滚动条同高的占位，保证最后一行对齐；布局开合不得卸载或重建 `TimelineTracks` 与预览画布；若布局提交导致重建，必须在提交后重新应用播放头位置。
5. 资产栏：
   - Resizable 面板默认 280px、最小 240px、最大 360px；不再提供折叠按钮与折叠态；
   - 文件选择 input 常驻面板，上传动作位于标签行尾部；
   - 面板内容常驻挂载，在途上传/探测不中断。
6. 检查器：Resizable 面板默认 280px、最小 280px、最大 360px（2026-12-07 由 240px 提高，资产栏仍为 240px）；与预览列以竖向 `ResizableHandle` 分隔；根容器为 shadcn `Card`，仅覆盖全屏布局所需 `gap-0`/`py-0` 并补充 `h-full min-h-0 w-full overflow-hidden`；常驻挂载，不提供折叠按钮与折叠会话状态，不实现「随选择自动显隐」。
7. 布局状态（时间线高度及其 `auto/manual`、两侧面板宽度）只存在于本次编辑器打开实例：
   - 不写入节点、不进入 `draft`/历史、不进入剪贴板、不参与保存载荷与 beforeunload；
   - 「会话内记忆」指本次编辑器挂载期间；关闭/重开恢复默认；不写 localStorage、sessionStorage 或 store。
8. 依赖与面板结构：新增 `react-resizable-panels`（shadcn Resizable 的底层实现，v4），新增 `web/src/components/ui/resizable.tsx`；业务层只导入 `components/ui/resizable`，不直接依赖 `react-resizable-panels`（web/AGENTS.md 八.4/八.6）。编辑器使用嵌套 `ResizablePanelGroup`：外层垂直分组承载工作区与时间线，内层水平分组承载资产栏、预览与检查器，三者之间各用一个竖向 `ResizableHandle` 分隔；资产栏与检查器均为独立 `ResizablePanel`，默认 280px、最大 360px；资产栏最小 240px，检查器最小 280px。预览吸收剩余空间。面板尺寸使用同一组像素字符串常量（默认/检查器最小 `"280px"`、资产栏最小 `"240px"`、最大 `"360px"`），避免 v4 把数值当像素后引发百分比挤占；资产栏与时间线用 `groupResizeBehavior="preserve-pixel-size"`。两侧面板不再有折叠按钮、`collapsible`/`collapsedSize` 或 `Collapsible` 折叠态；宽度只通过 Resizable 拖拽/键盘调整。2026-12-03 用户要求下方时间线区域使用 shadcn `Card` 根容器且宽度调整工具组之间不显示内部竖线：该 Card 为唯一 Card 表层权威；其覆盖 `gap-0`/`py-0`、`overflow-hidden` 与布局尺寸属于 Card 官方表层样式的允许覆盖，不与“其它 shadcn Card 不覆盖默认样式”的规则冲突。
9. 页面内缩（2026-12-05 用户反馈 Card 贴近页面左右和底部）：工作区布局的最外层容器（`TimelineEditor` 中包住外层 `ResizablePanelGroup` 的 `div`）在左、右、下三边保留 12px 内缩（`px-3 pb-3`），顶部不内缩、保持与 header 贴合。内缩只施加在该外层容器：不得给 Card 增加外边距或承担页面边距，也不得给 `ResizablePanelGroup` 增加 padding（分组矩形参与时间线高度提交换算）；Card 仍铺满各自面板，分隔条、`auto/manual` 高度与面板宽度计算不变。

#### 10.4 阶段 B 规则

1. 素材区维持现有两段式单列结构：上部为素材箱（已加入的源，含上传入口），下部为「当前画布可加入的媒体节点」；两段之间保留现有分隔与标签，不新增可折叠组，也不新增第二个上传入口。（10.8 已确认：改为「素材箱/画布资产」双标签、类型筛选与双列网格；见 10.8.2。）
2. 素材计数、去重、移除确认与台账规则不变；素材条数不设硬上限（10.28）。
3. 资产栏与检查器的宽度由同一个水平 `ResizablePanelGroup` 承载，默认 280px、最大 360px；资产栏最小 240px，检查器最小 280px（2026-12-07 修订）。宽度调整不产生历史步骤，宽度只在本次编辑器打开期间保留；分隔条与高度分隔条使用同一 Resizable 契约与 6px 布局轨道（`w-1.5`/`h-1.5`，1px 线位默认透明、hover/拖拽/键盘聚焦时显示 `bg-border`，无抓手，与相邻面板保持 3px 间距）：`aria-orientation="vertical"`，方向键按组件原生 5% 步长、Home/End 到上下限，面板不可折叠所以 Enter 无操作，双击恢复默认宽度。
4. 轨道头列宽 160px → 128px；轨道名截断，静音按钮保持可见；时间线工具栏压缩为图标按钮组（吸附、缩放、适配、添加视频轨、添加音频轨），每个图标按钮必须有 `aria-label`（复用 `timeline.tracks.*` 键）并提供 Tooltip；吸附按钮保留 `aria-pressed`。（10.8 已确认：轨道头再收窄至 64px，只保留类型图标与静音，轨道名移到 `title`/检查器；工具栏新增左侧编辑图标组；右组保留；见 10.8.3/10.8.4。）
5. 轨道头收窄不得改变片段、播放头、裁剪手柄的指针命中语义与 8px 吸附阈值。
6. 不新增拖放上传；素材箱空态只显示现有上传提示。
7. 不为将来的筛选、分组或搜索预留抽象；若画布候选列表在实践中显著变长，另立修订评估。（10.8 已确认：新增素材类型筛选；搜索/分组仍不实现；见 10.8.2.5。）

#### 10.5 阶段 C（实施需单独确认）

1. 不设与即梦颜色、皮肤或组件外观对齐的目标；控件实现遵循 web/AGENTS.md 八.4、九.2。
2. 视觉收敛仅限工作区连续性：顶部工具栏、传输条、时间线工具栏共享工作区底色，去掉不必要的整宽 card 底色与分隔边框；面板内部保留细边框；是否实施在阶段 C 单独确认。
3. 编辑器 chrome（头部、面板、工具栏）跟随应用明暗主题，不引入固定深色皮肤；预览监视器与媒体内容上的固定黑色舞台、白字信息条、视频覆盖控件及固定深色轨道波形按 web/AGENTS.md 九.2 的例外保持不变；阶段 C 的明暗走查覆盖 chrome 对比度、主题切换与媒体/波形重绘。

#### 10.6 异常与边界

1. 高度上下限冲突（`60vh < 200px`）：下限取 `min(200px, 40vh)`，上限取 `max(下限, 60vh)`，保证区间有效；视口高度 < 600px 时不保证预览可用尺寸，只保证面板可滚动、编辑器不横向溢出。
2. 窗口缩放：按 10.3.2 重算或钳制；`auto` 与 `manual` 都通过时间线面板 `resize()` 同步。分隔条拖拽中窗口缩放由 Resizable 的面板约束重算处理，松手后按 10.3.3 提交。
3. 窄视口：不自动折叠面板、不新增断点；宽度不足时预览按 `contain` 缩小；低于 1024px 宽度不保证三栏同时可用；用户可通过 Resizable 分隔条调整宽度：资产栏 240–360px，检查器 280–360px。
4. 分隔条取消按 Resizable 原生（面板模式）：`pointercancel`/窗口 `blur` 结束拖拽会话但不回滚已实时应用的尺寸，面板模式没有取消事件，也不保证触发布局提交（拖拽前的 `auto/manual` 状态不变），不产生历史步骤；拖拽中 Esc 不被组件消费，会话继续并在 `pointerup` 提交；分隔条聚焦（含拖拽中）时 Esc 不触发 Dialog 关闭或选区清空（10.6.7）。
5. 布局开合与播放：布局变更不得卸载预览画布或 `TimelineTracks`；如实现导致重建，必须在布局提交后重新应用播放头位置；播放中调整布局不得停止播放或改变播放头。布局变化不得自动适配、不得改变 `pxPerSecond`、不得主动重置横向滚动位置；播放跟随在下一帧按新的视口宽重算（10.12.7.7）。
6. 焦点：Resizable 分隔条聚焦时保留焦点并支持方向键/Home/End/F6；确认框关闭后焦点回到时间线区域或触发元素，不落到 body；布局控件的键盘操作不触发播放、定位、分割等无修饰键时间线命令，撤销/重做与 `Ctrl/Cmd+A` 仍按 `specs/canvas/timeline/canvas-timeline-shortcuts.md` 规则 2 处理，Delete/Backspace 在分隔条上让位。
7. Dialog 的 Escape 必须在 `onEscapeKeyDown` 中先按事件目标分流：文本输入框内聚焦时 `preventDefault` 并 blur/提交；分隔条聚焦或拖拽中（拖拽由分隔条持有焦点）时 `preventDefault` 阻止关闭——Resizable 不处理 Esc，拖拽会继续并在 `pointerup` 提交；其余情况才执行选区清空或关闭确认。不得依赖窗口级 keydown 守卫（Radix 的 capture 监听会先于它触发）。
8. 分隔条命中区的 `pointerdown` 会被 `react-resizable-panels` 在 document 捕获阶段 `preventDefault()`；Radix Dialog 以 React 合成事件 `defaultPrevented` 判定按下是否在内容树内，该标记会被跳过并把内容区内的按下误判为外部交互，在随后 `click` 时关闭编辑器。`DialogContent` 必须按原始 DOM 事件目标校正外部关闭判定（目标在内容区内则取消关闭），不得依赖调用方逐个分隔条绕过。

#### 10.7 与既有规则的关系

1. 本节只新增/替换编辑器布局、面板行为与布局相关焦点规则；第 1–9 节的数据模型、操作、预览、导出、保存、引用规则不变。
2. 本节生效后，现有实现中固定 42vh、常驻 280/300px 栏、160px 轨道头等布局常量按阶段替换，不保留兼容路径。
3. 4.10 的全局快捷键规则不变；分隔条/折叠控件聚焦时的例外由 10.3.3/10.6.6 定义。

#### 10.8 第二轮布局与操作对齐修订（已确认）

> 2026-11-15 用户选择「布局 + 操作」范围后新增。本节只改编辑器布局、入口与会话内监听控制，不改时间线文档、数据模型、既有编辑操作语义、草稿、历史、保存、剪贴板、导出与台账口径；新增的播放头左右切见 10.8.7。10.7.1 对第 10 节「仅布局/面板」的限定不适用于本节：本节明确包含局部操作（左右切）与会话内监听控制，但仍不改数据模型、保存、导出与既有操作语义。阶段 A/B 的已实现行为除本节明确取代的条款外继续有效。本节状态「已确认」（2026-11-15 用户确认）；按本节实施，主 Spec 其余部分继续有效。

##### 10.8.1 范围与不变量

1. 借鉴即梦的布局与入口：素材面板双标签、类型筛选、双列网格、已添加/时长角标；时间线左上编辑图标组；窄轨道头；片段时长角标；检查器常驻展开；预览监听音量/静音；播放头左右切。不借鉴配色、皮肤或控件外观；实现遵循 web/AGENTS.md 八.4、九.2，优先使用 `components/ui` 的 `tabs`、`toggle-group`、`slider`、`tooltip`、`collapsible`。
2. 不新增：导出设置/下载到本地、键盘片段重排、跨轨拖拽、多选、片段末尾快捷添加、第三方/云端/批量导出、AI 水印、20 分钟时长、素材搜索/分组、片段多格胶片条、素材栏右缘折叠把手、标尺刻度规则调整；预览缩放/平移/全屏已由 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §7 纳入。缩放滑杆按 2026-12-03 修订纳入 10.12.3。
3. 不改变第 1–9 节的数据模型、操作不变量、预览主时钟、导出计划与渲染、保存/草稿、台账、剪贴板与连线规则；4.10 的全局快捷键集合与 4.9 的单选/Esc 语义不变（快捷键的作用目标与键位所有权见 `specs/canvas/timeline/canvas-timeline-shortcuts.md` 规则 2/5）。
4. 本节新增的布局与监听状态只存在于本次编辑器挂载：当前素材标签、类型筛选、主音量、主静音；两侧面板宽度由 Resizable 面板持有（2026-12-03 修订）。10.12 的视野状态（`pxPerSecond`、适配产生的低于 20 px/s 值、横向滚动位置、跟随挂起与 expected-scroll token、lane 宽度）同属本次挂载的会话状态，按 10.12.9.2 执行。上述状态均不得写入节点、`draft`、撤销历史、剪贴板、保存载荷、`beforeunload`、localStorage/sessionStorage 或 `canvas-document-store`。
5. 不保留旧入口兼容：撤销/重做从头部移出，分割/删除从检查器移出，两段式单列素材列表与 128px 轨道头不保留开关、别名或兼容分支；所有受影响调用方、测试与 i18n 同步更新。`data-timeline-layout-control` 标记与对应专门分支随统一快捷键目标判定一并删除（无其他调用方）。

##### 10.8.2 素材面板

1. 结构（2026-12-03 用户已放行调整）：面板不再保留只有上传按钮的独立头部；首行是 `Tabs` 标签行，行尾放 `icon-xs` 上传按钮，第二行是类型筛选行（`ToggleGroup` 单选，默认「全部」）。默认标签为「已导入」，另有「画布资产」；是否增加「资产库」标签见 10.8.13。标签与筛选使用紧凑尺寸（text-xs，高度不超过 32px），以适配 240px 资产栏。标签与筛选受控值由面板壳层持有，关闭重开重置；`TabsList` 与 `ToggleGroup` 必须有 `aria-label`。上传入口与 10.3.5 的同一 input/在途状态要求不变，改为标签行尾部动作后不新增独立头部行。
2. 「已导入」标签（原「素材箱」，2026-12-03 用户要求改名）：展示 `data.sources`（模型已按 `src` 去重），卡片显示缩略图/类型图标、单行截断标签、时长角标（`source.duration` 已知时）、使用次数、添加片段与移除源操作。移除源仍按 3.2/8.x 二次确认并删除其引用片段；计数、去重、移除确认与台账规则不变，素材条数不设硬上限（10.28）。
3. 画布资产标签：展示 `collectTimelineSourceCandidates` 的全部候选，**包括已加入「已导入」的项**；按 `src` 与「已导入」比较，已加入项显示「已添加」角标，添加按钮禁用并保留 Tooltip/aria 原因；「已添加」角标本身就是可见的禁用原因，不依赖只能 hover 的 Tooltip；未加入项显示添加按钮。取消 `TimelineSourceBin` 现有的「过滤掉已加入候选」行为（取代 3.1 的展示口径；3.2 的去重与添加行为不变）。
4. 标签命名（2026-12-03 用户已放行调整）：「素材箱」改为「已导入」，准确表达当前时间线文档的已导入源；保留「画布资产」。是否加入「资产库」以及它与画布右上角既有资产库入口的关系按 10.8.13 待确认，不在本次默认实现。
5. 类型筛选作用于当前标签，筛选值在「已导入」「画布资产」两个内容标签间共享；如新增「资产库」标签，其搜索与类型筛选由资产库弹窗自有状态承担，不与面板筛选共享（见 10.8.13）；按 `source.kind` / `candidate.kind` 过滤「全部/图片/视频/音频」；单选语义由 ToggleGroup 输出的 `radiogroup`/`radio`/`aria-checked` 表达，不叠加 `aria-pressed`；筛选不改变数据、不触发探测或上传；标签切换与筛选不改变选区、播放头或播放状态。空态判定先看该标签的原始条目是否为空（「已导入」空态 / 无画布候选），原始条目非空但筛选结果为空时显示筛选空态。
6. 网格：双列；视频/图片卡片使用 `ResolvedImage` 的 16:9 缩略图，音频卡片使用类型图标或静态占位，不在素材面板为音频生成波形；标签单行截断；时长角标位于左下，「已导入」条目使用 `source.duration`，画布资产仅在按 `src` 匹配到「已导入」条目时使用该条目的时长；未加入的候选不显示时长，也不为角标额外探测；图片源没有固有时长，不显示时长角标；「已添加」角标位于左上。
7. 卡片操作：添加/移除为并列按钮，使用次数是文本；卡片容器不是按钮；操作按钮在 hover 与 `focus-visible` 时可见；`aria-label` 包含素材标签与动作；禁用按钮使用外层壳保留 Tooltip（复用 `TimelineToolbarButton` 的禁用壳模式或等价实现）。240px 宽度下双列卡片约 108px，角标与按钮不得互相遮挡。
8. 上传（2026-12-03 用户已放行调整）：入口改为标签行尾部的 `icon-xs` 图标按钮 + `aria-label`，不额外包 Tooltip（Tooltip 口径由 10.26 取代）；在途上传/探测不中断；上传成功且至少加入一个源后切换到「已导入」标签、把筛选重置为「全部」并滚动到顶部，避免新素材被当前标签或筛选隐藏；全部失败时保持当前标签与筛选；保留现有选中、探测、取消与错误提示；素材数量上限按 10.28 取消，格式/大小/可解码预检与既有错误分类不变；上传中状态显示在入口按钮，不新增逐文件进度面板。
9. 头部与空态（2026-12-03 用户已放行调整）：移除独立头部，不再显示标题或素材数量，也不随标签切换显示候选数；「已导入」空态沿用 `timeline.bin.empty`（文案改为引导上传或从其它来源添加，中英同步）；画布资产无候选沿用 `timeline.bin.noCanvasNodes`（文案为「当前画布没有可用的媒体节点」，中英同步）；筛选无结果使用 `timeline.bin.emptyFilter`。
10. 响应式与主题：240–360px 下双列网格不横向溢出；240px 时标签、筛选与操作仍可读；使用主题 token 与 `.scrollbar-ui`；明暗主题下角标、禁用态、focus-visible 对比度满足 WCAG 2.1 AA。标签行与筛选行 `shrink-0`，`TabsContent`/列表容器保持 `min-h-0` 高度链，长列表在面板内部滚动，不撑高面板。
11. i18n 新增 `timeline.bin.tabs.label`、`timeline.bin.tabs.bin`、`timeline.bin.tabs.canvas`、`timeline.bin.filter.label`、`timeline.bin.filter.all`、`timeline.bin.added`、`timeline.bin.emptyFilter`；「图片/视频/音频」筛选文案复用 `timeline.sourceKind.*`，不新建同义键；复用 `timeline.bin.upload/uploading/empty/noCanvasNodes/add/remove/inUse/unused`；删除无调用方的 `timeline.bin.title/count`，中英文同步。若 `timeline.bin.canvasNodes` 在实现后无调用方，删除该键（中英同步），不保留死文案。
12. 添加后的焦点交接（2026-12-02 用户确认方案 A，2026-12-03 标签改名）：指针激活（`click` 的 `detail > 0`）且添加成功时，若焦点仍在触发按钮（同步添加）或已回落到 `body`（异步添加的按钮因禁用失去焦点），把键盘焦点交回时间线轨道视口（`role="region"`、时间线分区根、区域名称 `timeline.tracks.region`，程序化聚焦使用 `preventScroll` 且不显示焦点环；键盘进入的 `tabIndex` 按 `specs/canvas/timeline/canvas-timeline-shortcuts.md` 规则 5）；键盘/辅助技术激活（`detail === 0`）保留焦点在添加按钮上，支持连续添加；用户已把焦点移到其它控件时不抢焦点。「已导入」与「画布资产」的「+」共用同一规则；添加失败不交接。目的：避免焦点环残留在素材面板、Space 重复添加，并让快捷键上下文与选区一致。本条目标即 `specs/canvas/timeline/canvas-timeline-shortcuts.md` 规则 5 的时间线分区根。

##### 10.8.13 时间线素材面板接入资产库（草案，待确认）

1. 目标：在时间线左侧素材面板提供「资产库」入口，让个人资产库中的素材能直接进入当前时间线，减少“资产库 → 画布节点 → 画布资产标签 → 加入时间线”的跳转。
2. 待确认的入口形态：
   - A：新增第三个标签「资产库」，在面板内嵌展示 `AssetsDialog` 的只读列表与导入操作；窄栏（240px）需验证布局与性能；
   - B：新增第三个标签「资产库」，点击后打开画布页已有的 `AssetsDialog`，通过新 port 把选中资产作为时间线源导入；
   - C：不新增标签，只在素材面板标签行加一个资产库图标按钮打开既有弹窗。
3. 数据与分层约束：timeline 只能声明 `onOpenAssets` / `onPickAssets` 之类的 port 或 slot，由 app 组合根注入 `features/assets` 的公共 `AssetsDialog`；timeline 不得直接导入 assets feature。已有 `CanvasPorts.onOpenAssets` 只控制画布页弹窗开合，不足以表达“选择资产加入时间线”，需扩展最小契约并保持现有资产库入口不变。
4. 导入语义待确认：`AssetItem` 的 `fileKey/name/mime/duration/width/height` 映射到 `TimelineSource` 时，图片/视频/音频的探测与时长、严格存储 key、按 `src` 去重、重复项禁用或替换、引用计数、导出台账、移除是否影响资产库记录，均须单独定义；不得把“导入时间线”实现成“创建画布节点”。
5. 验收待定：三种入口形态的键盘/焦点、弹窗与时间线全屏 Dialog 的层级、上传与资产库入口关系、240/280/360px 布局、明暗主题、资产数量与查询性能、`AssetItem → TimelineSource` 映射与撤销/保存/导出回归。未确认前不实现。

##### 10.8.3 时间线工具栏

1. 工具栏左组固定 6 个 `icon-sm` 按钮，顺序为撤销、重做、分割、左切、右切、删除；随后一条竖直分隔线，不再显示「轨道」标题与当前时长。2026-12-04 起，单选视频轨视频片段时在删除之后追加「分离音频/恢复原声」图标按钮，其他选择（图片、音频片段、多选）不渲染；见 10.30。右组保留吸附、缩小、对数缩放滑杆、放大、适配与 px/s 读数；按钮按下一个读数不同的有效档位步进，滑杆拖动实时生效；不显示添加视频轨/音频轨按钮。
2. 按钮统一使用 `TimelineToolbarButton`（或等价封装），必须有 `aria-label` 与 Tooltip；禁用时外层壳保留 Tooltip；吸附保留 `aria-pressed`；删除使用 destructive 主题语义；分割使用 `components/ui` 新增的 16×16 填充图标 `TimelineSplitIcon`（`data-icon="timeline-split"` 口径，颜色 `currentColor`），通过 `AppIcon` 出口使用，不再用剪刀图标。`TimelineToolbarButton` 增加可选 `disabledReason`：禁用时 Tooltip 与 `aria-label` 为「动作名：原因」，未提供时保持动作名。
3. 撤销/重做从 `TimelineHeader` 移除；头部只保留关闭、只读标题、导出（导出中为取消导出+百分比）与保存（标题输入按 10.9.1 改为只读；画幅预设按 10.16 移至预览右下角）。`Ctrl/Cmd+Z`、`Ctrl/Cmd+Shift+Z` 快捷键不变。`TimelineHeader` 删除 `canUndo/canRedo/onUndo/onRedo` props 及图标导入。
4. 启用条件由 `TimelineEditor` 计算后传入，`TimelineTracks` 不重新推导：撤销/重做按 `canUndo/canRedo` 且未导出中；分割按 4.4，并要求源存在、片段数 < 400、未播放、未导出中；左右切按 10.8.7；删除按已选中片段且未导出中。分割的禁用原因依次取「先选择片段」「源缺失」（复用 `timeline.editError.source-missing`）「导出中不可编辑」「播放中不可编辑」「片段数已达上限」（复用 `timeline.editError.clip-limit`）「播放头不在选中片段内」（复用 `timeline.editError.invalid-time`）；左右切的原因取「先选择片段」「源缺失」「导出中不可编辑」「播放中不可编辑」「播放头不在选中片段内」；删除的原因取「先选择片段」「导出中不可编辑」；新增 `timeline.tracks.selectClip/playing/exporting`。
5. 分割/删除从检查器移除；片段级命令的按钮入口为工具栏，键盘入口保留 `S` 与 `Delete/Backspace`。`S` 必须与分割按钮使用同一启用条件，包括播放中禁用（修正现有快捷键只调用 `splitSelected`、不检查播放态的不一致）；`Delete/Backspace` 保持现有语义（选中且未导出中即可删除，不受播放头/播放态影响）。
6. 1024px 宽度下左组与右组不横向溢出；6 个编辑按钮与右组关键按钮始终可用。
7. 快捷键作用目标与键位所有权由 `specs/canvas/timeline/canvas-timeline-shortcuts.md` 规则 2「解析优先级与键位所有权」与规则 5「焦点归属与编辑区」权威定义；本节不再重复选择器、例外与判定顺序。普通按钮/链接只拥有 Space/Enter，方向键与字母键归时间线；文本编辑与复合控件保留原生键位；分隔条全部时间线快捷键让位；`Delete/Backspace` 的选区级例外同规则 2。动作按钮的指针点击按规则 5.2 把焦点交回所属分区，不保留按钮焦点；键盘 Tab 聚焦按钮时仍保留原生 Space/Enter。

##### 10.8.4 轨道头与片段

1. `TIMELINE_TRACK_HEADER_WIDTH` 从 128px 改为 64px；2026-12-02 因 10.27 新增可见性按钮后三个控件拥挤，改为 100px（见 10.27）。轨道头只保留轨道类型图标（视频 `VideoCameraOutlined`、音频 `WaveIcon`）与静音按钮；轨道名不再常驻显示，改为轨道头容器的原生 `title`（补充信息，不包 Tooltip 触发层）与检查器轨道视图中的可编辑名称。静音按钮 `aria-label` 包含轨道类型/序号与名称。
2. 标尺左上占位、轨道头列与片段区共用同一常量；片段起点、播放头、裁剪手柄命中与 8px 吸附阈值不得改变；轨道行采用等高行盒：行盒高 70px（片段 64px + 上下各 3px 留白），行盒上下相邻、无外边距，片段在行内上下居中；轨道头单元格与轨道行同为 70px 行盒（无外边距），控件中心与片段中心对齐；行盒底部保留 1px 分隔线（`border-b border-border/60`），位于上下相邻片段之间。行盒总高 70px×轨道数与原 64px+6px 间距的总高一致，行顶与片段区总高不变；轨道头底部滚动条占位不变。轨道头列变宽只改变左右布局分区，不改变片段区内部的 gutter、时间量化、播放头、裁剪命中或吸附阈值。（2026-12-02 用户选择保留横线并确认等高居中方案。）
3. 轨道头单元格与片段泳道的轨道行常态底色统一使用 `bg-card`，与时间线 `Card` 表层一致；选中态保持当前口径：轨道头 `bg-muted`、轨道行 `bg-muted/40`，不改静音/隐藏/选中语义。轨道头不可拖动排序、无右键菜单（4.8/4.9 不变）；音频轨仍不可重排。（2026-12-03 修订：此前轨道头透明、轨道行 `bg-background`，与 Card 表层口径不一致。）
4. 片段时长角标：在片段块左下显示 `formatTimelineTime(clipDuration(clip, source), false)`；使用 `clipDuration`，不得手写 `out - in`；不足 1 秒时改用带帧格式（`showFrames=true`，如 `00:00:12`），避免显示成 `00:00`；`pointer-events-none`，固定 `bg-black/55 text-white` 遮罩；`mm:ss` 在片段渲染宽度小于 56px 时隐藏，带帧格式在小于 80px 时隐藏，时间码不得截断；不得遮挡顶部名称/静音指示；裁剪把手位于片段外侧（10.24.6.2.5），角标与把手不重叠；源缺失时不显示时长。
5. 不在片段内生成多格胶片条/雪碧图；视频片段继续使用单张海报/首帧，音频继续使用轻量 peaks（5.8 不变）；不改变片段的现有可访问名称与 DOM 命中结构。

##### 10.8.5 预览监听音量/静音

1. 预览传输条右端新增主静音按钮与主音量 `Slider`（0–100%，默认 100%）；播放/暂停、当前时间/总时长保持在左侧；音频图不可用与导出不支持的提示仍位于右侧。不新增画中画或独立预览窗口；画幅比例标签已由 10.16/10.17 移入传输条，预览缩放/平移/全屏已由 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §7 纳入。
2. 主静音按钮切换监听静音，`aria-pressed` 与图标都以 `muted` 为准；音量 0 但未静音时不把图标显示为已静音，避免「点击后图标不变」的循环。音量拖动通过 `onValueChange` 实时更新主 GainNode；不写历史；指针/键盘操作不产生撤销步骤。
3. 主音量/静音是会话内监听状态：不改变 `track.muted`、`clip.muted`、轨道/片段音量，不影响导出与保存；关闭/重开编辑器恢复 100%/未静音；不写 draft、历史、剪贴板、保存载荷、`beforeunload` 或浏览器存储。
4. 「全轨监听静音」由主静音承担：不新增第二个全轨静音按钮，不批量修改各轨道 `muted`。若未来需要影响导出的全轨静音，另立修订。
5. 引擎新增 `setMasterVolume(volume)` 与 `setMasterMuted(muted)`（或等价的单一接口）；`prepareAudio` 创建 `masterGain` 时应用当前会话值；音频图尚未创建或延迟创建时保留目标值；`dispose` 后重建（如导出挂起后恢复）必须重新应用。`audioGraphAvailable === false` 时禁用音量/静音控件并保留现有「音频不可用」提示；`audioGraphAvailable === null`（尚未播放）时控件可用。
6. 主音量/静音状态由 `TimelineEditor` 持有；通过 ref/命令同步到引擎，**不得把主音量/静音放入创建预览引擎的 effect 依赖**，拖动滑杆不得重建引擎、不得重载媒体元素或改变播放头；引擎重建时从 ref 读取最新会话值。
7. 预览列（传输条的父容器）设置 `@container/preview-transport`；窄容器隐藏主音量滑杆与警告截断的当前权威阈值按 10.17.5（<560px 隐藏音量滑杆；<420px 再隐藏总时长与比例箭头），缩放/全屏入口在窄容器仍可用且不横向溢出（`specs/canvas/timeline/canvas-timeline-preview-editing.md` §7.8）；原“约 <420px 隐藏音量滑杆、警告保留 `title`”口径已被 10.17.5/10.19.5 取代。播放、时间与主静音始终可用且不横向溢出；不得用视口断点判断，因为预览列宽由面板宽度决定。传输条使用 `components/ui/slider`。检查器音量控件（片段/轨道，提交时写历史）与传输条主音量（仅会话监听）仍保持不同写入语义、不共享组件实例，但底层统一使用 `components/ui/slider`：检查器以 `0–1 ↔ 0–100` 换算、`onValueChange` 维护本地 draft、`onValueCommit` 写一步历史，保留拖动中不提交历史与外部值同步语义。新增 `timeline.preview.mute`、`timeline.preview.unmute`、`timeline.preview.volume`（中英同步），Tooltip 标注为预览监听。（2026-11-25 用户要求统一 shadcn 后，取代原“检查器原生 range 不修改”口径。）

##### 10.8.6 检查器常驻展开（2026-12-03 修订）

1. 检查器默认展开 280px，由独立 `ResizablePanel` 持有，范围 280–360px（2026-12-07 用户要求字段内重置后，最小宽度由 240px 提高；资产栏仍为 240px）；与预览列以竖向 `ResizableHandle` 分隔，根容器为官方 shadcn `Card`（仅覆盖布局所需 padding/gap）。不再有 `inspectorCollapsed` 状态、48px 图标条、展开/收起按钮。
2. 选区变化不改变检查器宽度；宽度调整不改变选区、播放头、播放状态或预览画布。关闭/重开恢复默认宽度。
3. 检查器常驻挂载；轨道名编辑在改宽前后按既有语义提交，不得静默丢弃。
4. 检查器保留片段/轨道音量与静音、轨道名、视频轨图层顺序、移除轨道；分割/删除按钮及其 section 移除（迁到工具栏），`TimelineInspector` 删除 `canSplit/onSplitClip/onDeleteClip` props。片段检查器仍不显示图片片段的音量/静音（4.8 不变）。2026-12-04 起新增「原声」区块与分离/恢复入口，片段音量滑杆改为 dB（-60..+20、0.1 dB），轨道音量滑杆保持 0–100%；见 10.30。
5. 检查器宽度只存在于本次编辑器挂载，不写节点、draft、历史、剪贴板或浏览器存储（10.3.7 不变）。

##### 10.8.7 播放头左右切

1. 新增两个纯操作 `cutClipLeft` 与 `cutClipRight`：保留播放头一侧、删除另一侧；不把片段分成两段、不新增 clip id、不增加片段数、不做涟漪移动。
2. 语义等价于把对应裁剪把手移动到播放头：左切保留 `[playhead, end]`，右切保留 `[start, playhead]`。实现必须复用 4.3 的裁剪公式与 `trimClip`：视频/音频左切计算 `delta = playhead - clip.start` 并调用 `trimClip(..., "left", delta)`；右切计算 `delta = playhead - clipEnd(clip, source)` 并调用 `trimClip(..., "right", delta)`；图片同样走 `trimClip`（左切 `in = 0`，右切只改 `out`）。不得实现第二套时间数学。
3. 前置条件：选中片段及其源存在；播放头严格在片段内部（`start < playhead < end`）；未播放；未导出中。比较与计算前先把播放头量化为整数帧 tick（`timelineTicks`），禁止浮点等值比较；不得依赖 `trimClip` 的端点钳制把端点切成 1 帧后返回成功。纯操作仍防御性返回现有 `TimelineEditError`：播放头不在内部返回 `invalid-time`，结果不足 1 帧返回 `too-short`，重叠返回 `overlap`，片段/轨道/源缺失返回 `track-missing`/`source-missing`；不新增错误码。启用判定使用暂停态的 `playheadState`（与 `canSplit` 一致）；执行时读取 `playheadRef.current`，避免播放/事件延迟造成判定与执行使用不同的播放头。
4. 选区保持在原片段（clip id 不变）；音量、静音、源引用、`sourceNodeId` 不变；播放头不变；一次命令进入一步本地历史；撤销恢复裁剪前状态。剪切只缩短片段，不改变片段总数。
5. 仅工具栏按钮入口，不新增键盘快捷键；`S` 仍只做分割。分割保留两段并产生新 clip id；左右切只保留一段且 clip id 不变，两者不得混用同一按钮。
6. 图片片段左切后仍为静态首帧，`in = 0`；右切只缩短 `out`。静音/音量片段剪切后保持原状态。

##### 10.8.8 状态归属与持久化

1. 会话内 UI 状态：当前素材标签、类型筛选、主音量、主静音；两侧面板宽度与时间线高度按 10.3.7 由 Resizable/布局 hook 持有，不存在折叠状态。时间轴 `pxPerSecond`（含适配产生的低于 20 px/s 值）由 `TimelineEditor` 持有，`scrollLeft` 作为 DOM 属性由 `TimelineTracks` 通过唯一 helper 写入，lane 宽度、expected-scroll token、跟随挂起与指针会话 ref 由 `TimelineTracks` 持有（细节见 10.12.9.2）。所有者分别为 `TimelineSourceBin`、`useTimelineLayout`、`TimelineEditor`、`TimelineTracks`；不得在多个组件各存一份，也不得用同步 effect 维持副本。
2. 文档状态：轨道/片段/素材/合成预设/轨道与片段音量静音仍由 `draft` 与时间线文档持有；左右切产生一步历史，属于文档变更，不是 UI 状态。
3. 关闭/重开编辑器重置全部会话内状态；折叠素材面板不重置标签/筛选（组件保持挂载，状态不得放进 `CollapsibleContent` 内）；折叠检查器不重置选区/播放头。
4. 验收深比较：除左右切产生的一步历史外，布局/筛选/监听操作前后节点 `data`、撤销栈长度、剪贴板载荷、保存载荷与 `beforeunload` 谓词不变；不写 localStorage/sessionStorage/`canvas-document-store`。

##### 10.8.9 异常与边界

1. 素材源缺失/不可解码：素材箱与画布资产卡片按 8.x 标记缺失；添加按钮禁用并给原因；不因网格渲染触发额外探测或上传。
2. 片段达到 400 条时，上传/添加/粘贴按片段上限提示；素材箱不再有素材数量上限，不再显示素材数量上限提示（10.28）。左右切不增加片段数，不受片段上限影响。
3. 资产栏 240px：标签行上传与标签、筛选、双列网格不横向溢出；360px 时卡片不被过度拉伸；画布资产长列表内部滚动，不撑高面板；卡片操作与角标不互相遮挡。
4. 1024×768：工具栏左组+右组不溢出；检查器默认展开时预览仍完整；预览列在资产栏与检查器均为 360px 时，传输条按 10.8.5.7 进入紧凑态且不横向溢出；时间线高度按 10.3.2 的 `auto/manual` 规则计算，不因工具栏内容变化改变公式。
5. 音频图不可用：主音量/静音禁用并保留提示；视频仍可静默预览（5.4/5.10 不变）；恢复可用后下一次播放按 5.2 切回，控件恢复可用；初始 `null` 不禁用。
6. 播放中：分割/左右切禁用；删除、撤销/重做、音量/静音仍可用；两侧面板宽度调整不停止播放、不改变播放头；主音量/静音实时生效。
7. 图片左右切：`in = 0`，只调整 `start`/`out`；透明通道与首帧静态显示不变；不足 1 帧按 `invalid-time`/`too-short` 拒绝。
8. 左右切在片段端点、片段外、无选中、源缺失、播放中、导出中时禁用/拒绝；不做隐式吸附或自动移动片段；不改变相邻片段。
9. Tabs/ToggleGroup/Slider/分隔条等复合控件保留原生键位，不触发 4.10 全局快捷键；工具栏按钮只保留 Space/Enter，方向键与字母键仍归时间线；动作按钮的指针点击按 `specs/canvas/timeline/canvas-timeline-shortcuts.md` 规则 5.2 把焦点交回所属分区，鼠标点击后 Space 为播放/暂停，Tab 聚焦按钮时 Space/Enter 仍原生激活；`Delete/Backspace` 按该文件规则 2 的选区级例外处理。Popover/Tooltip 的焦点与 Escape 行为遵循 `components/ui` 契约；Dialog Escape 分流仍按 10.6.7。
10. 片段与轨道仍是指针选中（4.9 不变）；本节不新增片段/轨道的键盘选区与焦点模型，工具栏的片段命令按钮（分割/左右切/删除）在没有选区时按禁用处理，撤销/重做不受选区影响。键盘用户可用素材面板标签/筛选/上传/添加，但完成分割/左右切/删除仍需先建立选区；不得在验收或交付中宣称片段命令已具备完整纯键盘路径。若需完整键盘编辑，另立修订。

##### 10.8.10 验收标准（接第 24 条）

25. 素材面板：默认「已导入」；「画布资产」展示全部候选，已加入项显示「已添加」且添加禁用；筛选四类作用于当前内容标签；双列 16:9 卡片、时长/已添加角标、hover/focus-visible 操作可见；上传入口移至标签行尾部；无独立头部，不显示标题与素材数量；240/280/360px 与明暗主题无横向溢出；关闭重开恢复默认标签与筛选。
26. 时间线工具栏：左组顺序为撤销/重做/分割/左切/右切/删除；头部不再有撤销/重做；检查器不再有分割/删除；每个按钮有 `aria-label`/Tooltip，禁用原因可读；1024px 不溢出；`S` 在播放中与分割按钮一样禁用；文本编辑与复合控件保留原生键位，键盘聚焦的普通按钮只保留 Space/Enter、方向键与字母键归时间线，动作按钮的指针点击把焦点交回所属分区且鼠标操作后 Space 为播放/暂停；`Delete/Backspace` 按 `specs/canvas/timeline/canvas-timeline-shortcuts.md` 规则 2 的选区级例外处理。
27. 轨道头 100px：视频轨显示类型图标、静音与可见性按钮，音频轨显示类型图标与静音；三个控件可见、可点击（按钮热区 32×32）；轨道名在检查器中可见/可编辑；标尺占位对齐；片段/播放头/裁剪/8px 吸附命中无回归；行盒 70px（片段 64px 上下居中）不变。
28. 片段时长角标：左下显示正确时长（≥1 秒 `mm:ss`，不足 1 秒带帧），`mm:ss` 在宽度 <56px、带帧在 <80px 时隐藏；不遮挡名称/静音/裁剪把手；图片/视频/音频片段均正确；源缺失时不显示。
29. 检查器默认展开 280px，可在 280–360px 间拖拽调整；没有折叠按钮与折叠态；选区变化不自动改变宽度；关闭重开恢复默认；不卸载预览/轨道。
30. 预览监听：主静音与主音量可用；拖动实时生效且不重建引擎、不改变播放头；静音 `aria-pressed` 正确；关闭重开恢复 100%/未静音；不改变轨道/片段静音与导出；音频图不可用时禁用并提示，初始 `null` 时可用；窄预览列隐藏音量滑杆并保留主静音，不横向溢出。
31. 左右切：视频/音频/图片片段在播放头内部可左切/右切；保留侧正确、`in/out/start` 正确、至少 1 帧；片段数不变、clip id 不变、选区保持、一步历史；端点/片段外/无选中/源缺失/播放中/导出中禁用；`S` 仍为分割；相邻片段不变。
32. 会话隔离：上述布局/筛选/监听操作前后节点 `data`、撤销栈长度（左右切除外）、剪贴板载荷、保存载荷、`beforeunload` 不变；不写 localStorage/sessionStorage/`canvas-document-store`。
33. 矩阵与回归：1557×745 与 1024×768、16:9/9:16/1:1、明暗主题下无横向溢出、预览完整、无控制台错误；第 1–24 条中未被本节取代的部分保持通过；既有时间线单测/组件测试/架构边界测试通过（web Vitest 单 worker，串行执行）；不宣称片段命令的纯键盘完成能力（见 10.8.9.10）。

##### 10.8.11 技术影响与测试组织

1. 改动文件：`editor/TimelineSourceBin.tsx`、`editor/TimelineTracks.tsx`、`editor/TimelineEditor.tsx`、`editor/TimelineHeader.tsx`、`editor/TimelineInspector.tsx`、`editor/use-timeline-layout.ts`、`editor/geometry.ts`、`operations.ts`、`preview/engine.ts`、`editor/source-candidates.ts`（只读复用）、`components/ui/icons/canvas/ClipCutLeftIcon.tsx`、`ClipCutRightIcon.tsx`、`components/ui/AppIcon.tsx`、中英文 i18n 与对应测试。`TimelineTracksProps` 增加撤销/重做与片段命令的 can*/on* 与禁用原因；`TimelineHeaderProps` 删除撤销/重做；`TimelineInspectorProps` 删除分割/删除。
2. `operations.ts` 新增 `cutClipLeft`/`cutClipRight`（复用 `trimClip`，导出纯函数），不改 `TimelineEditError` 联合；`preview/engine.ts` 新增主增益会话状态与 setter，不改变音频图创建条件、每轨/每片段增益与导出混音。
3. 不改 `model.ts` 的文档结构、`draft.ts` 的历史/保存语义、`export/` 的计划与渲染、服务端台账/上传/数据库；不新增依赖、路由、迁移或服务端任务。`source-candidates.ts` 的候选投影不变，只在面板停止过滤已加入项。
4. 组件复用：`components/ui/tabs`、`toggle-group`、`slider`、`tooltip`、`collapsible`；`TimelineToolbarButton` 的禁用 Tooltip 壳扩展 `disabledReason`；传输条与检查器音量控件均使用 `components/ui/slider`，检查器只在 `VolumeSlider` 业务封装内保留值换算、草稿与提交时机。图标新增只放在 `components/ui/icons/canvas/` 并通过 `AppIcon` 出口暴露；业务层不直接导入图标库或 SVG。
5. 单测：`operations.cutClipLeft/Right` 覆盖视频/音频/图片、`in>0`/`start>0`、端点、片段外、1 帧、重叠、静音片段、片段数不变、clip id/选区保持、一步历史；`geometry` 覆盖轨道头宽度常量（历史值 64px，10.27 后为 100px）；`useTimelineLayout` 只管理高度与滚动条会话状态；中英 `timeline` 段键集合一致且非空；快捷键键位所有权覆盖文本编辑/复合控件/激活控件/编辑器表面/阻断态与 `defaultPrevented`：文本编辑目标内全部按键原生，普通按钮/链接聚焦时方向键与字母键仍归时间线、Space/Enter 原生，复合控件保留原生键位，按钮/滑杆/菜单项聚焦时 `Delete/Backspace` 生效而文本编辑目标内不生效；焦点交接覆盖指针按下时间线/预览/检查器/素材面板的非控件区域进入分区根、按钮/输入框保持焦点、`preventScroll` 不改写滚动、指针焦点不显示焦点环；编辑器级回归覆盖素材箱添加后焦点留在按钮上时 `Delete` 删除选中片段、指针添加成功后焦点交回时间线区域、键盘添加保留按钮焦点、添加失败或焦点已移走时不交接，以及“播放→暂停→拖动播放头→方向键逐帧”的用户序列。
6. 组件测试：素材面板标签/筛选/已添加/空态/标签行尾部上传入口；工具栏顺序/启用条件/禁用原因；传输条主音量/静音会话隔离与不重建引擎；检查器默认展开且无折叠按钮；片段时长角标隐藏阈值；Tabs/ToggleGroup 键盘与 aria。
7. 浏览器走查：1557×745 与 1024×768、240/280/360px 资产栏、明暗主题、播放中/暂停、音频图不可用/初始 null、50 条素材、左右切实机操作与撤销、按钮/滑杆/输入框聚焦、指针焦点交接与焦点环；不新增虚构的浏览器断言。
8. Spec 同步：本节取代 3.1 的候选展示口径、10.1.1 的「不采用分组规则」、10.2 阶段 B 的素材区与轨道头描述、10.3.6 的检查器默认展开与检查器内分割/删除、10.4.1 的两段式单列、10.4.4 的 128px 轨道头、10.4.7 的「不预留筛选」，并调整验收 20/22 的口径；10.3.7 的会话状态枚举按 10.8.8 扩展，10.4.4 的工具栏右组保留。其余条款继续有效。主 Spec 状态保持「已确认」，本节已获用户确认并进入实现。

##### 10.8.12 已确认决策（2026-11-15）

2026-11-15 用户回复「确认 10.8」，以下五项全部按 10.8 原文确认：

1. 素材区改为「素材箱/画布资产」双标签、类型筛选与双列网格，并取消「过滤掉已加入候选」（取代此前的两段式单列决定）；2026-12-03 用户要求把「素材箱」改名为「已导入」，按 10.8.2 执行。
2. 轨道头收窄到 64px，轨道名移到 `title`/检查器。
3. 「全轨监听静音」由预览主静音承担、不新增独立全轨按钮，且不影响导出。
4. 检查器常驻展开，分割/删除入口迁到时间线工具栏（2026-12-03 修订）。
5. 新增播放头左右切（复用 4.3/`trimClip`、仅工具栏入口、不新增快捷键）。

#### 10.9 标题只读与编辑器交互修订（2026-11-16，已确认）

> 2026-11-16 用户就 10.8 实现提出三项问题并确认实施：编辑器内文本可被 `Ctrl/Cmd+A` 全选、暂停拖动播放头时视频预览闪黑、时间线标题不应显示编辑框。本节只修订编辑器 chrome 的文本选择与头部标题、节点卡片标题的规范化，以及暂停态预览的帧就绪门控与 seek 合并；不改时间线文档结构、轨道/片段操作语义、导出、保存、草稿、台账与剪贴板。本节状态「已确认」（2026-11-16 用户确认「确认并实施」）。

##### 10.9.1 标题只读与唯一改名入口

1. 编辑器头部只显示只读标题文本：取 `data.label` 的 trim 结果，为空时显示 `timeline.editor.untitled`；长标题单行截断，并以原生 `title` 提供完整文案。头部不再渲染标题输入框，不再持有标题草稿或提交回调（`TimelineHeader` 删除 `onTitleChange`/`onTitleCommit`；`TimelineEditor` 删除标题草稿、同步分支与 `handleTitleCommit`）。
2. 时间线标题的唯一改名入口是节点卡片标题（`NodeTitle` 双击/铅笔）。重命名写入节点 `data.label`，属于画布节点改名，不进入编辑器本地历史；编辑器内撤销/重做不再包含标题步骤（取代 2.5 与 4.12 中「标题在编辑器设置中编辑（一步本地历史）」的口径）。
3. 卡片重命名保存前必须经 `timelineLabelFrom` 规范化（80 字符、240 UTF-8 字节），与素材标签、剪贴板解析共用同一约束；不得出现「改名成功但保存被 `parseTimelineData` 拒绝」。通用 `NodeTitle` 通过可选 `normalizeTitle` 接收领域约束，缺省原样写入，不引入时间线专用分支。
4. `operations.setTimelineLabel` 无调用方后删除，不保留兼容导出。

##### 10.9.2 头部初始焦点

1. 头部以 `data-autofocus` + `tabIndex={-1}` 接收 `DialogContent` 的初始焦点，打开编辑器即可用 Space 播放/暂停；不覆写 `onOpenAutoFocus`（web/AGENTS.md 八.6）。头部使用 `outline-none`，不显示容器焦点环。
2. React Flow 的 Space 平移激活键在编辑器打开期间仍按 10.8 走查的修复置空，关闭编辑器后恢复，不因头部获得焦点而改变。

##### 10.9.3 文本选择

1. 编辑器 `DialogContent` 使用 `.ui-select-none`：编辑器 chrome、预览信息、轨道与片段、工具栏、面板文案不参与鼠标拖选；文本输入框、`textarea` 与 `contenteditable` 按全局约定保留原生选择。
2. `TimelineEditor` 的全局 keydown 在最前处理 `Ctrl/Cmd+A`：不带 Alt/Shift、键名不区分大小写、跳过 `defaultPrevented`；目标不是文本选择上下文时 `preventDefault` 并返回。文本选择上下文 = 文本类 `input`（text/search/tel/url/email/password/number）、`textarea`、`contenteditable`、`[role="textbox"]`；滑杆/复选框等非文本 `input` 不保留全选。文本控件内的全选保持原生行为。该判定在导出中、确认弹窗打开等早退条件之前执行，避免这些会话状态下重新出现全选。
3. 不通过清空选区、`inert` 或监听 `selectstart` 实现；`Ctrl/Cmd+A` 之外的复制/粘贴等编辑快捷键不变。

##### 10.9.4 暂停态 seek 帧门控与合并（5.5 补充）

1. 暂停态定位（标尺/片段区指针拖动、键盘）不得在目标帧就绪前绘制，也不得先清空画布：保留最后一次有效画面，直到当前视觉层的目标帧可绘制，修复「拖动播放头时画面闪黑」。
2. 就绪判定：图片片段需解码缓存命中；视频片段需元素已加载、`readyState >= HAVE_CURRENT_DATA`、`videoWidth/Height > 0`、不在 seek 中，且 `|currentTime - 目标源时间| <= 1/fps`（一帧容差）。加载/解码失败的片段按不可用跳过，不阻塞其余轨道；图片的终态失败键（解码/CORS/非重试状态码）记入缓存并在同一缓存实例内不再自动重试；签名失效与 429/503 过载按 10.15.4.1.8 处理，不计入终态失败键。
3. 每个媒体槽的 seek 单飞：元素 `seeking` 期间不重写 `currentTime`；相同目标已在途，或元素已位于目标且未 seek 时不重复写入；目标比较使用 `1/(2*fps)` 容差，`seeked` 后按最新目标重新应用（暂停态时机见 10.14.1.3）。预取（下一片段）槽只在片段 `in` 变化时 seek 一次，播放头移动不再强制重定位预取槽；`seekSlot` 因在途 seek 跳过时不得把该 `in` 记为已预取；槽位角色切换（current/next）时清空预取标记，回到预取角色时按 `clip.in` 重新定位。
4. 暂停态重绘经 `requestAnimationFrame` 合并：只在就绪时绘制；有在途 seek 或图片解码时等待并在完成后重试；失败槽排除后不得形成无限重试。槽位同步必须先释放离开活动窗口的旧槽，再创建新槽，避免旧槽占满预算导致新 current 被拒；媒体 URL 解析失败与加载失败一样，必须重新调度暂停绘制以跳过失效源。
5. `TimelineTracks` 指针拖动按 rAF 合并移动事件（只取最新位置），`pointerdown`/`pointerup` 立即定位，卸载时取消待处理 frame；播放头更新不产生逐帧 React 写入（5.x 不变），不进入撤销历史。
6. 该门控只作用于预览引擎的绘制与媒体定位，不改变模型时间、片段数据、播放时钟、导出路径或音画同步口径。

##### 10.9.5 验收标准（接第 33 条）

34. 编辑器头部只显示只读标题（空标题回退「未命名时间线」、长标题截断并保留完整 `title`），打开即可 Space 播放；`Ctrl/Cmd+A` 在编辑器 chrome 中被阻止、在轨道名等文本输入框中仍为原生全选；暂停拖动播放头时画面不闪黑、目标帧就绪后更新；节点卡片标题重命名按 80 字符/240 字节规范化，保存后不被解析拒绝；编辑器撤销/重做不含标题步骤。

##### 10.9.6 已确认决策（2026-11-16）

2026-11-16 用户回复「确认并实施」，按以下三项确认：

1. 编辑器内禁止文本全选（输入框除外）。
2. 修复暂停拖动播放头的闪黑，根因修复采用帧就绪门控与 seek 合并，不采用遮盖/占位图兜底。
3. 时间线标题改为只读，改名入口收敛到节点卡片，并按标题字段级上限规范化。

#### 10.10 播放头与工具栏视觉修订及拖动行为核对（2026-11-16，已确认）

> 2026-11-16 用户反馈三点：播放头竖线不要用红色；撤销/分割一排按钮稍微大一点；轨道素材可拖动，要求核对即梦时间线操作代码。本节只改编辑器 chrome 的播放头颜色与工具栏按钮尺寸，并在保持既有自由拖动语义的前提下补拖动光标；不改变现有自由定位、吸附、裁剪与重叠拒绝，也不新增跨轨、素材面板拖放或键盘重排。本节不改变时间线文档、数据模型、预览、导出、保存、历史与快捷键。本节取代 10.8.3.1 中工具栏左组 `icon-xs` 的尺寸口径，左组顺序与其余行为不变。状态「已确认」（2026-11-16 用户选择「保持自由拖动」，即 10.10.3 选项 A）。

##### 10.10.1 播放头颜色

1. `TimelineTracks` 的标尺播放头线、标尺手柄方块与轨道播放头线（3 处 `bg-destructive`）统一改为 `bg-foreground`；深色主题为近白、浅色主题为近黑，与即梦 `bg-dreamina-text-primary` 的语义一致，但不引入即梦色值。
2. 保持 1px 线宽、12×12 手柄、z-30、rAF transform 写入与命中逻辑不变；不改为即梦的 1.5px 线/6×16 药丸手柄，也不新增吸附蓝高亮（即梦仅在 `data-timeline-snapped=true` 时切品牌蓝，本项目无等价 token）。
3. 不改变播放头的拖动、定位、键盘与播放同步语义。

##### 10.10.2 工具栏按钮尺寸

1. `TimelineToolbarButton` 的 `Button size` 由 `icon-xs`（24×24，默认图标 12px）改为 `icon-sm`（32×32，默认图标 16px）；左组 6 个与右组 6 个按钮共用该组件，因此同步放大。
2. 自绘图标 `ClipCutLeftIcon`/`ClipCutRightIcon`/`MagnetIcon`/`WaveIcon` 的显式 `text-xs`（内联 1em=12px）改为 `text-base`（1em=16px），与 Lucide 图标的 16px 对齐；删除图标保留 `text-destructive` 语义色。
3. 工具栏行高保持 36px；顺序、分组、分隔线、Tooltip/`aria-label`、禁用原因、快捷键不变；不改轨道头、素材面板、检查器与预览中的 `icon-xs` 控件。
4. 1024px 宽度下不得横向溢出（10.8.10 第 26 条继续适用）。

##### 10.10.3 轨道素材拖动（已确认：保持自由拖动）

1. 现状与本次修订：片段在同一轨道内水平自由拖动，落点按当前项目帧率量化到最近 `1/fps`（`specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 3.1），8px 阈值吸附播放头、片段边缘与 0 点；左右把手裁剪；同轨重叠返回 `overlap` 并显示无效态；允许片段间空隙；提交一步本地历史。实现位于 `TimelineTracks.beginClipDrag` 与 `operations.moveClip/trimClip`。片段主体默认显示 `cursor-grab`，拖动会话中显示 `cursor-grabbing`；裁剪把手保持 `cursor-ew-resize`，不因光标改动改变命中或拖动语义。
2. 即梦缓存代码（2026-11-13 静态核对）：可视轨按 `clipIndex` 重排（`MoveTimelineClip` target `{kind:"visual", index}`）；音频片段按 `existing-audio-track` + `requestedStartTick` 定位；节点时间线拖动有 5px 起拖阈值、浮动片段、边缘自动滚动和 Shift+Left/Right 重排；未发现跨轨拖动。全屏编辑器拖动 bindings 所在 chunk 未缓存，不能把节点时间线细节当作全屏实现的逐帧证据。
3. 素材面板：缓存中素材卡 `dragstart` 写入 `application/x-octo-timeline-canvas-asset` 并启动 drag preview；已缓存 chunk 中未找到轨道接收端（无对应 `getData`/drop 处理），无法证实“素材面板→轨道”完整链路。本项目当前无素材面板拖放，只有 `+` 按钮添加。
4. 已确认选项 A（2026-11-16）：保持自由定位，仅补 `cursor-grab`/`cursor-grabbing` 拖动光标。B（5px 阈值与边缘自动滚动）、C（素材面板拖入轨道）、D（即梦式同轨重排）本次均不实施；C/D 需要另立规则、验收与快捷键评估。2026-11-16 用户提出「按即梦改造」：10.11（已确认）取代本项，实施 B/D 的可视轨部分。
5. 约束：不采用即梦的 index 作为时间源；`start` 仍是唯一时间源。Shift+Left/Right 在现有快捷键中为 ±1 秒定位，不改为重排，除非另立快捷键修订。

##### 10.10.4 验收标准（接第 34 条）

35. 明暗两主题下播放头线/手柄为 `foreground` 前景色（非红色），线宽/手柄/z-30/rAF 行为不变；工具栏左组与右组按钮为 32×32、图标 16px，行高 36px，顺序/禁用/快捷键不变，1024px 不横向溢出；片段主体在可拖动时显示 `grab`、拖动会话中显示 `grabbing`，裁剪把手仍为 `ew-resize`；片段既有水平拖动、8px 吸附、左右裁剪、重叠拒绝与一步历史不回归。工具栏标题/时长显示口径由 10.26 取代。

##### 10.10.5 已确认决策（2026-11-16）

2026-11-16 用户回复「保持自由拖动」，确认：

1. 播放头线/手柄改用主题前景色，不采用即梦的 1.5px/药丸形状与吸附蓝。
2. 工具栏按钮采用 `icon-sm` 32×32 / 16px 图标，行高保持 36px。
3. 片段拖动保持现有自由定位、吸附、裁剪与重叠拒绝，只补 `grab`/`grabbing` 光标；不实施重排、跨轨、自动滚动或素材面板拖放。2026-11-16 补充：10.11（已确认）取代本项。

#### 10.11 可视轨序列化与拖动换位（2026-11-16，已确认）

> 2026-11-16 用户明确「按即梦改造」：可视轨由自由定位改为无缝有序序列，同轨拖动改为索引换位；音频轨保留自由 `start`。本节是替代方案的唯一权威规则，状态「已确认」（2026-11-16 用户回复「确认实施」，四项推荐默认全部确认，见 10.11.10）；本节取代：术语「片段」「合成时长」；1.2；2.1、2.2、2.7、2.9；4.1–4.6、4.10、4.13；5.2；6.4；第 9 节合成时长行；10.8.7.1、10.8.9.7–8、10.8.10 第 31 条的「相邻片段不变」；10.10.3.4、10.10.5.3；验收 3、4、31、35 中与可视轨自由定位、无涟漪、无重排相关的口径。音频轨的既有自由定位、吸附、重叠拒绝与空隙语义不变。
>
> 证据（2026-11-16，CDP 登录态读取即梦线上编辑器 `https://jimeng.jianying.com/ai-tool/ai-canvas/...` 的 React props 与线上 chunk）：可视片段数据字段为 `clipId/kind/source/sourceStartTick/durationTick/resolvedResourceId`，不含时间线起点；位置由数组顺序累加；同轨拖动使用 5px 水平阈值、邻段中点目标索引、`translateX` 浮动预览，提交 `moveTimelineClip(timelineId, clipId, targetIndex, "user", "timeline")`；音频片段保留 `startTick`；裁剪只改源内范围，后续片段因累加位置自然涟漪，本项目拖动中按 10.11.3.7 实时贴合；`Shift+←/→` 换位 ±1。线上 chunk 与 2026-11-13 缓存构建的相关模块源码一致。

> 2026-12-05 后续修订说明：本节写于 v2 序列模型时期。`schemaVersion` 已由 10.11.6 的 2 经 v3/v4/v5/v6 修订升至 7（2026-12-07；v7 与 v6→v7 迁移以 `specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 1.3、1.7–1.9 为权威，v6 字段契约以 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §1 为准，v5 及更早拒绝）；可视片段不再只按数组顺序定位——主轨保持序列重排，覆盖轨按持久化绝对 `start` 定位（`specs/canvas/timeline/canvas-timeline-model-revision.md` 第 4 节）；2+2 轨道上限与 100 MB 产品上限已分别由该文件第 3、2 节取消。本节 10.11.2/10.11.3 的插入下标、同轨换位等序列交互只适用于主轨，10.11.9 中对应的序列重排/涟漪验收同样只适用于主轨；覆盖轨放置、跨轨、新建轨与覆盖轨验收以 10.23/10.24、10.29 与模型修订为准。其余未被取代的拖动、涟漪、阈值与指针会话规则继续有效。
>
##### 10.11.1 数据模型、布局与不变量

1. 片段与轨道类型以 2.1 为唯一权威（`TimelineVideoTrack` / `TimelineAudioTrack` / `TimelineVisualClip` / `TimelineAudioClip` 的判别联合），本节不重复定义；v8 的 `fps` 字段以 `specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 1 为权威，`retime` 字段、rate 范围与派生时长以 `specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 1–2 为权威，`transform`/`opacity` 字段契约以 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §1 为权威，`blendMode` 以 `specs/canvas/timeline/canvas-timeline-blend-mode.md` §1 为权威，2.1 只保留类型摘要。禁止在共享类型上保留可选 `start`（可选字段会让旧读取编译通过并在运行时读到 `undefined`）。
   `model.ts` 的投影类型为 `TimelineClipLayout`（片段 + 素材 + 轨道 + 下标），含 `startTick/endTick/durationTicks`；按轨道种类细分为 `TimelineVisualClipLayout`（source 为视频/图片、track 为视频轨）与 `TimelineAudioClipLayout`，`firstVisualClip` 返回可视布局。`TimelineVisualClip` 这个名字只表示可视片段数据。不得恢复旧别名或兼容导出。
2. 主轨片段的时间位置由轨道内数组顺序与片段时长累加确定：`startTick(i) = Σ durationTick(j), j < i`；首片段起点为 0；同轨片段之间不存在空隙或重叠。覆盖轨片段按持久化绝对 `start` 定位，允许空隙，同轨不重叠，首片段不要求从 0 开始。可视轨总时长取各片段终点最大值；合成时长取所有可视片段与所有音频片段终点的最大值。末尾之后的空白允许存在，主轨内部空隙不允许。
3. 所有需要时间位置的展示、预览、导出、检查器、吸附与校验统一通过 `timelineLayout(data)` / `trackClipLayouts(track, sources)` 返回的 `TimelineClipLayout[]` 派生；禁止把派生起点写回文档、缓存进片段对象或作为第二时间源。布局在文档引用变化时按轨道重建并缓存；禁止在 rAF、播放循环或导出逐帧循环内重复做 O(n) 前缀和扫描。拖动预览只在目标下标变化时重算布局。
4. `TIMELINE_SCHEMA_VERSION` 为 `8`；`parseTimelineData` 接受 `schemaVersion === 8`，读取 `schemaVersion === 7` 时无损迁移为 v8、`schemaVersion === 6` 时链式迁移，v5 及更早一律拒绝（reason `version`）；`createEmptyTimelineData` 与节点工厂写入 8。版本迁移见 `specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 1.4–1.5；时间基与 `fps` 见 `specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 1；字段与解析契约见 2.1、2.2、`specs/canvas/timeline/canvas-timeline-preview-editing.md` §1 与 `specs/canvas/timeline/canvas-timeline-blend-mode.md` §1。
5. 解析不变量：不再检查可视轨总时长 ≤ 180 秒或音频 `start + 时长 ≤ 180`；每个可视片段派生时间线时长 ≥ 1 tick；视频/音频片段 `0 ≤ in < out ≤ source.duration` 且 `round((outTick - inTick) / rate) ≥ 1 tick`；图片片段 `in === 0`、`out ≥ 1 帧` 且禁止 `retime`；主轨片段从 0 开始且首尾相接，覆盖轨按 `start` 升序且同轨不重叠（允许空隙），音频轨继续检查 `start ≥ 0` 与同轨不重叠；素材、ID、标签、音量、字段级限制、源类型与 `track.kind`/`source.kind` 匹配约束不变；整文档 32 KB 上限按 10.28 取消。
6. 解析器分别构造可视片段与音频片段；两者都持久化 `start`，共享函数可直接读取，但必须按轨道角色解释：主轨由序列派生、覆盖轨与音频轨按绝对 `start`。轨道判别以 `track.kind` 为准，视频轨再用 `role` 区分主轨/覆盖轨；`TimelineTrack` 改为判别联合后，所有按轨道处理片段的函数必须显式分支，禁止用类型断言掩盖。
7. 共享 helper 按新模型收敛：`clipEnd`、`clipEndTicks`、`sourceTimeAt`、`clipContainsTime` 改为接收 `TimelineClipLayout` 或显式起点；`firstVisualClip` 取最上层非空视频轨中时间起点最早的片段（同起点按轨道内数组顺序）；`compositeDurationTicks` 取所有片段布局终点的最大值；`trackEndTicks` 取轨道内片段终点的最大值；`overlaps`、`previousEndTick`、`nextStartTick` 用于音频与覆盖轨，主轨按序列不适用；`collectSnapTargets` 使用布局并区分主轨/覆盖轨/音频。`clipDuration`/`clipDurationTicks` 返回按 `rate` 派生的时长（`specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 2.2），`isImageClip`/`isVisualTrack` 等 helper 保留。

##### 10.11.2 编辑语义

> 2026-12-08 第六次修订（已确认；用户先选择「两项都改」，后确认「确认，开始实现」：全轨道裁剪吸附）：可视轨裁剪启用时间吸附，音频轨维持既有吸附。吸附开启且未按住 Shift 时，单片段裁剪只把**正在移动的边缘**吸附到 0、播放头与允许的片段首尾，阈值仍为 8 CSS px；命中时显示与移动相同的贯穿参考线，钳制后边缘仍等于目标才显示。覆盖视频轨与文本轨的候选包含同轨邻居及其它轨片段首尾，排除被裁剪片段自身；主轨的候选排除源主轨全部片段首尾——主轨起点由序列派生且裁剪实时涟漪，相邻片段边缘与正在移动的边缘重合或随预览移动，纳入会粘住或对齐到提交后已失效的位置；主轨仍可吸附 0、播放头与其它轨片段边缘。吸附只改变候选裁剪量，结果继续按 10.11.2.3、10.29.3 的源内/1 帧/相邻片段规则钳制；主轨左把手 `d <= 0` 的无操作语义不变，不因吸附反向缩短。吸附开启时按住 Shift（以最近一次指针事件的 `shiftKey` 为准）临时关闭吸附并清除参考线，松开恢复；Shift 不改变吸附总开关。移动与裁剪的 Shift 规则统一，见 10.11.3.10。受影响条款：10.11.2.3、10.11.3.10、10.11.5.5、10.11.8.5、10.11.9 第 40 条、10.24.4 第 ⑪ 项、10.29.2.3、10.29.3.6；`specs/canvas/timeline/canvas-timeline-text-track.md` 第 2 节只引用本条。多选整组裁剪仍不在本次范围。状态「已确认」（2026-12-08 用户确认「确认，开始实现」）。

1. **添加（可视轨）**：插入下标 = 第一个满足 `startTick(i) >= playheadTick` 的 `i`，否则 `clips.length`；在 `i` 处插入，后续片段右移。语义：播放头在片段内部时插到该片段之后；恰在片段起点时插到该片段之前；播放头 0 时插到最前；播放头在轨道末尾之后时追加；空轨首片段从 0 开始，不保留播放头之前的空白（无缝序列模型的直接结果，当前非目标不提供延迟画面）。
   - 时长：视频/音频片段 `in = 0`、`out = floorToTick(source.duration)`；图片默认 5 秒；不设 180 秒总时长预算；结果不足 1 个项目帧返回 `too-short`（`specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 3.2–3.3）；片段总数已达 400 返回 `clip-limit`；无同类轨道时由放置事务创建一条同类承载轨后再插入；不创建空轨，失败零提交。
   - 批量添加（上传/多选添加在同一动作内）固定使用首项选中的轨道，按输入顺序依次插入到上一项之后；禁止每项都用同一播放头重新计算下标导致顺序反转。实现可传入显式插入下标、上一片段 ID 或轨道 ID，但只提交一次历史。
   - 音频轨保持 4.1 的播放头优先、重叠时追加到末尾与 1 帧限制；不设 180 秒上限；本节不改变音频添加。
   - 说明：即梦线上实现按「播放头 < 片段累计终点则插到该片段之后」确定下标，恰在片段边界时会插到下一片段之后；本规则采用「边界前插入」的确定性语义，不逐字复制该边界特例。
2. **换位（可视轨）**：新增纯操作 `moveClipToIndex(data, trackId, clipId, targetIndex)`。目标下标必须是 `0..clips.length-1` 的整数，非整数/越界返回 `invalid-time`；等于原下标时返回原文档，不产生历史。操作只把片段从原下标 splice 出来再插入目标下标，不修改 `in/out/volume/muted/sourceId`，不改变总时长；所有片段位置由顺序自动重排。一次换位进入一步本地历史。音频轨保留 `moveClip` 的自由起点语义，不调用 `moveClipToIndex`。
3. **裁剪（可视轨，按轨道角色）**：主轨片段起点由顺序决定；覆盖轨片段起点为持久化绝对 `start`，左把手按 10.29.3 调整绝对起点，右把手不改变起点。主轨右把手只改变源内 `out`（图片为 `out`），后续主轨片段随总时长变化左移/右移；覆盖轨右把手只改变源内 `out`，右界受同轨后一片段起点约束，后续覆盖轨片段保持原 `start`、不移动；不做同轨重叠检查，不返回 `overlap`。设当前时长 `curTicks`；裁剪上界由源内剩余范围与后续片段位置决定，不设 180 秒总时长预算。下列 `deltaTicks` 直接加减源边界的公式仅适用于 rate 1；rate ≠ 1 时按 4.3 与 `specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 4.2 先得到新时间线时长，再对源边界单次取整：
   - 视频/音频右把手（rate 1）：`outTick' = clamp(outTick + deltaTicks, inTick + 1, sourceOutTick)`；覆盖轨还不得超过后一片段起点，主轨无此限制。
   - 可视轨左把手按 10.29.3：覆盖轨右边缘固定、起点跟随指针（视频同步改 `in`，图片改 `out`）；主轨仅支持向右拖动缩短并涟漪，向左拖动无操作。音频左把手按 4.3。
   - 图片右把手：`outTick' = max(1, outTick + deltaTicks)`；图片可延长显示时长，起点不变；主轨上界仅受文档体积/片段数等既有约束，覆盖轨还不得超过后一片段起点；图片左把手按 10.29.3。
   - `deltaTicks` 为指针位移先按当前项目帧率换算为整数帧、再换算为 tick（向右为正，`specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 3.5）；越界按公式钳制；结果不足 1 个项目帧返回 `too-short`。可视裁剪按本节 2026-12-08 修订启用时间吸附：吸附开启且未按住 Shift 时，只将正在移动的边缘吸附到 0、播放头与允许的片段首尾（主轨排除源主轨全部片段，覆盖视频轨/文本轨排除被裁剪片段自身），阈值 8 CSS px；关闭吸附或按住 Shift 时只保留帧量化。指针取消恢复裁剪前状态。
   - 拖动预览也必须使用本节 `trimClip` 的同一公式生成完整预览文档：主轨拖动中按新时长实时涟漪后续片段，覆盖轨只改源内 `out`、后续片段保持绝对 `start`；预览文档与提交文档同源，松手只提交已在拖动中显示的同一结果，不得先恢复旧草稿再提交；取消恢复起拖前文档。音频轨仍按 4.3 保持自由裁剪与重叠拒绝。松手只在越过阈值且结果变化时提交一次。可视裁剪的拖动预览同样适用 `specs/canvas/timeline/canvas-timeline-model-revision.md` 1.9 的有效拖动跨度：预览文档终点超出已提交跨度时，内容宽、标尺与滚动上限随预览扩展；松手提交同一结果，取消/失败恢复。可视裁剪的吸附与裁剪公式使用同一结果：参考线与预览同步更新，松手提交已在拖动中显示的吸附后结果。
   - 音频轨保持 4.3 的自由裁剪、前后相邻片段限制、8px 吸附与重叠拒绝；裁剪 delta 与吸附结果精确到 tick，参考线与最终边缘同源（`specs/canvas/timeline/canvas-timeline-audio-time-precision.md` 规则 5）。
4. **分割（可视轨）**：在播放头处把片段切成两段，前段保持起点与 `in`，后段紧接前段；主轨按派生时长重排，允许因取整产生 ≤1 tick 的端点差，不得写入重叠。视频/音频按 `specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 4.3：`cutTick = inTick + round((splitTick - startTick) * rate)` 只取整一次，前段 `out = cut`、后段 `in = cut`，后段 `start` 取前段派生终点而非直接写播放头；两段保留同一 `retime`。图片无 `retime`：前段 `out = split - start`、后段 `out = end - split`、`in = 0`、`start = split`。播放头不在片段内部、任一侧不足 1 个项目帧或片段总数已达 400 时拒绝/禁用（`specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 3.6）。音频分割同样按变速 Spec 规则 4.3 计算派生切点，后续规则保持 4.4。
5. **删除与移除素材（按轨道角色）**：删除主轨片段后，后续主轨片段左移补位；删除覆盖轨片段保留空隙，其余覆盖轨片段保持原 `start`；删除音频片段后保留空隙。`removeSource` 删除所有引用该源的片段时，主轨按序列补空，覆盖轨与音频轨保留其余片段起点。轨道与素材条目保留规则不变。
6. **播放头左右切（可视轨）**：右切复用 10.11.2.3 的裁剪公式，保留 `[start, playhead]`（视频/音频 `out` 前移，图片截断 `out`）；左切按 10.29.4，覆盖轨起点落到播放头、右边缘固定，主轨保留 `[playhead, end)` 的源内范围并涟漪后续片段。rate ≠ 1 时按 `specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 4.4 与 4.2 以派生时长计算源边界，保留段端点与播放头可相差 ≤1 tick，主轨按派生时长涟漪。音频左右切保持 10.8.7 现状，源边界同样按派生时长映射。
7. **轨道排序**：视频轨上移/下移只调整轨道相对顺序，不改变各轨内序列；音频轨顺序与混音不变。片段下标按轨道自身 `clips` 数组计算，与视频轨在界面上的逆序展示无关。
8. **撤销粒度**：添加、换位、裁剪提交、分割、删除、左右切各为一步本地历史；拖动中的连续位置不进入历史；取消、目标下标等于原下标、空操作不产生历史。所有操作返回新的 tracks/clips 数组，禁止原地 splice 或修改共享快照。

##### 10.11.3 拖动交互

1. **起拖阈值**：主指针左键按下后立即选中片段。移动模式（`move`，含同轨移动、跨轨移动与新建轨拖动）下，满足任一条件才进入拖动：内容空间水平位移 ≥5 CSS px，或纵向指针位移 ≥5 CSS px；纵向位移取原始 `clientY` 相对按下点的绝对值，不并入 `deltaPixels`，也不受水平滚动或缩放影响。未达到阈值时不进入拖动、不暂停播放、不产生预览或提交，光标保持 `grab`；达到阈值才进入拖动、暂停播放（若正在播放）并显示 `grabbing`。水平位移仍使用 `deltaPixels`（滚动/自动滚动计入，缩放按当前比例换算），用于水平目标下标、浮层水平位移和落点换算；落点一律按 10.11.3.10 以片段原始起点为锚点，不得直接以指针位置作为片段起点。纵向位移只用于起拖、目标轨道行/热区判定和浮层所在轨道。原始指针坐标同时用于纵向阈值与泳道/轨道行/热区命中。裁剪把手（`trim-left`/`trim-right`）保持 `ew-resize`，仍只按水平内容位移判定，纵向移动不启动裁剪。简单点击不暂停。
2. **可视片段目标下标**：以按下时的原始布局（`baseData` 的 `trackClipLayouts`）计算，目标计算与预览不得使用实时重排后的布局。
   - `deltaPixels = pointerX - anchorX + (当前 scrollLeft - anchorScrollLeft)`（CSS px，按当前比例）：`anchorX/anchorScrollLeft` 为起拖时捕获的指针与滚动位置，`pointerX` 为最近一次指针位置；水平起拖阈值、水平目标下标、浮层水平位移和落点换算共用该值；移动落点按 10.11.3.10 以片段原始起点为锚点加上该值，不得把指针内容位置直接当作片段起点。移动模式的纵向起拖阈值另取原始 `clientY` 相对按下点的位移（10.11.3.1），该纵向位移不并入 `deltaPixels`，不参与水平落点或目标下标计算。缩放时按 10.12.6.6 以同一 delta 重设锚点。自动滚动补偿见 10.11.3.6。
   - 右移：锚点 = 被拖片段原始右边缘像素 + `deltaPixels`；在当前下标右侧找第一个「中点像素 ≥ 锚点」的片段 `r`；目标 = `r > 原下标 + 1 ? r - 1 : 原下标`。
   - 左移：锚点 = 被拖片段原始左边缘像素 + `deltaPixels`；在当前下标左侧找第一个「中点像素 > 锚点」的片段 `l`；目标 = `l < 原下标 ? l : 原下标`。
   - 目标下标始终在 `0..clips.length-1` 内；同轨可视换位没有非法落点，不显示重叠无效态；跨轨移动的落点与非法态见 10.24。
3. **拖动预览**：通过 `moveClipToIndex(baseData, trackId, clipId, targetIndex)` 计算预览文档，不手写第二套重排逻辑。渲染时按预览文档的布局定位其余片段，并跳过被拖片段；被拖片段以唯一浮层显示在最上层（z-index 高于普通片段、低于播放头 z-30），主轨序列重排按 `原始起点像素 + deltaPixels` 跟手，覆盖轨同轨移动按 10.11.3.10 显示吸附后的 `placedSeconds`，均不写入文档。目标槽位由浮层覆盖；源槽位随其余片段前移而不留空隙。浮层不得复制 `data-clip-id` 或裁剪把手，且 `pointer-events-none`，避免重复命中和重复 DOM。目标等于原下标时浮层仍可轻微浮动，松手回位且不提交。目标下标改变时，只给因换位而改变像素左偏移的非被拖片段添加 `150ms ease-out` 的横向位移动画（只动呈现层的 `left`，不改宽度/高度/透明度、不给浮层或被拖片段加动画）；动画从当前视觉位置连续接续，不排队、不回弹。`prefers-reduced-motion: reduce` 时直接瞬移。
4. **提交与取消**：pointerup 时只有「已越过起拖阈值且目标下标 ≠ 原下标」才提交一次 `moveClipToIndex`；否则不产生历史。被拖片段松手后不做归位补间；被挤开片段提交时保持已有位置，过渡类最多再保留一个动画周期（位置不变，不产生可见补间）；取消/外部数据变化时按同一 150ms 位移动画恢复原顺序（减少动态效果时瞬移）。`Escape`、`pointercancel`、窗口 `blur`、编辑数据被外部提交/撤销导致引用变化时取消，恢复原顺序并清理监听/浮层；Esc 只取消拖动，不关闭编辑器、不清除选区。新的拖动会话开始时立即清除上一次恢复态，被拖片段及其浮层始终不带位移过渡。会话卸载必须调用共享会话的 cleanup。
5. **音频片段**：保持自由水平拖动、8px 吸附（吸附目标与起点/终点双边规则见 10.11.3.10）、同轨重叠无效态；同样应用 10.11.3.1 的移动模式双轴起拖阈值与起拖暂停（水平内容位移或纵向指针位移达到 5px）。落点按整数 tick 量化（`specs/canvas/timeline/canvas-timeline-audio-time-precision.md` 规则 2），不经过帧量化，并按 `specs/canvas/timeline/canvas-timeline-model-revision.md` 1.9 的拖动期间有效跨度钳制（下界 0；上界随候选终点扩展，不再使用 180 秒上限）；音频 `moveClip` 的 `overlap` 行为不变。
6. **边缘自动滚动**：拖动/裁剪会话在越过 10.11.3.1 的起拖阈值后才按原始指针坐标判定水平滚动视口左右边缘 24px，按每帧最多 12px 自动滚动该方向；滚动量通过 `deltaPixels` 的滚动补偿项并入阈值、目标下标/落点与浮层，使指针不动而视口滚动时内容位移持续增加（阈值不可能因滚动而“已过却未过”）；指针移出视口时按最大速度继续滚动到滚动边界。参数为本项目定义（即梦线上确认存在滚动补偿，边缘阈值/速度未逐值提取），需在浏览器走查中校准。自动滚动使用现有横向滚动容器并保持标尺同步；pointerup/cancel/blur 时停止。
7. **裁剪拖动**：沿用水平内容位移 5px 阈值与起拖暂停；纵向指针位移不启动裁剪（10.11.3.1）；音频轨保持现状；裁剪把手命中与光标不变。可视轨在拖动中只改变被裁剪片段的边缘：右把手保持左边缘不动、右边缘跟随指针；左把手按 10.29.3（覆盖轨右边缘固定、左边缘跟随指针；主轨仅向右拖动缩短并涟漪、向左拖动无操作）；主轨其余片段按同一 `trimClip` 预览文档的实时布局前后移动、不出现浮层；覆盖轨其余片段保持原绝对 `start`，右裁剪在上限处停止；只有被裁剪片段的预览几何直接跟随指针，主轨其他片段按顺序派生起点即时重排，不使用第二套手写涟漪逻辑。被裁剪片段在拖动中临时显示在同轨其他片段之上（层级 15：高于常驻片段根节点 z-1，低于选中把手覆盖层 z-16、换位浮层 z-20 与播放头 z-30），避免向右延长时被后绘制的邻段遮挡。片段宽度、时长角标、主轨后续片段起点与轨道总时长按钳制后的裁剪结果实时更新；已有标尺时间刻度位置不变，有效跨度扩展时按新跨度补足刻度与内容宽。拖动中胶片按当前预览 `in/out/width` 只读缓存排块，海报解析 URL 保持档位稳定；已有缓存块原位显示，新增/缺失槽位逐块回退，不冻结基线几何、不平移整层、不启动新解码。拖动中预览画面临时改用裁剪预览文档：视频/图片显示被拖边缘的帧，左把手为新起点所在帧（视频即新 `in`），右把手为新 `out` 的前一帧（`out` 为排他边界）；文本裁剪只换预览文档，画面由引擎按当前播放头重绘，不 seek 到边缘（2026-12-08 修订，文本外观不随边缘帧变化，跟随边缘只会平白移动画面）；播放头、标尺、检查器与其他可视轨画面不移动。松手提交必须与拖动中的最终预览文档连续：先发布最终草稿，再结束预览，不得插入恢复旧草稿的可见帧；取消恢复起拖前文档、布局与播放头所在帧。提交沿用已在拖动中显示的同一涟漪结果，不再二次跳变；Escape/pointercancel/blur 取消恢复拖动前布局、总时长与文档。
8. **不纳入本次**：跨轨拖动、多选拖动、素材面板拖入轨道、画中画/轨道整体偏移、旧版本文档迁移、拖动状态持久化。上述能力需要单独立项。
9. **单一指针会话所有权**：同一时刻 `TimelineTracks` 只保留一个窗口指针会话（片段换位/裁剪或标尺/播放头 seek）。新的 `pointerdown` 通过自身守卫后必须先调用旧会话的 `end(true)`，由旧会话完成监听移除、父级会话通知与浮层/rAF 清理；禁止只调用共享 cleanup 后直接接管。会话 `end` 幂等且只在仍是当前会话时执行；父级 `dragSessionActive` 只由 `sessionActive` state 同步（seek 按下即激活，片段拖动越过 5px 才激活），不得再用命令式回调与 state 同步互相覆盖。所有窗口指针事件处理器必须按发起会话的 `pointerId` 过滤，包括 `pointercancel`：无关指针被系统取消不得结束会话。片段拖动会话一律在事件期从权威草稿（`getData()`）按 track/clip id 解析轨道、片段与基线布局，不得使用可能来自上一会话拖动预览的渲染轨道；会话因接管、取消或外部数据变化结束时，若权威草稿已不是 `baseData`，只完成清理、不提交。可视裁剪松手按 10.11.3.7 先发布最终预览文档再结束预览，属于同一提交路径，不适用此否决。
10. **落点锚定、有效跨度与吸附**：移动模式（同轨、跨轨、新建轨）的水平落点以被拖片段的原始起点为锚点：`placedSeconds = startSeconds + deltaPixels / pxPerSecond`。`deltaPixels` 按 10.11.3.2 计入滚动补偿与缩放，因此按下点相对片段起点的抓取偏移在整次拖动中保持不变；只做纵向移动时落点等于原起点，不得把原始 `pointerX`、`lastClientX` 或其内容空间换算值直接当作片段起点。落点下界固定为 0；上界不使用已提交时间跨度，而由 `specs/canvas/timeline/canvas-timeline-model-revision.md` 1.9 的拖动期间有效跨度给出（至少覆盖候选终点），因此指针越过当前时间线末端时落点、插入标线、浮层与内容宽随候选终点扩展，不再停在旧末端。落点按域量化后（视频/图片/文本帧域，音频 tick 域），打开吸附时同时比较**片段起点和终点**与目标（0、播放头、其它片段首尾；已提交跨度末端只在其由未被排除的片段定义时参与，等价于该片段末端，排除被拖片段自身）的屏幕距离，取 8px 内最近者；终点命中时按 `start = target - 片段时长` 平移起点，起点命中时 `start = target`，起点不得小于 0，使起点为负的终点目标忽略；音频片段的吸附目标使用其它片段首尾的精确 tick、终点命中按精确时长 tick 平移，结果不再回到帧；帧域片段吸附到音频非帧边缘时落在最近帧，参考线与最终边缘同源（`specs/canvas/timeline/canvas-timeline-audio-time-precision.md` 规则 4）。吸附结果仍按既有重叠/非法规则校验，不因吸附绕过无效态。关闭吸附时不比较目标、不显示参考线，但仍按域量化（视频/图片/文本帧量化，音频 tick 量化）、应用 0 下界与有效跨度上界。吸附开启时按住 Shift（以最近一次指针事件的 `shiftKey` 为准）临时关闭吸附并清除参考线，松开恢复；Shift 不改变吸附总开关。吸附命中时显示一条贯穿标尺与轨道区的 1px 主题 `primary` 竖向参考线（`pointer-events-none`，层级低于播放头）；离开目标、关闭吸附、结束/取消拖动时清除。跨轨/新建轨的目标下标、插入标线、新建轨起点、有明确起点的浮层水平位置与松手提交值使用同一落点（覆盖轨重叠顺延、音频重叠回退时，最终起点按既有规则得到，浮层与标线仍显示请求落点）；覆盖轨/音频/新建轨以及同轨覆盖轨的可见浮层必须显示吸附后的 `placedSeconds`，不得只让不可见预览文档吸附；主轨跨轨的插入下标也由该落点推导，但主轨片段起点由序列派生，落点只决定插入位置，主轨序列重排不参与时间吸附。素材箱 HTML5 拖入（10.23.3.3）没有已抓取片段，仍以指针落点为准，不参与时间吸附、不显示参考线，并按 1.9 的有效跨度处理绝对起点目标；主轨素材箱插入仍按插入下标。

##### 10.11.4 键盘与播放

1. 选中可视片段时，`Shift+ArrowLeft/Right` 在所在轨道内换位 ±1；到达首/尾不循环、不改变顺序，但仍消费按键。换位前若正在播放则先暂停；一次换位为一步本地历史；选区保持。文本编辑目标与复合控件（含分隔条）内让位，普通按钮/链接与编辑器表面可触发，所有权按 `specs/canvas/timeline/canvas-timeline-shortcuts.md` 规则 2。
2. 未选中可视片段或选中音频片段时，`Shift+ArrowLeft/Right` 保持现有 ±1 秒播放头定位；文本编辑目标与复合控件（含分隔条）内让位，普通按钮/链接与编辑器表面可触发；均不移动音频片段。
3. 其余快捷键（Space、←/→ 逐帧、Home/End、S、Delete/Backspace、Ctrl/Cmd+Z）不变；键位所有权与早退按 `specs/canvas/timeline/canvas-timeline-shortcuts.md` 规则 2/3/5。
4. 拖动、裁剪、键盘换位开始前暂停播放；提交后不自动恢复播放；播放头在操作前后保持不变（换位/涟漪不移动播放头）。

##### 10.11.5 预览、导出与卡片

1. 预览、导出、卡片封面、Explorer 摘要、检查器、吸附目标与所有时间计算统一使用 `timelineLayout`/`trackClipLayouts`；主轨按序列布局，覆盖轨按持久化 `start`（`specs/canvas/timeline/canvas-timeline-model-revision.md` 第 4 节）。
2. 预览/导出的源内时间换算为 `sourceTime = in + (timelineTime - startTick / TIMELINE_TICKS_PER_SECOND) * rate`，其中 `startTick` 为布局派生起点、时间基为 120000 ticks/秒、`rate = clip.retime?.rate ?? 1`（`specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 1.1；`specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 2.4）；画面/音频窗口、媒体池当前/下一片段、图片缓存活动窗口与导出分块逻辑不变。预览槽位的「当前」按布局区间命中，「下一」对可视轨取 `currentIndex + 1`、对音频轨取第一个 `start > time` 的片段；去掉可视轨按 `start` 排序。
3. 导出计划、渲染、AAC 分块、上传、产物节点与 6.1–6.12 的其余规则不变。合成时长仍为 `max(各可视轨总时长, 各音频片段 start + 时长)`，不得只用可视轨总时长，否则会截断音频并改变帧数/分块/体积预估。`plan.audioClips` 中来自视频片段音轨的条目也必须用派生起点计算绝对位置（`render.ts` 的音频窗口、`AudioContext` 调度与分块边界）。
4. 卡片封面 `firstVisualClip`：按 1.2 取所有视频轨中时间起点最早的视觉片段；同起点取最上层视频轨（`tracks` 数组靠后），再按轨道内 `clips` 数组顺序。合成时长按 10.11.1.2 计算；卡片/Explorer 的片段数、海报、时长与既有显示口径不变。
5. 检查器「起点」对可视片段显示布局派生起点（只读），对音频片段显示存储 `start`；不新增字段编辑入口。吸附开关继续全局存在：主轨序列重排不使用时间吸附；可视裁剪按 10.11.2.3 启用单边吸附（覆盖视频轨/文本轨排除被裁剪片段自身，主轨排除源主轨全部片段），音频裁剪沿用既有吸附并按 tick 精确提交（`specs/canvas/timeline/canvas-timeline-audio-time-precision.md` 规则 4、5）；覆盖轨/音频/新建轨的移动按 10.11.3.10 起点/终点双边吸附，音频裁剪继续吸附播放头、0、已提交跨度末端、音频片段边缘与可视片段派生边界；按住 Shift 临时关闭吸附并清除参考线，不改变总开关；拖动期间的有效跨度按 `specs/canvas/timeline/canvas-timeline-model-revision.md` 1.9，音频裁剪预览同样按该跨度扩展内容宽/标尺/滚动，取消或失败恢复。
6. 源缺失（素材条目仍在、文件不可读）不影响换位/涟漪；时长取素材元数据；卡片与预览按既有缺失态处理。

##### 10.11.6 持久化、剪贴板与兼容

1. 时间线文档 `schemaVersion` 为 8；新建/工厂/剪贴板粘贴后写入 8。读取 v7 时无损迁移为 v8、v6 链式迁移；v5 及更早不迁移，打开/粘贴/导出前按「时间线数据无效」拒绝（reason `version`），用户需重新创建时间线（`specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 1.6–1.9；`specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 1.5）。旧 v5 及更早节点仍可能随画布原样保存，但在卡片/编辑器/导出/剪贴板中均不可用。
2. 画布保存、剪贴板、编辑器打开、导出前继续统一走 `parseTimelineData`；非法数据整包拒绝，不静默修正。解析重建时字段顺序固定：视频源在 `channels` 后追加 `width, height`；可视片段 `id, sourceId, start, in, out, volume, muted?, retime?, sourceAudioEnabled?, transform, opacity, blendMode`，音频片段 `id, sourceId, in, out, start, volume, muted?, retime?`；`retime` 仅在存在时写出（`specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 1.7）；`transform` 内按 `positionX, positionY, scaleX, scaleY, rotate`。保证 `timelineDataEquals` 与保存 delta 稳定；完整字段契约见 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §1.3 与 `specs/canvas/timeline/canvas-timeline-blend-mode.md` §1。
3. 画布剪贴板外层格式 `CANVAS_CLIPBOARD_VERSION` 保持 1：外层 `{kind, version, nodes, edges}` 结构未变；时间线节点内部 `schemaVersion` 升为 8；v7/v6 载荷在嵌套 `parseTimelineData` 处迁移为 v8，v5 及更早载荷整包拒绝，不静默改义（`specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 1.9；`specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 1.8）。不提升外层版本，避免无差别拒绝非时间线节点；若后续外层结构本身变化，再按格式注释提升。
4. 素材与整文档体积上限按 10.28 取消；400 片段、素材台账与文件引用字段不变；不新增服务端字段、数据库迁移或台账字段。服务端仍按不透明 JSON 存储；文件引用台账只读 `data.sources[].src`，片段顺序/起点/版本变化不影响计数。
5. 保存协议（全量 PUT + 卸载 PATCH delta）、revision/lease、草稿 `beforeunload` 与 `markSaved` 语义不变；升级后首次保存是一个整节点 upsert，不产生逐片段补丁。
6. 节点工厂、`NODE_FACTORIES` 与默认时间线统一写 v8；Agent 工具不新增时间线编辑接口；不改服务端 schema/路由。

##### 10.11.7 边界

1. 空轨：首个可视片段插入下标 0；删除唯一片段后轨道为空；空轨不参与合成画面。
2. 单片段：换位目标只能为 0，等同原下标，不产生历史；裁剪/分割按 1 帧下限钳制，不设 180 秒上限。
3. 拖到最左/最右：主轨目标下标钳制为 0 / `clips.length - 1`；拖出视口由自动滚动继续；同轨换位不跨轨，跨轨移动见 10.24。
4. 快速点击/水平与纵向位移均小于 5px：只选中，不暂停、不预览、不提交。
5. Escape/pointercancel/blur/外部数据变化：取消拖动/裁剪，恢复原顺序/原裁剪状态，不产生历史；Esc 不关闭编辑器、不清除选区。
6. 播放中拖动/裁剪/键盘换位：越过阈值或执行命令前暂停，播放头保持当时时刻；提交后不自动恢复播放。
7. 时间跨度：添加/裁剪/分割不再按 180 秒钳制或拒绝；换位不改变总时长；拖动期间的有效跨度按 `specs/canvas/timeline/canvas-timeline-model-revision.md` 1.9 扩展，提交后由文档派生跨度接替。
8. 裁剪到 1 帧：钳制到 1 帧；无法满足时返回 `too-short`；分割任一侧不足 1 帧返回 `too-short`。
9. 分割边界：播放头在片段起点/终点或片段外时返回 `invalid-time`；片段数已达 400 时返回 `clip-limit`。
10. 覆盖轨：按持久化绝对 `start` 定位，允许空隙，首片段不要求从 0 开始；主轨保持序列模型。画中画（独立小窗/多画面合成）与轨道整体偏移仍为非目标；片段级位置/缩放/旋转/不透明度已由 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §1–§2 纳入。
11. 音频轨存在/不存在、纯音频/纯图片时间线：沿用现有规则，音频自由定位不受可视轨改造影响；纯音频仍不能导出。
12. v5 及更早文档：按无效处理；接受 v8，读取 v7 时迁移为 v8、v6 链式迁移；不猜测解析（`specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 1.6–1.9；`specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 1.5）。
13. 400 片段上限：换位不增加片段数；添加/分割仍受上限约束；批量添加中途失败时保留已成功项并只提交一次（沿用现有语义）。素材数量与整文档体积不再作为批量添加约束（10.28）。
14. 导出中：禁用拖动、裁剪与换位；导出与预览读取同一布局，不因拖动中的临时预览改变导出结果。

##### 10.11.8 技术影响与测试组织

1. 数据与操作：`timeline/model.ts`（类型拆分、版本 8、v7/v6 迁移、`retime`/派生时长、解析/不变量、布局 helper、首个视觉片段、合成时长）、`timeline/operations.ts`（`insertClip`、`moveClipToIndex`、可视轨 trim/split/cut/delete/removeSource 涟漪；音频分支保持原实现）、`timeline/editor/geometry.ts`（吸附目标改布局）、`timeline/editor/TimelineTracks.tsx`（阈值、浮层、预览、自动滚动、暂停回调）、`timeline/editor/TimelineEditor.tsx`（选中片段快捷键、分割/左右切启用判定、暂停路径）、`timeline/editor/TimelineInspector.tsx`（派生起点）、`timeline/editor/shortcut-target.ts`（Shift+Arrow 分流）、`timeline/preview/engine.ts`（可视轨按索引/布局取当前/下一片段，音频仍按 start）、`timeline/export/plan.ts` 与 `render.ts`（派生起点、视频源音频的绝对位置）、`nodes/TimelineNode.tsx`、`explorer/CanvasExplorer.tsx`、`node-defaults.ts`（v6 工厂）。`draft.ts` 的历史/保存语义不变。
2. 不保留兼容层：不保留 v5 及更早解析分支与迁移，只保留 v7→v8 与 v6→v7→v8 链式迁移（`specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 1.5；`specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 1.7–1.9）；不保留 `TimelineVisualClip` 旧投影名；所有调用方、测试与 i18n 同步更新。可视片段 `start` 自 v3 起为正式持久化字段（现行 v8 模型见 10.11.1.1/1.2、`specs/canvas/timeline/canvas-timeline-preview-editing.md` §1 与 `specs/canvas/timeline/canvas-timeline-blend-mode.md` §1），不再按旧 v2 序列模型删除。`TimelineEditError` 联合不新增错误码；可视换位使用 `invalid-time`，可视裁剪/分割不足 1 帧使用 `too-short`，可视轨不再产生 `overlap`；`duration-limit` 已随固定时长上限取消，音频仍可能产生 `overlap`。
3. 性能：布局按文档引用缓存；预览 rAF 只做槽位/时间换算，不重建前缀和；导出的逐帧循环使用预先计算的布局/区间；`moveClipToIndex` 只在目标下标变化时调用。禁止在每帧对全部片段排序或重复 `sourceMap`。
4. 指针会话：继续使用 `startWindowPointerSession`；阈值、暂停、浮层、自动滚动在本组件内实现，不新增第二套 window 监听；会话取消必须清理 rAF 自动滚动与浮层。
5. 测试：`model.test.ts` 覆盖 v8 解析（含 `retime`/派生时长、可视片段 `transform`/`opacity`/`blendMode` 与视频源 `width/height`）、v7/v6 迁移、v5 及更早拒绝、可视轨总和/无内部空隙、合成时长、首个视觉片段；`operations.test.ts` 覆盖可视插入下标（空轨/内部/边界/0/末尾/批量顺序）、`moveClipToIndex`（边界/同位/非法下标/总时长不变）、涟漪 trim/split/cut/delete/removeSource、时长边界与错误码，并保留音频自由定位/重叠/吸附用例；`geometry.test.ts` 覆盖派生吸附目标、裁剪单边吸附与主轨排除源主轨规则（含 Shift 关闭）；`TimelineTracks.test.tsx` 覆盖 5px 阈值、浮层唯一性、预览顺序、取消、暂停回调、光标、可视裁剪吸附参考线与 Shift 临时关闭；`engine-preview.test.ts` 用含 `start` 的片段夹具覆盖主轨序列偏移、覆盖轨绝对起点、重排与涟漪；新增导出计划/音频绝对位置单测（当前无导出渲染测试）；`canvas-clipboard-format.test.ts` 覆盖 v7/v6 载荷迁移与 v5 及更早拒绝；`canvas-hashes.test.ts` 保持通过。web `tsc --noEmit`、变更文件 ESLint、web Vitest 单 worker 串行通过。
6. i18n：本节不新增文案键；检查器沿用 `timeline.inspector.start`，音频重叠提示只可能由音频轨产生。若实现中新增拖动手势提示，必须中英同步并更新 `timeline-keys.test.ts` 的键集合断言。
7. Spec 同步：本节按 10.11 开头列出的条款取代旧口径；`specs/canvas/canvas-file-ref-ledger-coverage.md`、`specs/canvas/canvas-save-status.md`、`specs/canvas/canvas-clipboard.md` 无需改正文（台账字段、草稿标志与外层格式未变），但实现后需核对引用关系。主 Spec 其余条款继续有效。

##### 10.11.9 验收标准（接第 35 条）

36. 同一可视轨两段首尾相接的片段可拖动互换：被拖片段边缘越过邻段中点后预览换位，松手提交，后续片段位置按序列重排；撤销一次恢复原顺序；拖动小于 5px 不产生历史、不暂停、不显示浮层。
37. 拖动预览中被拖片段浮在指针位置、其余片段按目标顺序让位；浮层不复制 `data-clip-id`、不参与命中；Escape/pointercancel/blur/外部数据变化取消后顺序与画面恢复；播放中越过阈值暂停；提交后不自动恢复播放。
38. 主轨任意添加/裁剪/分割/删除/移除素材后，轨道内片段始终首尾相接、无内部空隙无重叠；覆盖轨允许空隙，覆盖轨片段起点按持久化绝对 `start` 派生；轨道总时长取各轨片段终点最大值，不设 180 秒上限；预览/导出/卡片/检查器显示的时间与布局一致；末尾空白允许。
39. 添加按播放头插入下标规则执行：空轨 0、片段内部插到其后、片段起点插到其前、播放头 0 插到最前、末尾追加；批量添加保持输入顺序；不设 180 秒上限，不足 1 帧/400 片段按既有错误提示。
40. 主轨左/右裁剪、左右切与分割为涟漪语义：后续主轨片段随总时长移动，片段起点由顺序派生；覆盖轨右裁剪只改源内 `out`、后续覆盖轨片段保持绝对 `start`，覆盖轨左裁剪按 10.29.3；分割总时长不变且后续片段时间不变；音频轨裁剪/分割/移动保持自由定位、8px 吸附与重叠拒绝；音频右裁剪在源时长与后一片段允许时越过已提交跨度末端，预览、内容宽、标尺与滚动上限按 `specs/canvas/timeline/canvas-timeline-model-revision.md` 1.9 的有效跨度扩展，松手提交新终点、取消恢复，可视裁剪预览只扩展有效跨度，并按 10.11.2.3 把正在移动的边缘吸附到 0、播放头与允许的片段首尾（覆盖视频轨/文本轨排除自身，主轨排除源主轨全部片段），命中显示参考线，按住 Shift 临时关闭。裁剪拖动过程中被拖片段边缘跟随指针，主轨后续片段与总时长按 `trimClip` 涟漪实时前后移动，覆盖轨不涟漪；被裁剪片段临时盖在同轨后续片段之上（仍低于播放头）；胶片覆盖当前预览窗口，已有缓存块原位显示、缺失槽位逐块回退，延长区不灰显，海报 URL 档位稳定；提交后保持同一布局、不再跳变，也不出现旧草稿中间帧（主轨左把手提交后片段回到顺序派生起点）。
41. 选中可视片段时 `Shift+←/→` 换位 ±1，首/尾不循环，选区保持，一步历史；未选中或选中音频片段时为 ±1 秒定位；文本编辑目标与复合控件（含分隔条）内让位（既不换位也不定位），普通按钮/链接与编辑器表面可触发；不触发文本选择或页面滚动。
42. 水平视口边缘自动滚动在拖动/裁剪中生效，滚动补偿后的目标下标/落点正确；标尺随滚动同步；pointerup/cancel/blur 停止；参数在走查中校准并记录。
43. v8 文档可保存/加载/复制/导出；v7 文档在卡片、编辑器、剪贴板与导出前迁移为 v8，v6 链式迁移；v5 及更早文档整包拒绝；剪贴板外层版本仍为 1，v7/v6 时间线载荷在嵌套校验处迁移、v5 及更早整包拒绝（`specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 1.5、1.8；`specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 1.6–1.9）。
44. 预览与导出对同一布局的时间换算、媒体池当前/下一片段、图片缓存与音频分块不回归；视频源音频在 `plan.audioClips` 中的绝对位置正确；合成时长仍包含音频尾部；卡片封面取最上层非空视频轨中时间起点最早的片段（10.11.5.4）。
45. 自动化：上述 `model`/`operations`/`geometry`/`shortcut-target`/`TimelineTracks`/`preview`/导出计划与剪贴板测试更新并通过；web `tsc --noEmit`、变更文件 ESLint、web Vitest 单 worker 串行通过；真实浏览器走查覆盖换位、涟漪、阈值、取消、自动滚动、键盘、明暗主题与 1024/1557 宽度，并覆盖裁剪拖动预览（边缘跟随、主轨后续片段实时涟漪与总时长更新、延长时临时置顶、胶片按当前宽度补块且无灰显、海报 URL 档位稳定、预览画面显示拖动边缘帧、提交无二次跳变与旧草稿帧、取消恢复）。

##### 10.11.10 已确认决策（2026-11-16）

2026-11-16 用户回复「确认实施」，按 10.11 原文及以下四项推荐默认确认：

1. 第二条视频轨也采用序列模型（首片段从 0 开始），接受不能用片段起点做叠放延迟；画中画/位移/轨道整体偏移仍为非目标。（2026-11-29 模型修订已改为覆盖轨持久化绝对 `start`、允许空隙；现行规则见模型修订第 4 节。2026-12-06 起片段级位置/缩放/旋转/不透明度由 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §1–§2 纳入；本条「位移」不再约束片段级位置，画中画与轨道整体偏移仍为非目标。）
2. v1 时间线文档不迁移，按「数据无效」拒绝，需重新创建。（2026-12-06 起按 v5 规则：v4 及更早一律拒绝，见 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §1.8；本条历史决策保留。）
3. 选中可视片段时 `Shift+←/→` 改为换位 ±1；未选中或选中音频片段时保持 ±1 秒定位。
4. 边缘自动滚动按 24px 边缘、每帧最多 12px 实施，浏览器走查校准。

实现按本节执行；验收标准 36–45 全部通过并完成用户验收后，由用户确认改为「已实现」。commit/push 仍须单独确认。

#### 10.12 时间线视野修订（2026-11-17，已确认）

> 2026-11-17 用户选择「时间线视野」作为本轮修订方向，并确认四项产品决策：默认固定 24 px/s；手动缩放保持 20–200 px/s、适配独立放宽到 4–200 px/s；播放采用 24px 页式跟随并在暂停/seek 时确保可见；手动缩放锚定可见播放头（否则视口中心），适配固定回到时间 0，用户滚动/适配后挂起跟随并在下次播放或显式 seek 恢复。本节只改编辑器时间轴的默认缩放、手动缩放/适配范围、横向滚动锚点、播放跟随与定位可见性，不改时间线文档、数据模型、片段操作、预览主时钟/帧门控、导出、保存、历史、剪贴板与台账。本节取代 4.7 第 7 条中「时间轴缩放 20–200 px/s」的缩放范围表述，并补充 10.6.5、10.8.1.4、10.8.8.1 的视野约束；10.8.1.2 的非目标中「不调整标尺刻度规则」继续有效，「不新增缩放滑杆」已由 2026-12-03 修订取代（见 10.12.3）；10.11.3.6、10.11.4.4、10.10.1.2、10.9.4 继续有效，本节只补充视野写入的优先级。状态「已确认」；实现已完成（工作区未提交），自动化检查与浏览器走查结果见「当前状态」，用户验收与 commit/push 仍须单独确认。
>
> 2026-12-05 第六次修订（已实现，2026-12-05 用户验收通过并随 `653f398e` 提交、推送）：取消固定最小可视跨度，空/短内容由泳道可视跨度补足；有效跨度、适配与边界按 `specs/canvas/timeline/canvas-timeline-model-revision.md` 1.5/1.11 与本节下文更新。打开缩放仍固定 24 px/s、不自动适配。同日修复拖动回弹：媒体预览引擎的 UI 驱动定位入口 `seek`/`beginScrub`/`updateScrub`/`endScrub` 不再按文档合成时长二次钳制，可寻址上界统一为有效跨度（`specs/canvas/timeline/canvas-timeline-model-revision.md` 1.12、10.12.1.5、验收 51）。

##### 10.12.1 常量与测量口径

1. 具名常量：`TIMELINE_DEFAULT_PX_PER_SECOND = 24`、`TIMELINE_MIN_PX_PER_SECOND = 20`（仅手动缩放）、`TIMELINE_MAX_PX_PER_SECOND = 200`、`TIMELINE_FIT_MIN_PX_PER_SECOND = 4`（仅适配）、`TIMELINE_FIT_PADDING_PX = 24`、`TIMELINE_FOLLOW_EDGE_PX = 24`、`TIMELINE_SEEK_MARGIN_PX = 24`。上述数值只在本节定义一次；其它条款引用常量名，不重复数值。不设固定最小跨度常量；空/短内容的有效跨度由泳道可视跨度补足（`specs/canvas/timeline/canvas-timeline-model-revision.md` 1.5）。
2. 视口宽 `W` 的唯一权威是横向滚动容器（`TimelineTracks` 的 `scrollRef`）的 `clientWidth`；不得使用窗口宽、预览列宽或标尺视口宽。时间轴位于四列工作区（资产/预览/检查器）之下并横跨对话框，`W` 约为窗口宽减 100px 轨道头（10.27 前为 64px）；出现纵向滚动条时再减其宽度，以实测为准。标尺位于纵向滚动容器之外，其视口可能比泳道多出纵向滚动条宽度，属 10.3.4 的既有结构，本轮不改。
3. 内容宽 `contentWidth = 2 × TIMELINE_GUTTER_PX + 有效跨度 × pxPerSecond`；有效跨度 = `max(文档派生终点, 泳道可视跨度, 拖动预览/放置候选终点)`（`specs/canvas/timeline/canvas-timeline-model-revision.md` 1.5，拖动期间另按同文件 1.9），泳道可视跨度 = `max(0, (W − 2 × TIMELINE_GUTTER_PX) / pxPerSecond)`。由于有效跨度已包含泳道可视跨度，`W > 2 × gutter` 时 `contentWidth ≥ W`，无需再取 `max(W, …)`；实现仍保留同一个 `min-width = W`（由 ResizeObserver 写入 ref/CSS 变量）作为首帧与亚像素兜底。标尺内层与轨道内容层必须使用同一个值；`W` 不进入逐像素重渲染路径，避免窗口拖拽时重复渲染。
4. `W <= 0`（未挂载、隐藏或 Portal 首帧）时，适配不计算、跟随与定位可见性不写入；不得按 120px 或任何兜底宽度估算。
5. 可寻址 seek 上界与媒体引擎：播放头/标尺 seek 的可寻址上界是有效跨度，不是文档合成时长。`TimelineEditor` 按 `TimelineTracks` 回报的有效跨度钳制后，媒体预览引擎的 UI 驱动定位入口 `seek`、`beginScrub`、`updateScrub`、`endScrub` 只做有限数与 ≥0 清洗，不得再按文档时长二次钳制；内容之外的定位由空图层清黑呈现（`specs/canvas/timeline/canvas-timeline-model-revision.md` 1.12）。播放时钟、自然结束与 `play()` 的末尾判断仍以文档合成时长为止，空内容时播放保持不可启动。文档替换时的数据钳制沿用既有规则，不属于 UI 驱动定位。

##### 10.12.2 默认缩放与打开行为

1. 每次打开编辑器固定使用 24 px/s；不按合成时长自动适配，不新增打开动画、平滑滚动或自动定位。
2. 打开时 `scrollLeft = 0`，时间 0 位于内容原点；播放头仍从 0 开始；短项目与长项目使用同一默认值。
3. 24 px/s 下泳道可视跨度：窗口 1024（W≈960）为 `(960−24)/24 = 39` 秒，窗口 1557（W≈1493）约 61.2 秒，窗口 2560（W≈2496）为 103 秒。空时间线与短于可视跨度的内容使用该可视跨度作为有效跨度，内容层/标尺内层宽度等于 W，整个可视泳道均可寻址，不存在固定 10 秒或其它最小秒数。60 秒合成在 1557 下首开完整可见（60×24=1440≤1493）；8 秒合成首开片段区宽 192px，完整可见但占比小，由适配提供总览填充；其右侧到泳道右缘是可寻址时间，不是死区，也不是 10 秒跨度的剩余。
4. `px/s` 读数沿用 `Math.round(pxPerSecond)` 的整数文本；内部值可为小数（如适配后的 8.16），不得为显示取整而改写缩放值。

##### 10.12.3 手动缩放

1. 手动缩放使用工具栏的缩小按钮、`Slider`（20–200 px/s 对数刻度）、放大按钮、适配按钮与 `px/s` 读数；按钮与滑杆共用同一档位映射，不保留独立的 ×1.25/×0.8 步进。不新增滚轮缩放、双指缩放或画布级缩放联动。对数刻度把默认 24 px/s 放在约 8% 位置，避免线性刻度把常用低倍率挤在端点。
2. 滑杆逻辑值为 `t ∈ [0, 100]` 的整数，映射 `px(t) = round(TIMELINE_MIN_PX_PER_SECOND × 10^(t / 100))`；反向映射 `t(px) = round(100 × ln(px / MIN) / ln(MAX / MIN))`。两个映射由 geometry 纯函数定义，反向值钳制在 0–100。默认 24 对应 `t ≈ 8`；滑杆拖动按 1 档移动，方向键与放大/缩小按钮按有效档位移动（见第 4 条）；中英文案键 `timeline.tracks.zoom` 标注滑杆，`px/s` 读数沿用 10.12.2.4。
3. 适配产生的 4–20 px/s 不进入手动滑杆提交：滑杆显示左端 20，读数仍显示实际适配值；首次手动提交（含键盘箭头或拖动）才进入 20–200 手动范围并覆盖适配值；从适配低值提交时首次提交落在手动下限 20，同时把滑杆草稿认领到对应档位，下一次同向提交才离开下限（按钮/方向键直接到 21 px/s，跳过映射到同一读数的相邻档位）。映射与提交值合法性只由 geometry 纯函数决定；父级 `onZoomChange` 只写入状态，不得二次钳制。缩放值只存在于本次编辑器挂载。
4. 滑杆拖动每次 `onValueChange` 实时写一次目标比例；放大/缩小按钮与滑杆方向键落到下一个读数不同的有效档位（跳过映射到同一 px/s 的相邻档位），端点仍提交端点档位以更新禁用态；两者都在提交前按 10.12.6.1 捕获一次锚点。`onValueCommit` 只结束拖动、不再写比例。连续移动时每个有效档位变化各写一次，轨道与标尺随拖动即时更新，不等松手。适配仍由独立按钮触发，禁用时沿用 `timeline.tracks.fitEmpty` 与禁用壳 Tooltip；放大/缩小按钮在档位 0/100 时禁用，原因键 `timeline.tracks.zoomOutLimit` / `timeline.tracks.zoomInLimit` 保留。
5. 手动缩放达到或离开边界、适配产生低于 20 的值，均不改变播放头数值、播放状态、选区、草稿或历史；播放中缩放不暂停。

##### 10.12.4 适配

1. 设合成时长 `D = compositeDuration(displayData)`（含音频尾部，与 10.11.5.3 一致；不设 180 秒上限）：
   ```
   D <= 0 或 W <= 0：禁用，不计算
   usable = max(1, W - TIMELINE_FIT_PADDING_PX)
   fit = clamp(usable / D, TIMELINE_FIT_MIN_PX_PER_SECOND, TIMELINE_MAX_PX_PER_SECOND)
   ```
   适配下限 4 与手动下限 20 是两个独立口径；4–20 只允许由适配进入，手动缩放不得进入（从适配值缩小为 no-op，从手动值缩小止于 20）。
2. 适配后固定 `scrollLeft = 0`，从时间 0 展示完整合成；适配不使用播放头或视口中心锚点。适配不改变播放头、播放状态、选区、草稿、历史或 10.9.4（暂停态）/10.13（播放态）的帧门控。
3. 适配按实际合成时长 `D` 计算，不设最小跨度下限：8 秒合成在 W=1493/960 时为 183.625/117 px/s，W=2496 时原始 309 被钳到 200；1 秒合成在上述宽度下均被 200 钳制；更长的合成按同一公式计算，不设 180 秒终点。上述数值为验收基准。未被 4/200 钳制时，时间 0 位于左 gutter 内缘（x=12），合成终点距视口右缘 12px（左右合计 `TIMELINE_FIT_PADDING_PX = 24` 的适配留白）。W=2496 的 8 秒合成被 200 钳制后片段区宽 1600px；其右侧到泳道右缘按有效跨度（= 泳道可视跨度，约 12.36 秒）继续寻址，不是留白或死区。
4. 只有用户点击适配按钮才执行适配；打开编辑器、片段增删/裁剪改变合成时长、播放开始/结束、面板开合、窗口或时间线高度变化都不自动适配。适配不是持续模式，任何手动缩放立即覆盖适配值。
5. 适配禁用条件：`D <= 0` 时按 10.8.3.2 提供原因，键 `timeline.tracks.fitEmpty`。`W <= 0` 只出现在未挂载、隐藏或 Portal 首帧，按钮不可见或不可点击；若此时收到点击则 no-op，不新增原因键，验收排除该瞬态。导出期间允许缩放/适配，但不得改变导出结果。
6. 适配只写 `pxPerSecond` 与一次 `scrollLeft = 0`，不卸载或重建 `TimelineTracks`/预览画布。若正在播放，适配对本次播放挂起跟随（10.12.7.4），使总览不被下一帧跟随拉回；播放状态与播放头不变。

##### 10.12.5 内容宽度下限与滚动条

> 2026-11-29 第五次修订（已确认）：10.12 中所有 `180 × pxPerSecond` 的内容宽/滚动上限公式由 `specs/canvas/timeline/canvas-timeline-model-revision.md` 第 1 节与 1.9 取代；下列公式统一使用“有效跨度”。10.12 的缩放、锚点、跟随与可见性语义继续有效。

1. 标尺内层与轨道内容层统一使用 `contentWidth = 2 × TIMELINE_GUTTER_PX + 有效跨度 × pxPerSecond`；有效跨度按 `specs/canvas/timeline/canvas-timeline-model-revision.md` 1.5 取文档终点、泳道可视跨度与拖动预览/放置候选终点的较大者，拖动/素材箱拖放期间按同文件 1.9。`W` 由 ResizeObserver 在宽度变化时更新到 ref/CSS 变量（相等时不写入），不得只在挂载时读取一次；泳道可视跨度由 `W`、`pxPerSecond` 与 gutter 派生。内容层与标尺内层仍使用同一个 `min-width = W` 作为首帧/亚像素兜底。`W` 的读取沿用现有 ResizeObserver 缓存与渲染窗口状态，不新增第二套宽度状态。
2. 有效跨度已包含泳道可视跨度，因此扣除左右 gutter 后的可视区全部是可寻址时间，不存在“内容右缘到视口右缘”的不可寻址空白；`min-width = W` 只在首帧或亚像素舍入时兜底。gutter 内的命中按现有规则钳制到 `[0, 有效跨度]`，不新增第二套命中逻辑；拖动片段进入可视区右侧时，有效跨度随候选终点扩展，标尺 tick 不得用 `ceil` 在跨度外多画一格（`specs/canvas/timeline/canvas-timeline-model-revision.md` 1.11）。
3. `contentWidth == W` 时横向滚动条消失，10.3.2 的 `auto` 高度按实测滚动条高度重算，时间线高度可能减少约 6–10px；该重算只在 `auto` 高度模式生效，`manual` 高度不因滚动条消失而改变。这是既有实测口径，不另加固定预留，也不视为布局缺陷。
4. 内容宽度变化导致浏览器钳制 `scrollLeft` 时，以写入后读回的 `lane.scrollLeft` 为准，并在同一 layout 阶段更新滚动缓存、expected-scroll token 与标尺 transform；不得假设写入值必然生效，也不得把钳制产生的 `scroll` 事件当作用户滚动（见 10.12.7.5）。

##### 10.12.6 缩放/适配锚点

1. 缩放命令必须在 `pxPerSecond` 提交导致 `contentWidth` 变化之前捕获旧值：`p = 当前 pxPerSecond`、`S = lane.scrollLeft`、`W`、`P = getPlayheadTime()`（取播放头 ref，不取暂停态 `playheadState`）。若 `S <= P × p <= S + W`，锚点为播放头，`anchorTime = P`、`anchorOffset = P × p - S`；否则锚点为视口中心，`anchorTime = (S + W / 2) / p`、`anchorOffset = W / 2`。把 `anchorTime`、`anchorOffset` 与目标比例写入一次性 pending 锚点 ref。
2. `pxPerSecond` 提交后的 `useLayoutEffect` 只读取 pending 锚点，按
   ```
   contentWidth' = max(W, 2 × TIMELINE_GUTTER_PX + 内容跨度 × q)
   S' = clamp(anchorTime × q - anchorOffset, 0, max(0, contentWidth' - W))
   ```
   其中 `内容跨度 = max(文档终点, 拖动预览/放置候选终点)`（`specs/canvas/timeline/canvas-timeline-model-revision.md` 1.5，不含泳道可视补足）；泳道可视跨度在有效跨度内负责把内容宽补足到 W。写入一次，读回后同步缓存、expected token 与标尺，并立即清除 pending 锚点；不得在该 effect 内重新读取旧 `S`，不得在 `laneWidth` 或布局变化时重放旧锚点。无 pending 锚点时，layout 只做 10.12.5.4 的钳制对账。拖动进行中有效跨度按 `specs/canvas/timeline/canvas-timeline-model-revision.md` 1.9 计算，缩放/适配仍按本节在比例提交前捕获锚点。
3. 适配是唯一不使用播放头/中心锚点的视野动作，固定 `S' = 0`；适配后播放头可能在合成尾部之外，不额外滚动，由下一次暂停定位（10.12.8）或播放跟随（10.12.7）带回。
4. `pxPerSecondRef` 与播放头 transform 的新比例刷新必须移到 layout 阶段，并与锚点写入同帧完成；不得出现一帧的标尺/播放头错位。缩放/适配不改变播放头数值、播放状态、选区、草稿或历史；播放中不暂停。
5. 缩放后的下一个播放 rAF 帧由跟随按新比例与新 `scrollLeft` 重新判定，若播放头在安全带外则翻页；锚点写入先于该帧完成。
6. 缩放/适配不打断进行中的片段指针会话：锚点写入后的同一 layout 阶段，会话按新比例与新 `scrollLeft` 重算。已越过阈值的会话保留已拖出的时间位移（以当前指针重设起点），未越过阈值的会话以当前指针重新计阈值，缩放不得把不足 5px 的水平位移放大成起拖；跨轨预览在比例变化后按新比例重建浮层位置。

##### 10.12.7 播放跟随

1. 仅在 `playing === true`、无活动指针会话（片段换位/裁剪、标尺/播放头拖动）、且未被用户滚动或适配挂起时启用。跟随只写横向 `scrollLeft`，不改变播放头、时钟、播放状态、选区或文档；不新增跟随开关、按钮或快捷键。
2. 跟随在写入播放头的同一 rAF 路径内判定（不新增第二个 rAF、不逐帧写 React 状态、不逐帧多次读取布局）；`W` 使用 ResizeObserver 缓存的 ref，`S` 使用 `onScroll`/程序化写入维护的缓存值。记 `E = TIMELINE_FOLLOW_EDGE_PX`、`maxS = max(0, 有效跨度 × pxPerSecond - W)`：
   ```
   X > S + W - E：S' = clamp(X - E, 0, maxS)
   X < S + E：    S' = clamp(X - E, 0, maxS)
   否则：         不写
   ```
   触发后播放头回到距左缘 E 处，前方保留约 `W - E` 的视野；受 maxS 钳制时允许贴右缘（有效跨度末端）。安全带内不写滚动；不做平滑滚动、不逐帧居中、暂停时不跟随。
3. 暂停、到达末尾、导出开始、编辑器关闭时停止跟随。自然结束且本次播放未被用户滚动/适配挂起时，在停止前对最终播放头执行一次 10.12.8 的确保可见；已挂起时不写入。结束回调只快照挂起状态并决定是否 reveal；挂起标志保留到下一次 `play()` 的 `resetFollow` 或显式 seek 的 `reveal` 再清除。原因：自然结束后的残留播放 rAF 帧可能晚于结束回调执行，若在回调内立即清除挂起，已挂起的会话仍会被跟随写入一次（2026-11-17 浏览器走查发现并修复）。
4. 用户滚动（滚轮、触控板、滚动条、键盘横向滚动）或用户点击适配，立即挂起跟随，之后不自动回拉；用户滚动不暂停播放、不改变播放头。挂起在本次播放结束、下一次 `play()` 开始或任意显式 seek 后解除；手动缩放既不解除也不新增挂起，适配新增挂起（10.12.4.6）。显式 seek 指用户发起的标尺点击、键盘定位、播放头拖动；引擎重建、数据钳制与导出恢复产生的内部 seek 不属于显式 seek，不解除挂起。
5. 用户意图优先于跟随：在横向滚动容器上增加 passive `wheel` 监听，滚轮/触控板产生横向位移（含 Shift+纵向滚轮）时立即挂起跟随；在横向滚动条区域的 `pointerdown` 也立即挂起；`scroll` 事件中 `scrollLeft` 与 expected token 相差 ≤1px 视为程序化，更新缓存与标尺，不挂起；否则视为用户滚动并挂起。程序化写入必须更新 expected token（最近一次程序化写入后读回的值）；内容宽度变化后的钳制对账按 10.12.5.4 更新 token，不得被误判为用户滚动。不得为检测用户滚动而在每个播放帧读取布局。
6. 指针会话同步优先：片段换位/裁剪、标尺/播放头拖动一开始即通过同步 ref 停止跟随写入，不得等待 React `playing` 状态提交；指针会话 ref 必须先于该会话的第一次 seek 设置。会话期间 `scrollLeft` 的唯一写入方是 10.11.3.6 的自动滚动（或标尺拖动自身的定位）。未越过起拖阈值、播放未暂停的简单点击在 pointerup 后恢复跟随；越过阈值暂停播放的会话结束后不恢复播放，跟随保持停止直到下一次播放。自动滚动的写入同样更新 expected token，不得被误判为用户滚动。
7. 布局变化（资产栏/检查器宽度、时间线高度、窗口尺寸）不停止播放、不改变播放头（10.6.5），不自动适配、不改变 `pxPerSecond`、不主动重置 `scrollLeft`；播放中跟随在下一帧按新的 `W` 重新判定，只有播放头越出安全带才滚动。暂停态布局变化不滚动。两侧面板宽度调整不改变时间轴横跨对话框的宽度语义，窗口宽度与纵向滚动条会改变 `W`，以实测为准。
8. 跟随不改变 10.10.1.2 的播放头 DOM/transform 写入方式与 10.9.4（暂停态）/10.13（播放态）的主时钟/帧门控；所有跟随写入经统一 helper 同步标尺 transform，不得只依赖异步 `scroll` 事件。

##### 10.12.8 暂停态与程序化定位可见性

1. 暂停态的键盘 Home/End、←/→、未选中可视片段或选中音频片段时的 Shift+←/→ ±1 秒定位（选中可视片段时 Shift+←/→ 按 10.11.4.2 换位，不触发本节）、标尺点击、播放头拖动松手与其它显式 seek 完成后，若播放头不在安全视口内，按最小位移滚动：
   ```
   X < S + TIMELINE_SEEK_MARGIN_PX：S' = max(0, X - TIMELINE_SEEK_MARGIN_PX)
   X > S + W - TIMELINE_SEEK_MARGIN_PX：S' = min(X - W + TIMELINE_SEEK_MARGIN_PX, maxS)
   否则：不写
   ```
   受边界钳制时贴边；安全带内不滚动。`maxS` 见 10.12.7.2。
2. 标尺/播放头拖动过程中不因指针位置变化滚动视口（保持 `clientX - rect.left` 映射，避免与滚动互相反馈）；指针会话 ref 必须在第一次 seek 之前设置，拖动中的 seek 一律不 reveal；pointerup 先清除会话 ref，再对最终播放头执行一次确保可见。用户显式 seek 先按 10.20.1 暂停，再按暂停态执行一次确保可见并解除跟随挂起；引擎内部 seek 不改变播放状态，也不解除挂起。
3. 该规则只改 `scrollLeft`，不改变 10.9.4（暂停态）/10.13（播放态）的帧就绪门控、seeking 单飞、seek 目标值或预览绘制，不进入撤销历史。用户手动滚走后不持续拉回；只有下一次 seek 或播放跟随才再次确保可见。

##### 10.12.9 与既有规则的关系、状态归属与无障碍

1. 10.11.3.6 的拖动/裁剪自动滚动（24px 边缘、每帧最多 12px、滚动补偿并入 `deltaPixels`）不变；本节只规定指针会话期间跟随不写 `scrollLeft`。10.11.4.4 的「编辑操作前后播放头不变、提交后不自动恢复播放」不变；跟随只改滚动，从不改播放头。10.6.5 的布局不变量按 10.12.7.7 补充。10.8.1.2 的「不调整标尺刻度规则」不变，其「不新增缩放滑杆」已由 10.12.3 取代；4–20 px/s 下标尺按既有 ≥60px 规则自动选档（如 8.16→10 秒、5.2→15 秒、15→5 秒），不新增刻度规则。
2. 视野状态只存在于本次编辑器挂载：`pxPerSecond`（含适配低于 20 的值）由 `TimelineEditor` 持有；`scrollLeft` 是 DOM 属性，由 `TimelineTracks` 通过唯一 `setLaneScrollLeft` helper 写入，`laneWidth`、expected-scroll token、跟随挂起标志与指针会话 ref 由 `TimelineTracks` 以 ref/CSS 变量持有。不写入节点、`draft`、撤销历史、剪贴板、保存载荷、`beforeunload`、localStorage/sessionStorage 或 `canvas-document-store`；关闭/重开恢复 24 px/s、`scrollLeft = 0`、跟随启用。10.8.1.4 与 10.8.8.1 按此引用同步。
3. 无障碍：缩放滑杆使用 shadcn `Slider`，以 `role="slider"` 和可访问名称 `timeline.tracks.zoom` 表达 0–100 对数刻度，键盘方向键/Home/End 由 Radix 原生处理；放大/缩小与适配按钮沿用 10.8.3.2 的 Tooltip 与 `aria-label`，禁用原因使用 `timeline.tracks.zoomInLimit`、`timeline.tracks.zoomOutLimit`、`timeline.tracks.fitEmpty`，中英同步。`px/s` 读数使用文本；跟随不改变键盘焦点、不拦截滚轮/滚动条/键盘滚动；手动滚动导致挂起时不出现不可恢复的控件状态。
4. 4–20 px/s 的适配全景只用于总览：片段、播放头与裁剪把手仍按现有命中/渲染规则显示，不自动放大、不隐藏或禁用编辑控件、不改变编辑语义；精细裁剪/移动需用户手动放大。8px 吸附在 8.16 px/s 下约 0.98 秒、在 5.2 px/s 下约 1.54 秒，属于概览的已知代价，不另加缩放相关吸附特例。
5. 不新增依赖、路由、服务端字段或数据库迁移；不改 `model.ts`、`operations.ts`、`draft.ts`、`preview/`、`export/`、保存、剪贴板与台账。

##### 10.12.10 边界

1. 空时间线（D=0）：默认 24 px/s、适配禁用并给原因；手动缩放仍可用；有效跨度等于泳道可视跨度（W≈1493 时约 61.2 秒），标尺、内容层、播放头跟随与 seek 覆盖整个可视泳道；不设固定最小秒数，也不把 0 时长按任意正值适配。
2. 极短合成（D>0 且小于泳道可视跨度）：适配按实际 D 计算，无最小跨度；1 秒合成在 W=1493/960/2496 均被 200 上限钳制；8 秒合成在 W=1493/960 为 183.625/117 px/s、W=2496 为 200 px/s；适配后有效跨度 = max(D, 泳道可视跨度)，片段区只占可视时间的一部分，其右侧为可寻址时间，不是留白或死区（10.12.4.3）。
3. 180 秒：W=960/1493/1936/2496 下适配为 5.2/8.16/10.62/13.73 px/s，内容完整可见且右端留白 24px（D≥10 且未被 4/200 钳制时）；W < 744 时 4 px/s 下限无法容纳 180 秒，允许横向滚动，属于低于 1024 宽度支持的边界，不再降低下限。
4. 纵向滚动条：手动高度且轨道超出时会出现纵向滚动条，`W` 以 `scrollRef.clientWidth` 实测值为准；不得用窗口宽或标尺宽代替。
5. 导出：导出开始即暂停播放并停止跟随；缩放/适配不改变导出计划与结果；导出中不得因视野写入改变播放头或帧门控。
6. 页面可见性/后台标签页：rAF 暂停属于环境行为；恢复可见后跟随以当帧播放头重新判定，不补写历史滚动。
7. 窗口/面板尺寸变化：不自动适配、不改变 `pxPerSecond`、不主动重置 `scrollLeft`；`W` 由 ResizeObserver 更新，播放中跟随下一帧按新 `W` 判定；暂停态不滚动。

##### 10.12.11 验收标准（接第 45 条）

46. 默认与打开：打开编辑器时时间轴为 24 px/s、`scrollLeft = 0`，空/8/60/长项目均为同一默认比例且无自动适配；1557 窗口（W≈1493）下有效跨度约 61.2 秒、标尺到 60 秒，60 秒合成完整可见，8 秒合成片段区宽 192px、其右侧到泳道末端仍可寻址，内容层/标尺内层宽度等于 W（= 2 × gutter + 有效跨度 × 24）；关闭重开恢复 24 px/s 与起点；出现缩放滑杆与左右放大/缩小按钮、无滚轮缩放或隐藏的自动适配。
47. 手动缩放与适配：工具栏缩放区为缩小按钮—滑杆—放大按钮—适配按钮；默认 24 对应滑杆值约 8，滑杆 value=0/100 提交 20/200 px/s、value=8 提交 24 px/s、value=17 提交约 30 px/s；按钮每次点击落到下一个读数不同的有效档位（跳过映射到同一 px/s 的相邻档位）并在端点禁用，滑杆方向键同口径；拖动/键盘每次有效档位变化实时写一次 `pxPerSecond` 并捕获一次锚点，不等松手；适配产生的低于 20 px/s 时滑杆显示左端、下一次手动提交直接进入手动范围（例如适配 8.16 后首次提交到 20 px/s，下一次有效档位到 21 px/s），空时间线适配禁用并给出原因；20 秒在 W=1493 适配为 73.45 px/s；180 秒在 W=960/1493/1936/2496 适配为 5.2/8.16/10.62/13.73 px/s；8 秒在 W=1493/960 适配为 183.625/117 px/s，W=2496 为 200 px/s；1 秒在 W=1493/960/2496 适配均为 200 px/s；适配按实际 D 计算、无最小跨度；适配后 `scrollLeft = 0`、时间 0 在左 gutter 内缘；未被 4/200 钳制时合成终点距视口右缘 12px（左右合计 24px 适配留白）；被 200 钳制的短合成右侧到泳道末端仍按有效跨度可寻址；片段增删/裁剪、播放、面板/窗口变化不自动适配。
48. 内容宽度与命中：标尺内层与轨道内容层宽度都等于 `2 × TIMELINE_GUTTER_PX + 有效跨度 × pxPerSecond`；有效跨度包含泳道可视跨度，空/短内容时该宽度等于 `clientWidth`，长合成适配时 `contentWidth >= clientWidth`、内容不被裁进容器外；扣除 gutter 后的可视区都是可寻址时间，gutter 内的点击按现有规则钳制到 `[0, 有效跨度]`，不存在跨度终点之后的不可寻址空白；横向滚动条消失时 `auto` 高度按实测滚动条高度重算（`manual` 高度不变）且不出现横向溢出。
49. 锚点与暂停定位：暂停态下播放头可见时手动放大/缩小后其屏幕位置不变（±1px，受 0/maxScroll 钳制时除外）；播放头不可见时视口中心对应时间不变；适配固定回到时间 0；暂停态 Home/End、←/→、未选中可视片段或选中音频片段时的 Shift+←/→、标尺点击与播放头拖动松手后播放头位于左右各 24px 的安全带内（受边界时贴边）；选中可视片段时 Shift+←/→ 按 10.11.4.2 换位，不触发 seek/reveal；标尺拖动过程中不产生滚动反馈；确保可见只改 `scrollLeft`，不改变 seek 目标与 10.9.4（暂停态）/10.13（播放态）帧门控。播放中锚点保持后，下一帧跟随可能按 10.12.7 翻页，属预期行为。
50. 播放跟随与会话隔离：播放头越过右缘 24px 后翻一页并回到左缘 24px，安全带内不滚动；暂停、自然结束（未挂起时露出末尾）、导出、关闭后停止；用户滚轮/触控板/滚动条/键盘滚动后跟随挂起且不暂停播放、不改变播放头，下一次播放或显式 seek 后恢复，适配在本轮播放下保持挂起、手动缩放不解除挂起；程序化 scrollLeft 写入与内容宽度钳制不得误挂起；换位/裁剪/标尺拖动期间不写 `scrollLeft`、10.11.3.6 自动滚动为唯一写入方，简单点击在 pointerup 后恢复跟随；资产栏/检查器/高度/窗口变化不停止播放、不改变播放头，跟随下一帧按新视口宽判定；跟随不逐帧写 React 状态、不写 localStorage/sessionStorage/`canvas-document-store`，节点 `data`、撤销栈、剪贴板与保存载荷不变；10.8.1.2、10.10.1.2、10.11.3.6、10.11.4.4 不回归；缩放滑杆与适配按钮在明暗主题、1557×745 与 1024×768 下无横向溢出。
51. 可寻址 seek 不回弹（10.12.1.5）：空时间线（D=0）与短内容（D>0 且小于泳道可视跨度）下，点击或拖动标尺到内容末端之后，播放头保持指针位置、时间标签与预览请求同源，拖动过程中与松手后都不回弹到 0 或内容末端；拖动期间内容之外的预览按空图层清黑；播放仍止于文档合成时长，空内容时播放保持不可启动；文档替换按既有数据钳制处理，不因本次修复改变。

##### 10.12.12 技术影响与测试组织

1. 改动文件：`editor/geometry.ts`（移除固定最小跨度常量、`timelineSpanSeconds` 只返回文档派生终点、新增 `timelineVisibleSpanSeconds(laneWidth, pxPerSecond)`、适配去掉 10 秒下限、内容宽度、缩放步进、锚点与跟随/定位纯函数）、`editor/TimelineEditor.tsx`（默认值、seek 上界改用 `TimelineTracks` 回报的可寻址跨度 ref、`onZoomChange` 去二次钳制、layout 阶段刷新 `pxPerSecondRef`/播放头、播放 rAF 接入跟随、seek/播放开始/自然结束接入视口命令）、`editor/TimelineTracks.tsx`（有效跨度纳入泳道可视跨度并通过 `onSeekableSpanChange` 回报、标尺/指针换算/跟随/适配按有效跨度与内容时长、lane 宽度 ref/CSS 变量、内容宽度、统一 `setLaneScrollLeft` 与 expected token、适配/缩放锚点、跟随/定位命令、指针会话同步 ref、标尺同步、缩放滑杆与放大/缩小/适配按钮、wheel/滚动条提前挂起）、`editor/timeline-window.ts`（跨度不再按 10 秒兜底）、`playback-engine/playback-engine.ts`（UI 驱动 seek/scrub 只做有限数与 ≥0 清洗，不再按文档时长二次钳制；播放时钟与文档替换的数据钳制不变）、`web/src/lib/i18n/zh-CN.json` 与 `en-US.json`（新增 `timeline.tracks.zoom`）。不新增依赖，不改 `model.ts`、`operations.ts`、`draft.ts`、`preview/`、`export/`、保存、剪贴板与台账。
2. 纯函数测试：`timelineSpanSeconds` 空文档为 0；`timelineVisibleSpanSeconds` 在 W=0、W≤2×gutter、正常宽度与非法输入下的结果；适配（0/1/8/20/60/180 秒 × W=960/1493/1936/2496，4/200 钳制，W=0 no-op，8 秒 W=1493 为 183.625）；对数滑杆双向映射（0/8/17/100、20/24/30/200、适配 8.16 显示左端与四舍五入边界）、按钮有效档位步进（跳过同值档位、端点钳制）、缩放锚点（播放头可见/中心/0 与 maxScroll 钳制）、跟随页跳与 maxS 钳制、暂停定位 24px 安全带；标尺 tick 不越过有效跨度。
3. 组件测试：默认常量、适配空时间线禁用、空数据 + 泳道宽 744 时有效跨度 30 秒/内容宽 744/标尺到 30 秒/标尺 18 秒处 seek 不被 10 秒钳制/`onSeekableSpanChange` 回报 30、对数滑杆实时提交与低于 20 的适配显示、按钮有效档位步进与端点禁用、`contentWidth` 与标尺/内容同宽、适配 `scrollLeft = 0`、缩放锚点在 layout 阶段写入、follow 仅在越界写一次、用户滚动/程序化钳制/指针会话的挂起与恢复、自然结束的挂起快照与残留跟随帧不写入、程序化写入后标尺立即同步。媒体引擎回归（`playback-engine.test.ts`）：空文档（duration 0）与短内容（duration 10）下 `seek`/`beginScrub`/`updateScrub`/`endScrub` 越过文档时长时 `sink.setPlayhead` 保持目标值，不写回 0 或内容末端；播放时钟与文档替换的数据钳制行为不变。默认 24 在 geometry 常量测试 + 浏览器走查覆盖；不把默认行为归到只接收 `pxPerSecond` prop 的 `TimelineTracks` 组件测试。
4. 真实浏览器走查：1557×745 与 1024×768、8/20/60/180 秒合成、播放跟随、手动滚动挂起、播放中缩放/适配、拖动/裁剪自动滚动不干涉、纵向滚动条存在/消失、`auto`/`manual` 高度、明暗主题与无横向溢出；使用带 `--disable-backgrounding-occluded-windows --disable-renderer-backgrounding --disable-background-timer-throttling` 的可见 Chrome，避免 rAF 挂起误判。性能：窗口拖拽期间不发生逐像素 React 重渲染；播放跟随不产生 >50ms 长任务（记录 PerformanceObserver）。

##### 10.12.13 已确认决策（2026-11-17）

1. 默认缩放：固定 24 px/s，打开时不自动适配（用户选择）。8 秒项目首开片段区 192px 的稀疏观感被接受；短项目需要填充时由用户点击适配；自动适配会让每次打开的比例随合成时长变化，未采用。
2. 适配下限：手动保持 20–200 px/s，适配独立放宽到 4–200 px/s（用户选择）；4–20 只能由适配进入。
3. 播放跟随：播放中 24px 页式跟随 + 暂停/seek 24px 确保可见（用户选择）；居中跟随与「仅 seek 可见」未采用。
4. 锚点与恢复：手动缩放锚定可见播放头，否则视口中心；适配固定回到时间 0；用户滚动/适配后挂起跟随，下一次播放或显式 seek 恢复，不自动回拉（用户选择）；无可见的挂起提示，属于已接受的交互取舍。
5. 内容宽度与滚动条：`contentWidth = max(W, 2 × TIMELINE_GUTTER_PX + 内容跨度 × px)`，内容跨度为文档终点与拖动候选终点；泳道可视跨度在有效跨度内负责补足到 W。横向滚动条消失时只在 `auto` 高度模式按实测重算，不固定预留高度。短项目适配后片段右侧是有效跨度内的可寻址时间，不是留白（10.12.4.3）。
6. 即梦参考：21.4 px/s、约 2536px 轨道视口、14–180 滑杆只作设计参考，其跟随/锚点行为未验证；本项目的 20–200 对数滑杆按 10.12.3 执行，不作为即梦行为验收。

#### 10.13 播放态绘制帧门控（2026-11-17，已确认）

> 2026-11-17 用户反馈播放中点击播放头/标尺时预览闪黑，并选择「根因修复」：播放态与暂停态共用「目标视觉层就绪后再绘制」的绘制不变量，不为单一路径增加局部特判。本节只改 `preview/engine.ts` 的播放绘制调度与对应测试，不改变时间线文档、seek 目标、播放时钟、音频图、导出、保存、历史与视图状态；10.9.4 的暂停态门控继续有效，10.9.4.2 是可绘制判定的单一权威。状态「已确认」；实现与自动化检查完成后回写「当前状态」，用户验收与 commit/push 仍须单独确认。

##### 10.13.1 绘制不变量

1. 播放循环在每次调用 `drawAtTime` 前必须确认当前时刻所有有视觉片段的轨道都能提供可绘制帧；未就绪时保留画布上一帧，不得先 `clearRect`/填黑。适用于播放中内部重定位（5.6 漂移修正、自然切点/新槽加载、图片解码、标签页恢复与 `setData` 导致的活动层变化）；用户显式定位先按 10.20.1 暂停，走 10.9.4 的暂停态门控。
2. 可绘制判定引用 10.9.4.2（10.9.4「暂停态 seek 帧门控与合并」的就绪判定），本节不重复其正文。播放态不追加 `|currentTime - 目标源时间| <= 1/fps` 的一帧容差，该收敛由 5.6 漂移检查负责；暂停态继续按 10.9.4.2 保留容差。
3. 当前时刻没有视觉片段（空档、纯音频、合成末尾）时，可绘制判定为真，照常绘制黑底；黑帧是内容，不是未就绪。
4. 自然切点/缓冲时保留上一帧而不是先黑一下；5.3 的「预算不足时放弃预取，接受切点短暂加载空档」仍成立，空档在画面上表现为停留上一帧，音频继续按主时钟推进，不改变元素预算与预取策略。
5. 该门控只作用于预览绘制；不改变播放时钟、当前时间、seek 目标、音频定位、播放头 UI、导出计划或任何数据写入。构造时首帧与自然结束的末尾绘制不属于「保留上一帧」场景，维持现有黑底行为。

##### 10.13.2 测试与验收

1. 引擎测试：播放中 seek 后、目标帧 `seeked` 前不得调用 `clearRect`/`drawImage`；`seeked` 后按目标时刻绘制。媒体替身必须模拟 Chrome 在 `currentTime` 赋值后同步降低 `readyState` 的行为，`seeked` 后恢复；现有暂停态门控、单飞定位、预取与失败分类测试全部保持通过。
2. 回归：空档/纯音频仍绘制黑底；失败视觉层不阻塞其余层；暂停态 seek 仍等待目标帧；自然切点与缓冲使用同一判定；不得引入逐帧 React 写入或新的定时器。
3. 真实浏览器：播放中点击播放头/标尺、拖动播放头与键盘定位先暂停且不出现整幅黑帧；跨片段内部重定位、切点与缓冲不先清黑；内部重定位不打断音频与播放头；明暗主题与 10.9.4/10.12 走查项不回归。

#### 10.14 播放态重定位单飞与画布尺寸保持（2026-11-17，已确认）

> 2026-11-17 用户回复「修残留」，确认修复 10.13 复验与独立审查中发现的两项同路径残留：① 播放态漂移重定位存在绕过 `seekSlot` 的重复写入；② 合成预设切换重建画布缓冲时丢失上一帧。本节只改 `preview/engine.ts` 与对应测试，不改变时间线数据、界面、导出、音频或 10.13 的绘制不变量；状态「已确认」，实现与验收记录见「当前状态」。

##### 10.14.1 重定位单飞

1. 播放态漂移校正只保留一个写入路径：播放循环每帧的槽位同步经 `seekSlot` 检查并写入 `currentTime`；删除独立的 100ms `checkDrift` 直接写入路径。5.6 的检查口径相应更新为每帧检查；阈值、速率伺服、延迟补偿与冷却按 10.20.2。
2. 播放态重定位遵守 10.9.4.3 的 seek 单飞约定；播放时钟前进造成的目标变化不得在同一在途 seek 上逐帧重写，`seeked` 后按 10.20.2 的延迟补偿与冷却重新评估，先呈现可绘制帧，不得在同一帧再次发起 seek。
3. 暂停态在途 seek 期间收到的新播放头位置同样不重写（10.9.4.3）；`seeked` 后必须先按最新 `pausedTime` 重新应用一次槽位定位，再交给暂停态绘制调度等待目标帧，避免最新目标丢失。
4. 预取槽的定位与预取标记沿用 10.9.4.3（含因在途 seek 跳过时不记 `in`），不因播放写入路径合并而改变。
5. 该规则只改定位调度；不改变主时钟、锚点、显式 seek 目标、音频图、播放头 UI、导出或数据写入。

##### 10.14.2 画布尺寸变化保留上一帧

1. 合成尺寸变化（预设切换等 `setData`）重建预览画布 backing store 前，必须保留当前画布内容；赋值 `width/height` 会清空画布，不得让容器黑底直接透出。
2. 保留帧按新画布尺寸 `contain` 绘制在黑底上；新尺寸下所有活动视觉层可绘制后由正常绘制替换。构造首帧没有上一帧，不执行保留。
3. 该保留只作用于预览画布；不改变 10.13 的绘制不变量、媒体定位、数据或导出。

##### 10.14.3 测试与验收

1. 引擎测试：播放中 seek 在途时推进时钟并连续 flush，`currentTime` 只写一次；`seeked` 后按最新时间校正。暂停态在途 seek 期间的新目标在 `seeked` 后应用并绘制；预取槽不因跳过而丢失 `in` 定位。
2. 尺寸变化：`setData` 改变合成宽高后，画布尺寸更新且立即以旧画布内容 `contain` 重绘；构造时没有上一帧，不绘制快照。
3. 既有 10.13/10.9.4 测试全部通过；真实浏览器走查播放中 seek 与预设切换无黑帧（可见页面）。

#### 10.15 轨道胶片缩略图与预览画幅自适应（2026-11-18，已确认）

> 2026-11-18 用户对照即梦时间线截图提出两项对齐：① 视频片段块显示按源时间采样的多块胶片缩略图（即梦是逐块解码的帧条，不是雪碧图）；② 预览画框按可用预览区自适应，并能按首个视觉片段的画幅显示（如 9:16）。2026-11-19 用户确认同属 ① 的图片片段缩略图条：图片片段块按同一块几何重复平铺既有海报缩略图（即梦图片块的 `fallback` 同构，不按源时间采样，见 10.15.3.5）。本节只定义这些能力及其对既有条款的取代，不改轨道/片段编辑语义、预览主时钟、媒体元素预算、导出流程与编码实现（仅随预设集合扩展输出尺寸与码率档位）、保存、撤销、台账与剪贴板。状态「已确认」（2026-11-18 用户确认：胶片采用客户端逐块解码、无服务端代理/雪碧图，其余按推荐值；2026-11-19 用户确认图片片段缩略图条；2026-12-12 用户确认方向改为「代理就绪时用 `proxy.scrub`、未就绪/失败回退原源、不使用雪碧图」，新增 10.15.3.6，修订稿已确认；2026-12-13 单一代理编辑源确认后取消自动回退，同日统一雪碧图方案确认后胶片条改为「统一雪碧图为基线、代理解码为可见窗口回退」（`timeline-sprite-filmstrip.md`），见文首注与 10.15.3.6）；实现前现有 2.7 的四预设、5.8/10.8.4.5 的「不做多格胶片条」与预览 960 长边口径继续有效。10.15 已实现（已随 04854473 提交并推送；10.15.12/10.15.13 于 2026-12-05 用户验收后标为「已实现」，见「当前状态」），并遵循 AGENTS.md 第十二章。

##### 10.15.1 目标与范围

1. 视频片段块新增客户端胶片缩略图：按源时间栅格采样、片段 `in/out` 决定可见范围、按可视区懒加载、可取消、带会话级缓存；视频片段缺块时按 10.15.12 在缺失槽位逐块回退（优先复用最近已解码块，其次片段海报），不是单张海报拉伸。图片片段块新增缩略图条：按同一块几何重复平铺既有海报缩略图，不采样、不解码（10.15.3.5）。视频胶片条按 10.15.3.6 以既有 `POST /api/files/video-previews` 同一 Bundle 的 `sprite` 件（统一 `sprite.storyboard`，代理派生）为缩略图基线；雪碧图未就绪、读取失败或采样密度不足时，只对相交片段可见窗口回退到同一 `proxy.scrub` 代理解码（未就绪/失败显示占位，不回退原源；`timeline-sprite-filmstrip.md` 规则 3）。预览、播放、音频与波形按 `timeline-proxy-only-editing.md` 共享同一编辑源与产物。胶片条不新增服务端路由、队列、ffmpeg 任务或新的 `?w=` 请求路径；`proxy.scrub` 按 `media-rendition-pipeline.md` 规则 1 使用编辑档、雪碧图使用同一配方表，不新增第二套视频代理或雪碧图配方。图片条不使用代理/雪碧图。两者都不改变 5.3 的媒体元素预算（胶片不使用 `<video>` 元素）。
2. 预览画框改为按预览区实际内容盒 `contain`：一条边贴满可用区域，另一条按合成比例；canvas backing 与 CSS 尺寸分离，按 DPR 与像素预算取分辨率；预览画布不再固定 960 长边。
3. 画幅预设增加常用比例，并在首个视觉片段加入空时间线时按源画幅匹配一次（10.15.10 已确认）；不引入持久化的「自动画幅」模式。
4. 不改变：图片片段海报的既有 `?w=` 档位与请求方式（缩略图条复用同一 URL，不按块宽另取档位）；音频保持轻量 peaks；卡片/Explorer/素材箱保持海报；画中画、独立预览窗口仍不在本轮范围；预览缩放/平移/全屏已由 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §7 纳入。
5. 胶片缩略图、图片缩略图条与预览 backing 分辨率均为渲染期派生：不写入时间线文档、`draft`、历史、剪贴板、保存载荷、`beforeunload` 或浏览器存储；除 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §1.7 规定的视频源显示宽高外，不新增 schema 字段、数据库表或迁移（画幅 `width/height` 本身仍按既有文档字段持久化）。导出期间的胶片冻结同样只存在于编辑器挂载会话，不写文档或存储。

##### 10.15.2 术语与常量

1. **胶片缩略图（filmstrip）**：视频片段块内按源时间采样的 N 张静态缩略图横向平铺；内容基线来自代理派生的统一雪碧图（按采样时间取最近格），不是把单张海报拉伸铺满片段；同一源的所有片段与画布截取/帧条面板共享同一 `sprite.storyboard` 产物（`timeline-sprite-filmstrip.md` 规则 1、3）。每张缩略图称为一个**采样块（tile）**。
2. **采样块几何**：采样块高度取片段**实际内容盒**高度（`TIMELINE_TRACK_HEIGHT` 64px − 片段根节点上下各 1px 边框（border-box），当前 **62px**；10.24.6 改为单节点后片段视觉内容不再有 4px 内缩与轨道行边框，2026-12-05 按 DOM 盒模型复核修正，原 53px 作废）；采样块宽度 = 高度 × 源显示宽高比；**显示块宽** = `max(采样块宽, 片段宽 / 63)`；块数 = `ceil(片段宽 / 显示块宽)`，上限 63；每块保持显示块宽，片段右端由容器裁剪（末块不缩窄）；块 0 的左边缘即片段起点。显示块宽大于采样块宽时按 `cover` 居中裁切，不横向拉伸。
3. **预览画框**：预览区内容盒内按合成宽高比 `contain` 得到的最大矩形；CSS 尺寸即画框尺寸，backing 尺寸 = 画框 CSS 尺寸 × 有效缩放。
4. 常量（10.15.10 已确认）：胶片 `MAX_TILES=63`、逻辑解码高度 `64px`（实际解码高度 = `max(1, round(64 × DPR))`）、DPR 上限 `2`、JPEG 质量 `0.72`、缓存 `64 MiB`、可视区外扩 `256px`、解码并发 `1`、缩放重排防抖 `150ms`；预览 `MAX_DPR=2`、长边上限 `2560px`、总像素上限 `4,000,000`、面板尺寸变化的 backing 防抖 `120ms`。`MAX_TILES=63` 与块几何同时约束图片缩略图条；逻辑解码高、JPEG 质量、缓存、可视区外扩与解码并发只属于视频胶片（图片条无解码、无观察器）。
5. 所有采样时间由片段时间轴给出：第 `i` 块左边缘对应片段内时间线偏移 `i × displayTileWidth / pixelsPerSecond`，采样取该块**中心** `(i + 0.5) × displayTileWidth / pixelsPerSecond`；`pixelsPerSecond` 按派生时间线时长计算，源内采样时间 = `clip.in + 时间线偏移 × rate`（`specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 2.4、5.4）。取源内采样时刻所在帧（向下取整），钳制到 `[首个可解码帧, clip.out − 1 帧]`；片段只有 1 帧时直接取该帧（`clip.inTick` 与首个可解码帧取大）。块 0 从 `clip.in` 起排，不采样 `clip.in` 之前的源帧；任意可见块显示的帧与预览在同一位置的偏差不超过该块时间跨度的一半（另加 1 帧向下取整）。采样 tick 去重（相同 tick 的多个块复用同一结果）；分块与画框尺寸由纯函数计算并单测，不在 JSX 内散落几何。
6. **图片缩略图条（poster strip）**：图片片段块内把同一张既有海报缩略图按 10.15.2.2 的块几何重复平铺成的横向条；每块内容相同，不是源时间采样，也不是把单张海报拉伸铺满片段（10.15.3.5）。「块（tile）」在两种缩略条中几何含义相同。
7. **逐块封面回退（video poster fallback）**：视频片段块内与胶片 tile 同栅格的逐块装饰槽位；某个槽位没有可用解码 URL 时按 10.15.12.2 选择回退来源（优先复用最近已解码块，其次既有海报缩略图，二者都不可用时不渲染），有 URL 时由真实 tile 原位替换，不是把单张海报拉伸铺满片段，也不是单层背景（10.15.12）。

##### 10.15.3 片段缩略条（视频胶片与图片条）

###### 10.15.3.1 数据与适用范围

1. 视频片段生成按源时间采样的胶片（10.15.3.2–10.15.3.4）；图片片段生成重复海报条（10.15.3.5）；音频片段保持波形；素材箱/卡片/Explorer 不生成缩略条。图片条不读取视频显示尺寸，不适用本条 2–3 的探测与打开源流程。
2. 视频显示宽高由 `InputVideoTrack.getDisplayWidth()/getDisplayHeight()` 读取（已按旋转与像素宽高比归一，与视频元素显示尺寸一致），加入时间线时必须写入 `TimelineVideoSource.width/height`（v5 必需字段，见 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §1.7/§10）；当前页面会话的探测缓存可保留为胶片等非权威优化（可跨编辑器挂载复用），但不得作为预览几何、命中测试或导出的尺寸来源，也不得替代持久化字段。
3. v5 视频源始终有持久化显示宽高，胶片直接使用该字段排块；会话缓存仅作非权威优化。加入时间线时探测无法取得有效显示尺寸的，按源不可用拒绝加入并给出可本地化错误（`video-size`，见 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §10.2），不得以会话缓存或解码帧尺寸兜底写入文档。已保存的 v4 及更早文档按 v5 规则整包拒绝，不进入胶片路径。
4. 片段块高度（64px）、片段最小宽度、时长角标、裁剪把手、选择/拖动命中、`aria-label` 与 DOM 命中结构保持不变；轨道行盒按 10.8.4.2 为 70px、片段在行内上下居中；胶片是装饰层，不新增可聚焦元素与可交互子元素。

###### 10.15.3.2 分块与采样

1. `tileHeight = 片段内容高度`（当前 62px）；`tileWidth = tileHeight × displayWidth / displayHeight`；`displayTileWidth = max(tileWidth, clipWidth / 63)`；`pixelsPerSecond = clipWidth / clipDurationSeconds`（派生时间线时长，`specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 2.2；rate 1 时等于 `clip.out - clip.in`）；`tileCount = min(63, clip.outTick - clip.inTick, ceil(clipWidth / displayTileWidth - 1e-9))`；第 `i` 块左边 = `i × displayTileWidth`（片段起点锚定）；每块宽度恒为 `displayTileWidth`。
2. 第 `i` 块（`i` 从 0 起）的左边为 `i × displayTileWidth`；采样块中心的时间线偏移 `(i + 0.5) × displayTileWidth / pixelsPerSecond`，换算到源时间为 `clip.in + 该偏移 × rate`（`specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 2.4、5.4），按源时间采样并钳制到 `[首个可解码帧, clip.outTick − 1]`；块宽恒为 `displayTileWidth`，右端超出片段的部分由容器裁剪。传给 `CanvasSink.canvasesAtTimestamps` 前统一换算为秒（`tick / TIMELINE_TICKS_PER_SECOND`），项目帧率不参与源帧采样（`specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 5.6）；不采样到 `clip.out` 之外，也不采样 `clip.in` 之前的源帧。
3. 片段裁剪提交、分割、左右切、添加/删除片段后按新 `in/out/宽度` 重排。块栅格以片段起点为锚：左侧裁剪改变 `clip.in` 后整条胶片按新起点重排并重新采样，不得沿用旧栅格的采样时间；右侧裁剪不改变 `clip.in`，在 `displayTileWidth` 未触发 63 块密度下限（等于 `tileWidth`）时，完全位于裁剪后范围内的块保留 `tick`、位置与块宽不变；跨越新右端的末块位置与块宽不变，但块中心超出 `clip.out` 时按第 2 条钳制到 `outTick − 1`，其 `tick` 随 `out` 变化（拖动中该槽位按只读缓存显示逐块封面回退）；完全超出右端的尾部块隐藏；触发密度下限的极长片段两侧裁剪都按 10.15.7 重排。`in/out` 变化时立即按新几何排块，缺失槽位显示 10.15.12 的逐块封面回退，重新订阅后从缓存同步取回仍有效的块；容器裁剪保证不显示片段范围外的像素；采样时间不早于 `clip.in`，末块采样不晚于 `clip.out`。纯缩放时显示计划按实时 `clipWidth` 立即重排（10.15.13.1），解码订阅仍按 150ms 防抖后重排并补解；宽度变化但解码尺寸（`displayTileWidth`/`decodeWidth`/`decodeHeight`）不变时不得重挂整层、不得清空已显示 URL 或卸载已有 `<img>`，新增槽位按 10.15.12 回退、解码计划到达后原位替换（10.15.13.3）。密度下限导致解码尺寸变化、有效 DPR 变化（按 10.15.3.3.2 钳制后的 `devicePixelRatio`，立即）或裁剪切点变化时仍按新代次重排：旧代 tile 不跨代复用，缺失槽位逐块回退并解码新块（避免旧代 tile 长期占用缓存引用）；`in/out` 未变且解码尺寸不变时，重排期间已有块保持显示，不得先卸载再回退；原始 `devicePixelRatio` 变化但有效 DPR 不变时不得重排、重挂载或重新订阅。可视轨换位不改变片段宽度与源内时间，不重新采样。
4. 拖拽裁剪的预览阶段不触发采样、不新建解码订阅；提交后才按新 `in/out/宽度` 正式重排（第 3 条）。可视裁剪拖动中的被裁剪片段按当前预览 `in/out` 与片段宽度重算槽位数及每槽 `left/width`，渲染完整预览窗口：命中同一缓存键的块原位显示并保持该键的 `tick` 与块宽，缺失槽位按 10.15.12 显示逐块封面回退；槽位几何不得冻结在起拖基线，也不得保留裁剪前基线订阅或平移整层，左右把手向外延长的新增区域都必须在拖动中显示连续胶片。预览胶片运行时使用只读缓存模式，不打开源、生成新的采样任务、登记/并入解码请求或延长会话生命周期；海报解析 URL 的 `?w=` 档位按当前稳定片段宽确定，不随每个指针像素变化；提交后按最终几何重新订阅并补解，且提交首帧不得丢掉已显示的块或露出旧草稿。换位浮层副本同样只读缓存：按同一缓存键命中已解码块并直接显示，缺失键槽位显示 10.15.12 的逐块封面回退；不得为浮层打开源、生成新的采样任务或登记/并入解码请求；源显示尺寸未知时同样不准备采样，按海报自身宽高比生成临时逐块封面回退（10.15.12 / 10.15.3.3.5）。
5. 极短片段（1 帧）只排 1 块并采样该帧（`clip.inTick` 与首个可解码帧取大），块宽仍为 `displayTileWidth`，不拉伸填满片段；宽度 < 1px 或时长为 0 不排块；片段宽度由现有公式计算，不因胶片改变。
6. **可视窗口规划（2026-12-12，超长片段打开读取收敛）**：相交片段的排块与解码订阅只覆盖与滚动视口相交、外扩 256px（与观察器 `rootMargin` 一致）并按 1024px 网格量化的片段内窗口；缩放宽度换算到防抖后的订阅宽度坐标系。滚动或窗口缩放跨网格时按新窗口重新订阅，窗口外块不排、不解码、不渲染。没有布局尺寸（片段容器宽为 0，未渲染或轨道折叠）时退回整段计划，避免无测量信息时误裁。窗口只限制解码与订阅，不改变块的 `index / left / width / tick` 栅格：任意窗口内的块必须与整段计划的同 index 块完全一致。业务预算见 `specs/canvas/timeline/timeline-range-media-source.md` 规则 2.8。

###### 10.15.3.3 解码、调度与缓存

1. 客户端解码：使用既有 Mediabunny `Input` 打开 10.15.3.6 选定的解码源（代理或原受管源；`resolveMediaUrlWithRetry` + `credentialsForDelivery` + `timelineMediaSourceOf`），取 `getPrimaryVideoTrack()` 并检查 `canRead()`/`canDecode()`，用 `CanvasSink.canvasesAtTimestamps` 按升序时间一次迭代解码；不创建每片段/每块的 `<video>`。代理的读取与回退规则见 10.15.3.6；雪碧图基线命中时不在客户端解码，只有雪碧图未就绪、读取失败或采样密度不足的槽位才走此处代理解码（`timeline-sprite-filmstrip.md` 规则 3.2–3.5）。采样 tick 去重后必须升序，以命中单解码器/GOP 优化路径；不得用未排序时间，相同 tick 只请求一次。
2. 解码尺寸：`decodeHeight = max(1, round(64 × clamp(devicePixelRatio, 1, 2)))`；`decodeWidth = max(1, round(displayTileWidth × (64 / tileHeight) × 同一 DPR))`——宽度按解码高与显示高的比例同步放大，使解码画布宽高比与显示块宽高比只相差 `decodeWidth`/`decodeHeight` 的整数取整误差。有效 DPR 定义为 `clamp(devicePixelRatio, 1, 2)`（非有限值按 1）；排块、组件订阅代次键与缓存键必须统一使用该有效值，不得直接使用原始 `devicePixelRatio` 形成代次键，原始值在钳制范围内变化不构成新代次。`CanvasSink` 同时给出 width/height 时必须显式 `fit: "cover"`（否则构造抛错），非拉伸块在解码与 CSS 两端只允许该取整误差内的裁切、不产生可见裁切，拉伸块只在解码处产生一次有效裁切，CSS `object-cover` 不构成第二次有效裁切。推荐 `poolSize: 0`（每次产出新 canvas）；若使用 `poolSize > 0`，池是长度 `poolSize` 的环形缓冲，一块 canvas 在再产出 `poolSize` 次后被复用，因此禁止在任何 await 期间持有或读取池化 canvas：必须在同一迭代内先同步 `drawImage` 到自有 canvas，再对副本异步编码，且编码完成前不得推进迭代器；`createImageBitmap` 是异步 API，不能用作同步复制。canvas 为 `HTMLCanvasElement` 时用 `toBlob("image/jpeg", 0.72)`，为 `OffscreenCanvas` 时用 `convertToBlob`，再生成 blob URL；同一源、采样时间与解码尺寸只解码一次。
3. 可见性：以时间线可视区（横向泳道或最近滚动容器）为 `IntersectionObserver` root，`rootMargin: 256px`；与可视区相交（含外扩）的片段称为**相交片段**：只有观察器明确给出相交的片段才渲染并引用 tile、入队解码；没有观察器回调时相交状态为 unknown，不采用隐式可见并订阅。片段离开相交范围时卸载 tile `<img>`、释放缓存引用，缺失槽位显示 10.15.12 的逐块封面回退，缓存条目按 LRU 可被驱逐；重新进入时先查缓存，缺失再解码。播放中、页面隐藏时不启动新任务，相交片段的已有块保留；导出期间按 10.15.5.4 由运行时冻结新任务，片段层按 `suspended` 停止观察、复位相交状态并退订，但保留已有 `<img>` 且**保持 tile 可见**，不得用 `invisible` 隐藏胶片层而露出逐块封面回退；运行时同时保留缓存 blob URL、在途任务与会话 `Input`，不清缓存、不 revoke URL；恢复后等观察器给出新的相交回调，重新订阅并显示仍有效的 tile 缓存块，按当前相交范围继续。缩放/DPR 等计划变化按 10.15.13 的代次规则处理：仅 `clipWidth` 变化且解码尺寸不变时保持已有块挂载，新增槽位按 10.15.12 回退，防抖后的解码计划到达后原位替换，不重挂整层；裁剪切点、有效 DPR 或密度下限导致解码尺寸变化时先卸载旧代块、缺失槽位按 10.15.12 回退，再按新几何解码，不保留跨代引用。不得让全部已挂载片段长期持有 tile 引用，否则缓存会被不相交片段钉死。
4. 并发与取消：全局同时只运行 1 个解码任务；每个源在本次编辑器挂载内对应一个解码会话（`SourceSession`），会话持有该源的 `Input`、视频轨、显示尺寸/首帧元数据与单源累计预算。订阅只向会话登记缓存键需求，不独占解码任务或 `Input`。片段离开相交范围时释放该片段对各缓存键的等待引用：未开始的键立即退出计划；正在解码的键若仍有其他等待者，允许当前块完成、写入缓存并只通知仍等待的订阅者；若等待者已归零，当前块可完成但结果丢弃、不写入缓存、不通知；会话内没有任何带等待者的键且没有待打开/待计划的订阅时才调用 `Input.dispose()` 中止在途读取/解码并释放并发槽（Mediabunny 没有公开的 sink dispose 或调用方 AbortSignal；`dispose()` 是唯一取消原语）。等待者归零的结算延后一个微任务，以吸收 StrictMode/同一提交内的退订重订；运行中但等待者归零的请求在结算前保持为规范在途项，新订阅必须加入同一请求，不得按同一缓存键另起解码。片段计划变化、编辑器关闭或引擎卸载时同样先释放该片段的引用；编辑器关闭、源超时或不可恢复失败按会话级 `Input.dispose()`，先 dispose 再非阻塞结束迭代器。导出冻结不属于取消：不 dispose `Input`、不清请求或等待者、不 revoke URL，解冻后由同一会话继续。故意取消导致的 `InputDisposedError` 只在取消路径吞掉，晚到结果按请求身份与会话 epoch 复核后丢弃并 `revokeObjectURL`，临时位图/迭代器显式释放；主动取消不写负缓存、不标记源不可用。
5. 缓存：编辑器挂载级共享，键为 `source.src | frameTick | decodeWidth | decodeHeight`（`decodeWidth`/`decodeHeight` 为 10.15.3.3.2 取整后的整数，避免浮点抖动键）；只存 blob URL 与字节数，不存 canvas/VideoFrame。同一缓存键的在途任务必须单飞：每个键对应唯一的 `TileRequest`（等待者集合），由源会话批次执行并按键把结果广播给全部等待者；不得并行开两个解码器，也不得因等待者变化按同一键另起请求。缓存引用只统计已交付并绑定到 `<img>` 的条目，在途等待者单独计数；`insert` 必须返回该键的规范 URL：命中已有条目时 revoke 新 URL 并返回旧 URL，调用方不得使用已 revoke 的 URL。字节预算 64 MiB，LRU 驱逐；被任一相交片段引用的条目不得驱逐，离开相交范围的片段不持有引用；引用在 tile 绑定到 `<img>` 时获取、在计划替换或卸载时释放，卸载顺序是先移除/替换 `<img>` 再释放引用并 revoke；订阅的已获取引用按条目身份记录，避免清空缓存后误减同键新条目。只读缓存订阅（换位浮层）只获取已缓存条目的引用：不进入待计划队列、不新建或并入在途请求、不打开源、不延长会话生命周期，也不参与源级失败判定；源元数据未缓存时直接生成 10.15.12 的逐块封面回退。预算已满且全部条目被相交片段引用时停止新解码、请求保持等待且不写负缓存；引用释放或新订阅后重新调度，不得回收正在显示的块；驱逐、卸载与关闭时统一 revoke。
6. 失败与预算：打开轨道后读取 `videoTrack.getFirstTimestamp()`，`firstPlayableTick = ceil(firstTimestamp × fps)`；采样 tick 由片段起点锚定的块中心源时间向下取整，并钳制到 `[firstPlayableTick, clip.outTick − 1]`（缺省 `firstPlayableTick = 0`），片段只有 1 帧时取 `max(clip.inTick, firstPlayableTick)`，并按 tick 去重；`clip.outTick − 1` 上钳制保证末块块中心越过 `out` 时仍取片段内最后一帧。`canvasesAtTimestamps` 在请求时间点没有可用帧（如早于首个可解码帧）时产出 null，解码错误会抛错；null、`toBlob`/`convertToBlob` 返回 null 或抛错均按单块失败处理；单块失败跳过，该槽位显示 10.15.12 的逐块封面回退，不视为整源失败。源缺失、无视频轨、不可解码、CORS/签名失败按 5.10 处理；胶片失败只降级为逐块封面回退，不新增错误横幅、不做自动重试风暴。失败块按缓存键记录负缓存，本次挂载内同键不再重试；打开源/轨道检查失败、签名重试后仍失败或超时记录源级负缓存；重开编辑器清除全部负缓存并可重试。解码任务设置精确预算：打开源与轨道检查 20 秒（从开始打开源计时）、单块解码+JPEG 编码 5 秒、单源总计 300 秒；超时调用 `Input.dispose()`、丢弃在途块、`revokeObjectURL` 晚到 blob、释放并发槽并记录源级负缓存（`toBlob`/`convertToBlob` 不受 dispose 取消，await 返回后先检查任务令牌/abort 再创建 URL）。显示尺寸、首帧元数据、单源累计耗时与负缓存按本次挂载保留；源会话的 `Input` 在无待解码键时可关闭，重开时只重新打开 `Input` 并复用元数据，不重复读取显示尺寸/首帧。迭代器抛错只把当前键记入负缓存，按剩余请求重建迭代器继续，不阻止后续块。「所有块均失败」按该源本次挂载的全部解码尝试判定：仅当该源尚无成功块、已尝试至少一块、且没有其他待解码请求/待计划订阅时标记源不可用；某个片段计划全部失败但其他片段已有成功块时不得标记。单源 300 秒预算在每块结算后终检一次，超时按源失败处理。
7. 导出不读取胶片缓存，继续复用现有导出解码；胶片缓存不得与 `preview/image-cache` 共享预算，避免驱逐播放中的图片帧。

###### 10.15.3.4 渲染与可访问性

1. 胶片容器绝对定位在片段海报之上、时长角标/名称之下；裁剪把手位于片段外侧的选中覆盖层（z-16），胶片容器不得越过片段根节点去遮挡它；不得遮挡换位浮层 `z-20`、播放头 `z-30` 或裁剪预览 `z-15`。
2. 胶片容器 `pointer-events-none`、`aria-hidden="true"`；每块 `<img>` 使用 `alt=""`、`draggable={false}`、`decoding="async"`、内联 `left/width`、`h-full`、`object-cover`；不得停止 `pointerdown`/`click` 传播，不参与命中测试。提升到内容根的常驻片段呈现层使用稳定正 `z-index`（当前为 1），必须高于后绘制的不透明轨道行背景、低于选中把手覆盖层（z-16）与裁剪预览（z-15）；不得依赖 DOM 顺序让轨道行背景盖住缩略图。
3. 视频片段的缺块回退按 10.15.12 使用逐块回退：未就绪、单块失败、离屏、裁剪切点、裁剪预览向外延长、提交后重订/补解、缩放/DPR 换代与超出末块的槽位，都按块几何显示回退块，不是单张海报拉伸；回退来源按 10.15.12.2 优先复用同一条胶片当前解码计划中最近已解码块的 URL，只有没有已解码块时才使用片段海报 URL。缩放补块按 10.15.13：宽度变化期间已有块保持挂载，新增槽位立即以最近块/海报回退，不出现无 tile 的灰带；不做逐块骨架或闪烁。图片片段仍按 10.15.3.5 使用重复海报条。胶片 tile 就绪后原位替换同槽位回退块，不叠加；是否在全部槽位就绪后不再渲染回退块由实现决定，不是硬性要求。拖动预览的海报 URL 档位必须稳定，不随每个指针像素重解析；当前宽度变化只改变槽位几何，通过已有缓存块与逐块回退保持连续画面。回退块、tile `<img>` 及其容器均按原亮度绘制：不得叠加 `opacity-60`、透明度或滤镜，也不得使用模糊滤镜模拟加载；未就绪、单块失败、离屏、裁剪切点与超出末块显示的回退块同样保持原亮度。
4. 片段根节点的可访问名称、选中态、缺失源红点、时长角标阈值保持不变；裁剪把手命中条带宽度为 8px（可见条静止 4px、悬停/裁剪中 6px），位置改由 10.24.6.2.5 规定为片段外侧；胶片不改变 10.8.4.5 的可访问名称与命中结构约束。

###### 10.15.3.5 图片缩略图条

1. 适用范围：图片片段（`source.kind === "image"`）在片段块内平铺同一张海报缩略图。图片片段 `in ≡ 0`、`out` 即时长（10.11.1 的 v5 模型），块从片段左边缘起按 `i = 0, 1, …` 排布，不做源时间映射。即梦图片块同样以同一张 poster 重复平铺（其内部模式为 `fallback`，见 10.15.11）；本方案对齐该呈现，但块宽按源宽高比（第 8 条列出其余差异）。
2. 几何：`tileHeight` 取 10.15.2.2 的片段内容高度（当前 62px）；`tileWidth = tileHeight × source.width / source.height`（图片源持久化权威宽高，无需探测、不打开源）；`displayTileWidth = max(tileWidth, clipWidth / 63)`；第 `i` 块左边 = `i × displayTileWidth`；块数 = `ceil(clipWidth / displayTileWidth)`，由该下限保证 ≤ 63；每块宽恒为 `displayTileWidth`，两端由片段容器裁剪，末块不缩窄；块宽大于片段宽时只显示首块被裁剪的部分。块内容用 `object-cover`：块宽高比等于源宽高比时不裁切；长片段触发密度下限（`displayTileWidth > tileWidth`）时按 `cover` 居中裁切，不横向拉伸。片段宽 < 1px、源宽高非法或片段时长 < 1 帧时不排块，只显示海报。
3. 图源与解码：复用片段块现有海报的 `ResolvedImage` 解析 URL 与其既有 `?w=` 档位（片段宽 `clamp(32, 160, round(clipWidth))`），所有块共享同一 `src`；不按块宽另取档位、不发起新的 sharp/`?w=` 请求、不新增服务端路由/任务/缓存，不使用 Mediabunny、不逐块解码、不生成 blob URL；浏览器对同一 URL 复用同一解码资源。片段宽小于块宽时缩略图由浏览器放大显示，属接受的行为。
4. 状态：图片条无会话状态——没有解码任务、缓存、负缓存、观察器、引用计数或取消逻辑，不写入节点、`draft`、历史、剪贴板、保存载荷或浏览器存储；不参与 5.3 的媒体元素与解码预算。DPR 变化不触发重排（没有按 DPR 解码的产物）。
5. 重排：图片左右裁剪把手都只改 `out`（图片片段的 `in` 恒为 0，见 4.6），分割产生的两侧片段同样 `in = 0`；因此裁剪提交、分割与缩放只按新 `clipWidth` 重排块数与显示块宽，块内容恒为同一海报，不存在重采样、基线订阅或左平移；拖拽裁剪预览阶段即按草稿宽度实时重排，无需提交后补解。浮动副本同样平铺同一 URL（无任务、无新增请求）。
6. 渲染与可访问性：沿用 10.15.3.4 的层级（海报之上、时长角标/名称/把手之下）、`pointer-events-none`、`aria-hidden="true"`、每块 `alt=""`/`draggable={false}`/`decoding="async"`、内联 `left/width`、`h-full`、满亮度；海报底图保留在条下方，图片块无「就绪」等待，条与海报同源同时出现。
7. 失败与动态图：图片源缺失/不可解码时海报按 5.10 显示占位，条与海报同源、不新增错误路径；动态图（GIF/动画 WebP/APNG）的条与海报使用同一资源，浏览器可能让它动画，但时间线播放与导出仍按首帧静态（5.8 既有口径），图片条不承诺按时间线时间采样。
8. 与即梦的刻意差异：即梦图片块使用服务端 360:360 方图海报、`object-contain`、块宽 42px（非方形源在方图内留白）；本方案按源宽高比取块宽、复用既有 `?w=` 缩略图、无服务端裁切或方图请求，不复制其方图与留白（设计决策，见 10.15.10.9）。

###### 10.15.3.6 内容源：统一雪碧图基线与代理解码回退（2026-12-12 初版，2026-12-13 单一代理与统一雪碧图修订，已确认）

1. **源选择**：视频胶片条的解码源按该源的编辑源确定（`timeline-proxy-only-editing.md` 规则 1 / 5.2）：代理已就绪（`proxy.status = "ready"`、元数据合法且当前浏览器可解码）时，以代理的逻辑托管 URL（`proxy.url`，含配方摘要）作为本次订阅的 `src`；代理未就绪（`unknown` / `pending` / `running`）、失败或不可解码时，不建立原源解码订阅，胶片条显示占位（10.15.12 的占位块/片段海报）；用户手动降级后，以片段原受管源作为 `src`。代理形态按 `timeline-proxy-only-editing.md` 规则 7.1：时长 ≤120s 且体积 ≤32MiB 为短代理，从共享代理 Blob 缓存取得 Blob；否则为长代理，用逻辑 URL 读取。共享代理状态与 Blob 缓存由该 Spec 规则 2/7 与 `timeline-preview-proxy.md` 规则 2/3 定义，本条只定义胶片订阅如何消费编辑源。首次状态未知（同一页面会话内尚未查询过该源）时，先发起初次状态查询；查询在途时最多等待 1500ms 让其结算，结算前不建立胶片解码订阅；查询返回 `ready` 则本次订阅选代理；返回 `pending` / `running` 时保持占位并继续共享轮询，代理就绪后自动切换为代理解码订阅；返回 `failed` 或请求失败时保持占位与失败态，不选原源。页面级预取可提前发起同一查询，预取与本次查询共享在途请求。页面会话内的已就绪代理由逻辑 URL（含配方摘要）缓存，可跨编辑器挂载复用，不重复查询即可直接选代理；失败/未就绪状态不跨挂载复用。短代理直接使用共享 Blob（Worker 以 `BlobSource` 打开，不发起网络请求）；长代理 URL 与原源 key 都经既有 `resolveMediaUrlWithRetry` + `credentialsForDelivery` + `timelineMediaSourceOf` 解析，Worker 以 `UrlSource` 按 HTTP Range 读取；Worker 解码仍是 10.15.3.3 的 `CanvasSink.canvasesAtTimestamps` 升序批量稀疏解码；不创建每片段/每块的 `<video>`。
2. **触发与去重**：代理状态查询由 `timeline-proxy-only-editing.md` 规则 2 的「视频源加入时间线」触发与编辑器打开补缺负责；胶片条只为相交片段（10.15.3.3.3）中 `kind: "video"` 且 `storageKeyOf(src)` 非空的源建立解码订阅，并复用共享状态，不另发 `POST`；没有相交片段引用某源时不建立解码订阅、不预取离屏片段。`pending` / `running` 时按共享轮询（`retry_after_ms`，1–5s，指数退避 + 抖动）更新状态；源离开相交范围或进入失败态后停止消费。请求级失败与 `failed` 不自动重试；手动重试/降级入口在源级 UI（片段上下文菜单或素材栏），胶片条不新增重试 UI。代理状态与触发链按 `timeline-proxy-only-editing.md` 规则 2 与预览/播放/音频共享。
3. **内容源**：胶片条的缩略图基线使用同一 bundle 的 `sprite` 件（逻辑 URL 与 `count` / `cell_width` / `cell_height` / `columns` / `rows` 几何），按槽位采样时间取最近格；雪碧图为代理派生、与画布截取/帧条面板共享同一产物。雪碧图未就绪、读取失败或采样密度不足时，只对相交片段可见窗口回退到本条 1–2 的 `proxy` 件代理解码（`timeline-sprite-filmstrip.md` 规则 3.2–3.5、6）。雪碧图读取/生成失败不是源失败，不触发重试入口。接口仍按既有 bundle 同时登记/生成代理与雪碧图，不新增接口、字段、路由或队列；`proxy.scrub` 按 `media-rendition-pipeline.md` 规则 1 使用编辑档，雪碧图使用统一 `sprite.storyboard`，不新增第二套代理或雪碧图配方。代理与雪碧图生成本身是服务端 `media-renditions` 队列任务，时间线不等待其完成，也不在客户端转码。首次触发或旧项目打开时代理/雪碧图可能尚在生成，胶片条保持占位或按已就绪件回退，就绪后自动替换；这是把每次打开重复的客户端读放大换成一次服务端转码与后续雪碧图/稀疏代理读取。
4. **未就绪与失败**：代理 `pending` / `running` / `failed` 或请求失败时，本次订阅显示占位，不使用原源解码，块几何、采样时间、回退块优先级与缓存预算全部不变；代理已 `ready` 而雪碧图未就绪或读取失败时，胶片条回退到本条 1–2 的代理解码，不显示占位，雪碧图失败不改变代理可用性。代理进入 `ready` 但代理源在 Worker 打开/描述/解码阶段失败时，该源本次挂载标记失败并显示占位，按源级不可用规则停止对代理的重试，不无限重试。不得自动回退原源；用户可手动降级后按原源解码。失败/降级不写「代理不可用」的永久负缓存，重开编辑器重新判定。
5. **几何与质量**：代理由 `proxy.scrub` 编辑档生成（短边 720、1s GOP、H.264 CRF28、AAC 128k、保留音频），宽高比与源一致；块几何仍按片段源显示宽高与 10.15.3.2 计算，代理只改变解码输入。`decodeWidth` 通常远小于代理宽；当 `decodeWidth > 代理宽`（极长片段高缩放）时，代理按既有上限上采样，清晰度低于原源，属于本方案的已知取舍；代理清晰度以 `media-rendition-pipeline.md` 规则 1 的编辑档为上限，不新增更高分辨率代理。代理时长必须覆盖源的可编辑范围（容差 ≤1 个编码帧或 50ms）；不覆盖时该源整体视为不可用于媒体消费，胶片条显示占位与失败态，不按时间点部分回退、不重排块、不改 `out`；用户可手动降级后编辑完整原源（`timeline-proxy-only-editing.md` 规则 4.7）。
6. **缓存与切换**：胶片 tile 缓存键为「源身份 | frameTick | decodeWidth | decodeHeight」；源身份在代理时取 `${mediaId}|${version}|${proxyDigest}`，手动降级原源时取 `storageKey` 与 `source` 变体；代理与原源的键因编辑源不同而分离，不得跨源复用；短代理的共享 Blob 缓存按逻辑源单独记账，不重复计入胶片 tile 缓存。用户手动降级/恢复或源版本变化时，旧源 tile 引用按 10.15.3.3.5 释放并进入 LRU，旧源会话在无待解码键时按 10.15.3.3.4 关闭 `Input`；不得把原源 tile 当作代理源的缓存命中，也不得在切换时清空整个编辑器缓存。
7. **可观测性**：开发统计记录每个源的编辑源结果（`proxy` / `manual-original` / `placeholder`）、代理状态、占位时长、轮询次数与失败原因；验收时以 Worker 网络字节和源归属区分代理读取、占位与手动降级原源读取，不以单 GOP 夹具的整段读取作为稀疏性结论。

##### 10.15.4 预览画幅

###### 10.15.4.1 画框与 backing

1. 预览画布 CSS 尺寸由合成比例与预览区实际内容盒计算：纯函数 `previewFrameRect(stageW, stageH, compW, compH)` 返回 `contain` 并居中的画框 `{ x, y, width, height }`（padding 0，不再固定 `p-4`），一条边等于预览区对应边，另一条按比例；画布 `style.width/height` 直接写画框尺寸；缩放/平移时按 `previewFrameRect × zoom` 计算画布 CSS 矩形并受舞台裁剪（`specs/canvas/timeline/canvas-timeline-preview-editing.md` §7.2–§7.4），不使用 `max-h-full max-w-full object-contain` 让浏览器二次布局，也不再以 canvas 属性充当 intrinsic CSS 尺寸。「不被 CSS 二次缩放」指画布不再被父级布局/`object-contain` 改变显示框；backing 与 CSS 的 DPR 映射、以及 120ms 防抖窗口内旧 backing 的拉伸属于设计内行为，不在此禁令内。
2. backing 尺寸 = 画框 CSS 尺寸 × `scale`，其中 `长边 = max(cssW, cssH)`（画框 CSS 长边），`scale = min(devicePixelRatio, 2, 2560 / 长边, sqrt(4,000,000 / (cssW × cssH)))`；backing 宽高取 `max(2, round(cssW × scale))` / `max(2, round(cssH × scale))`，预算按取整后的 `backingW × backingH ≤ 4,000,000` 判定，超限时下调较大边直到满足。CSS 尺寸可大于合成像素尺寸（大预览区按比例放大显示），backing 受预算限制，不追求超过预算的像素。该预算必须由生产 compositor/backend 通过 `previewBackingSize` 接入，不得只按 DPR 分配（`specs/canvas/timeline/canvas-timeline-preview-editing.md` §7.7；10.31.3 第 4 条的缺口由该 Spec 修复）。
3. 预览区尺寸变化由 `ResizeObserver` 测量内容盒并合并到 rAF；挂载时先同步测量一次内容盒再订阅，避免首帧无尺寸闪烁；只观察预览区内容盒，不观察画布自身，避免 CSS 尺寸回写触发循环。画框 CSS 尺寸（含当前 zoom 与平移）直接写入 canvas 的 `style`/ref，不逐帧写 React 状态；backing 在面板/窗口连续拖动结束后按 rAF 时间戳防抖 120ms 重建，避免逐帧分配离屏快照；画幅预设切换与 DPR 变化立即重建，并取消尚未执行的防抖重建，按当前画框尺寸重算。任何画框或 backing 变化后必须按 10.15.4.1.7 重算图片显示矩形与 `?w=` 档位、替换 `pinned` 集合，并在暂停态调度一次重绘；播放态由播放循环接管。任何 backing 重建按 10.14.2 保留并 `contain` 上一帧，构造首帧不保留。
4. 预览区隐藏/内容盒尺寸为 0 时跳过 CSS 写入与 backing 重建，保留上次画框/backing，不写 NaN/0；测量入口先 `if (cssW <= 0 || cssH <= 0) return`。编辑器重新挂载、标签页恢复可见、预览区重新显示或导出恢复后强制测量一次并按当前尺寸重算。DPR 通过 `matchMedia('(resolution: <dppx>dppx)')` 监听，并在每次 change 后按新 DPR 重新注册；ResizeObserver 不保证 DPR-only 变化触发，不能只依赖它。
5. 删除 `previewCanvasSize` 的 960 长边硬上限；导出尺寸与编码能力检查仍按 `data.width/height`，不受预览 backing 影响。图片 `?w=` 档位：`target = min(source.width, round(基础 contain 在 backing 上的显示宽度 × max(1, scaleX, scaleY)))`；`tier = normalizeResizeWidth(target)`（`shared/media-tiers`，向上取档、2560 封顶）；`target >= source.width` 时请求原图或不大于源宽的档位，不请求放大档位；URL 与预览图片缓存键都使用该 `tier`，不随每个浮动的显示宽度产生新 URL/条目。手势期间保持当前解码尺寸与档位，提交后可在不 seek、不重启音频的前提下按新尺寸取帧或换档（`specs/canvas/timeline/canvas-timeline-preview-editing.md` §2.10）。
6. 画幅预设切换（含首片段自动匹配）时清空图片预览缓存（落实 2.7 既有要求；当前实现未清空，属本节一并修正的缺陷），避免旧档位在 LRU 前继续驻留。`TimelineImageCache.clear()` 必须是非终止性的：abort 在途请求、`close()` 位图、清空 `entries`/`failed`/`pinned`/`bytes`，但不置 `disposed`；清空后同一实例仍可继续加载。清空在 backing/画框重建前或同一步执行。
7. 除第 6 条的预设切换清空外，任何 backing 重建（面板/窗口尺寸防抖、DPR、重挂载/导出恢复）都必须按新 backing 重新计算当前/下一图片的显示矩形与缓存键（显示矩形与 `?w=` 采样宽度均含片段 `transform` 的缩放因子，见 10.15.4.1.5），并以新键集合替换 `pinned` 后再取图（或提供等价的「重钉并驱逐旧档位」入口）；旧档位条目必须变为可驱逐，使 5.3 的 ≤4 张/≤256 MB 预算在新 backing 下继续成立。不能只调用现有 `syncSlots()` 而不调整「先 get 后 setPinned」的顺序，否则 4 个旧 pinned 条目会让新条目超出 4 张。暂停态在重算后调度一次暂停帧绘制，按 10.14.2.2 以正常绘制替换保留帧；播放态由播放循环接管；不得重置播放时钟或 seek 目标。

8. 图片字节请求的失败分类与重试（5.3/5.10 的实施细则；预览与导出共用同一缓存实现）：

   - 403/404：仅当分发为 `signed` 时按存储规则 3.6 强制重描述一次并重取一次，仍失败为终态；`stream` 分发或 401 不重描述（401 已由全局登出处理），按终态处理。
   - 429/503：视为过载而非源缺失，不写入终态失败键。优先按 `Retry-After`（秒数或 HTTP 日期）等待，缺省按 500 ms 起的指数退避，单次自动等待上限 10 秒；同一加载周期最多 3 次尝试。等待与重取期间该图片层跳过绘制、不阻塞其他轨道，也不改请求原图。耗尽后进入冷却（默认 30 秒；`Retry-After` 更长时按其时长）；冷却由缓存持有的单次定时器在到期时唤醒预览引擎，重新开始取图周期（当前与预取的图片均重新取图），不依赖新的指针事件或 rAF 轮询；定时器在条目驱逐、`pruneUnpinned`、`clear()`、`dispose()` 时取消。单段定时器不得超过浏览器 `setTimeout` 上限（2^31 − 1 ms，约 24.8 天），更长冷却按截止时间分段重新武装，不得提前唤醒。预览给出可重试提示，且不得把源加入 `failedSourceIds`；精确提交路径在冷却/等待期同样按可重试提示上报，不静默等待。
   - 其他非 2xx、fetch/CORS 异常、`createImageBitmap` 解码失败：终态，按 10.9.4.2 记录失败键，同一缓存实例不再自动重试。
   - 一次加载周期只在结算（就绪/终态/过载耗尽）时通知预览引擎调度一次暂停态重绘；等待重试期间不得按 rAF 轮询空转。等待必须可被条目驱逐、`pruneUnpinned`、`clear()`、`dispose()`、画幅切换与取消中止，中止后晚到的位图立即 `close()`。
   - 导出预检与导出绘制复用该缓存，因此同样获得签名刷新与过载重试；预检耗尽后按 `source-decode` 阻断导出，不把过载静默当作可导出。

###### 10.15.4.2 预设与首片段匹配

1. 预设集合在现有 16:9 1080p（1920×1080）、16:9 720p（1280×720）、9:16 1080p（1080×1920）、1:1 1080p（1080×1080）之外，增加 4:3 1440×1080、3:4 1080×1440、3:2 1620×1080、2:3 1080×1620、2.39:1 1920×804（已确认基线，见 10.15.10.5；其中 16:9 720p 已由 10.17 删除，最终为 8 个比例预设）；中英标签同步；`parseTimelineData` 接受这些尺寸；v4 及更早文档按 v5 规则整包拒绝（`specs/canvas/timeline/canvas-timeline-preview-editing.md` §1.8），不再声称 v3 可读。旧客户端打开含新预设的文档会按非法尺寸拒绝；时间线特性当前未提交（生产部署与用户数据未核查，见 10.15.11），按 AGENTS.md 一.1 不保留兼容分支。
2. 新时间线仍默认 1920×1080。添加视觉片段（视频或图片）且当前草稿没有任何视觉片段、当前合成恰为 1920×1080、且该次提交只新增一个视觉片段时，按该源的显示宽高比选择比例距离最近的预设——距离定义为 `|ln(源宽高比 / 预设宽高比)|`，取最小；并列时依次按像素面积大者优先、再按 `TIMELINE_PRESETS` 声明顺序（已确认基线，见 10.15.10.4；720p 预设已由 10.17 删除，不再出现「1080p 优先于 720p」）。批量上传在一次提交中添加多个视觉片段时不自动匹配，保持当前画幅。匹配结果在同一次 `draft.commit`/历史步骤中写入 `width/height`；撤销一次同时移除片段并恢复原画幅。
3. 当前已存在视觉片段、当前合成不是 1920×1080 或添加的是音频时不自动匹配；v5 视频源在添加时已持久化显示宽高（探测失败即拒绝），不存在“无会话尺寸的旧视频”这一不自动匹配分支；删除最后一个视觉片段不回退画幅；不持久化「自动模式」，不使用启发式在后续编辑中反复改写画幅。
4. 手动选择预设仍是一步本地历史；可视片段 `in/out` 不变，可视/音频片段的 `start` 不变（10.11.1 的 v5 模型），预览/导出先按新画布 `contain` 得到基础矩形，再应用片段 `transform`/`opacity`（`specs/canvas/timeline/canvas-timeline-preview-editing.md` §2）。
5. 9:16 源作为首个视觉片段加入后，预览画框为竖向 9:16。按 10.15.4.1.1 的 `contain` 填充一条边，具体由预览区宽高比决定：当前横向预览区（宽高比大于 16:9）中 9:16 与 16:9 都贴满高度；16:9 只有在预览区宽高比小于 16:9 时才贴满宽度；1:1/4:3/3:2 通常由高度决定，2.39:1 由宽度决定。验收 53 的 2160×959 即 16:9 画框 1705×959（贴满高度）。预览区 padding 0、画布直角；不复制即梦的圆角/皮肤。
6. 自动匹配是「首个视觉片段 + 默认画幅」的一次性便利，不是持久 auto 模式；若用户此前显式选择 1920×1080 而首个片段为竖向，仍会被匹配，这是不引入持久模式的已知代价，可由一次撤销恢复。不采用持久 auto 模式（见 10.15.10.4）。

##### 10.15.5 状态归属与持久化

1. 胶片 blob/tile 映射、object URL、解码任务、可视区观察器与导出冻结标记均为编辑器挂载会话状态；缓存与调度器由 `TimelineEditor` 本次挂载创建并通过本 feature 内的 context/props 注入，不得使用模块级单例跨编辑器复用。视频显示尺寸以 `TimelineVideoSource.width/height` 为权威；`source-probe` 的页面会话缓存仅可保留为非权威优化（跨挂载），不得作为预览几何、命中测试或导出的尺寸来源。上述会话状态均不写入节点、`draft`、历史、剪贴板、保存载荷、`beforeunload` 或 localStorage/sessionStorage。图片缩略图条不创建任何会话状态（10.15.3.5.4）。
2. 时间线文档为 `schemaVersion: 8`（v7 读取迁移、v6 链式迁移、v5 及更早拒绝，`specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 1.4–1.5 与 `specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 1.6–1.9）；视频源显示宽高按 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §1.7 持久化；本节不新增字段、表或迁移。胶片/预览的会话状态仍不持久化；同一页面会话内可复用 `source-probe` 缓存作为非权威优化，页面刷新后从文档字段读取。
3. 画幅匹配只写普通 `width/height`，随保存、剪贴板与撤销按既有机制；没有「auto」字段。
4. 关闭/放弃时停止胶片观察、卸载 tile 图片，缺失槽位显示 10.15.12 的逐块封面回退、取消在途与未开始的解码、释放 `Input`/迭代器并 revoke 所有缓存 URL；同时取消尚未执行的预览 backing 防抖重建。导出期间胶片只冻结：导出开始调用运行时 `setFrozen(true)`，与播放/隐藏共用 `isActive()` 中心门控，仅阻断新任务（新打开源、新计划、新批次）；已缓存 tile、blob URL、在途解码与会话 `Input` 全部保留，不卸载运行时 tile、不取消请求、不 revoke URL、不隐式重启工作；片段层按 `suspended` 停止观察、复位相交状态并退订，但保留已有 `<img>` 且继续显示，不得用 `invisible` 隐藏胶片层。导出完成/取消的 `finally` 调用 `setFrozen(false)`，运行时原样继续在途/待办工作，片段层恢复观察并等待新的相交回调，重新订阅后显示仍有效的 tile、按当前相交范围补解。冻结不写负缓存、不改变元数据与预算；清理与 revoke 只在编辑器真正卸载时由 `dispose()` 执行。此处「导出挂起」指导出开始至完成/取消的预览引擎挂起（6.11）；编辑器保持挂载（验收第 9 条「编辑器保持打开」）、`TimelineTracks` 不卸载（沿用 10.15.6.6「仍不得卸载预览画布/`TimelineTracks`」的不变量；布局语境另见 10.3.4、10.6.5），导出期间不启动新胶片解码。重开编辑器重新解码，不跨挂载复用。

##### 10.15.6 与既有规则的关系

1. 5.8 中「视频片段块显示源海报/占位…不做多格胶片条」由 10.15.3.1–10.15.3.4 与 10.15.12 取代，「图片片段块显示源图缩略/占位…不做多格胶片条」由 10.15.3.5 取代（图片块仍使用源图缩略图，但按块几何重复平铺）；「预览监视器不主动生成视频代理或雪碧图」继续有效；预览定位按 `timeline-preview-proxy.md` 消费既有 `proxy.scrub` 代理；播放、音频与波形按 `timeline-proxy-only-editing.md` 使用单一代理编辑源（代理生成占用服务端媒体队列，属于已确认的取舍），导出仍使用原源；视频胶片条按 10.15.3.6 以同一 Bundle 的统一雪碧图为基线、同一代理的解码为回退，图片条不使用代理/雪碧图。5.8 的「图片预览按合成尺寸解码」改为按 10.15.4.1 的最终 backing 显示宽度选择 `?w=` 档位（仍受服务端 2560 档位上限）；图片片段块的海报 `?w=` 档位不变（10.15.3.5.3）。
2. 10.8.4.5「不在片段内生成多格胶片条/雪碧图」由 10.15.3 取代；10.8.4.4 的时长角标约束、10.8.4.5 的其余片段命中与可访问名称约束继续有效。
3. 10.8.1.2 的非目标「片段多格胶片条」移出；预览全屏已由 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §7 纳入；导出设置、跨轨拖拽、多选等其它非目标不变。
4. `## 非目标` 中「预览阶段为视频主动生成 480 px 代理或雪碧图…v1 视频预览直接使用源文件与海报」按「预览暂停定位、播放、音频与波形消费代理，导出使用原源；片段块按槽位显示逐块封面回退 + 客户端胶片」解释；「预览监视器不因预览生成 480 px 代理或雪碧图、不因预览占用服务端 ffmpeg 重型池」不变；预览定位、播放、音频与波形按 `timeline-proxy-only-editing.md` 使用单一代理编辑源，视频胶片条按 10.15.3.6 以同一代理派生的统一雪碧图为基线、同一代理的解码为回退，均不属于「不使用代理」的范围（2026-12-13 修订）。
5. 2.7 的固定四预设与验收第 4 条的「合成预设 4 选 1」由 10.15.4.2 的预设集合取代；验收第 4 条的字段口径按 10.11.1 的 v5 模型解释（可视片段自 v3 起持久化 `start`，`in/out` 仍为源区间），本条只取代其「预设 4 选 1」部分。2.2 的「`width/height` 必须属于预设集合」继续有效，集合以 10.15.4.2 为准。第 9 节限制表「输出分辨率」已由本节同步改为 9 个预设（该历史口径随后由 10.17 改为 8 个预设），所有预设仍满足「长边 ≤ 1920、短边 ≤ 1080」，6.2 的「≤ 1080p」按此既有口径解释。新增尺寸是可解析值，不是向后兼容层。
6. 10.3.6「面板尺寸调整不得改变预览画布内部像素尺寸」由 10.15.4.1 修订为：允许 backing 随预览区尺寸/DPR 变化；仍不得卸载预览画布/`TimelineTracks`、改变播放头/选择/播放状态，CSS 按画框重排。
7. 10.8.5.1 的「不新增画幅比例标签、全屏」已由 10.16/10.17（比例控件入传输条）与 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §7（预览缩放/平移/全屏）取代；本条原「本轮不移动预设控件、不新增全屏」不再有效。10.8.5.7 的 `@container/preview-transport` 传输条规则继续有效；预览画框的 `ResizeObserver` 观察预览区内容盒，不得改为视口断点。
8. 验收第 17 条中预览 canvas CSS 高度 421/405/335/265 由 10.15.4.1 的画框填充取代：不再断言固定高度，改为画框高度由 `contain` 决定（在 1557×745、1 轨、预览区宽高比大于 16:9 的既有布局中，16:9 画框高度等于预览区内容盒高度，约 453px）；第 23 条的 16:9/9:16/1:1 预览完整与 1024/1557 矩阵继续有效。第 19 条是滚动同步，不涉及预览完整矩阵。
9. 10.14.2 的保留帧规则适用于 10.15.4.1 的面板尺寸、DPR 与画幅变化；10.14.3 的预设切换测试与新增的面板/DPR 测试共同覆盖。10.12 的缩放/适配/播放跟随、10.13 的播放态绘制帧门控与 10.14.1 的暂停态重定位单飞继续有效；10.8.1.3、10.12.12.1、10.13.1.5、10.14.2.3 中「不改 `preview/`」等范围声明只描述各自修订的边界，不阻止 10.15 修改 surface sizing；其数据模型、主时钟、seek 目标、音频定位、导出计划与播放头 UI 等实质不变量继续有效。
10. 技术影响中「不引入 `use-video-proxy`/`use-frame-sprite` 的预览生成路径；v1 不因时间线触发新的 ffmpeg 重型池任务」继续有效；胶片只增加客户端 Mediabunny 解码。验收第 13 条「不请求 `/api/files/video-proxy` 或 `/api/files/frame-sprite`」继续有效，并覆盖胶片；验收第 24 条「第 1–16 条全部保持通过」按此口径继续有效。
11. 6.2 的导出码率档位随预设扩展：`timelineExportBitrate` 改为按预设/尺寸显式映射——16:9 720p（1280×720）2.5 Mbps，其余 8 个 1080 档预设（含 1920×804 的 2.39:1）3.5 Mbps（已被 10.17 取代：码率按导出分辨率档位映射，不再按预设尺寸）；同步 `export/plan.ts`、`export-plan.test.ts` 与 6.2 的档位描述；基础验收第 9 条的「1080p/720p 导出」按当时的 9 个预设解释（随后由 10.17 改为 8 个预设），至少覆盖 16:9 1080p、720p 与一个竖向/宽银幕预设。导出能力检查按实际 `width/height` 与文档 `fps` 执行（`specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 7.3），尺寸/像素预检仍按 6.1、6.2 的 ≤1080p 口径。
12. 5.1 的「按合成宽高比显示、`contain` 到透明层、最终黑底」、5.3 的媒体元素与图片解码预算、10.5.3 的固定黑色舞台/白字信息条/控件位置继续有效；就舞台与预览控件而言，10.15 只改画框 CSS 尺寸与 backing 分辨率（以及 10.15.4.1.5 的图片档位），不改舞台颜色、信息条或新增预览控件。
13. 8.5 与台账规则 1 不变：胶片与预览 backing 不产生 `_renditions` 媒体产物、不新增持久化 key 或文件引用字段；导出按 6.4 在初始化后固定输出画布尺寸，不受预览 backing、面板尺寸或 DPR 影响。

##### 10.15.7 异常与边界

- 视频无视频轨/不可解码/源缺失/CORS/签名失败：不排胶片块，缺失槽位显示 10.15.12 的逐块封面回退，按 5.10 的既有错误策略；不新增胶片错误提示。
- 视频显示尺寸未知：先按海报自身宽高比生成临时逐块封面回退，读取成功后切换到胶片精确栅格并重排；不阻塞编辑与预览。
- 单块时间越界或解码返回 null：跳过该块，该槽位显示 10.15.12 的逐块封面回退，继续后续块；不视为整源失败。打开源/轨道检查失败，或该源本次挂载已尝试解码但从未产出成功块且无其他待解码/待计划需求时，本次挂载不再尝试该源。
- 图片片段：缩略图条不新增错误路径；海报加载失败按 5.10 的图片占位处理，条与海报同源一并显示占位；动态图条与海报同源，时间线播放与导出仍按首帧静态（5.8）。
- 播放中/标签页隐藏：不启动新解码；相交片段的已有块保留，离开相交范围的片段释放引用，缺失槽位显示 10.15.12 的逐块封面回退；恢复后按当前相交范围重新入队。导出期间运行时冻结新解码并保留已解码块、URL、在途任务与会话 `Input`，片段层退订但保留 `<img>` 且继续显示，不隐藏 tile；导出结束后恢复观察，等待新的相交回调后重新订阅、显示有效缓存块并按需补解。
- 极长片段：块数上限 63；显示块宽按 `max(tileWidth, clipWidth/63)` 增长并按 `cover` 裁切；该密度下限生效时栅格步长随片段宽度变化，裁剪跨过阈值会重排，普通片段不触发；极短片段 1 块，0 宽不排。
- 缓存预算已满且条目均被相交片段引用：停止新解码，不驱逐正在显示的块；请求保持等待且不写负缓存，引用释放或新订阅后重新调度；缓存 URL 只在无引用时 revoke。
- 同键在途退出：最后一个等待者退订后，未开始的键立即取消，运行中的当前块可完成但结果丢弃且不写负缓存；同一微任务内重订复用原请求。会话无任何带等待者的键且无待打开/待计划订阅时才 dispose `Input`。
- 签名 URL 过期/媒体读取中途失败：复用 `resolveMediaUrlWithRetry` 的签名刷新与既有重试；仍失败则按源失败处理，本次挂载不再重试该源，重开编辑器重新解析。
- 主动取消（离开相交范围、缩放/DPR 计划变化、关闭）：不写负缓存、不标记源不可用；重新可见/恢复后可按当前计划重新入队。导出冻结不是取消，不结束会话、不写负缓存，解冻后继续原计划。
- 预览区尺寸为 0/隐藏：保留上次画布，不重建；显示后按当前尺寸重算。
- DPR 变化：预览 backing 按原始 `devicePixelRatio` 立即重建（10.15.4.1）；胶片仅在有效 DPR（10.15.3.3.2）变化时按新有效 DPR 重排（卸载旧代块、缺失槽位显示 10.15.12 的逐块封面回退后重新解码），旧有效 DPR 缓存条目可被驱逐；原始 `devicePixelRatio` 变化但有效 DPR 不变时按 10.15.3.2.3 不重排、不重挂载、不重新订阅。
- 预览预算不足/低端设备：backing 先受 2560 长边 / 4 MP / DPR 2 上限约束，必要时进一步降低 backing 分辨率；胶片按需、并发 1 解码。降低的只是分辨率与解码速度，不改变画幅比例、播放时钟、导出或持久化。
- 大预览区超过合成像素尺寸：允许 CSS 放大显示，backing 受预算限制；不宣称比导出更高清。

##### 10.15.8 技术影响与测试组织

1. 前端新增/修改：
   - 新增 `web/src/features/canvas/timeline/editor/filmstrip.ts`（纯函数：块几何、采样时间、最近预设可放 `model.ts`）与 `editor/TimelineClipFilmstrip.tsx`（或等价组件/hook），负责可见性、解码调度、缓存与 URL 生命周期；复用 `source-probe.ts` 的 `timelineMediaSourceOf`，`CanvasSink` 每块当次编码、`Input.dispose()` 取消；`TimelineTracks.tsx` 在 `ClipBlock` 内挂载胶片，浮动副本只读复用已缓存块、不重复调度。
   - 图片片段新增 `editor/TimelineClipImagePoster.tsx`（海报与重复条合并为同一组件），只消费 `filmstrip.ts` 抽出的共享块几何纯函数（`planPosterStrip`），由同一 `useResolvedMedia` 实例持有片段块海报的解析 URL 并渲染重复块；块为纯装饰副本、不挂加载失败回调；不引入 Mediabunny、解码调度或缓存，浮动副本同样渲染。
   - 视频片段缺块回退按 10.15.12 在胶片层内逐块实现：`TimelineClipFilmstrip` 接收片段块已解析的海报 URL 与重试探针，并按 10.15.13 分别维护显示计划与解码计划；`FilmstripTiles` 对 `displayPlan.tiles` 中每个没有解码 URL 的槽位渲染同几何的 `<img>`，回退来源优先该胶片当前解码计划中最近已解码块的 URL，没有时才用海报 URL，二者都不可用时该槽位不渲染；有 URL 时只渲染真实 tile，槽位共用同一 `displayPlan.tiles`，不另算几何；片段块只保留一个不可见探针 `<img>` 负责海报加载、失败与签名重试，回退块不挂 `onError`；不得保留可见单张海报底图或单层背景；图片片段仍使用 `TimelineClipImagePoster`。
   - `source-probe.ts` 的探测结果增加视频 `displayWidth/displayHeight`；`createTimelineSource` 必须把显示宽高写入 `TimelineVideoSource.width/height`（v5 必需字段），探测失败按 `video-size` 拒绝加入并给出可本地化错误；会话缓存只作胶片等非权威优化，不得作为预览几何、命中测试或导出尺寸来源。
   - `model.ts` 扩展 `TIMELINE_PRESETS`、`nearestTimelinePreset` 与预设校验；`TimelineEditor.tsx` 在首次视觉片段添加的同一 `draft.commit` 中调用匹配。
   - 新增纯函数 `previewFrameRect(stageW, stageH, compW, compH)`（画框）与 `previewBackingSize(frameW, frameH, dpr)`（backing）；`preview/engine.ts` 增加 `setFrameSize(frameCssW, frameCssH, dpr)` 或等价入口，替换 `previewCanvasSize` 的 960 上限，并在画框/backing/DPR 变化后重算图片矩形与 `?w=` 档位、以新 `pinned` 集合替换旧集合并调度暂停态重绘（不得只 get 后 pin）；`TimelineEditor.tsx` 预览舞台增加 `ResizeObserver`、`matchMedia` 分辨率监听与画框 CSS 尺寸写入；删除舞台 `p-4`、画布 `max-h-full max-w-full object-contain` 与片段海报的 `opacity-60`。
   - `model.ts`/`TimelineHeader`/i18n 增加 5 个比例预设标签；`export/plan.ts` 的码率改为预设/尺寸显式映射并更新 `export-plan.test.ts`；`engine-preview.test.ts` 更新 960×540/540×960 断言与 10.14.2 用例，新增画框/backing/DPR/0 尺寸/预算/图片档位与缓存清空用例；`TimelineImageCache` 增加非终止性 `clear()`。
2. 服务端不新增路由、队列、任务、表、迁移、媒体池参数或依赖；胶片不请求 `?w=`/海报生成，预览 `?w=` 仍走既有 sharp 缓存。
3. 测试：胶片纯函数（块数上限、9:16/16:9 块宽、长/短片段、帧量化与钳制、首个可解码帧、tick 去重、解码尺寸整数与宽高比（宽高比按验收 51 的取整容差断言，不断言精确相等）、缓存键、在途单飞、负缓存、LRU/引用保护、取消晚到结果）、组件（tiles 非交互/aria-hidden、浮动副本只读缓存命中/缺失显示逐块封面回退/不新建请求、无观察器不订阅、离屏释放引用并回退逐块封面回退、共享键双片段一片段滚出仍继续、首次任务取消后重新可见仍会解码、播放/页面隐藏保留与导出片级保留可见 `<img>` 但退订、缩放/DPR 换代、关闭释放）、运行时（导出冻结停在中心门控、保留缓存 URL/订阅/在途任务、解冻后继续且不新解码已缓存块）、预览纯函数（contain 画框、DPR/预算取整、0 尺寸、大画框 CSS 放大但 backing 受限）、引擎（面板/DPR/预设变化保留帧、无黑帧、画框变化重算图片键与暂停态重绘、图片档位/源宽封顶/缓存清空后继续加载）、首片段匹配（最近比例含并列总序、批量添加不匹配、视频/图片/音频、已有视觉片段、非默认画幅、撤销/重做、v5 文档解析与 v4 及更早拒绝）、预设解析与标签、导出码率（1920×804→3.5 Mbps）、视频源尺寸持久化断言（TimelineSource/draft/保存载荷/剪贴板 JSON 包含 `width/height`，且不含 `displayWidth/displayHeight`）、图片条纯函数（块几何、63 上限、块宽大于片段宽、<1px 不排块、无采样与解码）、图片条组件（同一 URL 重复平铺、非交互/aria-hidden、裁剪与缩放重排、浮动副本不请求新 URL）、视频缺块回退（来源优先级：最近已解码块 → 海报 → 不渲染；回退块与 tile 同 `left/width`、仅缺失槽位渲染、无新请求、裁剪外延/提交重订/离屏/失败/缩放换代、tile 就绪原位替换、元数据未知临时计划、图片条不回归）、缩放连续性（显示计划按实时宽度、解码订阅 150ms 防抖、宽度变化且解码尺寸不变时不重挂/不卸载已有 `<img>`、新增尾部槽位回退、密度下限/DPR/裁剪切点新代次）。
4. 真实浏览器走查：16:9/9:16/1:1/4:3/2.39:1 源；窗口 1557×745/1024×768（实测其预览区内容盒）与预览区内容盒 2160×959（测试夹具）；DPR 1/2（含 DPR-only 切换）；180 秒长片段；缩放/裁剪/播放/导出/关闭；缩放滑块 20–200 px/s 全程拖动（无灰带/整层闪动，松手后补解）；跨源签名源与 CORS；图片片段（横向/竖向源、极短与长片段、裁剪与缩放）的块几何、同一 URL 复用与无新请求；记录长任务、缓存命中、取消与内存；Chrome/Edge 至少一套。

##### 10.15.9 验收标准（接第 50 条）

51. 视频片段块显示按片段源时间采样的多块胶片，块 0 从 `clip.in` 起排、每块采样其中心时刻（`clip.in + (i + 0.5) × displayTileWidth / pixelsPerSecond`），不是单张海报拉伸；音频片段保持波形；图片片段按第 58 条显示重复海报条；采样块数 ≤63；在片段宽 ≥ 显示块宽（tile 未被片段裁剪）的夹具下，未触发显示块宽拉伸（`clipWidth / 63 ≤ tileWidth`）时，tile `<img>` 元素宽/高比 16:9 源约 1.78、9:16 源约 0.56；触发拉伸时 tile 更宽、按 `cover` 居中裁切而不横向拉伸；解码画布宽高比与显示块宽高比在整数取整误差内一致（断言容差按 `|decodeWidth − displayTileWidth × decodeHeight / tileHeight| ≤ 0.5 × (1 + displayTileWidth / tileHeight)` 个解码像素；16:9 夹具在 DPR 1–2 下实际偏差约 0.11–0.44px），非拉伸块无可见裁切（仅允许该取整误差内的微小裁切），拉伸块只在解码端有一次有效裁切、CSS 端无可见的第二次裁切；极短片段只排 1 块：块宽恒为 `displayTileWidth`，块宽大于片段宽时容器裁剪到 `clipWidth`，块宽小于片段宽时其余槽位显示 10.15.12 的逐块封面回退；180 秒长片段块数 ≤63 且显示块宽按 `clipWidth/63` 下限；胶片不遮挡时长角标、名称、裁剪把手与选中边框；胶片 tile、容器与显示的逐块回退块均无 60% 暗化（计算样式 `opacity` 为 1），回退块不得叠加模糊/灰度/半透明。
52. 裁剪提交、分割、左右切、缩放与重开后胶片按新 `in/out/宽度` 重排；普通片段（未触发 63 块密度下限）右侧裁剪时完全位于裁剪后范围内的块保留 tick、位置与块宽不变；跨越新右端的末块位置与块宽不变、`tick` 夹取到新 `outTick − 1`（相对裁剪前会变化），完全超出右端的尾部块隐藏；末块保持 `displayTileWidth` 由片段容器裁剪；左侧裁剪按新 `clip.in` 重排栅格并重新采样；极长片段触发密度下限时按 10.15.7 重排；1 帧片段只排 1 块、采样该帧且不拉伸；裁剪提交后不再显示裁剪范围外的像素；纯缩放拖动期间显示计划按实时宽度排块、解码订阅仍 150ms 防抖；宽度变化且解码尺寸不变时不重挂整层、不卸载已有 `<img>`，新增槽位按 10.15.12 优先由最近已解码块回退，松手后按新宽度订阅并补解，tile 就绪后原位替换；密度下限导致解码尺寸变化、有效 DPR 或裁剪切点变化时仍按新代次重排，旧代块不跨代复用；可视轨换位不重采样；片段离开相交范围后释放 tile 引用，缺失槽位显示逐块封面回退，滚回时命中缓存或重新解码；共享缓存键的两个片段，一个滚出后另一个仍继续解码；播放、导出、裁剪拖动不启动新胶片解码或影响播放；换位浮层只绑定已缓存块、缺失槽位显示逐块封面回退，不打开源、不新建或并入解码请求；可视轨裁剪拖动中被裁剪片段按当前预览 `in/out` 与片段宽度渲染完整预览窗口；拖动期间胶片运行时使用只读缓存模式，命中已缓存块立即显示，缺失槽位按 10.15.12 显示逐块封面回退，不打开源、不新建或并入解码请求，海报 URL 档位不随逐像素宽度变化，提交后按最终 `in/out/宽度` 重新订阅并补解，提交首帧不回退旧草稿或空胶片；拖动中预览画面显示被拖边缘帧（左=新 `in` 帧、右=新 `out` 前一帧；文本轨只更新预览文档、画面保持播放头帧，见 10.11.3.7），播放头不移动，取消/提交后恢复播放头帧；导出开始时运行时冻结新解码，片级 tile 图层与 `<img>` 保持可见，blob URL 与在途任务不卸载、不 revoke，片级退订但缓存块仍保留；导出结束后等新的观察器相交回调重新订阅、显示有效块并按需补解，无悬空 blob URL；清理仅发生在编辑器卸载，关闭/放弃后无遗留任务、blob URL 或媒体元素。
53. 预览区内容盒为 2160×959（测试夹具；窗口尺寸另记）时，16:9 画框约 1705×959、9:16 约 540×959（±2px，padding 0）；4:3/3:2/2.39:1 画框宽高比误差 ≤1%；Fit 默认视图下画布 CSS 盒等于 `previewFrameRect` 的 contain 矩形（±1px），缩放/平移后按 `previewFrameRect × zoom` 与平移计算并受舞台裁剪（`specs/canvas/timeline/canvas-timeline-preview-editing.md` §7.2–§7.4）；最终 backing/CSS 比值为 `scale`（取整误差内），无 `max-h-full`/`max-w-full`/`object-contain` 布局缩放（120ms 防抖窗口内保留的上一帧拉伸除外）；不再固定 960×540；DPR 2 下 backing 提升且取整后 ≤2560 长边/4,000,000 像素；0 尺寸不产生 NaN/异常。
54. 预设包含新增的 4:3/3:4/3:2/2:3/2.39:1；9:16 源作为首个视觉片段加入空 16:9 默认时间线后自动切为 9:16（同一历史步骤，一次撤销同时移除片段并恢复画幅）；批量上传多个视觉片段不自动匹配；已有视觉片段或非默认画幅不自动改；比例并列按像素面积/声明顺序确定性选择；v5 文档可读，v4 及更早按 v5 规则拒绝，非法尺寸仍拒绝；导出码率 1280×720→2.5 Mbps、1920×804 等 1080 档→3.5 Mbps；TimelineSource/draft/保存/剪贴板包含视频源 `width/height`（显示宽高持久化）。
55. 预览区尺寸/预设/DPR 变化时保留上一帧（10.14.2），无黑帧；面板宽度调整、窗口缩放不卸载画布或 `TimelineTracks`、不中断播放；0 尺寸不产生 NaN/异常；画框/backing 变化后图片显示矩形与 `?w=` 采样档位（含片段 `transform` 缩放因子）按新尺寸重算，`pinned` 集合被替换、缓存仍 ≤4 张/≤256 MB，暂停态完成一次重绘且无黑帧；画幅切换（含自动匹配）清空图片预览缓存，清空后同一实例仍能继续加载。
56. 胶片条按 10.15.3.6 消费既有 `POST /api/files/video-previews` 同一 Bundle 的 `sprite` 件并用 `proxy` 件作为回退：状态查询由加入时间线触发与打开补缺负责，同一时间线内每源最多一个请求/轮询链，离屏片段不建立解码订阅、不预取；雪碧图就绪时按槽位采样时间取最近格，只对相交片段加载、同一源同一页面会话最多一次 GET；雪碧图未就绪、读取失败或采样密度不足时只对可见窗口回退 `proxy` 代理解码；代理未就绪/失败时显示占位、不读取原源且不自动重试；短代理从共享 Blob 解码、长代理按 Range 读取；手动降级后使用原源；不新增服务端路由、任务、迁移、依赖或第二套配方（`proxy.scrub` 与统一 `sprite.storyboard` 按 `media-rendition-pipeline.md` 规则 1 使用既有配方）。胶片解码并发 1、只有相交片段才解码；10 秒播放窗口内胶片/预览范围无 >200 ms 长任务（>50 ms 次数记录在案）。代理与雪碧图就绪后胶片条以雪碧图渲染（多 GOP 夹具/统一雪碧图自身验证），读取字节显著低于原源整段读取；回退路径按稀疏 GOP 采样。播放、音频与波形的单一代理编辑源验收按 `timeline-proxy-only-editing.md` 验收标准执行。
57. 类型检查、lint、web 相关测试串行通过（Vitest 单 worker）；真实浏览器走查覆盖 10.15.8.4 的矩阵（含缩放滑块 20–200 px/s 全程拖动无灰带/整层闪动），并记录 180 秒片段、DPR 2、CORS 源、明暗主题下胶片与逐块回退块无 60% 暗化及关闭释放结果。
58. 图片片段块显示同一张既有海报缩略图按块几何重复平铺：每块 `src` 相同、块高 62px、`tileWidth = 62 × 源宽高比`、`displayTileWidth = max(tileWidth, clipWidth/63)`、块数 ≤63、末块不缩窄；不发起新的 `?w=`/sharp 请求，不创建 Mediabunny、解码任务或缓存；左右裁剪（只改 `out`）、分割与缩放后按新宽度重排且块内容不变；片段宽 < 1px 或源宽高非法时只显示海报；条为装饰层、`aria-hidden`、满亮度，不遮挡角标/名称/把手；动态图条与海报同源，播放/导出仍按首帧静态。
59. 视频片段缺块回退按 10.15.12 执行：未就绪、单块失败、离屏、裁剪预览向外延长、提交后重订/补解、缩放/DPR 换代与超出末块的槽位，均按块几何显示回退块，不是单张海报拉伸；回退来源优先同一条胶片当前解码计划中最近已解码块的 URL，只有没有已解码块时才使用片段海报 URL，两者都不可用时该槽位不渲染；回退块与胶片 tile 同 `left/width`，块数 ≤63，块宽大于源宽时按 `object-cover` 居中裁切而非横向拉伸（元数据未知时按海报宽高比生成临时逐块计划）；回退块仅在缺失槽位渲染，只复用最近块/海报来源的 URL，不新增 `?w=`/sharp/ffmpeg/Mediabunny 请求或胶片解码任务；真实 tile 就绪后原位替换同槽位回退块，无叠加、无布局位移；缩放拖动中新增槽位由实时显示计划立即排块并以最近块/海报覆盖，不出现无 tile 灰带；宽度变化且解码尺寸不变时不重挂整层、已有 `<img>` 与 URL 保留，密度下限/DPR/裁剪切点变化仍按新代次处理；图片片段仍按 10.15.3.5 的重复海报条，不切换为视频回退；回退块满亮度、不得模糊/灰度/半透明、`aria-hidden`、`pointer-events-none`，不遮挡角标/名称/裁剪把手/选中边框/播放头/浮层；视频海报解析失败按 5.10 处理，不回退原视频；仍有最近已解码块时海报失败不隐藏该来源的回退块。

##### 10.15.10 已确认决策（2026-11-18，2026-11-19 增补）

2026-11-18 用户确认：胶片采用客户端逐块解码、无服务端代理/雪碧图；其余按推荐值确认（含 10.15.2.4 的全部常量）。2026-11-19 用户确认图片片段缩略图条（决策 9）；实现已完成（工作区未提交，见「当前状态」）。以下为确认后的决策记录。

1. **范围**：本轮只改视频片段胶片、图片片段缩略图条与预览画幅/预设；不改卡片/素材箱，不改导出流程与编码实现（导出仅随当时的 9 预设扩展码率档位；当前预设集合与码率口径以 10.17 为准）。（2026-12-06 起「预览全屏」非目标由 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §7 取代；其余不变。）
2. **胶片内容源**：缩略图基线为代理派生的统一雪碧图（`sprite.storyboard`）；雪碧图未就绪、读取失败或采样密度不足时按 10.15.3.6 回退客户端 Mediabunny `CanvasSink` 解码 `proxy.scrub` 代理，回退参数为 63 块、64px 解码高、JPEG 0.72、64 MiB 缓存、并发 1、可见才解码；代理未就绪/失败显示占位，手动降级后用原源。2026-12-12 用户确认将原「不使用服务端雪碧图/代理」修订为「使用代理、不用雪碧图」，用于消除胶片条对原源的重复整段读取；2026-12-13 用户确认统一雪碧图方案（`timeline-sprite-filmstrip.md`），胶片条基线改为统一雪碧图、代理解码作为回退；同日单一代理编辑源确认后取消自动回退原源；其余参数不变。
3. **预览预算**：2560 长边 / 4 MP / DPR 2；不采用 4K 原生显示的 3840 长边 / 8.3 MP。
4. **画幅策略**：一次性「首视觉片段匹配」，不持久 auto；并列时按像素面积大者优先（1080p 优先于 720p），再按 `TIMELINE_PRESETS` 声明顺序；不采用即梦的持久 auto 模式。（2026-12-06 起 schema 已由 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §1.8 升至 v5，本条原「无 schema 变更」不再有效；画幅策略其余不变。）
5. **预设集合**：新增 4:3/3:4/3:2/2:3/2.39:1，保留 16:9 720p 作为显式低分辨率选项；不删除 720p、不增加 4:5。（已被 10.17 取代：删除 16:9 720p，分辨率改为导出档位。）
6. **控件位置**：保留头部预设选择，不移动到预览传输条、不新增预览全屏。（2026-12-06 起本条被 10.16/10.17 与 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §7 取代：预设已移入传输条，预览缩放/平移/全屏纳入。）
7. **视觉**：预览 padding 0、画布直角、胶片满亮度（移除 `p-4` 与 60% 暗化）；海报底图保留（10.15.3.4）。
8. **性能参数**：63 块/64 MiB/并发 1/120ms 预览防抖按上述值实现；长片段采样体验在实现后按 10.15.8.4 实测并记录长任务，调整另立修订。
9. **图片片段缩略图条**（2026-11-19）：图片片段块按与视频相同的块几何重复平铺同一张既有海报缩略图（即梦图片块 `fallback` 同构）；不按源时间采样、不逐块解码、不请求服务端方图或新 `?w=` 档位；块宽按源宽高比，不复制即梦的 360:360 方图裁切与留白（刻意差异）。依据见 10.15.11。

##### 10.15.11 证据与未验证项（2026-11-18，2026-11-19 增补，2026-11-27 证据分级修订）

已验证（即梦本地缓存包，只读）：

- 轨道缩略图不是雪碧图，而是逐块采样的 blob 帧条：块高 56px（全屏）/84px（节点），块宽 = 高度 × 媒体宽高比；`displayTileWidth = max(tileWidth, span/63)`；块时间 = `sourceStart + (tileStartPx/spanPx) × sourceDuration`；`CanvasSink.canvasesAtTimestamps` 解码，解码高 64×DPR（1–2），`fit: "cover"`，逐块 `toBlob("image/jpeg", 0.72)` 生成 blob URL；共享缓存按源身份/块尺寸/时间/采样模式，带引用计数、重试与释放；`IntersectionObserver` `rootMargin: 256px`；失败/未就绪回退海报，其中「启用提取但不可见」时最多 8 块均匀铺同一张 poster（见下方「失败回退」条目；此为缓存包代码事实，其视频片段运行时表现由代码推断、未在即梦直接走查，见该条目的推断标注）；有 `sampled/stale/degraded/fallback` 模式。
- 图片片段同样渲染缩略图条，且是「同图重复」而非时间采样：2026-11-17 全屏编辑器实测（`.claude/jimeng-fullscreen-layout.json`、`.claude/jimeng-fullscreen-detail.json`）3 个图片片段（5.0 秒、片段块 107×56、21.4 px/s），每块 `data-testid="timeline-clip-thumbnail-strip"`、`data-thumbnail-mode="fallback"`、`data-thumbnail-count="3"`，3 个 `<img>` 全部引用同一张 360:360 WebP 海报，`object-contain`、`width: 42px`、`left: 0/42/84px`；即梦图片块不按时间采样。
- 预览画框按 `ew(compositionAspect, containerAspect)` 填满预览区一条边（宽或高 100%），JS + `ResizeObserver` 写 width/height，画框 CSS 尺寸未观察到像素上限；渲染层/backing 是否有上限未验证。合成比例默认取首个视觉片段（视频显示尺寸/图片宽高），否则 16:9；预览条含比例选择，bundle 中发现 `1:1/4:3/3:4/16:9/9:16/2.39:1` 与含 3:2/2:3 的校验集合。
- 未验证：模块 25647（`n.I`）定义的确切 UI 比例数组未下载，不能据此断言完整的即梦 UI 列表；即梦的缓存/降级参数是否与所有账号/版本一致未验证；即梦 9:16 截图中的预览区像素为截图测量值，不是 DOM 实测。

与即梦的刻意差异（设计决策，不是未验证项）：

- **分块窗口**：即梦在存在视口时用 `span = min(clipWidth, 3 × viewportWidth)` 规划采样窗口，并在视口左右各保留 1 个视口宽 overscan，滚动时按窗口重规划；10.15 用完整片段宽度 + `IntersectionObserver` 懒加载，`displayTileWidth = max(tileWidth, clipWidth / 63)`，块数上限 63。后果是长片段（`clipWidth > 3 × viewportWidth`）在整个片段内都比即梦当前窗口稀疏（约 `63 × viewportWidth / clipWidth` 块/视口），即梦只在 3 视口窗口内采样并滚动重规划，本方案全片段均匀、不重规划且缓存有界；若用户要求视口密度对齐，需改 10.15.3.2 并重新评估缓存与重规划成本。
- **裁剪映射**：即梦把片段采样跨度重映射到源时间轴 `0..clip.out`（含被裁掉的头段，不含 `out` 之后的尾部）；2026-11-18 用户反馈后，10.15 曾采用同一源栅格语义（第 `i` 块采样源时间 `i × displayTileWidth / pixelsPerSecond`，边缘块可采样到 `in` 之前）。2026-12-05 用户反馈胶片与片段实际内容不对齐并回复「都调整吧」，改为片段起点锚定 + 块中心采样：块 0 从 `clip.in` 起排，采样 `clip.in + (i + 0.5) × displayTileWidth / pixelsPerSecond`，不再采样 `in` 之前的源帧；左侧裁剪会使整条胶片按新起点重排并重新采样（与即梦的保留块语义不同）。与即梦的剩余差异是 10.15 对整段片段均匀采样（不按视口窗口重规划）且 tick 向下取整。
- **缓存键**：即梦的帧缓存键不含 DPR 与 sourceUrl；10.15 的键包含解码尺寸（已含 DPR）与稳定的 `source.src` 存储 key，DPR 变化按新解码尺寸取块；签名 URL 刷新不改变 key，不保留「ready 条目指向旧 URL」的隐患。
- **失败回退（2026-11-27 修订，证据分级）**：即梦的失败回退分两级——① **已直接验证**：图片片段逐块铺同一张 poster（2026-11-17 全屏编辑器 DOM 实测，见上文「已验证」图片片段条目）；② **推断**：视频片段在「启用提取但不可见」时最多 8 块均匀铺同一张 poster，依据为缓存包代码的静态分析（见上文「已验证」首条），未在即梦登录态直接走查视频片段缺块场景；其运行时表现、逐块原位替换时序与是否共享同一海报 URL 均未经实时观察确认。10.15 现按 10.15.12 在缺块时也按块几何逐块回退（NLE 逐块）；2026-12-05 修订后回退来源优先复用同一条胶片当前解码计划中最近已解码块的 URL，只有没有已解码块时才使用海报（10.15.12.2），呈现形态仍与即梦的 fallback 对齐（对齐限于呈现形态，不等于行为全等）；不伪造 sampled 帧、不改变采样 tick/时间映射，也不做即梦的 `stale` 时间重映射。图片片段的重复海报条仍是显式设计（10.15.3.5），与视频回退块共用 NLE 逐块的呈现语义；图片条为同一海报 URL 的逐块 `<img>`，视频回退块按最近块/海报来源逐块，来源可不同。
- **图片块**：即梦图片块使用服务端 360:360 方图海报重复平铺（`object-contain`，非方形源在方图内留白）；10.15 按源宽高比取块宽、复用片段块既有 `?w=` 缩略图 URL，不请求方图、不做服务端裁切（10.15.3.5）。
- **预览上限与画幅**：即梦预览画框的 CSS 尺寸无上限（渲染层/backing 未验证）、画幅由首个视觉片段持久 auto 派生；10.15 以 2560 长边 / 4 MP / DPR 2 限制内存，画幅只做一次性匹配并持久化普通 `width/height`（10.15.4.2），不引入 auto 字段。
- **节点预览**：即梦节点内另有一套预览 surface，其宽度受 16:9 上限约束（`100 × min(1, aspect / (16/9))%`）；本仓库时间线只在全屏编辑器内预览，卡片仍是静态海报，10.15 不新增节点内预览 surface。

已验证（本仓库代码/只读调研，2026-11-18）：

- 片段内容高 56px（64px 行高 + 上下 4px 内缩），块内单张 `ResolvedImage` 海报、`?w=` 32–160、`object-cover opacity-60`（2026-11-27 起视频片段按 10.15.12 改为逐块封面回退；此处为当时实现证据）；视频 `?w=` 是服务端 ffmpeg 首帧 WebP（`-ss 0`），不是任意片段时间的帧（`TimelineTracks.tsx`、`resize-cache.ts`）。
- 视频源不持久化宽高，探测不读显示尺寸；`createTimelineSource` 直接展开探测结果；图片源持久化宽高（`model.ts`、`source-probe.ts`、`operations.ts`）。（历史证据；2026-12-06 起由 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §1.7/§10 取代：视频源持久化显示宽高，探测读取 display 尺寸。）
- 预览 backing 由 `previewCanvasSize` 固定 960 长边且不放大，canvas 属性同时充当 CSS intrinsic 尺寸；舞台 `p-4`、画布 `max-h-full max-w-full object-contain`；无 DPR 读取；图片 `?w=` 档位由 backing contain 宽度决定，当前最高 960。
- 10.14.2 的保留帧已实现于 `resizeCanvas`，但只覆盖合成尺寸变化；10.3.6 目前禁止面板开合改变画布内部像素尺寸；2.7 要求预设切换清空图片预览缓存，当前实现未执行。
- Mediabunny 1.61.4 提供 `CanvasSink.canvasesAtTimestamps`（`node_modules/mediabunny/dist/mediabunny.d.ts:811`，返回 `WrappedCanvas | null` 的异步迭代器）、`CanvasSinkOptions`（`:819-869`，width/height 必须为正整数，同时给 width/height 时必须给 fit，`poolSize` 为复用环形缓冲）、`InputVideoTrack.getDisplayWidth()/getDisplayHeight()`（`:2938-2950`，旋转/像素比归一）与 `Input.dispose()`（`:2487-2495`，取消在途读取/解码的唯一原语）；`WrappedCanvas` 定义在 `:5586-5593`，canvas 可能是 `HTMLCanvasElement` 或 `OffscreenCanvas`。导出已使用 `CanvasSink`（`export/render.ts:444`）。
- 时间线特性当前未提交（`git ls-files web/src/features/canvas/timeline` 为空，工作区为 `??`）。据此**推断**未部署到生产、不存在生产用户数据；这是 git 状态推断，未核查部署环境，列为未验证项。10.15 不升 `schemaVersion`，不会使当时已保存的时间线文档失效；仅本地走查项目可能含旧版本文档。（历史证据；2026-12-06 起文档版本由 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §1.8 升至 v5，v4 及更早整包拒绝。）

未验证/需实现前验证：

- 目标浏览器（Chrome/Edge）对签名 Range 源用 `Input` + `CanvasSink` 的 CORS/凭据行为、可解码格式覆盖与取消时的资源释放；现有导出路径可用不等于胶片路径的全部格式/签名组合可用。
- 63 块 × 长片段（180 秒）在低端设备上的解码耗时、长任务与缓存命中；4 MP/DPR2 backing 的逐帧填充成本与掉帧风险。
- 大预览区（2560×1440 及以上）下 4 MP 预算的视觉可接受度；是否需要在实现后改为 3840/8.3 MP。
- 即梦预览渲染层/backing 是否设置像素上限未验证；已验证的只是画框 CSS 尺寸无上限。
- 首个视觉片段自动匹配在「从素材箱添加无会话尺寸的旧视频」时不触发，需实现后走查确认提示/手动选择的可用性。
- 即梦比例控件的确切交互与完整预设数组；本文只采用已验证的比例集合与设计推断。（2026-11-19 用户截图显示即梦比例控件位于预览右下角、菜单带勾选；完整键盘与边界行为仍未逐项验证，见 10.16。）
- 生产部署与用户数据未核查：仅由时间线代码未提交推断不存在生产时间线文档，不能据此断言生产环境无相关数据；实现前如需确认，应单独核查部署与数据库。

##### 10.15.12 视频缺块封面回退（NLE 逐块，2026-11-27）

> 2026-11-27 用户反馈：视频片段从 10s 裁到 5s 再延长回 10s 时，超出基线订阅范围的区域显示一张连续大图，期望每个缺块都显示同一张封面。先讨论背景方案 B（单层 `repeat-x` 背景），随后对比 NLE 逐块实现，用户选择 NLE 逐块。本节取代 10.15.3.4.3 的「单张海报底图」、10.15.11 的「视频胶片始终以单张海报为底图」及相关「露出海报」表述，也不采用 B 方案的单层背景。2026-11-27 用户追加确认右把手从 3s 延长到 10s 时新增区域灰显的根因修复：裁剪预览胶片覆盖当前预览窗口，缺失槽位逐块回退，拖动中不新起解码；该修订同步替换 10.15.3.2.4、10.15.9 第 52 条中「保持基线订阅 + 整层平移」的旧口径。2026-11-28 用户确认根据即梦探测报告修复：胶片当前窗口几何实时变化，但海报 `?w=` 档位保持稳定，松手提交不插入旧草稿帧。状态「已实现」（2026-12-05 用户验收通过；实现随 04854473 提交并推送）。2026-11-27/28 版本与 2026-12-05 缩放补块/缺块占位修订均已纳入；缩放滑块相关的最近已解码块回退、真实 tile 原位替换与全程拖动走查证据见「当前状态」，其余未逐一走查的场景作为已知缺口保留。

1. **定义与槽位**：视频片段缺块回退不是独立背景层，而是与胶片 tile 同栅格的逐块回退（历史文档也称“封面回退”，但回退来源不再固定为海报）。当前显示计划（10.15.13.1，下称 `displayPlan`）的每个槽位同一时刻只渲染一个 `<img>`：该槽位没有可用解码 URL 时按第 2 条选择回退来源并渲染回退块；有 URL 时只渲染真实 tile。回退块与真实 tile 一一对应、共用同一 `left/width`（及该槽位对应的 `tick`），tile 就绪后原位替换，不叠加、不改变片段几何、命中结构或可访问名称。回退块不是该槽位的采样帧，不得写入该 `tick` 的缓存键、参与负缓存或冒充 sampled tile。
2. **来源与请求（2026-12-05 修订）**：回退块按以下优先级选择 `src`，不新增任何请求：
   - **最近已解码块**：从当前解码计划（防抖后的订阅计划；只读预览代次使用其只读缓存计划）已交付、且仍属于当前 `displayPlan` 的已解码 URL 集合中，按槽位 `index` 绝对差选择最小者；并列时取较小 `index`（左侧）。回退块复用该块的 blob URL，不获取新引用、不登记解码、不改变缓存键；多个缺失槽位可以共享同一个最近块 URL，不得使用已退订旧代的 URL。
   - **片段海报**：当前 `displayPlan` 没有任何可用解码 URL 时，使用片段块既有的视频海报解析 URL——`source.src` 存储 key + `?w=clamp(32,160,round(clipWidth))`，经 `useResolvedMedia` / `useFileAccessUrl` 解析；同一片段块只保留一个解析实例/地址，不按块宽另取 `?w=`。海报仍是服务端按视频首帧生成的 WebP；回退块只消费同一 URL，不打开视频源、不生成 blob URL。
   - **两者都不可用**：该槽位不渲染 `<img>`，只显示片段底色与角标；不得用灰色骨架、闪烁或单张拉伸海报代替。
   回退块共享的 URL 只来自上述两种既有来源，不新增 sharp/ffmpeg/Mediabunny 解码、缓存或服务端路由，不改变 10.15.3.1 / 10.15.3.3 的胶片解码与缓存契约。
3. **几何与临时计划**：回退块直接消费当前 `displayPlan.tiles` 的 `left/width`，块高 100%、`object-cover`，与真实 tile 完全同几何；不另算 `background-size` 或第二套块宽。`displayTileWidth`、63 块密度下限、裁剪预览当前 `in/out/width` 窗口、DPR/缩放换代全部沿用 10.15.3.2 / 10.15.3.3；裁剪拖动按当前预览宽度排块，不再平移基线订阅层；同一片段块的海报 `?w=` 档位在会话内保持稳定，不随拖动的逐像素宽度变化重新解析。当前 `displayPlan` 为空（无视频轨、不可解码、尺寸未知或无可用帧）时，用 `planPosterStrip` 的纯函数几何生成临时逐块计划：以视频显示尺寸，缺失时以海报固有宽高作为源尺寸，块高 62px、`tileWidth = 62 × 源宽高比`、`displayTileWidth = max(tileWidth, clipWidth/63)`、从片段左边缘起排、块数 ≤63；临时计划按实时 `clipWidth` 生成，不等待 150ms 防抖（10.15.13.1）。海报固有宽高由唯一探针的 `naturalWidth/naturalHeight` 读取，仅作会话状态、不持久化；就绪前不渲染回退块，只显示片段底色/角标，不以单张拉伸海报代替。胶片元数据就绪后切换到精确的 `displayPlan`；已有解码块按第 2 条优先参与回退，海报 URL 保持不变，不重新请求海报。
4. **覆盖范围**：未就绪、单块失败、离屏、裁剪预览向外延长、裁剪提交后的重订/补解窗口、缩放/DPR 换代、导出挂起且无 tile 的槽位，都按第 1 条渲染回退块。缩放拖动中当前宽度新增的槽位必须由 10.15.13.1 的实时显示计划立即排块，并按第 2 条优先由最近已解码块覆盖；不得出现无 tile 的灰带或整层卸载。裁剪拖动新增槽位仍按当前稳定海报 URL 逐块覆盖，不新起解码；提交首帧必须沿用拖动中已显示的块或同槽位回退，不得先恢复旧草稿几何。导出挂起时已有 tile 仍按 10.15.3.3.3 / 10.15.5.4 保持可见；有 URL 的槽位不得再叠回退块。
5. **解析、失败与重试**：片段块只保留一个不可见探针 `<img>`（1×1、`opacity-0`、`pointer-events-none`）负责海报 URL 的加载、`onError`、签名刷新与 `reloadToken` 重挂；回退块是纯装饰副本，不挂 `onError`；最近已解码块来源的 URL 已由真实 tile 持有，不重复记账。探针不可作为可见底图；海报 URL 不可用或加载失败时，只隐藏以海报为来源的回退块；仍有最近已解码块时继续用最近块回退，真实 tile 照常显示；按 5.10 处理，不回退原视频、不新增错误横幅或自动重试风暴。探针的 `onLoad` 同时提供临时计划所需的海报固有宽高。
6. **渲染与可访问性**：回退块位于胶片容器内，`alt=""`、`draggable={false}`、`decoding="async"`、内联 `left/width`、`h-full`、`object-cover`、满亮度，不得叠加模糊/灰度/半透明加载态；容器 `pointer-events-none`、`aria-hidden="true"`；不参与命中、可访问名称、焦点或 5.3 的媒体元素预算，不新增视频元素或胶片解码任务。不得遮挡时长角标、名称、裁剪把手、选中边框、播放头、换位浮层或裁剪预览。
7. **图片片段不变**：图片片段继续使用 10.15.3.5 的 poster strip（同一 URL 逐块 `<img>`），不回退到单张海报，也不引入视频回退组件。视频回退块与图片条共享逐块同几何的呈现语义（图片条固定同一 URL，视频回退按最近块/海报来源、各槽位可不同源），但视频回退块由显示计划或临时海报计划驱动、按解码 URL 缺失逐槽位替换；两者不合并实现，除非另立修订。
8. **验收**：① 10s→5s→10s 延长时，新露出区域按槽位显示回退块（优先最近已解码块，否则海报），不是一张连续大图或灰块；② 裁剪提交后的重订/补解窗口、离屏、单块失败、缩放/DPR 换代同样按槽位回退；③ 真实 tile 就绪后原位替换同槽位回退块，无叠加、无布局位移；④ 回退块与真实 tile 同 `left/width`，块数 ≤63，块宽大于源宽时按 `object-cover` 居中裁切而非拉伸；⑤ 不新增 `?w=` / sharp / ffmpeg / Mediabunny 请求或胶片解码，回退块只复用最近已解码块 URL 或稳定海报 URL，海报 URL 不随逐像素宽度变化；⑥ 图片片段 poster strip、视频胶片采样、导出冻结与可访问名称不回归；⑦ 回退块满亮度、不得模糊/灰度/半透明，`aria-hidden`、`pointer-events-none`，不遮挡既有控件；⑧ 胶片元数据未知时按海报宽高比生成临时逐块计划，就绪前不出现单张拉伸海报；⑨ 缩短松手与延长松手均不出现旧草稿、空胶片或海报整图中间帧；缩放拖动中不出现无 tile 的灰带。⑩ 缩放拖动期间显示计划按实时宽度排块、解码订阅仍 150ms 防抖；宽度变化且解码尺寸不变时不重挂整层、已有 `<img>` 与 URL 保留，新增槽位按第 2 条回退，密度下限/DPR/裁剪切点变化仍按新代次处理。
9. **确认与未验证**：状态「已实现」（2026-12-05 用户验收通过；实现随 04854473 提交并推送）。真实浏览器走查已完成：逐块回退与真实 tile 原位替换、最近已解码块占位与海报兜底、左裁剪对齐、DPR/缩放换代、缩放滑块全程拖动无灰带/整层闪动（2026-12-05，见「当前状态」）；长片段 63 块密度下限、离屏与单块失败、导出挂起、元数据未知的临时计划与 Image/Video 片段共存未在浏览器逐一走查，作为已知缺口保留，不影响本次验收结论。

##### 10.15.13 缩放期间胶片连续性与显示计划（2026-12-05，已实现）

> 2026-12-05 用户反馈拖动缩放滑块时，新补出的胶片块为灰色；要求按 A+B+C 先写 Spec（不改代码）。本节定义显示计划与解码计划分离、宽度变化不重挂、缺块回退来源优先级；缺块回退的槽位、探针、可访问性与来源优先级仍以 10.15.12 为权威，本节只修订其缩放覆盖范围、代次边界与显示计划口径。状态「已实现」（2026-12-05 用户回复「确认并实现」并于同日验收通过；实现随 04854473 提交并推送）；实现与浏览器走查记录见「当前状态」。

1. **显示计划与解码计划**：渲染使用**显示计划** `displayPlan`，按当前实时 `clipWidth` 同步生成；源元数据已缓存时与解码计划使用同一个 `planFilmstrip` 纯函数（同一 `clipIn/clipOut`、实时 `clipWidth`、源显示尺寸、有效 DPR、首个可解码帧），元数据未缓存时使用 10.15.12.3 的临时海报计划（同样按实时宽度）。解码使用**解码计划** `decodePlan`，按防抖后的宽度生成（`FILMSTRIP_ZOOM_DEBOUNCE_MS = 150ms`），采样、缓存键、单飞、引用与调度仍按 10.15.3.2 / 10.15.3.3。`onPlan` 只更新解码计划与订阅的 tick 集合，不得用较窄的解码计划替换显示计划；组件始终按 `displayPlan` 渲染槽位。显示计划只决定槽位与回退来源，不获取缓存引用、不登记解码请求、不改变缓存键、不写负缓存；解码只由解码计划触发。
2. **实时排块与防抖解码**：拖动缩放滑块时，显示计划在每次 `clipWidth` 变化后立即重排，新增/删除槽位同步反映；不得等待 150ms 防抖，也不得让新露出的区域保持无槽位（灰带）。解码订阅仍按 150ms 防抖后的宽度重订；防抖窗口内不因实时宽度新增解码请求、不取消已有请求、不改变缓存引用；停留超过防抖窗口后按新宽度重订并补解。缩放缩小时显示计划先减少槽位；解码计划的额外尾部块可以保留引用到防抖重订，但不得渲染到显示计划之外，重订后按 10.15.3.3 释放引用。缩放放大时新增尾部槽位按 10.15.12 回退；解码计划追上后，新 tile 原位替换回退块。
3. **重挂与代次边界**：整层重挂/清空 URL 只允许发生在以下代次变化：`src`、`clipIn`、`clipOut`、有效 DPR、解码尺寸（`displayTileWidth` 或 `decodeWidth`/`decodeHeight`，含密度下限跨阈值）变化。仅 `clipWidth` 变化且解码尺寸不变时，必须保留已有槽位的 DOM 身份、已显示 URL 与 `<img>` 元素；不得以 `clipWidth`/`requestWidth` 作为整层 key，不得因防抖重订而卸载重建已有块。同一代次内的宽度变化只更新 `displayPlan` 的尾部槽位与几何；未触发密度下限时，已存在槽位的 `index/left/width` 不变，采样 `tick` 随实时宽度变化（块中心时间随像素/秒变化），已显示 URL 按槽位 `index` 保留到新解码计划交付同槽位块时原位替换；该保留只表示显示连续性，旧 URL 不代表新 `tick` 的采样帧，tile key 必须稳定。代次变化时按 10.15.3.3 先卸载旧代块、缺失槽位按 10.15.12 回退，再按新几何订阅/解码；旧代 URL 不跨代复用。裁剪切点变化（10.15.3.2.3）仍立即换代；有效 DPR 变化立即换代；原始 `devicePixelRatio` 在钳制范围内变化不换代。临时海报计划切换到精确计划时，若 tick 映射或解码尺寸变化，按代次处理；若几何一致则保持同一海报 URL 与原槽位，不强制重挂。
4. **回退与可见性**：缺块来源优先级、海报探针、满亮度与可访问性以 10.15.12 为准；本节只要求缩放新增槽位在解码计划追上之前按该优先级回退，不得出现无 tile 的灰带、整层闪烁、骨架或半透明/模糊占位。离屏/导出挂起/裁剪预览的订阅与回退仍按 10.15.3.3.3、10.15.3.2.4、10.15.12；显示计划不得绕过观察器或只读缓存约束去新起解码。
5. **测试与验收**：纯函数：同一 `clipIn/clipOut` 下，实时宽度变化只增减尾部槽位，已有槽位 `index/left/width` 稳定、`tick` 可随宽度变化；密度下限跨阈值时 `displayTileWidth/decodeWidth` 变化并按新代次。组件：宽度变化且解码尺寸不变时，已有 `<img>` DOM 节点保持同一身份、URL 不丢失；新增尾部槽位优先用最近已解码块 URL，其次海报；没有已解码块时用海报；两者都不可用时不渲染；回退块不新增请求、不挂 `onError`、满亮度。组件：防抖后的解码计划到达时只替换新槽位，已有块不重挂；缩放缩小时不渲染超出显示计划的槽位；代次变化（src/in/out/DPR/密度下限）清空旧代 URL。真实浏览器：拖动缩放滑块 20–200 px/s 全程，已有胶片保持、新露出区域无灰带；松手后新槽位按 10.15.12 回退并在 tile 就绪后原位替换；控制台无新增错误。验收并入 10.15.9 第 52/57/59 条；本节不新增全局验收编号。
6. **状态**：本节「已实现」（2026-12-05 用户回复「确认并实现」并于同日验收通过，由用户确认标记）。实现、自动化与浏览器走查已完成并回写「当前状态」；代码随 04854473 提交并推送。

##### 10.16 预览比例控件、画框边界与传输条（2026-11-19）

> 2026-11-19 用户对照即梦全屏时间线截图确认三项调整：① 画幅比例控件从顶栏移到预览右下角；② 预览画框在舞台中必须有可见边界（能明显看出 9:16/16:9）；③ 传输条改为居中播放/时间、右侧音量的三段式。2026-12-03 用户要求预览列（舞台 + 传输条）整体使用 `components/ui/card` 的 `Card` 外层容器，沿用官方 Card 表层样式，仅覆盖全屏编辑器布局所需尺寸、padding 与 gap。本节取代 10.8.5.1 的「不新增画幅比例标签」、10.15.6 第 7 条的「本轮不移动预设控件」与 10.15.10.6 的「保留头部预设选择，不移动到预览传输条」；预设集合、自动匹配、画框/backing 计算、图片缓存清空、播放时钟与导出流程不变。预览缩放/平移/全屏由 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §7 定义，不在本节范围。状态「已确认」（用户 2026-11-19 选择「全部调整」，2026-12-03 追加预览列 Card；实现与验证记录见「当前状态」）。

1. 顶栏：`TimelineHeader` 只保留关闭、只读标题、导出/取消导出与保存；删除预设选择及其 `width`/`height`/`onPresetChange` props。顶栏不显示底部边框，背景色使用 `bg-background` 与 Resizable 工作区背景一致；关闭按钮用 shadcn `Button variant="ghost" size="icon-sm"` 放在右侧动作区末端（导出/取消导出按钮之后）。标题、保存、导出与导出期锁定行为不变。
2. 比例控件：位于预览舞台右下角（`absolute bottom-3 right-3`，层级低于顶部错误横幅与导出进度，z-10），按钮显示当前预设标签；点击打开向上展开（`side="top"`、`align="end"`）的单选菜单，列出当时的全部 9 个预设并在当前项显示勾选（当前为 10.17 的 8 项纯比例菜单）。切换仍调用 `setTimelinePreset`：一步本地历史，保持 10.15.4.2 的首次视觉片段自动匹配与预设切换清空图片预览缓存语义；导出中控件禁用。控件是预览覆盖层，使用固定黑色半透明底与白色前景（`web/AGENTS.md` 九.2），不新增圆角皮肤或「自动」模式；预览缩放/平移/全屏由 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §7 纳入，不在本节范围。（位置与样式已由 10.17 取代：控件移入传输条，改用 shadcn 主题控件。）
3. 预览列外层：预览列（含舞台与传输条）使用 `components/ui/card` 的 `Card` 作为根容器；沿用官方 Card 的 `bg-card`、`text-card-foreground`、`flex flex-col`、`border`、`rounded-xl` 与 `shadow-sm` 样式，仅因全屏编辑器布局需要覆盖 `gap-0`、`py-0`，并补充 `h-full min-h-0 w-full overflow-hidden`。`@container/preview-transport` 保持在 Card 根节点，传输条三段式容器规则不变；传输条不再使用顶部 `border-t`，预览舞台与传输条之间不显示内部分隔线。
4. 画框边界：预览舞台底色改为与画布黑底可区分的深色（`bg-neutral-900`），画布保持黑色并增加 1px 半透明白色描边（`ring-1 ring-white/15`）。不改变 `previewFrameRect` 的 contain 尺寸、padding 0 与直角规则（10.15.4.1 / 10.15.4.2.5）；描边不参与布局、backing、图片档位或导出计算。
5. 传输条：改为三段式网格 `[1fr auto 1fr]`。左格留空以保证中格真正居中；中格为播放/暂停按钮 + 当前时间（`text-sm` 前景色）+ `/ 总时长`；右格保留音频不可用/导出不支持警告与主静音/音量；缩放菜单与全屏按钮按 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §7.8 追加（全屏位于右格末端，比例/静音/音量相对顺序不变）。`@container/preview-transport` 窄容器规则按 10.17.5 执行（<560px 隐藏音量滑杆、<420px 再隐藏总时长与比例箭头、警告隐藏或截断），播放/时间的可用性判定与 10.8.5.7 不变，不得横向溢出。
6. 测试与验收：顶栏不再渲染预设选择；比例菜单位于预览舞台内、列出当时的 9 项、当前项选中、选择后触发一次预设变更、导出中禁用（当前 8 项口径见 10.17）；预览列根节点为 Card；画布存在描边且 CSS 尺寸仍等于 contain 画框；传输条播放/时间居中、右格音量存在；1024×768 与容器 <420px 不溢出；相关单测、类型检查、lint 与真实浏览器走查通过。

##### 10.17 比例控件入传输条与导出分辨率档位（2026-11-19）

> 2026-11-19 用户对照即梦编辑器截图（比例控件位于传输条音量左侧、控件只显示比例；分辨率在导出设置中选择，截图默认 720P）确认：① 画幅比例控件从预览舞台右下角移入传输条右格、紧邻静音/音量左侧；② 控件与菜单只显示比例，不含 720p/1080p 文案；③ 删除「16:9 720p」预设，分辨率改为导出时的会话选项（1080p 默认 / 720p）；④ 控件使用 shadcn `DropdownMenu`/`Button` 与主题 token，不再使用固定黑底覆盖层样式。本节取代 10.16.2（控件位置、覆盖层样式）与 10.16.5（相应验收）、10.15.10.5（保留 720p 预设）以及 10.15.6.11 与 6.2 的「按预设尺寸映射码率」；10.16.1（顶栏组成）、10.16.3（画框边界）与 10.16.4 的传输条三段式网格继续有效，右格组成按下述调整。状态「已确认」（用户 2026-11-19 选择「导出时选择分辨率」并要求比例控件使用 shadcn 控件）。

1. 比例控件：位于传输条右格、静音/音量组左侧；触发按钮使用 shadcn `Button`（`variant="ghost"`、`size="sm"`、主题 token），文本为当前比例（如「9:16」）并带下拉指示图标；点击打开向上、右对齐的 shadcn `DropdownMenu` 单选菜单，列出 8 个比例并勾选当前项；导出中禁用。切换仍走 `setTimelinePreset`（一步本地历史、首视觉片段自动匹配、预设切换清空图片缓存语义不变）。缩放菜单与全屏按钮按 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §7.8 追加：缩放菜单位于比例控件之后、全屏按钮之前，不改变比例→静音→音量的相对顺序；全屏位于右格末端。
2. 预设集合：删除 16:9 720p；保留 8 个比例预设 16:9 1920×1080、9:16 1080×1920、1:1 1080×1080、4:3 1440×1080、3:4 1080×1440、3:2 1620×1080、2:3 1080×1620、2.39:1 1920×804；中英标签只含比例。文档仍以 `width/height`（1080 档）保存合成尺寸；`parseTimelineData` 只接受这 8 个尺寸；不保留 1280×720 兼容（时间线特性未发布），含该尺寸的旧文档按非法尺寸拒绝。自动匹配与并列裁决不变（并列按像素面积、再按声明顺序；不再涉及 720p）。
3. 导出分辨率：点击「导出」先打开「导出设置」popover（shadcn `Popover` + `Select`，锚定导出按钮），在当前预设可编码的档位中选择分辨率：1080p 可用时为默认，否则回落到首个可编码档位（档位探测见第 4 条）；「确认」后关闭并开始导出，「取消」不导出。分辨率是导出时的会话选项，不写入时间线文档、本地历史、浏览器存储或剪贴板。
4. 输出档位：1080p 按合成尺寸原样输出；720p 等比缩放为 2/3（宽高取偶数；1920×1080→1280×720、1080×1920→720×1280、1920×804→1280×536、1440×1080→960×720、1620×1080→1080×720）。视频目标码率 1080p 3.5 Mbps、720p 2.5 Mbps，音频 128 kbps 不变。体积预检、编码能力检查、导出计划宽高、导出后二次体积校验与输出节点宽高均使用缩放后尺寸与档位码率。视频编码不强制硬件加速：能力探测（`canEncodeVideo`）与 `CanvasSource` 编码配置统一使用 `hardwareAcceleration: "no-preference"`，由浏览器在有硬件 H.264 编码器时选用硬件、无硬件时回退软件；禁止 `prefer-hardware`（Chromium 在无硬件编码器时将其判为不支持，且 mediabunny 不做内部回退）。探测使用与编码档位相同的宽高、文档 `fps` 与码率质量，探测与编码参数不得分叉（帧率口径见 `specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 7.3）。编辑器打开时的面板闸门按各导出档位逐一探测（缩放后宽高 + 档位码率），返回当前预设可编码的档位列表：导出设置只列可编码档位，任一档可编码即允许导出；「确认」导出时 `prepareTimelineExport` 按所选档位重新探测，不支持则按 `unsupported` 拒绝。编码配置只能经 `export/encoding.ts` 的 `createTimelineVideoSource` 构造，能力探测参数只能经 `timelineVideoCapabilityOptions` 产生，由架构约束测试锁定调用点。
5. 传输条窄容器：中格保持真正居中；容器 <560px 时隐藏音量滑杆（保留静音按钮）；<420px 时再隐藏「/ 总时长」与比例按钮的下拉箭头，警告区隐藏或截断，比例控件与静音按钮保留；缩放菜单可收为图标按钮或只显示百分比，缩放/全屏入口在窄容器仍可用且不横向溢出（全屏位于右格末端）；1024×768 与 640×768 下无横向溢出。10.8.5.7 的「约 <420px 隐藏主音量滑杆」由本条取代（右格加入比例控件后所需宽度增大）。
6. 测试与验收：模型为 8 个比例预设且 1280×720 被拒绝；720p 各比例缩放尺寸、码率与体积预估正确；比例菜单只列比例、8 项、当前项勾选、选择后触发一次预设变更、导出中禁用；比例控件位于传输条音量左侧；导出 popover 默认 1080p、可切 720p、确认才导出、取消不导出（档位列表来自按档位能力探测，只列可编码档位）；窄容器不溢出；编码配置回归单测断言探测与编码共用 `no-preference`，架构约束测试断言 `CanvasSource` 只在编码模块构造、探测只经共享 helper 且不存在 `prefer-hardware` 字面量；无硬件编码器环境（headless Chrome）与有硬件环境（headful Chrome）的真实导出均成功；相关单测、类型检查、lint 与真实浏览器走查通过。

> 2026-12-14 修订（已确认）：导出设置扩展为「分辨率 + 画质档位 + 自定义视频码率」，并在导出前显示预计大小；本节第 3、4、6 条的导出设置、档位探测与验收口径由 10.34 补充或取代，未提及部分继续有效。

##### 10.18 素材卡片提示与预览画框描边调整（2026-11-20）

> 2026-11-20 用户对照编辑器界面确认：① 左侧素材卡片内的图标操作不需要 Tooltip；② 中间预览画布不需要 1px 外框（观感差）。本节取代 10.8.2.7 中素材卡片操作的 Tooltip 壳要求与 10.16.3/10.16.5 的画布描边条款；面板头部上传入口、时间线工具栏与传输条的 Tooltip 在本节确认时不变。2026-12-02 用户追加确认上传入口也不需要 Tooltip，见 10.25。状态「已确认」（用户 2026-11-20、2026-12-02 明确要求）。

1. 素材卡片操作：添加/移除图标按钮不再包 `Tooltip`，禁用态直接使用禁用 `Button`，不再使用「外层壳保留 Tooltip」模式。`aria-label` 仍包含素材标签、动作与禁用原因（`timeline.actions.disabledReason`）；「已添加」角标与素材缺失警告图标继续作为可见禁用原因。卡片名称不设置原生 `title`（2026-11-20 用户追加确认）；警告图标的原生 `title` 保留。
2. 预览画框：移除画布 1px 描边（原 `ring-1 ring-white/15`），画布保持黑色直角，舞台保持 `bg-neutral-900`；`previewFrameRect` 的 contain 尺寸、padding 0、backing、图片档位与导出计算不变。
3. 测试与验收：素材箱组件测试继续断言卡片操作的 `aria-label` 与禁用态，卡片操作不再渲染 Tooltip，卡片名称不输出 `title` 属性；预览画布 CSS 尺寸仍等于 contain 画框且不再输出 ring 类；窄容器不溢出；相关单测、类型检查、lint 与真实浏览器走查通过。

##### 10.19 时间线编辑器原生 title 提示清理（2026-11-20）

> 2026-11-20 用户对照编辑器界面确认：轨道头等位置的默认悬停提示（如「视频轨 1」）不需要；不需要的原生 `title` 直接移除，确有补充价值的信息改用 `components/ui/tooltip`。本节取代 10.8.4.1 与 10.8.12.2 的「轨道名进入原生 `title`」、10.8.5.7 的「警告文本保留 `title`」、10.9.1 与 10.9.5 第 34 条的「长标题以原生 `title` 提供完整文案」、10.18.1 的「警告图标原生 `title` 保留」，以及 10.4.4 括号说明与 10.8.10 第 27 条中的同名 `title` 口径；工具栏、上传入口、分隔条等既有 Tooltip 在本节确认时不变。2026-12-02 用户追加确认上传入口不需要 Tooltip，见 10.25。状态「已确认」（用户 2026-11-20、2026-12-02 明确要求）。

1. 轨道头：默认轨道名（`timeline.track.video`/`audio` 生成的「视频轨 N」「音频轨 N」）不设置原生 `title`，也不包 Tooltip；静音按钮的 `aria-label` 继续包含轨道类型/序号与名称。仅当轨道存在自定义名称时，轨道头容器以 `Tooltip`（`side="right"`）展示完整标签（「视频轨 N 自定义名」），不常驻显示文本。
2. 顶栏标题：非空 `data.label` 以 Tooltip（`side="bottom"`）提供完整文案；空标题回退的「未命名时间线」是可见默认文案，不提供任何悬停提示。标题仍为只读，改名入口不变。
3. 检查器片段来源名称：存在来源时以 Tooltip（`side="left"`）提供完整名称；来源缺失时显示「素材缺失」文案，不提供提示。
4. 素材卡片缺失警告图标：由原生 `title` 改为 Tooltip（`side="top"`），保留 `role="img"` 与 `aria-label`；图标不再使用 `pointer-events-none`（否则无法触发 Tooltip）。卡片操作按钮仍按 10.18 不包 Tooltip。
5. 预览传输条「音频不可用」「导出档位不支持」警告：移除原生 `title`，警告文本始终以 Tooltip 提供完整文案（不检测是否截断）；窄容器隐藏/截断规则与 10.17.5 不变。
6. 实现与验收：时间线编辑器生产源码不得再出现内建 DOM 元素的 `title` 属性或 `setAttribute("title", …)`；组件 prop（如 `ConfirmModal title`）不受影响。新增架构约束测试 `timeline-native-title-contract.test.ts` 锁定该口径；组件测试覆盖默认轨道名无提示、自定义轨道名与截断标题/来源名称经 Tooltip 展示；传输条警告 Tooltip 由源码契约与真实浏览器走查覆盖（如无法稳定构造音频图不可用/编码不支持状态，在「当前状态」记录该缺口）。Tooltip 触发层不强制 `tabIndex`：补充性信息保持悬停可读，可操作控件仍使用带 `aria-label` 的 `Button`；相关单测、类型检查、lint 与真实浏览器走查通过。

#### 10.20 播放中用户定位暂停与播放态漂移收敛（2026-11-21，已确认）

> 2026-11-21 用户反馈：① 播放中点击轨道播放头应暂停预览（即梦行为）；② 偶发播放头前进、独立音轨正常但预览画面冻结，要求用预览走查确定根因并根因修复。已复现并确认：用户定位经 `TimelineEditor.seek` 只重锚时钟、不暂停；播放态漂移控制在单次 seek 延迟大于 `1/fps` 时形成「`seeked` 后下一帧立即再次 seek」的自锁，画面停在旧帧，而播放头与不参与视觉门控的独立音轨继续；缓冲停顿也会触发同一路径。用户回复「修订并根因修复吧，即梦的实现方式是没有问题的」，确认按本节修订并实施。本节取代 5.5 第 5 条中「播放中定位继续播放」的隐含口径、5.6 的漂移阈值与收敛表述、10.12.7.6 中「未暂停的简单点击」对标尺定位的适用性、10.12.8.2 的「播放中 seek 随后由跟随继续」、10.13.1.1/10.13.2.3 的播放中显式 seek 场景与「音频与播放头不中断」表述，以及 10.14.1.1/10.14.1.2 的阈值与「`seeked` 后按最新时间校正」；10.9.4.2 的可绘制判定、10.13 的绘制不变量与 10.12 的跟随/可见性规则继续有效。状态「已确认」；实现与验证记录见「当前状态」，用户验收与 commit/push 仍须单独确认。

##### 10.20.1 用户显式定位

1. 播放中或 `play()` 启动中（`starting`）发生用户显式定位时，必须先暂停预览，再执行定位；暂停发生在第一次 `currentTime` 写入之前，播放头落在目标帧，音频停止。用户显式定位包括标尺按下与拖动、播放头手柄拖动、键盘 ←/→/Home/End 及经同一 seek 命令触发的定位。
2. 标尺/播放头按下即暂停，不等待 5px 拖动阈值；拖动会话随后在暂停态按 10.9.4/10.12.8 定位与确保可见。片段换位/裁剪的起拖阈值与「简单点击不暂停」规则（10.11.3.1 / 10.12.7.6）不变，且不适用于标尺/播放头定位。
3. 暂停由引擎统一执行：`TimelinePreviewEngine.seek(time)` 在 `playing` 或 `starting` 时先经内部停止路径结束播放循环、暂停元素并作废启动中的播放请求，再设 `pausedTime`、同步槽位并等待目标帧；`pause()` 走同一停止路径后按当前播放头重定位当前片段（校正速率伺服残余偏差）并调度暂停帧。调用方只需把界面播放态同步为暂停；不得在编辑器层复制「先 pause 再 seek」的分支。
4. 引擎内部定位（漂移修正、切点/预取、可见性恢复、`setData`）不暂停播放，继续按 10.20.2 与 10.13 执行。
5. 轨道区内的播放头竖线保持 `pointer-events-none`，点击轨道区仍执行轨道/片段选择、不定位；可交互定位区域为标尺与标尺内播放头手柄，与 10.10/10.11 的命中规则一致。本轮不新增轨道内播放头命中层。
6. 即梦参考：播放中点击/拖动时间线定位会暂停预览；本节采用该行为。未读取即梦实现代码，行为来自用户确认与验收口径。

##### 10.20.2 播放态漂移控制

1. 记误差 `e = element.currentTime - sourceTimeOfClip(layout, timelineTime)`，其中 `sourceTimeOfClip` 按 5.6 的源内换算并钳制在片段 `in..out`。`|e| <= 1/fps` 时不干预，元素按原生速率播放。
2. `1/fps < |e| <= 150 ms`：对视频槽使用播放速率伺服
   ```
   playbackRate = clamp(1 - e × 2, 0.9, 1.1)
   ```
   使元素逐步追上/放缓；误差回到一帧内后恢复 1.0。独立音频槽不做速率伺服（避免音乐变调），该区间内保持原生播放。
3. `|e| > 150 ms` 或缓冲恢复后的首次评估：经单飞定位重定位。目标为主时钟当前源内时间加上预测的 seek 延迟（每槽 EWMA，样本与补偿上限 1 秒，初值为该槽既往定位实测），并钳制在片段 `in..out`。元素 `seeking` 或在途目标未结算时不得再次写入 `currentTime`。
4. `seeked` 结算时记录实际延迟更新 EWMA，并在播放中设置至少 120 ms 的重定位冷却；冷却期内只允许速率伺服，不得再次硬重定位，必须先呈现可绘制帧。不得在同一帧先发起新 seek 再检查可绘制性；`seeked` 后由下一绘制帧按 10.13 呈现，残余误差由速率伺服或冷却后的下一次补偿定位收敛。
5. `readyState < 2`（缓冲/无当前数据）期间不得发起漂移定位，也不得以反复 seek 作为缓冲恢复手段；保留上一帧，数据恢复后按第 3 条重新评估。该期间主时钟、播放头与独立音轨继续。
6. 上述控制只作用于播放态；暂停态定位继续使用单飞、目标去重与 10.9.4 的目标帧门控，不做延迟补偿与速率伺服。
7. 稳态目标 ≤ 1 帧；定位/切点完成后 250 ms 内必须恢复连续绘制，且不得再次进入持续 seek。任何单次 seek 延迟（包括持续大于 1 帧）都不得形成自锁；延迟期间画布保留上一帧，`seeked` 后恢复绘制。图片层仍按主时钟直接绘制，不参与元素 `currentTime` 误差计算。

##### 10.20.3 测试与验收

1. 引擎测试：播放中 `seek` 立即暂停并定位（含 `play()` 启动窗口内 seek 作废播放请求）；慢 seek（延迟 500 ms）完成后冷却期内不再次 seek、恢复绘制；补偿后下一次定位目标包含实测延迟且最终收敛；缓冲 `readyState < 2` 期间推进时钟不写 `currentTime`；速率伺服使落后/超前元素分别加速/减速，回到一帧内恢复 1.0；暂停态定位测试与 10.13/10.14 既有门控测试不回归。
2. 组件/真实浏览器：播放中点击标尺、拖动播放头与键盘定位立即暂停，预览停在目标帧，音频停止；播放中内部重定位（切点、缓冲）不暂停，画面不冻结、独立音轨连续；慢解码/慢 seek 下画面在 `seeked` 后恢复而非停在旧帧。明暗主题与 10.12 跟随/可见性不回归。
3. 自动化检查串行执行：web `tsc --noEmit`、变更文件 ESLint、timeline 定向测试与 web 全量 Vitest 单 worker。
4. 已知限制：本轮不新增轨道内播放头竖线的可点击命中层；键盘定位与指针定位采用同一暂停语义（用户未单独提出键盘，按统一命令层处理）。

#### 10.21 素材卡片媒体悬浮预览（2026-11-23，已确认）

> 2026-11-23 用户提供即梦素材卡对照图，要求时间线编辑器的素材卡也具备鼠标悬停预览，并明确复用左侧抽屉的既有实现。用户同日确认实现。本节只改素材卡的悬浮预览呈现，不改时间线文档、素材添加/删除、探测、上传、预览引擎、导出、台账与剪贴板契约。状态「已确认」；实现与验证记录见「当前状态」。

1. 范围：时间线素材面板「素材箱」与「画布资产」两个标签中的双列媒体卡片。图片与视频卡片在悬停或键盘焦点时展示浮层媒体预览；音频卡片、缺失源、无可访问 `src` 或被探测/失败标记为不可用的卡片保持既有展示，不新增预览。
2. 复用：统一使用 `components/media/MediaHoverPreview` 及其 `ResolvedHoverMedia` / `HoverCardContent` 链路；时间线 feature 不实现独立 hover 状态、Portal、定位、访问地址解析、媒体解码、首帧门控或错误重试。预览延迟、位置、尺寸、碰撞避让、层级与重试沿用共享组件既有口径，不为时间线新增例外参数或样式分支。
3. 触发边界：预览只包裹卡片的缩略图区域，不包裹整张卡片。`已添加` 角标、缺失警告及其 Tooltip、时长角标、单行标题与添加/删除按钮的 DOM、可访问名称、禁用原因和可见性规则保持不变（10.8.2、10.18、10.19 继续有效）；操作按钮在浮层打开时仍可见、可聚焦、可点击。
4. 内容：视频使用受管源 key 的原媒体地址，预览由浏览器静音循环播放并在首帧准备后显示；图片使用共享组件的 400px 派生档位并在解码完成后显示。访问地址只在浮层首次打开后解析，关闭后保留解析态，避免重复悬停重复描述；未悬停的素材卡不得因预览新增描述请求。
5. 边界与清理：预览浮层由共享 Portal 渲染，不得被素材面板滚动容器或时间线编辑器 Dialog 裁切，也不得改变 240–360px 面板宽度下的卡片布局、产生文档横向溢出或遮挡卡片操作。标签切换、面板宽度调整、编辑器卸载与浮层关闭后不得残留媒体元素、事件监听或打开态；重新启用预览时不得恢复上一次悬停留下的打开态。
6. 测试与验收：组件测试锁定图片/视频卡片接入共享预览、音频与缺失源不接入、角标与操作按钮不受触发边界影响；共享组件既有延迟/解码/懒解析测试不回归。自动化按串行执行 web `tsc --noEmit`、变更文件 ESLint、timeline 定向测试与 web 全量 Vitest 单 worker。真实浏览器需走查两标签下图片/视频预览、音频无预览、操作按钮可点击、层级/碰撞、懒解析请求时机、重复悬停、折叠与卸载清理；未实际走查的项必须在「当前状态」标注为未验证。

#### 10.22 素材卡片即梦外观对齐（2026-11-23，已确认）

> 2026-11-23 用户先确认「素材卡片的样式也对齐一下（外观），用 shadcn」并允许新增 UI 文件；随后对照即梦素材面板截图明确：卡片应是 16:9 全出血媒体卡、音频为蓝灰底亮青峰值波形、无标题/meta 行，并补充「鼠标指针是手，放上去的时候右下角出一个加号（半透明黑色底色）」。用户回复「确认，开始实现」。本节取代 10.8.2.2/6/7/10 与 10.22 初版中「单行标签/使用次数文本、音频类型图标、媒体区+文字行的紧凑卡」口径，不改 10.21 的 hover 预览触发边界、素材数据、添加/删除、探测、上传、预览引擎、导出与台账规则；10.18/10.19 继续有效。2026-11-24 用户要求素材箱卡片也加「已添加」角标：沿用同一 `Badge`，仅在 `usage > 0`（源已被放到轨道、至少 1 个片段）时显示于左上角，`usage === 0` 不显示；画布资产标签的「已添加」仍只表示该源已加入素材箱，两者语义不同。2026-11-23 追加：用户反馈「添加和删除两个按钮太不明显，而且大小也不一致」，确认「统一并增强」；随后认为透明轮廓按钮「太丑了」，要求与即梦对齐；白色圆盘版本落地后仍反馈「还是太丑了，不要对齐了，直接用一个无边框的圆吧，你设计一下」，即梦对齐至此废止。最终采用单一 20px 无边框黑色半透明圆（`bg-black/40`，悬停 `bg-black/60`）、14px 白色图标（带 1px 黑色投影），以不可见 `after:-inset-0.5` 把命中区扩展到 24px；键盘焦点使用 2px 内嵌白色焦点环，禁用态 `bg-black/30 text-white/45` 且取消透明度叠乘。状态「已确认」。

1. 卡片几何：素材面板整体使用 `components/ui/card` 的 `Card` 作为外层容器，沿用 shadcn 表层与圆角、边框、阴影；全屏编辑器布局允许覆盖 `gap-0`、`py-0`、`overflow-hidden`，并补充 `h-full min-h-0 w-full` 尺寸约束（10.3.8 为该 Card 的唯一权威口径）。Resizable 面板宽度按 10.3.5 执行，且不存在折叠行为。每张素材卡仍以 `Card` 作为整张卡的根容器与完整 16:9 媒体画布，同样覆盖默认 `gap`、`padding`、阴影与可见边框，使用 `rounded-[10px]`、`overflow-hidden`、`cursor-pointer`、`group` 及 `focus-within` 可见态。卡片表面不引入渐变或额外阴影；仅底部 hover 操作遮罩按第 4 条使用黑色渐变。双列网格保持 `gap-2`，卡片宽度随 240/280/360px 面板自适应，不硬编码 160px；截图中的约 160×90 是 360px 面板下的目标观感。
2. 媒体内容：图片/视频占满整卡并保持 `object-cover`，视频卡仍以缩略图呈现；音频卡使用固定深蓝灰底与基于 `useAudioPeaks` 的亮青静态峰值波形，不创建 wavesurfer、媒体元素或播放控件；波形尚未就绪时保持空白，不用等幅静态条伪装。音频时长使用 `mm:ss`，不使用帧级时间码。图片没有时长角标。
3. 视觉层：`已添加`、时长与缺失警告继续使用 `components/ui/badge` 叠在媒体上；素材箱卡片的 `已添加` 仅按片段数 `usage > 0` 显示，表达「已放到轨道」，画布资产卡片的 `已添加` 仍按 `src` 匹配素材箱显示，表达「已加入素材箱」。媒体叠层沿用 `bg-black/55 text-white` 与等宽数字，警告保留 `role="img"`、`aria-label` 与 `Tooltip`。标签与 meta 不再渲染为可见文本行；可用 `sr-only` 保留可访问文本，素材名称继续进入按钮 `aria-label` 与 hover 预览 `name`。不恢复原生 `title`，不用 Tooltip 替代名称提示。
4. 操作区：添加/移除继续使用 `components/ui/button`，默认隐藏；hover/`focus-within` 时先在卡片底部显示一条横贯整卡宽度的黑色渐变操作条（从透明过渡到底部约 `bg-black/55`，高度为卡片高度的 30%，并设置 `min-h-6`（24px）下限），两个圆形按钮叠在该条右侧之上。操作条不包含可见文字，不改变媒体内容，且随卡片 `overflow-hidden`/圆角裁切；`已添加` 与缺失警告仍独立显示在左上角，警告置于「已添加」下方（`left-1 top-9`），不被操作条覆盖。添加与移除统一为单一 20px（`size-5`）无边框圆按钮（`bg-black/40 text-white`），图标统一 14px 白色并带 1px 黑色投影；不使用内层圆盘、可见边框、ring 轮廓或主题 token 背景。按钮通过不可见 `after:-inset-0.5` 伪元素把指针命中区扩展到 24px（布局尺寸仍为 20px），操作条 `gap-1.5 pr-1` 保证两个扩展命中区之间保留非交互间隔；悬停 `bg-black/60`，禁用 `bg-black/30 text-white/45` 并保持可见。键盘焦点使用 `focus-visible:bg-black/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/90`，避免外环被卡片圆角裁切；保留 `aria-label`、禁用原因与焦点可见性。该配色属 `web/AGENTS.md` 九.2 的固定黑白媒体叠层例外。移除源能力不得被删除，不得恢复为白色实心圆盘或主题色；操作区（含操作条）必须是 `components/media/MediaHoverPreview` 的兄弟节点，不得进入 HoverCard 触发层，禁用原因与 10.18「卡片操作不包 Tooltip」不变。
5. 测试与验收：组件测试锁定 Card 为全出血 16:9 容器、无可见标签/meta、音频峰值波形与 `mm:ss`、素材箱仅在 `usage > 0` 时显示左上「已添加」角标、缺失警告位于 `left-1 top-9` 且与「已添加」不重叠、底部黑色渐变操作条（含 `min-h-6`、`gap-1.5 pr-1`）、添加/移除均为单一 `size-5` 无边框 `bg-black/40` 圆按钮、14px 白色图标与投影、`after:-inset-0.5` 扩展命中区、2px 内嵌白色焦点环、两按钮类名一致、操作条默认隐藏并在 hover/`focus-within` 后可见、手型指针、操作按钮与 HoverCard 触发层分离，以及音频/缺失源/已添加状态不回归。自动化按串行执行 web `tsc --noEmit`、变更文件 ESLint、timeline 定向测试与 web 全量 Vitest 单 worker；真实浏览器需走查两标签、明暗主题、240/280/360px 宽度（按钮与扩展命中区不裁切）、hover 操作与预览共存，以及固定亮青波形与蓝灰底的对比度。

#### 10.23 时间线素材箱到轨道拖放（2026-11-24，已确认）

> 2026-11-24 用户选择先做「时间线素材箱 → 轨道」拖放，并确认本节交互规则；用户明确把异类轨道改为不可放置，其余按推荐默认值确认。本节状态「已确认」，确认前不实现的限制已解除，但实现仍需用户另行放行。本节显式取代：10.10 前言「不新增……素材面板拖放」中的拖放口径；10.10.3.3「本项目当前无素材面板拖放，只有 `+` 按钮添加」（降级为历史现状证据，不再是永久非目标）；10.10.3.4「C（素材面板拖入轨道）本次均不实施；C/D 需要另立规则」中的 C；10.10.5.3「不实施……或素材面板拖放」中的拖放部分；10.11.3.8「不纳入本次：……素材面板拖入轨道……」中的对应项。上述条款的其余内容继续有效，不整节作废 10.11.3。`application/x-octo-timeline-canvas-asset` 是即梦缓存证据，不是本项目 MIME。10.11.1、10.11.2.1、10.11.5.3、10.21、10.22 仍是唯一权威，本节只引用不改写。

> 2026-12-08 修订（已确认；用户先选择「两项都改」，后确认「确认，开始实现」：素材拖入定位建轨）：素材箱视频/图片素材的 HTML5 拖入接入可视覆盖层定位解析，不再只有顶部热区能新建视频轨。①悬停主轨行→仍按 10.23.3.5 序列插入；②悬停文本覆盖轨行→在悬停行上/下半区新建视频轨（上半在行上方、下半在行下方），不写入文本轨；③悬停同类视频覆盖轨：落点区间放得下→该既有轨按绝对起点精确放置，不推挤、不顺延其它片段；放不下（与任一既有片段重叠）→在悬停行上/下半区新建视频轨；④悬停音频区→不可放置；⑤轨道视口顶部 12/20px 热区→覆盖层最上层新建视频轨（既有）；⑥HTML5 拖入没有已抓取片段，新轨插入侧只按悬停行 `relativeY` 半区（3px 滞回），不按纵向拖动方向，也不使用 `direction`；⑦音频源仍只落在音频轨；底部热区追加到音频区末尾，行顶部热区按 10.32 在该行上方新建音频轨；类型匹配改为精确 `track.kind`，音频源悬停文本轨/视频轨一律不可放置（修复音频分支把文本轨误判为兼容的问题）；⑧新建轨与片段放置在同一 `draft.commit` 完成，失败零提交；选区/选中轨指向新片段与新轨，播放头不变；新轨目标只画覆盖层边界插入线，既有轨目标画落点标线。受影响条款：10.23.1.1/3、10.23.2.4、10.23.3.4/5/7/9、10.23.4.3、10.23.5.2/3/4/5/6、10.23.6 第 59/60/62 条、10.23.7 第 4 条（追加修订）。状态「已确认」（2026-12-08 用户确认「确认，开始实现」）。

> 2026-12-09 修订（已确认，主轨行顶部向上建轨）：素材箱视频/图片素材的 HTML5 拖入新增主轨行顶部 12/20px 热区——悬停该热区时按 10.24.3.6 在主轨正上方（覆盖层最底层）新建视频轨并放入，不再进入主轨序列插入；悬停主轨行其余区域仍按 10.23.3.5 序列插入。HTML5 拖入没有源轨，不适用主轨片段的源轨自身行纵向上移 5px 约束。插入线画在主轨行上缘；建轨与放置同一提交、失败零提交。受影响条款：10.23.3.4/5/9、10.23.4.3、10.23.5.2/5、10.23.6（新增第 66 条）、10.23.7。状态「已确认」（2026-12-09 用户确认「确认修订」），按本条实现。

##### 10.23.1 目标与范围

1. 目标：在时间线编辑器已打开的「素材箱」标签中，把一张已存在的有效素材卡拖到视频轨、文本覆盖轨或音频轨的时间位置，按落点时间向时间线加入该源的一个片段；视频/图片源悬停文本覆盖轨或放不下的视频覆盖轨时在悬停位置新建视频轨；结果与点击该卡 `+` 按钮同构，但插入位置由落点时间决定而不是当前播放头。
2. 拖源仅限 `web/src/features/canvas/timeline/editor/TimelineSourceBin.tsx` 中「素材箱」标签对应 `data.sources` 且未失效的卡片；「画布资产」标签、缺失/探测失败源不作为拖源。画布资产候选仍走现有 `+` 与探测/去重链路。
3. 落点仅限 `web/src/features/canvas/timeline/editor/TimelineTracks.tsx` 的视频轨/文本轨/音频轨泳道及其中的片段表面（视频/图片源在文本轨行只解析新视频轨位置，不写入文本轨）；标尺、轨道头、工具栏、预览区、检查器、`contentRef` 下方空白与面板空白处不是落点。片段自身的 pointerdown 拖动/裁剪语义不变。
4. 不新增多源批量拖放、跨编辑器拖放、已有片段跨轨拖动、素材重排、拖出轨道删除、文件拖入上传或新上传入口；不复用 `entities/asset.ASSET_DRAG_TYPE` 及其画布 `use-file-drop` 链路。

##### 10.23.2 不变量

1. 10.23 本身不改 `TimelineNodeData` / `TimelineSource` / `TimelineTrack` / `TimelineClip` 的类型与字段；时间线文档版本由 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §1.8 升至 v5，可视片段 `transform`/`opacity` 与视频源 `width/height` 的字段契约以该 Spec §1 为准。拖放不新增服务端字段、数据库迁移或台账字段；保存、撤销/重做、剪贴板、导出计划与文件引用台账契约不变。
2. 不改 10.11 的主轨序列模型、覆盖轨绝对 `start` 模型与音频轨自由 `start` 模型；不改素材去重、片段上限（现行 400）、1 帧下限与 `reportEditError` 错误文案；时间跨度按 `specs/canvas/timeline/canvas-timeline-model-revision.md` 第 1 节与 1.9，不设 180 秒预算。
3. 不改 10.21 的 `MediaHoverPreview` 触发边界与 10.22 的操作区兄弟节点结构、按钮可见性/焦点/点击语义；键盘用户继续使用 `+` 按钮，不宣称拖放具备纯键盘路径。
4. 一次成功的 drop 只产生一次本地历史，即一次 `draft.commit`；片段插入、首个视觉片段画幅自动匹配与新片段选中都在同一提交中完成。悬停、`dragover`、`dragend`、取消与失败路径零提交；视频/图片源按 10.23.3.5 的新轨目标建轨时，建轨与片段放置在同一提交完成，既有轨放置不创建轨道；音频源不因放置创建可视轨。
5. `dragover` 阶段不读取受保护的 `DataTransfer` 数据，只读 `types` 与本次活动会话；同源 drop 的真实载荷必须与会话一致，外部同名 MIME 且无本地会话的拖拽忽略，失败路径不提交。会话以本次起拖生成的 token 标识，过期清理不得误删新会话。
6. 若在 `interactionDisabled`（导出中）拖放，整链路拒绝且不改选区/播放头；播放中不主动暂停或恢复播放。

##### 10.23.3 业务规则

1. **起拖**：只在素材箱卡的缩略图媒体区起拖，以保护 10.21.3/10.22.4；添加/移除按钮、角标与 hover 浮层内容不起拖。起拖不得触发按钮点击，不得改变按钮焦点；浮层在拖拽期间不得继续遮挡轨道。`dragstart` 不改播放头、选区与草稿。
2. **载荷与机制**：使用 HTML5 DnD 与时间线内部专用类型 `application/x-leosa-timeline-source`，`setData` 只写当前素材箱的 `source.id` 字符串，`effectAllowed = "copy"`；不写 `text/plain`，不序列化源对象、文件、节点 ID 或 Node 数据。`dragstart` 同时建立 feature 内部活动会话，保存本次 token 与 `sourceId`；浏览器保护模式禁止在 `dragover` 读取自定义格式数据，因此 `dragover` 只检查 `types` 并从同会话取 `sourceId`，不得调用 `getData`。`drop` 才读取真实载荷，要求它与会话的 sourceId 一致，并按当前 `draft.data.sources` 校验 id；无本地会话的外部同名 MIME 拖拽忽略，不显示标线也不提交。`drop` 校验载荷后只由轨道侧清理标线；会话由起拖卡在 `dragend`（覆盖成功 `drop`、取消与 Esc）、禁用起拖与组件卸载时按 token 清理。文件、`ASSET_DRAG_TYPE`、URL 与其它类型不被消费，既有行为不变。
3. **落点秒数**：与标尺 seek 共用 `geometry.ts` 的 `secondsFromClientX` 换算，但使用**不以已提交跨度为上界**的形式（下界 0；可视内容按帧量化，音频按 tick 量化，`specs/canvas/timeline/canvas-timeline-audio-time-precision.md` 规则 2）；标尺 seek 仍按已提交跨度钳制，不适用本条的绝对起点扩展。内容层 `rect.left` 已反映横向滚动与缩放，不得再叠加 `scrollLeft`。绝对起点目标（覆盖轨、音频轨、新建轨）可落在已提交跨度之外，拖动中的内容宽、标尺与滚动上限按 `specs/canvas/timeline/canvas-timeline-model-revision.md` 1.9 的有效拖动跨度随候选终点扩展；主轨视频轨仍按 10.11.2.1 的插入下标，落点不产生主轨空隙，标线显示插入边界；主轨放置候选的有效跨度终点按插入位置 + 片段时长计算（不是指针时间），并随预览扩展。`rect` 缺失、`pxPerSecond <= 0` 或 `clientX` 非有限数时返回 `null`，不计算落点。
4. **目标轨**：视频/图片源落视频轨，音频源落音频轨；类型匹配以 `track.kind` 精确判断（可视源→`video`，音频源→`audio`），不得把文本轨视为音频兼容。音频源悬停文本轨/视频轨、视频/图片源悬停音频轨是不可放置目标：有效拖拽载荷在该区域不触发 `preventDefault`，`dropEffect` 为 `none`，浏览器显示禁止放置光标，drop 不执行且不产生错误通知；同类有效轨在 `dragover` 设置 `copy` 落点反馈。视频/图片源悬停文本覆盖轨行不是不可放置：按第 5 条在悬停行上/下半区解析新视频轨；悬停同类视频覆盖轨时先按第 5 条尝试既有轨，放不下再新建。放置路径不复用 `placeSourceClip` 的同类轨回退；既有轨放置使用精确绝对起点（覆盖轨）或序列插入（主轨），新轨放置在同一提交内建轨并放置；空轨或目标类型合法时按现有规则放置。视频/图片源悬停主轨行顶部 12/20px 热区时不是序列插入目标：按第 5 条与 10.24.3.6 在该行上方新建视频轨；悬停主轨行其余区域仍按第 5 条序列插入。音频源悬停任一条音频轨行顶部 12/20px 热区时不是落轨，按 10.32 在该行上方新建音频轨；悬停音频行主体仍按第 6 条落到该轨。
5. **可视轨**：主轨按 10.11.2.1 第 1 条，落点秒数只决定插入下标：插入第一个 `startTick(i) >= dropTick` 的片段之前，位于片段内部时插到该片段之后，末尾之后则追加；主轨片段之间不产生绝对空白，不写回派生起点。视频/图片源悬停主轨行顶部 12/20px 热区时不进入主轨序列插入：按 10.24.3.6 的主轨行顶部热区规则在主轨正上方新建视频轨并放入；HTML5 拖入没有源轨，热区进入即解析（不适用源轨自身行的 5px 纵向上移约束）；悬停主轨行其余区域仍按本条序列插入。覆盖轨按 `specs/canvas/timeline/canvas-timeline-model-revision.md` 4.4 以落点为绝对起点，允许空隙，并按同文件 1.9 的有效拖动跨度扩展，不把已提交跨度作为上界。视频/图片源悬停同类视频覆盖轨时，先按源在时间线上的完整时长（视频按源可用时长，图片默认 5 秒）检查落点区间 `[seconds, seconds + 时长)` 是否与目标轨任一既有片段重叠：不重叠→该既有轨精确放置，绝对起点为落点，不调用 `addClip` 的覆盖轨插入顺延，不移动其它片段；重叠→不推挤、不顺延，改为在悬停行上/下半区新建视频轨并在新轨按绝对起点放置。悬停文本覆盖轨行→不写入文本轨，在悬停行上/下半区新建视频轨。新轨插入侧只按悬停行 `relativeY` 半区（3px 滞回；上半→行上方、下半→行下方；主轨行顶部热区固定为主轨正上方）；HTML5 拖入没有已抓取片段，不使用纵向拖动方向；顶部热区仍为覆盖层最上层。新轨与片段放置在同一提交完成。视频/图片 `in = 0`、`out` 按源时长确定，不再按 180 秒剩余预算截断；图片默认 5 秒。
6. **音频轨**：按 10.11.2.1 第 4 条沿用 `addClip` 音频分支：`start` 为按 tick 域量化的落点秒数（`specs/canvas/timeline/canvas-timeline-audio-time-precision.md` 规则 2），不经过帧量化，重叠时追加到 `trackEndTicks`，最终 `start` 以回退后的结果为准；时长按源时长钳制，不设 180 秒上限。有效跨度至少覆盖最终 `start + duration`，松手不缩短；拖动标线只表示请求落点，不代表重叠回退后的最终起点。音频源悬停任一条音频轨行顶部 12/20px 热区时按 10.32 在该行上方新建音频轨，不进入本条的落轨/追加；悬停音频行主体仍按本条处理。
7. **提交与选区**：`drop` 走与 `+` 共用的内部添加入口 `handlePlaceSource`，并由 `source-placement.ts` 的放置事务统一完成落点/新轨解析、首个视觉片段画幅匹配与单次提交；可视源的新轨目标在同一提交内建轨并放置，既有覆盖轨目标按精确绝对起点放置；提交后选区与选中轨指向新片段及其实际落轨。播放头不移动、不主动 seek、不自动暂停或恢复播放。
8. **失败处理**：`source-missing`、`track-kind`、`clip-limit`、`too-short`、`overlap` 等沿用 `reportEditError` 与 `timeline.editError.<reason>`，不新增文案键；失败时草稿、选区、播放头、历史与保存状态均不变。
9. **提示**：既有同类有效轨道泳道显示一条落点标线，位置按第 3 条换算；新轨目标显示一条覆盖层边界插入线（悬停行上缘/下缘、主轨行顶部热区的主轨行上缘或视口顶部），不显示落点标线；标线/插入线只表示请求落点，不表示时间线空隙，也不因音频重叠回退而跳到末尾。音频↔可视异类轨不显示标线；视频/图片源悬停文本轨行按新轨目标显示边界插入线。音频行顶部热区的插入线画在悬停音频行上缘（内容坐标，随内容滚动）；音频底部热区仍画在内容底部。`dragover` 只对同源且同类的有效目标 `preventDefault`；离开轨道/编辑器、`drop`、`dragend`、取消与组件卸载时清理标线，不留残留监听或高亮。
10. **会话边界**：不复用 `startWindowPointerSession`；HTML5 DnD 的 `dragstart`/`dragover`/`dragleave`/`drop`/`dragend` 清理独立且仅限本次拖放。Esc 取消由浏览器 DnD 语义处理，不清选区、不关闭编辑器；既有 pointer 拖动/裁剪会话不受影响。

##### 10.23.4 异常与边界

1. 卡片在拖拽中被筛选隐藏、标签切换、源被移除或失效：drop 时按 id 校验失败，静默不提交；已显示标线仍须清理。
2. 拖到标尺、轨道头、工具栏、滚动条、`contentRef` 下方空白、轨道行盒外的空白或对话框外：不处理、不提交，不触发 seek、选轨或片段选择。
3. 异类轨、空轨、空时间线、仅音频轨或仅视频轨：音频源悬停可视轨、可视源悬停音频轨按 10.23.3 第 4 条禁止放置；视频/图片源悬停文本覆盖轨、放不下的视频覆盖轨或主轨行顶部热区按 10.23.3 第 5 条新建视频轨（不属于禁止放置）；同类轨按现有放置规则处理；目标轨缺失时按既有错误返回，不跨类型回退，不在音频区建可视轨、不在可视区建音频轨。
4. 片段数已到 400、源剩余不足 1 帧、音频重叠且目标轨无法追加：按现有错误码拒绝，不产生「看似插入成功但解析失败」的文档；绝对起点目标可越过已提交跨度，不按 180 秒拒绝。
5. 横向滚动、缩放、窄窗口、明暗主题与 240/280/360px 面板宽度下，落点与标尺一致，文档与对话框不产生横向溢出。
6. 浏览器原生拖拽被系统取消（Esc、`dragend` 无 `drop`）：不提交、不改选区、不留标线，不误报为失败。
7. 导出期间新发起的上传、添加与拖放一律拒绝；导出开始时已在途的探测/上传允许完成并按原语义提交，导出产物始终读取导出开始时的快照，不受其后提交影响。

##### 10.23.5 技术影响与测试组织

1. `source-drag.ts` 承载专用 MIME 与唯一活动拖放会话，`writeTimelineSourceDrag`、`getTimelineDragSourceId`、`readTimelineSourceDrag`、`endTimelineSourceDrag` 是唯一读写入口，会话只保存 token 与 sourceId，不保存 DataTransfer 对象；token 由起拖卡持有，`dragend`、禁用起拖与卸载时按 token 清理，轨道侧只清理标线。`TimelineSourceBin.tsx` 的缩略图媒体区接入 `draggable`/`dragstart`，仅在素材箱标签与有效源启用，按钮区域阻断起拖，拖拽期间关闭浮层遮挡；不改 10.21/10.22 的 DOM 层级与操作区边界。
2. `TimelineTracks.tsx`：轨道行接入 `dragover`/`dragleave`/`drop`，`dragover` 从会话取源，`drop` 从真实载荷取源并校验，复用 `contentRef` 与 `geometry.ts` 的 `secondsFromClientX` 同一换算口径（禁止复制第二套钳制/量化代码），按 `track.kind` 精确校验轨道类型；可视源悬停文本行或放不下的同类视频覆盖轨时解析行上/下半区的新轨目标并显示边界插入线，悬停主轨行顶部热区时解析主轨正上方的新轨目标并在主轨行上缘显示插入线，其余主轨区域与放得下的同类视频覆盖轨显示落点标线；音频源悬停音频行顶部热区时解析该行上方的音频新轨目标并在行上缘显示插入线，悬停行主体按既有音频落轨；有效目标 `preventDefault` 并设置 `copy`，音频↔可视异类或不可交互目标不 `preventDefault`、设置 `none` 并清除标线；不碰片段 pointer 会话与标尺 seek。`use-file-drop.ts` 放行时间线专用 MIME，不让画布容器抢走轨道的放置语义。
3. `TimelineEditor.tsx`：素材箱 +、画布候选与轨道拖放共用 `source-placement.ts` 的放置事务；`commitSourcePlacement` / `commitNewSourcePlacement` 通过 `draft.commitWithResult` 在提交内读取最新草稿并完成路径选择、放置与画幅匹配，成功时只产生一次历史、失败不产生变更；放置请求扩展为既有轨/新轨目标，可视源的新轨目标携带轨道类型与显示边界插入下标，音频源的新轨目标携带音频数组插入下标（底部热区取数组末尾），新轨用 `addTimelineTrackAt` 在提交内建轨后按绝对起点放置，既有覆盖轨按精确起点放置（不顺延），主轨仍按序列插入；上传批量同样在提交内按最新草稿重放。编辑器只负责入口禁用、错误上报、选区写回与批量收口，不在两个组件各写一套放置逻辑。
4. `model.ts`、`preview/`、`export/`、`persistence/`、`shared/canvas-clipboard-format.ts` 与服务端代码不改；`operations.ts` 只新增/调整素材放置所需的纯操作（覆盖轨精确起点放置、指定显示下标的建轨），不改 `addClip` 的既有 `+`/音频语义与 10.11 编辑语义；`draft.ts` 只新增原子提交入口（第 7 节第 10 条），不改历史/脏判定语义；专用 MIME 与 `sourceId` 只存在于本次交互。
5. 测试：`source-drag.test.ts` 覆盖保护模式下 dragover 无 `getData`、会话同源校验、drop 真实载荷与会话清理；`TimelineSourceBin.test.tsx` 覆盖起拖条件、载荷、会话建立/清理与按钮不起拖；`TimelineTracks.test.tsx` 覆盖滚动/缩放/边界换算、同类有效轨与异类禁止轨的 `dropEffect`/`preventDefault`/光标语义、片段上 drop 归其所在轨、视频源悬停文本行/放不下的视频覆盖轨时按行半区解析新轨目标与边界插入线、悬停主轨行顶部 12/20px 时解析主轨正上方新轨目标且行主体仍序列插入、放得下的视频覆盖轨精确放置不顺延、音频源悬停文本轨不可放置、音频源悬停音频行顶部热区按行上方插入音频轨而悬停行主体仍落该轨、标线唯一性与清理、导出中禁用、非本类型载荷忽略；`source-placement.test.ts` 以原子提交回调断言一次放置恰好一次历史提交、成功恰一次提交、失败不产生变更、同 tick 连续放置在前一次结果上重放、新轨目标建轨+放置一次提交与插入位置/选区、既有覆盖轨放置不推挤、`+` 与 drop 落点语义一致；`draft.test.ts` 覆盖 `commitWithResult` 的同 tick 顺序读取与无变化提交不写历史；`operations.test.ts`、`draft.test.ts`、`use-file-drop.test.ts` 及相关架构测试不回归。
6. 自动化按串行执行 web `tsc --noEmit`、变更文件 ESLint、timeline 定向测试与 web 全量 Vitest 单 worker。真实浏览器走查需覆盖素材箱 → 视频/文本行/音频轨、视频源在文本行与放不下的视频覆盖轨新建视频轨、放得下的视频覆盖轨不推挤、空轨/已有片段/重叠音频、滚动与缩放落点、撤销一步、播放头不变、明暗主题、1024/1557 宽度与导出中禁用；未走查项在「当前状态」标注。

##### 10.23.6 验收标准（接第 58 条）

59. 素材箱有效卡片可拖到视频轨/文本行/音频轨并新增一个片段；视频/图片源悬停文本行或放不下的视频覆盖轨时在悬停行上/下半区新建视频轨并放入，悬停放得下的视频覆盖轨时按绝对起点精确放置且不推挤其它片段；插入位置由落点时间决定且与标尺同口径；主轨仍首尾相接无内部空隙，覆盖轨按绝对起点允许空隙；音频轨 `start` 与重叠追加规则正确；一次 drop 产生一步本地历史，撤销一次恢复放置前状态。
60. 一次 drop 中画幅自动匹配、选区更新与（新轨目标的）建轨合并为一次 `draft.commit`，既有轨放置不创建轨道；悬停/`dragover`/`dragend`/取消不提交；失败路径零提交且草稿、选区、播放头与保存状态不变。
61. 拖源只来自素材箱有效源；「画布资产」、失效源、添加/移除按钮与非时间线拖拽不起拖或被忽略；`ASSET_DRAG_TYPE`、文件与 URI 拖拽不被消费，不新增上传行为。
62. 导出中禁用拖放；标尺/轨道头/轨道行盒外的空白/面板/预览区不接受 drop；音频↔可视异类轨显示禁止放置光标且不提交，视频/图片源悬停文本行按新轨目标显示边界插入线并提交建轨；离开轨道与编辑器后标线清理，无残留高亮或监听。
63. 产物文档为 v5；拖放新增片段写入默认 `transform`/`opacity`，不修改其他片段的视觉属性；视频源显示宽高由添加路径持久化；保存、撤销/重做、剪贴板、导出计划与台账计数的既有契约不变；相关自动化检查串行通过。
64. 真实浏览器走查覆盖滚动/缩放、24 px/s 与 200 px/s、400 片段上限错误提示与越过当前末端的绝对起点放置、音频重叠追加、异类轨禁止光标、明暗主题及 240/280/360px 面板宽度；落点与标尺一致且无横向溢出；未验证项在「当前状态」列明。
65. 音频素材悬停任一条音频轨行顶部 12/20px 热区时显示该行上缘的音频插入线，松手在对应位置新建音频轨并放入片段；悬停第一行顶部时新轨位于主轨下方，悬停其他行时位于该行上方；悬停行主体仍落到该音频轨并按既有重叠回退；底部热区仍追加到末尾；纵向插入位置不改变横向落点。
66. 视频/图片素材悬停主轨行顶部 12/20px 热区时显示主轨行上缘插入线，松手在主轨正上方新建视频轨并放入片段；已进入后向下 20px 内保持，超过后回到主轨行主体序列插入；HTML5 拖入没有源轨，不适用主轨片段的纵向上移 5px 约束；建轨与放置一步历史，失败零提交。

##### 10.23.7 已确认决策（2026-11-24）

1. **起拖机制与热区**：HTML5 DnD；仅缩略图媒体区起拖，保护 10.21/10.22 的悬停预览与操作按钮边界。
2. **专用 MIME 与载荷**：`application/x-leosa-timeline-source` + `source.id` 字符串，`effectAllowed = "copy"`，不写 `text/plain`；不复用即梦 MIME 或 `ASSET_DRAG_TYPE`。
3. **片段上 drop 语义**：按落点时间复用 10.11.2.1 插入下标，不切分被落中的片段。
4. **异类轨**：不可放置，`dropEffect = "none"`，显示禁止放置光标，不提交、不提示；不回退到同类轨，也不自动建轨。
5. **播放头与播放态**：drop 不移动播放头、不主动暂停/恢复；选区与选中轨切到新片段及其实际落轨。
6. **轨道行与标尺命中**：只接受轨道泳道（整行 70px，含片段外上下各 3px 留白）与片段表面；轨道行盒外的空白、标尺、轨道头和其它非泳道区域不接受 drop。
7. **标线语义**：只显示请求落点位置；音频重叠回退到末尾时标线不跳到末尾。
8. **范围确认**：只做「时间线素材箱 → 轨道」，排除「画布资产」标签；后续扩范围须重新确认探测竞态与「已添加」候选语义。
9. **2026-12-08 修订（已确认）**：素材箱视频/图片拖入改为覆盖层定位建轨：文本行/放不下的视频覆盖轨按悬停半区新建视频轨，放得下的视频覆盖轨精确放置不顺延；音频源维持音频区，类型匹配改为精确 `track.kind`。第 4 条中「异类轨不可放置」仅继续适用于音频↔可视；可视源悬停文本行属于新轨目标。其余 2026-11-24 决策不变。
10. **2026-12-09 修订（已确认）**：素材箱视频/图片拖入主轨行顶部 12/20px 热区时在主轨正上方新建视频轨，主轨行其余区域仍序列插入；HTML5 拖入无源轨，不适用主轨片段的纵向上移 5px 约束。其余 2026-11-24 与 2026-12-08 决策不变。

#### 10.24 已有片段同类跨轨拖动（2026-11-26，已确认）

> 2026-11-30 修订：10.24.1.3「多选片段跨轨非目标」仅就“多选整组跨轨不属于本节范围”被更新。单片段跨轨语义仍以本节权威定义。多选整组跨轨的组语义、视觉、原子提交与选区回写由 `specs/canvas/timeline/canvas-timeline-multi-selection.md` 定义：已确认的「修订：整组拖动、跨轨落地与拖动视觉」中未被取代的规则继续有效；用户已于 2026-11-30 确认「修订：OpenCut 式相对轨道层级跨轨」G1–G8，冲突时以该修订为准。本节不复制上述修订正文。
>
> 2026-11-30 第二次修订（用户需求，实现与验证中）：跨轨让位与放置语义调整为——①只有主轨参与时才让位/补位：目标为主轨时，主轨插入下标起的片段右移；源轨为主轨时，被拖片段之后的片段左移补位；②不涉及主轨的跨轨（覆盖轨↔覆盖轨）源轨与目标轨都不补位，目标轨必须精确放得下，放不下（重叠）即不可放置、松手零提交，不得顺延既有片段；音频跨轨维持重叠拒绝且两端都不位移；③跨轨拖动过程中浮层显示在目标轨：合法目标与同类放不下目标均定位到目标行（纵向位移 0），放不下时叠加不可放置反馈、不画标线、零提交；异类轨、行间隙/泳道外与新建轨热区仍留在源轨纵向跟手并显示对应反馈。受影响条款：10.24.2.2、10.24.3.2、10.24.4.1/2/4、10.24.6.4.1/4。范围仍为单片段跨轨；多选整组按 `specs/canvas/timeline/canvas-timeline-multi-selection.md` G1–G9 继续执行（G5 视觉不变）。
>
> 2026-11-30 第三次修订（已确认，实现与自动化验证已完成，待验收）：跨轨目标行增加行间隙滞回——单片段命中同类目标行后，指针进入该行相邻的 6px 行间隙仍保持该目标行，直到回到源轨、进入其他轨道或离开轨道视口；间隙内松手按保持的目标行提交（尚未解析目标行时，从源轨直接进入间隙仍无目标）。同时修复“目标轨与落点未变的去重分支把浮层引用退回源轨”的根因，避免纵向移动未改变落点时浮层被打回源轨；视频顶部新建轨热区收窄为视口顶部 12px（退出边界 20px）窄带，第一条轨道行主体稳定作为行目标；音频底部热区维持 28/36px。受影响条款：10.24.3.1、10.24.3.2、10.24.4.3/4。用户 2026-11-30 已指示“按推荐实现”，本修订转为「已确认」，实现与验证见 10.24.5 与文件末尾「当前状态」。
>
> 2026-12-02 第四次修订（用户选择「保留横线」并确认等高居中方案，已确认）：轨道行改为 70px 等高行盒（片段仍 64px，上下各 3px 居中），轨道头单元格同为 70px，行盒底部保留 1px 分隔线；移除原 6px 行间隙及第三次修订的“已命中目标行后间隙保持”滞回规则，整行 70px 均按行命中，轨道行盒外空白/标尺/轨道头无目标；音频新建轨插入线改贴内容底部（70N−2px，线自身 2px）。受影响条款：10.8.4.2、10.8.10 第 27 条、10.15 第 4 条、10.23.4/6/7、10.24.3.1/2、10.24.4.2/3/4、10.24.6.2.1、10.24.6.8.3、10.27 第 4 条。实现与验证见文件末尾「当前状态」。
>
> 2026-12-08 第五次修订（待确认，用户已选择「统一覆盖层」方向）：视频/图片片段与文本片段共用一套可视覆盖层定位插入模型；文本轨不再固定新建在最上层，可按拖放位置与视频覆盖轨交错分轨；音频保持既有规则。要点：①可视覆盖层 = 主轨之上的全部视频覆盖轨与文本轨，按 `data.tracks` 可视顺序底→顶排列，主轨固定最底；②已有可视片段（视频/图片/文本）拖动时，悬停不同轨的同类既有轨道且落点放得下仍落到该轨；悬停不同轨的同类轨道但放不下、或悬停异类覆盖轨行时，在悬停行上/下半区插入同类型新轨（异类行优先按本次拖动的纵向方向：向上→行上方、向下→行下方；纵向位移绝对值 <5px 时按悬停半区；同类但放不下只用悬停半区）；文本片段悬停主轨行时在覆盖层最底部（紧贴主轨上方）新建文本轨；③可视内容进入轨道视口顶部 12/20px 热区时在覆盖层最上层新建同类型轨，顶部热区由视频扩展到文本；音频底部热区 28/36px、音频区内重叠拒绝与音频片段/素材规则不变，可视内容进入音频区不可放置、不建轨；④新轨目标画覆盖层边界插入线，不预建空轨、不写草稿，浮层留在源轨，松手一步历史完成建轨与移动，源轨变空按空轨规则在同一提交删除；⑤悬停源轨自身仍按同轨移动语义（重叠拒绝），不因同轨放不下而建新轨；⑥横向落点仍按 10.11.3.10 锚定片段原始起点；目标为新覆盖轨/文本轨时按绝对起点写入，主轨仍按序列插入；⑦多选整组的新轨分配由 `specs/canvas/timeline/canvas-timeline-multi-selection.md` G6 按本节锚点解析结果执行，组语义不变。受影响条款：10.24.1.1/2/3、10.24.2.1/2、10.24.3.1/2、10.24.4.1/2/3/4、10.24.5、10.24.6.4.1/2、10.24.6.6.4、顶部 2026-12-05「建轨入口」说明；`specs/canvas/timeline/canvas-timeline-model-revision.md` §3 第 3/4/6/10/11 条与 `specs/canvas/timeline/canvas-timeline-text-track.md` 1.1/1.3/2.1/2.3/2.6、验收 2/3 同步修订；素材箱视频/音频素材的 HTML5 拖入（10.23）不在本次范围。状态「已确认」（2026-12-08 用户确认「确认修订」），开始实现。
>
> 2026-12-08 第六次修订（待确认，用户要求「增加向上建轨」）：音频区新增逐行顶部热区——音频片段、音频素材与多选音频成员可悬停任一条音频轨行顶部 12/20px，在该行上方新建音频轨；底部 28/36px 热区仍追加到末尾，音频行主体（素材落轨/重叠回退、片段跨轨/重叠拒绝）不变。本节第五次修订中「音频保持既有规则」的表述由本次修订按 10.32 更新；可视覆盖层定位插入仍不适用于音频。受影响条款：10.23.3.4/6/9、10.24.1.2、10.24.2.3、10.24.3.1/5、10.24.4，详见新增 10.32。状态「已确认」（2026-12-08 用户确认「确认修订」），按本节与 10.32 实现。
>
> 2026-12-08 第七次修订（用户实现后反馈）：向上建轨补充源轨自身行顶部与音频区上边界外溢——源轨自身行顶部热区按纵向向上 5px 起拖阈值解析，纯横向移动保持同轨；音频内容越过音频区上边界进入紧邻可视行后，20px 滞后带内保持同轨，越带后按音频区顶部建轨；更上方可视行与顶部热区仍不响应音频。多选音频整组同轨拖动启用跟手浮层。详见 10.32 的修订说明与 10.32.2 第 2/6 条；`specs/canvas/timeline/canvas-timeline-multi-selection.md` G5/G6 同步。状态保持「已确认」。
>
> 2026-12-09 第八次修订（已确认，用户 2026-12-09 确认「确认修订」）：主轨行新增顶部 12/20px 向上建轨热区。已验证现状（用户反馈 + 代码核对）：主轨片段向上拖动时，悬停主轨行只按既有主轨序列插入、悬停文本行按纵向方向新建在文本轨上方、视口顶部热区新建在覆盖层最上层，因此无法在主轨正上方（文本轨与主轨之间）新建视频轨；只有素材箱 HTML5 拖入悬停文本行下半区可达到该位置。本次修订：①可视内容（视频/图片/文本片段与文本面板条目）悬停主轨行顶部 12/20px 热区时，在主轨正上方（覆盖层最底层）新建被拖内容同类型轨；悬停主轨行其余区域仍按 10.24.2.2 序列插入（视频/图片）或 10.24.3.5 覆盖层最底层新建文本轨（文本，与热区结果相同）；②热区进入 12px/退出 20px，滞回只向下延伸，优先于主轨行主体；轨道视口顶部 12/20px 热区保持既有优先级；③正在拖动的主轨片段（含主轨多选组锚点）在源轨自身行顶部热区需纵向向上达到 5px 起拖阈值，纯横向移动保持同轨序列换位；④素材箱 HTML5 拖入按 10.23.3.5 采用同一热区，无源轨、无 5px 约束；⑤插入线画在主轨行上缘，新轨不预创建，建轨与移动一次提交、撤销一次恢复；多选整组按 `specs/canvas/timeline/canvas-timeline-multi-selection.md` G6 分配；音频不适用。受影响条款：10.24.1.2、10.24.3.1/5、10.24.4.3/4、10.24.5、10.23.3.4/5/9、10.23.4.3、10.23.5.2/5、10.23.6、10.23.7；`specs/canvas/timeline/canvas-timeline-model-revision.md` §3 第 3/9/11 条与新增「修订决策（九）」；`specs/canvas/timeline/canvas-timeline-multi-selection.md` R3 第 6 条、G6 与 G8。状态「已确认」（2026-12-09 用户确认「确认修订」）；实现完成并通过自动化验证与真实浏览器走查（Test 项目），用户验收待执行，证据见文末「当前状态」。
>
> 用户于 2026-11-26 明确要求“跨轨拖动”，并回复“全部按推荐确认”：只做已有片段在同类轨道之间拖动（视频/图片片段在视频轨之间、音频片段在音频轨之间），不做视频↔音频；视频按目标轨插入下标，音频按目标起点且重叠拒绝；片段音量/静音随片段，轨道音量/静音不随；异类轨不可放置；画布资产直接拖入轨道另立 Spec。本节状态「已确认」；用户已于 2026-11-26 另行放行实现。本节取代既有“已有片段跨轨拖动不做/需单独立项”的口径；受影响条款：4.2、10.1.3、10.8.1.2、10.8.2.2、10.10 前言与 10.10.5.3、10.11.3.2、10.11.3.8、10.11.7.3、10.15.6.3、10.23.1.4、10.23.5 后设计取舍及非目标中的对应表述；除跨轨能力外，上述条款其余内容继续有效。10.11 与 10.23 仍是各自主题的单一权威；本节仅引用其通用会话、几何与放置语义，跨轨特有的目标轨解析、源轨处理、落点边界、非法态和提交操作由本节自述。

##### 10.24.1 目标与范围

1. 目标：在已打开的全屏时间线编辑器内，把已有片段从所在轨道拖动到另一条**同类**轨道的合法时间位置；可视片段（视频/图片/文本）还可在悬停位置新建同类覆盖轨并落入；一次拖动产生一步本地历史。
2. 范围：任意同类轨道之间的视频↔视频（含图片片段）、文本↔文本，以及视频/文本片段按 10.24.3.5/10.24.3.6 新建同类覆盖轨；音频↔音频与音频行顶部/底部热区新建轨按 10.32（音频不参与覆盖层定位插入，行主体保持既有跨轨/重叠拒绝）；文本面板「默认文本」拖入按 `specs/canvas/timeline/canvas-timeline-text-track.md` 1.1 引用本节定位插入规则。素材箱视频/音频素材的 HTML5 拖入仍按 10.23 与模型修订第 3 节执行。不改变素材箱、源与文件引用台账。
3. 非目标：视频↔音频、文本↔视频/音频等异类跨轨落轨、画布资产或资产库资产直接拖入轨道、跨编辑器拖放、素材箱视频/音频素材拖入的定位插入（归 10.23 与内容放置规则）、音频区内的定位插入、轨道整体重排（检查器上移/下移仍为唯一入口）、键盘跨轨移动、文件拖入上传、数据结构变更或 schema 升级。定位新建覆盖轨属于本节范围，不等同于轨道整体重排。本节只定义单片段跨轨；多选整组跨轨见 `specs/canvas/timeline/canvas-timeline-multi-selection.md`「修订：整组拖动、跨轨落地与拖动视觉（已确认，2026-11-30）」R1–R8 与 G1–G9，本文件只引用，不复制其正文。

##### 10.24.2 业务规则

1. **源类型与目标轨**：视频/图片片段只能落在视频轨，文本片段只能落在文本轨，音频片段只能落在音频轨。可视片段悬停异类可视覆盖轨行时不会落到该轨，而是按 10.24.3.5 在该行上方/下方新建同类覆盖轨；可视片段进入音频区、音频片段进入可视区仍不可放置，显示禁止落点反馈，不提交、不提示、不回退到其他既有轨。类型匹配约束仍归 10.11.1，异类既有轨不可放置仍归 10.23.3.4（可视片段悬停异类可视覆盖轨行按前述改为新轨目标，不属于不可放置）。
2. **视频/图片跨轨；文本按覆盖轨规则**：落点秒数按 10.11.3.10 以被拖片段原始起点 + `deltaPixels` 计算并吸附，不得直接取指针位置（`secondsFromClientX(lastClientX)` 只适用于没有已抓取片段的素材箱拖入）。主轨序列插入只适用于视频/图片片段；文本片段没有主轨目标，悬停主轨行时按 10.24.3.5 在覆盖层最底部新建文本轨。目标是主轨时，插入下标为第一个布局起点 `>=` 落点（帧量化后）的片段位置：落点恰在片段内部时插到该片段之后，恰在片段起点时插到该片段之前（与 10.11.2.1 第 1 条同一边界语义），落在末尾之后则追加，空轨插入 0；取位只看落点、不读取播放头，因此不存在按播放头取位的同轨添加特例。单片段与多选整组从其他轨落入主轨必须共用此插入槽位规则：多选以组锚点落点求同一槽位，组内相对时间偏移和顺序保持不变，不以整组首尾边界或邻段中点改写跨轨落点槽位（同轨主轨 G9 的邻段中点换位规则不因此改变）。目标是覆盖轨或文本轨时，二者都没有序列语义，直接以落点为绝对 `start`（`specs/canvas/timeline/canvas-timeline-model-revision.md` 4.4；对应 `placement.start`），允许空隙，不使用插入下标；视频覆盖轨与文本轨共用可视覆盖层，文本片段不得写入视频轨、视频/图片片段不得写入文本轨。悬停不同轨的同类覆盖轨/文本轨目标必须精确放得下：落点区间 `[start, start + 时长)` 与目标轨任一既有片段重叠时改为按 10.24.3.5 在悬停位置新建同类覆盖轨（不再返回不可放置），目标轨既有片段不得顺延或右移，其余片段的绝对 `start` 保持不变；悬停源轨自身或回到源轨时仍按同轨移动规则拒绝重叠。目标为主轨时按序列插入并 reflow，目标轨其余片段随插入下标右移。源轨移除后按 10.11.1 的序列派生或覆盖轨空隙规则补齐/保留；目标轨保持自身模型。不设 180 秒目标轨总时长上限；拖动期间有效跨度按 `specs/canvas/timeline/canvas-timeline-model-revision.md` 1.9 扩展，向右越界时提交后文档跨度按最终放置结果扩展，不得在松手后再次增长；向左移动允许在提交时回收不再被内容占用的尾部空白。跨轨移动不改变片段总数，不触发 400 片段上限。拖动过程中的让位/补位预览按 10.24.6.4 执行（只有主轨参与时位移），提交结果与预览布局一致。
3. **音频跨轨**：落点秒数按 10.11.3.10 以被拖片段原始起点 + `deltaPixels` 计算并吸附，再按整数 tick 量化为目标轨 `start`（轨道时间，不是 `in`/源时间；`specs/canvas/timeline/canvas-timeline-audio-time-precision.md` 规则 2）；只按下界 0 钳制，上界使用 `specs/canvas/timeline/canvas-timeline-model-revision.md` 1.9 的有效跨度（至少覆盖 `start + duration`），不设 180 秒上限；目标轨重叠则拒绝，不自动追加到末尾。源轨移除片段后原位置留下空隙，其余音频片段的 `start` 不变，不左移补位。`start` 的 tick 量化与重叠判定复用 10.11 的音频操作语义，权威为 `specs/canvas/timeline/canvas-timeline-audio-time-precision.md` 规则 2、3。音频片段不参与 10.24.3.5 的覆盖层定位插入：悬停可视区或可视覆盖轨行不可放置、不建轨（越过音频区上边界进入紧邻可视行时按 10.32.2 第 6 条处理），仍只通过音频区既有轨、音频行顶部热区（10.32，含源轨自身行）与音频底部热区新建轨；可视片段悬停音频区同样不可放置、不建轨。
4. **属性归属**：片段 `volume`/`muted` 随被移动片段保留；目标轨的音量/静音不覆盖片段属性。
5. **提交与选区**：一次成功拖动恰好一次本地历史；失败或取消零提交；成功时选区与选中轨切到被移动片段及其目标轨。
6. **会话边界**：播放头位置不变；片段跨轨拖动越过 10.11.3.1 的起拖阈值只按 10.11 的片段会话规则暂停播放，不触发 10.20 的用户 seek 暂停语义，取消或提交后均不自动恢复播放。导出中（`interactionDisabled`）拖动/裁剪与播放头定位直接拒绝、播放头不变，片段选择仍按 10.11.7.14 保留；不复用素材箱 HTML5 DnD 的 `application/x-leosa-timeline-source` 会话；不新增跨编辑器拖放。

##### 10.24.3 交互契约

1. 移动模式起拖阈值按 10.11.3.1：水平内容位移 ≥5px 或纵向指针位移 ≥5px，越过任一阈值即进入拖动并暂停；不再要求先产生水平位移。纵向位移只用于起拖、目标轨道行/热区判定、覆盖层新轨插入侧别与浮层所在轨道，不参与水平落点或 `deltaPixels`。纵向以 `clientY` 所在轨道行矩形判定目标轨，片段表面归属其所在轨，浮层不参与命中。跨轨（命中行不是源轨）还必须同时位于泳道横向可视区与轨道区纵向可视区内：轨道头、标尺、工具栏与已滚出视口的行不解析为跨轨目标；这些可视区判定只用原始指针坐标，不参与内容位移计算。同轨换位/移动只按行命中判定，横向位移允许越出泳道（边缘自动滚动继续跟随）。轨道行盒（视频 70px、文本 31px、音频 56px，按轨道类型，见 10.8.4.2 与文本 Spec）内的整个纵向区间均按行命中，并返回相对行顶的 `relativeY`；标尺、轨道头、`contentRef` 下方空白与面板空白均为无目标。可视内容（视频/图片/文本片段与文本面板条目）的顶部新建轨热区为轨道视口顶部 12px 窄带（已命中后退出边界 20px），第一条轨道行主体按行命中、不参与顶部热区；音频底部热区维持 28/36px，音频不参与覆盖层定位插入；每条音频轨行顶部另有 12/20px 向上建轨热区（10.32），源轨自身行按 10.32.2 第 2 条的纵向向上 5px 约束解析（纯横向移动保持同轨）；主轨行顶部另有 12/20px 向上建轨热区（第 6 条），源轨为主轨时同样需纵向向上达到 5px 起拖阈值。落点回源轨视为同轨拖动，按 10.11 处理。跨轨落点按 10.11.3.10 计算：以被拖片段原始起点为锚点，加上同一个 `deltaPixels`（含滚动补偿与缩放），不得直接取原始 `pointerX` 或 `secondsFromClientX(lastClientX)`，以确保抓取偏移保持、静止指针在滚动后落点仍代表同一内容位置。落点同时用于主轨插入下标或覆盖轨绝对起点、插入标线、有明确起点的浮层位置和松手提交值。跨轨落点可越过已提交跨度，内容宽、标尺与滚动上限按 `specs/canvas/timeline/canvas-timeline-model-revision.md` 1.9 扩展；吸附参考线与浮层对齐按 10.11.3.10。
2. 同类合法目标显示插入/落点标线与可放置反馈；被拖片段浮层在跨轨时只切换视觉所在轨道，视频/文本覆盖轨与音频等有明确起点的落点把浮层水平位置显示在 10.11.3.10 的 `placedSeconds`（与插入标线和提交值同源），主轨跨轨与主轨序列重排仍以插入下标/标线表示落点、浮层保持跟手，源轨对应片段在同一位置保持挂载但以 `invisible` 隐藏，其胶片订阅与 `<img>` 不随起拖/跨轨/松手卸载，跨轨让位与源轨补位预览按 10.24.6.4 执行，被拖片段本身不写入目标轨；松手才按标线位置提交。常驻片段的视觉呈现（含胶片 `<img>`）提升到轨道行外、以 `clip.id` 为 key 的单一列表，跨轨提交只更新该呈现的 `rowTop`；轨道行内只保留带 `clip.id` 的命中占位块，承载指针命中、裁剪把手与放置目标。命中占位根节点只提供定位与命中，不绘制边框、圆角、阴影、选中框或背景色；裁剪预览时命中占位与呈现层同处临时层级（z-15），但只有呈现层绘制片段外观、占位块只让内部裁剪把手（z-10）盖住呈现层并保持可操作，避免裁剪时出现双层轮廓；选中与非法态使用单一 1px 状态边框，不在同一节点叠加 ring 或第二圈轮廓；裁剪切点变化仍由呈现层按当前预览 `in/out` 与片段宽度实时表现，胶片只读缓存并逐块回退，不平移基线订阅层。不得在常驻调用点用缓存快照或模块级交接替代呈现层实例稳定。浮层由轨道行外的单个稳定拖动层承载，其组件 key 只随片段 id 变化，不随阈值或目标轨变化；跨轨只改容器 `top`，指针位移只改浮层 `transform`，因此同一浮层实例、海报、胶片 `<img>`、只读订阅与缓存引用跨阈值与跨轨存活。单片段浮层的纵向位置只由容器 `top`（所属行）决定，不得叠加纵向指针位移；多选整组常驻片段的纵向跟手按 `specs/canvas/timeline/canvas-timeline-multi-selection.md` G5「视觉与交互（2026-11-30 修订：OpenCut 式跟手预览）」执行，两者不得混用。浮层块与提升呈现块必须共用同一几何口径：两者都写 `top`（浮层在 64px 容器内为 0）与 `height = TIMELINE_TRACK_HEIGHT`，浮层不得靠 `top-1/bottom-1` 内缩成 56px，也不得叠加降低对比度的整体透明度；只允许层级、状态边框与跟手位移不同，横纵尺寸和缩放必须相同。浮层创建时按源片段当前几何同步读取共享缓存快照并在同一渲染提交中绑定已缓存块，首帧即显示与源片段相同的块；相交观察器不得让稳定浮层在快照命中时延迟或卸载块。快照未命中或缺失块回退底层海报，不为浮层打开源或新起解码（10.15.3.2.4、10.15.9.52）。跨轨拖动过程中：命中同类既有目标行时，浮层容器定位到该行且纵向位移为 0；合法目标显示插入/落点标线与可放置反馈。音频目标重叠、或回到源轨自身发生同轨重叠时，浮层仍停在该行落点并叠加不可放置反馈，但不画标线、松手零提交；悬停不同轨的同类覆盖轨/文本轨放不下、或悬停异类可视覆盖轨行时，不再判为不可放置，改按 10.24.3.5 新轨目标显示边界插入线。可视内容悬停音频区、音频内容悬停可视区与非法时间显示不可放置反馈，浮层保持跟手并留在源轨（音频同样）；尚未解析目标时泳道外、轨道行盒外与不可建轨热区留在源轨并显示对应反馈；单片段命中同类目标行后移动到该行盒底部仍保持该目标行与浮层位置（10.24.3.1）。目标轨与落点未变的重复解析属于同一合法/非法落点，浮层必须保持在该目标行，不得退回源轨。新轨目标不吸附到不存在的行：浮层留在源轨，以边界插入线与可放置反馈表达。导出中不建立拖动会话，仅保留片段选择（10.11.7.14）。离开轨道、取消、组件卸载与会话结束时清理浮层、标线和所有监听，不残留监听或高亮。
3. 浮层、裁剪预览、播放头、裁剪把手、时长角标与片段选中态的层级和可访问命中结构继续按 10.11、10.15、10.21、10.22 执行；裁剪预览的胶片按当前预览 `in/out/width` 只读缓存排块，海报 `?w=` 档位保持稳定，松手提交不插入旧草稿帧；跨轨拖动不新增可聚焦元素或子元素。
4. 指针 `pointercancel`、窗口失焦、Esc、外部草稿变化及旧会话被新会话接管时，按 10.11.3.4/10.11.3.9 收口、校验权威底稿并恢复原状；新会话开始前先结束旧会话。
5. **可视覆盖层定位插入（2026-12-08 第五次修订，已确认）**：可视覆盖层由主轨之上的全部视频覆盖轨与文本轨组成。按 10.24.3.1 的整行命中取得行与 `relativeY` 后，按被拖内容类型（视频/图片→视频轨，文本→文本轨）解析：悬停不同轨的同类覆盖轨且落点放得下→该既有轨（按 10.24.2.2 的绝对起点规则）；悬停不同轨的同类覆盖轨但落点放不下→在该行插入同类型新轨，插入侧按 `relativeY` 相对行高（上半→行上方、下半→行下方）；悬停异类覆盖轨→在该行插入被拖内容同类型的新轨，插入侧优先按本次拖动相对按下点的纵向方向（向上→行上方、向下→行下方；纵向位移绝对值 <5px 时按悬停半区）；文本悬停主轨行→覆盖层最底部（紧贴主轨上方）新建文本轨（与第 6 条热区结果相同）；视频/图片悬停主轨行顶部 12/20px 热区→按第 6 条在主轨正上方（覆盖层最底层）新建视频轨；视频/图片悬停主轨行其余区域→既有主轨序列插入（不变）；可视内容悬停音频区→不可放置、不建轨；顶部 12/20px 热区→覆盖层最上层新建同类型轨；悬停源轨自身→按同轨移动语义拒绝重叠，不建新轨。新轨插入位置使用显示顺序语义：行上方=可视层级更高（`data.tracks` 中更靠后）、行下方=更低（更靠前）；顶部热区为覆盖层最上层，文本悬停主轨与主轨行顶部热区为覆盖层最底层。新轨类型只由被拖内容决定，不创建跨类型轨、不在音频区建可视轨、不在可视区建音频轨。新轨目标只显示一条覆盖层边界插入线（悬停行上缘/下缘或视口顶部）与可放置反馈，不预建空轨、不写草稿；浮层留在源轨纵向位置，水平位置按 10.11.3.10 的 `placedSeconds` 与提交值同源。松手一次提交完成建轨与片段移动；源轨变空按既有空轨规则在同一提交删除，新轨在提交后的可视层级与插入线一致。悬停目标在既有轨与新轨之间切换时，插入线/标线只随解析结果更新；行内半区边界使用 3px 滞回，避免在分界线附近抖动。音频片段拖动与音频素材拖入不套用本条：音频行主体保持既有热区与重叠拒绝，音频行顶部热区按 10.32 向上建轨；素材箱视频/音频素材的 HTML5 拖入仍按 10.23。

6. **主轨行顶部向上建轨热区（2026-12-09 第八次修订，已确认）**：主轨行盒顶部提供 12px 进入 / 20px 退出热区：未进入时指针位于行盒顶部起 12px 内进入；已进入后向下移动不超过行顶 20px 仍保持；超过 20px、进入其他行或离开轨道视口后退出。滞回只向下延伸，不向上一行延伸；热区随轨道内容滚动，横向只认泳道可视区。可视内容（视频/图片/文本片段与文本面板条目）命中该热区时，在主轨正上方（覆盖层最底层，与文本悬停主轨行的新建位置相同）新建被拖内容同类型轨；该热区优先于主轨行主体命中，主轨行自 12px 以下（已进入后自 20px 以下）仍按 10.24.2.2 的既有主轨序列插入（视频/图片）或 10.24.3.5 的覆盖层最底层新建文本轨（文本，与该热区结果相同）。轨道视口顶部 12/20px 热区（10.24.3.1）保持既有优先级：当主轨行上缘落在该视口带内时按顶部热区解析（新建覆盖层最上层），不按本条主轨正上方解析；无覆盖轨时两者插入位置相同（均为覆盖层最底层）。正在拖动的主轨片段（含主轨多选组锚点）在源轨自身行顶部热区仅在纵向向上位移达到 5px 起拖阈值时解析新轨；纯横向移动即使指针位于行顶 12px 内也保持同轨序列换位语义，不建新轨。其他轨片段与素材箱拖入没有该源轨约束：素材箱 HTML5 拖入按 10.23.3.5 采用同一热区，覆盖轨片段按本条位置解析。插入线画在主轨行上缘（内容坐标，随内容滚动）；新轨目标不预建空轨、不写草稿，浮层留在源轨纵向位置，松手一次提交完成建轨与片段移动，源轨变空按既有空轨规则在同一提交删除，撤销一次恢复。多选整组按 `specs/canvas/timeline/canvas-timeline-multi-selection.md` G6 分配；音频内容不适用本条，音频行顶部热区按 10.32。

##### 10.24.4 技术影响与验收

1. 操作层新增纯函数 `moveClipToTrack(data, sourceTrackId, clipId, target)`，目标为 `{ kind: "existing"; trackId; placement }` 或 `{ kind: "new"; trackType: "video" | "text" | "audio"; insertIndex; placement }`；`placement` 为 `{ kind: "video"; targetIndex?: number; start?: number }`、`{ kind: "text"; start: number }` 或 `{ kind: "audio"; start: number }`。主轨使用 `targetIndex`，覆盖轨/文本轨使用 `start`，音频使用量化后的轨道秒。新轨目标在同一提交内创建对应类型轨道、按可视插入位置换算 `data.tracks` 数组下标并写入片段；文本片段按绝对 `start` 写入且不携带 `sourceId/in/out/volume/retime`。校验源/目标轨道与片段存在、同类、主轨目标下标范围、覆盖轨/文本轨/音频 `start` 非负；不设 180 秒预算；目标轨缺失或非法按既有错误码零提交。批量入口 `moveClipsToTrack`（单片段跨轨预览与提交共用）对既有覆盖轨目标执行同一精确放置校验：任一成员与目标轨既有片段或其他成员重叠即返回 `overlap`、整组零提交，不顺延既有片段；多选整组的新轨分配按 `specs/canvas/timeline/canvas-timeline-multi-selection.md` G6 解析，可在一次提交内同时创建多条新轨；主轨目标继续按下标插入并 reflow。片段 `id/sourceId/in/out/volume/muted` 原样迁移，目标轨 `volume/muted` 保持原值并继续按 4.8 混音；跨轨移动不改变片段总数，不触发 400 片段上限；不改 schema 和文件引用字段。音频新轨目标使用音频显示边界换算出的数组下标（10.32），`addTimelineTrackAt` 扩展为支持音频（音频下标 0..`data.tracks.length`，可视轨仍要求位于主轨之后）；`TimelineMoveGroupPlacement` 音频新轨分支增加必填 `newTrackInsertIndex`，`moveMoveGroup` 按该下标插入整块音频新轨并保持来源层级单元的显示顺序，不再追加到数组末尾。
2. `TimelineTracks` 的拖动会话增加目标轨/新轨目标与目标位置状态、双轴命中（行命中返回 `relativeY`）、覆盖层定位解析（既有轨/新轨、插入侧别）、合法/非法反馈、跨轨浮层跟随、边界插入线与落点标线、清理；提交统一经 `useTimelineDraft` 的 `commitWithResult` 在提交时读取最新草稿，失败零提交，成功一次历史并写回选区；不以渲染快照覆盖已发布未渲染的提交。被拖片段的可视呈现由单个跨轨稳定的拖动层提升到轨道行外，拖动层在阈值跨越前不挂载；越过阈值时创建一次 `ClipBlock`，其 key 只含片段 id，不随目标轨变化，跨轨只改容器 `top`，指针位移只改浮层 `transform`。源轨的源片段在同一提交切换为 `data-drag-placeholder` + `invisible`，但仍留在原轨道位置并保持挂载，胶片订阅与已显示 `<img>` 跨起拖、跨轨与松手存活；跨轨不更换 key、不重建 `ClipBlock`/`TimelineClipFilmstrip`、不重新交接 URL，松手首帧由原实例直接恢复可见，不经过空胶片/海报态。常驻片段的视觉 `ClipBlock` 与行内命中 `ClipBlock` 分属两个独立列表：视觉列表挂在内容根、按 `clip.id` keyed 并按行顶绝对定位（不参与命中）；命中列表挂在轨道行、仅显示把手与可访问标签并接管指针会话；命中占位根节点不绘制任何片段视觉，包括背景、边框、圆角、阴影与选中框；裁剪预览时与呈现层同处临时层级，只为让内部把手保持可见可操作，不新增任何视觉外观。父级发布跨轨提交后，视觉呈现只改 `rowTop`，命中占位搬到目标行，胶片 `<img>` 与订阅不卸载。浮层胶片以 `cacheOnly` 订阅共享 runtime，并通过 `cachedPlan`/`cachedTiles` 在创建前同步读取当前几何对应的已缓存块，同一渲染提交绑定 `<img>`；`initialSnapshot` 让相交观察器在快照命中时立即视为可见，避免首帧海报闪烁或后续观察器回调卸载块。缓存快照只查条目表，不获取引用、不登记请求；正式订阅在 effect 中交接引用，缺失键保留海报。裁剪预览不冻结基线 in/out/width，胶片按当前预览窗口只读缓存排块、缺失槽位逐块回退，海报 `?w=` 档位保持稳定；松手先发布最终草稿再结束预览，避免旧草稿中间帧。拖动层在命中可放置的同类目标轨时显示于该行；音频重叠、回到源轨的同轨重叠等无效落点仍显示在该行并叠加不可放置反馈；覆盖层定位插入的新轨目标与轨道行盒外/泳道外/不可建轨热区留在源轨并显示对应反馈（新轨目标另画边界插入线）；浮层块与提升呈现块的 `width/height/top` 几何一致、无 `scale()`、无整体透明度衰减，只保留层级与选中/非法态差异；会话收口后恢复源片段呈现并卸载拖动层，释放引用只由该稳定订阅执行一次（10.15.3.2.4 / 10.15.9.52）。
3. 测试：操作层覆盖主轨插入/源轨补齐/目标轨后移、覆盖轨绝对起点与空隙、音频落点/重叠拒绝、异类轨拒绝、越界有效跨度与 400 片段总数不变；组件层覆盖水平/纵向起拖阈值、纯纵向拖动进入跨轨/热区、抓取偏移保持（抓取片段中点纯纵向移动时落点等于原起点、横向 N px 时落点按 N/pxPerSecond 平移）、跨轨/新建轨落点吸附（起点/终点双边）、0 下界、越界有效跨度、吸附参考线、同轨覆盖轨浮层与提交值同源、命中、非法态、取消/接管、导出中禁用、选区与播放头；编辑器层通过一次提交与撤销/重做断言一步历史。2026-11-30 追加（已由 2026-12-02 修订取代）：单片段命中同类目标行后进入行间隙保持目标与浮层并在松手提交、未解析目标时行间隙仍无目标、目标未变的去重路径不退回源轨、视频热区 12/20px 与音频 28/36px 边界。2026-12-02 修订：行盒底部（原行间隙位置）仍命中该行并在松手提交、轨道行盒外无目标；原行间隙滞回用例改写为整行 70px 命中用例。2026-12-08 第五次修订追加（已确认）：可视片段悬停不同轨的同类覆盖轨放不下→边界插入线并在上/下方新建同类轨；悬停异类可视覆盖轨行→新建被拖类型轨；文本悬停主轨→覆盖层最底层新建文本轨；顶部热区对文本生效；悬停源轨自身重叠仍拒绝；音频重叠与可视内容进入音频区仍不可放置；插入侧别按半区/纵向方向与 3px 滞回；建轨+移动一次提交、源轨空删除、撤销一次恢复；文本面板拖动共用同一解析。2026-12-08 音频向上建轨追加（已确认）：音频片段/音频素材悬停音频行顶部 12/20px 热区在行上方建轨、源轨自身行按纵向向上 5px 解析且纯横向不建轨、第一行与中间行的数组下标/插入线位置、底部热区仍追加、行主体跨轨与重叠拒绝不回归、多选音频块按显示顺序插入。2026-12-09 第八次修订追加（已确认）：可视片段与文本面板条目悬停主轨行顶部 12/20px 热区→主轨行上缘插入线与主轨正上方新建同类型轨；悬停主轨行主体→视频/图片仍序列插入、文本仍覆盖层最底层新建；主轨片段纯横向在源行顶部不建轨、纵向向上 5px 后建轨；已进入后向下 20px 内保持、超过后回落主轨行主体；覆盖轨片段悬停主轨顶部热区→主轨正上方新建视频轨（不再落入主轨序列）；素材箱视频/图片 HTML5 拖入采用同一热区且行主体仍序列插入、无源轨 5px 约束；视口顶部热区行为不回归；多选锚点为主轨片段时按 G6 分配；建轨+移动一次提交、撤销一次恢复。自动化按串行执行 web `tsc --noEmit`、变更文件 ESLint、timeline 定向测试与 web 全量 Vitest 单 worker。
4. 验收：① 视频与图片片段可拖到另一条视频轨，落点按 10.11.3.10 锚定片段原始起点并保留抓取偏移（纯纵向时等于原起点）；目标是主轨时插入下标由该落点推导且与标尺同口径、目标轨无缝无重叠，目标是覆盖轨时以落点为绝对起点、允许空隙；放得下时落到该轨，不同轨放不下时按 10.24.3.5 新建同类覆盖轨；② 音频片段可拖到另一条音频轨，目标轨 `start` 按同一锚定落点计算、重叠拒绝，不追加到末尾；③ 音频内容进入可视区、可视内容进入音频区、音频重叠等不可建轨目标不可放置且无提交；可视片段悬停异类可视覆盖轨行时按 10.24.3.5 新建同类轨，不落到该既有轨；④ 片段音量/静音随片段，轨道设置不随且继续按 4.8 混音；⑤ 一次拖动一步撤销，播放头位置不变，选区切到目标片段；⑥ 导出中禁用、取消/外部变化恢复；轨道行盒外的非泳道区域拒绝；行盒底部（原行间隙位置）仍命中该行并在松手时提交；⑦ 浏览器走查覆盖 2 视频轨 + 2 音频轨、明暗主题、1024×768 与 1557×745、缩放/滚动落点；⑧ 纯纵向拖动可进入拖动并命中跨轨/新建轨热区，不需要先水平移动；裁剪把手纵向移动不启动裁剪；⑨ 在无重叠顺延的合法落点上，跨轨/新建轨的插入标线、有明确起点的浮层与松手提交值横向一致，抓取片段中部拖动不再出现落点向指针跳跃；音频重叠落点仍不可放置、零提交；可视片段悬停不同轨的同类覆盖轨/文本轨放不下时按解析位置新建同类轨（既有片段不被顺延），悬停源轨自身重叠仍不可放置；只有主轨参与时才发生让位/补位；⑩ 拖动到已提交跨度之外时，浮层/标线/落点跟到候选位置，松手后文档跨度等于最终放置终点（无重叠顺延时即预览终点），不出现二次增长或回弹，取消后恢复；⑪ 吸附开启时可吸附起点或终点并显示参考线，关闭吸附无参考线/无目标吸附；同轨覆盖轨浮层显示吸附后起点；主轨序列重排不吸附；可视裁剪按 10.11.2.3 单边吸附（覆盖视频轨/文本轨排除自身，主轨排除源主轨全部片段），按住 Shift 临时关闭；⑫ 可视内容（视频/图片/文本）顶部新建轨热区统一为轨道视口顶部 12px（退出 20px）窄带，第一条轨道行主体按行目标命中；音频底部热区维持 28/36px；单片段命中同类目标行后纵向微小移动或移动到行盒底部时浮层保持目标行，不出现「贴上去又弹回」。⑬ 可视覆盖层定位插入：悬停不同轨同类覆盖轨放不下或悬停异类可视覆盖轨行时，在悬停行上/下半区（异类行优先按纵向拖动方向）显示边界插入线，松手在对应位置新建同类型轨并移入片段；文本悬停主轨行时在覆盖层最底部新建文本轨，顶部热区在覆盖层最上层；插入线、浮层水平位置与提交值同源；建轨与移动一步历史，源轨变空在同一提交删除，取消零提交；半区边界 3px 滞回无抖动。⑭ 音频区向上建轨：音频片段/音频素材悬停任一条音频轨行顶部 12/20px 时显示该行上缘的插入线，松手在该行上方新建音频轨并放入/移入内容；第一行顶部插入到主轨下方，中间行插入到该行上方；正在拖动的音频片段在源轨自身行顶部需纵向向上达到起拖阈值才解析新轨，纯横向移动保持同轨；越过音频区上边界进入紧邻可视行后，20px 内保持同轨、越带后按音频区顶部建轨；更上方可视行与顶部热区仍不响应音频；音频行主体、底部热区与可视/音频异区规则不回归。⑮ 主轨行顶部向上建轨：可视内容（视频/图片/文本）悬停主轨行顶部 12/20px 时显示主轨行上缘插入线，松手在主轨正上方（覆盖层最底层，即文本轨与主轨之间）新建同类型轨并移入内容；主轨片段在源轨自身行顶部需纵向向上达到起拖阈值才解析，纯横向移动保持同轨序列换位；已进入后向下 20px 内保持热区，超过后回到主轨行主体（视频/图片序列插入、文本覆盖层最底层新建）；覆盖轨片段与素材箱视频/图片拖入采用同一热区（素材无源轨约束），行主体语义不变；顶部视口热区、音频区与 10.32 规则不回归；建轨+移动一步历史，源轨变空同一提交删除，取消零提交。未走查项在「当前状态」列明。

##### 10.24.5 待确认事项与当前状态

用户已确认上述产品口径；本节原有规则状态「已确认」，2026-11-29 第三次修订的起拖阈值调整已由用户指示“确认并实现”确认，并已完成实现与验证；第四次修订的落点锚定与吸附已由用户指示“按推荐实现”确认，并已完成实现与验证（见下）。2026-11-29 第五次修订（拖动期间有效跨度与吸附可见性）已由用户指示“确认并实现”确认并放行实现，实现中（见下）。用户已于 2026-11-26 另行放行实现；用户验收、commit/push 与部署仍须分别确认。2026-11-30 第二次修订（跨轨让位仅限主轨参与、覆盖轨目标精确放得下、浮层显示在目标轨）已按用户需求实现并完成自动化验证，详见文件末尾「当前状态」；2026-11-30 第三次修订（跨轨目标行间隙滞回、视频热区收窄与去重回源根因修复）已由用户指示“按推荐实现”确认，实现与自动化验证已完成，详见本节记录与文件末尾「当前状态」；2026-12-02 第四次修订（轨道行盒 70px、片段 64px 上下居中、保留行底分隔线、移除 6px 行间隙滞回、整行 70px 命中）已由用户选择“保留横线”并确认等高居中方案，实现与验证见文件末尾「当前状态」；10.24 节状态保持「已确认」，未标「已实现」。2026-12-08 第五次修订（统一覆盖层定位插入）已由用户确认「确认修订」，转为「已确认」并开始实现；实现按本节、`specs/canvas/timeline/canvas-timeline-text-track.md`、`specs/canvas/timeline/canvas-timeline-model-revision.md` §3 与 `specs/canvas/timeline/canvas-timeline-multi-selection.md` G6 执行。2026-12-08 第六次修订（音频区向上建轨，10.32）已由用户确认「确认修订」，转为「已确认」并实现；10.32 状态「已确认」。2026-12-09 第八次修订（主轨行顶部向上建轨，10.24.3.6）已由用户确认「确认修订」，转为「已确认」；已按 10.24.3.6 完成实现并通过自动化验证与真实浏览器走查（证据见文末「当前状态」），用户验收待执行。

**实现与验证（2026-11-26）**

1. 已实现：`operations.ts` 新增 `moveClipToTrack`（同类校验、视频插入下标、音频量化/重叠拒绝、不设 180 秒预算、片段属性原样迁移）；`geometry.ts` 新增 `hitTestTimelineTrackRow`（实测行矩形、顶含底不含、6px 间隙与堆叠外无目标）；`TimelineTracks.tsx` 拖动会话增加双轴命中、目标轨合法/非法反馈、预览与清理，成功提交只经父级 `onCommitCrossTrackMove`；`TimelineEditor.tsx` 经 `applyEdit`/`commitWithResult` 一步历史并写回选区与选中轨。未改 schema、导出、剪贴板与服务端。
2. 自动化：web `tsc --noEmit`、变更文件 ESLint、timeline 定向测试（29 文件 / 470 用例）与 web 全量 Vitest 单 worker（271 文件 / 2490 用例）串行通过；操作层、几何、组件与草稿历史新增用例覆盖 10.24.4.3。
3. 2026-11-26 用户反馈「跨轨后片段像已放置、不能再拖」：根因为跨轨结果预览文档把片段搬进目标轨、浮层固定在插入点；目标视频轨为空时插入下标恒为 0，浮层横向不动。已改为跨轨不应用结果预览文档，源片段隐藏、浮层继续跟随指针，目标轨只画插入标线，`pointerup` 才提交；非法/异类落点保留跟手浮层并叠加无效态（音频同样），同轨换位与音频同轨预览不变。对应 10.24.3.2 已回写，组件回归覆盖浮层跟随、目标轨布局不变、标线位置、`pointerup` 前零提交与 Esc 恢复。
4. 浏览器走查（dev 预览，2 视频轨 + 2 音频轨）：视频空轨/片段内部/首位插入与浮层定位、目标轨无缝；音频合法落位、源轨留空隙、重叠拒绝；异类轨 `cursor-not-allowed` 与不可放置反馈且零提交；6px 行间隙与泳道外零提交；一次撤销恢复；播放头不变；播放中越过 5px 阈值暂停且提交后不自动恢复；24→37.5 px/s 缩放与 600px 横向滚动落点；明暗主题；1024×768 与 1557×745。走查结束放弃未保存草稿，节点数据未变更。该轮浮层定位对应固定插入点旧交互。
5. 未走查/待确认：导出中禁用由既有 `interactionDisabled` 组件用例覆盖，Esc/指针取消/窗口失焦/外部草稿变化/新会话接管由组件测试覆盖，均未做真实浏览器走查；用户验收未完成；尚未 commit/push。本节原有规则状态保持「已确认」；第五次修订为「已确认」，实现中；第三次修订的阈值调整、第四次修订的落点锚定均已实现并完成自动化与浏览器实测（见下）。

**2026-11-29 第三次修订（已确认，实现与验证已完成，待验收）**

用户反馈视频片段纯纵向拖动不能进入拖动、必须先水平移动才能出现跨轨/新建轨插入线；根因为 10.24.3.1 与 10.11.3.1 原约定只按内容空间水平 `deltaPixels` 判定 5px 阈值。第三次修订改为移动模式水平或纵向位移达到 5px 即起拖，纵向只参与起拖与目标轨/热区判定；裁剪保持水平-only。用户随后指示“确认并实现”，本修订已确认并完成实现：`DragSession` 增加 `startY`，`applyMove` 对移动模式按水平内容位移或纵向原始指针位移达到 5px 起拖，纵向不并入 `deltaPixels`；裁剪仍只按水平内容位移判定。自动化（串行）：`TimelineTracks.test.tsx` 125 用例、timeline 目录 32 文件 / 566 用例通过，web `tsc --noEmit` 与变更文件 ESLint 0 error；新增纯纵向 <5px 不起拖、纯纵向跨轨、纯纵向视频/音频新建轨、裁剪纵向不起拖等用例。真实浏览器（2 轨短列表）：视频片段从 y=728 纵移 2px 无插入线/浮层，继续纵移至 y=710（水平 0）起拖并出现顶部插入线（top 0）；Escape 后清理。跨轨纯纵向提交与溢出回退仍由自动化覆盖，未在浏览器复验。

**2026-11-29 第四次修订（已确认，实现与验证已完成，待验收）**

用户反馈移动片段时放置位置跟随鼠标、而不是素材起始位置，并指示参考 OpenCut。根因为 `resolveDropTarget` 对跨轨/新建轨直接取 `secondsFromClientX(lastClientX)` 作为片段起点，而浮层与同轨落点按 `startSeconds + deltaPixels / scale` 计算，两者相差按下点相对片段起点的抓取偏移，松手会横向跳动。第四次修订新增 10.11.3.10：移动落点以片段原始起点为锚点，使用 `placedSeconds = startSeconds + deltaPixels / pxPerSecond`，统一钳制到时间跨度、帧量化并按 `snapSeconds` 吸附（目标排除被拖片段自身；该上界已由第五次修订改为拖动期间有效跨度，第五次修订已确认）；跨轨/新建轨的目标下标、插入标线、新建轨起点、有明确起点的浮层水平位置与提交值共用该落点。主轨序列重排与素材箱 HTML5 拖入保持原语义。用户指示“按推荐实现”后转为「已确认」并完成实现。

实现与自动化验证（2026-11-29，串行）：`TimelineTracks.tsx` 新增 `resolvePlacedSeconds`（`snapSeconds(startSeconds + deltaPixels / scale, collectSnapTargets(...), scale, snapEnabled, spanSeconds)`），热区新建轨与跨轨落点统一改用该值；覆盖轨/音频/新建轨浮层按 `(placedSeconds − startSeconds) × scale` 对齐，主轨跨轨保持跟手。`TimelineTracks.test.tsx` 128 用例、timeline 目录 32 文件 / 569 用例通过；web `tsc --noEmit` 与变更文件 ESLint 0 error。新增/更新用例覆盖：抓取片段中部新建轨与跨轨落点为“原起点 + 内容位移”而非指针位置、纯纵向落点保持原起点、向左越界钳制到 0 且浮层与标线同源、跨轨吸附到目标片段起点、缩放后落点时间不变、滚动补偿只计一次（关闭吸附断言 65/30s）。

真实浏览器走查（运行中的时间线编辑器，未保存草稿，页面内合成 pointer 事件）：视频主轨首片段从片段中点 x≈131.6 按下，向左上方拖到 x=100、y=710（轨道视口顶部热区），水平内容位移 −31.6px。插入线按预期出现在轨道视口顶部；浮层保持片段起点 0s（`left: 12px`、`translateX(0px)`、页 x=76），没有跟随指针向左移动到旧实现应有的约 x=44，证明落点已按起点锚定并钳制；Escape 后浮层与插入线清理、轨道数仍为 2、未提交。加载中的 TimelineTracks chunk 含 `resolvePlacedSeconds` 与 `10.11.3.10`，确认运行的是本次代码。跨轨/新建轨真实松手提交会改动当前未保存草稿，未在浏览器执行，提交值由组件用例覆盖；console 中可见的 `newLaneId`/`rows`/`MoveIcon` 错误为此前中间编辑留下的 stale HMR 报错，当前交互与 chunk 均正常。

**2026-11-29 第五次修订（已确认，实现中）**

用户反馈“吸附开关感觉不到”和“新轨道往后移会回弹”。诊断结果（已验证事实）：吸附开关只覆盖覆盖轨/音频/新建轨落点、同轨覆盖轨/音频移动和音频右裁剪，主轨序列重排、可视裁剪与素材箱拖入不做时间吸附，且只有起点参与吸附、没有参考线，因此难以感知。回弹根因为移动落点被已提交跨度上界钳制；浏览器实测当时文档跨度 23.8s，指针 x=1400 对应约 55.17s，锚定原始起点约 52.85s，浮层停在 23.8s（`translateX(571.2px)`）；关闭吸附后落点仍被 `snapSeconds` 的跨度上界钳制，证明根因不是吸附。按几何推算，若在 23.8s 提交一个 4.63s 片段，文档末端变为约 28.43s，跨度在松手后增长约 4.63s。同轨覆盖轨在目标前 7px 处，可见浮层为 577px、隐藏占位/提交值为 584px，相差 7px，确认浮层未跟随吸附值。

拟按 `specs/canvas/timeline/canvas-timeline-model-revision.md` 1.9–1.11 与本节 10.11.3.10 修复：拖动期间使用有效跨度，不把已提交跨度作为移动落点上界；移动吸附同时比较起点/终点并显示竖向参考线；同轨覆盖轨可见浮层显示吸附后的起点。受影响条款（主要包括）：4.3、10.11.1.5、10.11.2.1/2.3、10.11.3.5/3.7/3.10、10.11.5.5、10.11.7.2/7、10.12.1/2/4/5/6/7、10.23.2/3/4/6、10.24.2/3/4/5。用户已指示“确认并实现”，本轮开始实现。

6. 2026-11-26 跟手修复后的浏览器验证（dev 预览，页面内合成 pointer 事件）：跨轨后浮层在目标轨继续跟随指针（`translateX` 40→516px），插入标线分别落在 132.8px / 720px，目标轨片段左偏移保持 0 / 132.8 / 426.4 / 720 / 996.8 不变；Esc 取消后浮层与标线清理，轨道片段数恢复 1/5/1，草稿未保存。未用 OS 级鼠标与真实 `pointerup` 复验，提交路径由组件测试覆盖。补充音频异类轨走查：音频片段拖到视频轨时，浮层留在源音频轨并跟随指针（`translateX(30px)`）、源片段隐藏、无标线且 `cursor-not-allowed`；Esc 后浮层与标线清理、片段数恢复 1/5/1、未保存。
7. 本轮跟手修复的自动化与检查（2026-11-26，串行）：新增「跨轨移动中目标轨布局不变，浮层跟随指针且松手前零提交」与「音频跨轨目标由合法变为重叠或异类：浮层保持跟手并显示无效态」，并更新视频/音频跨轨、回源轨、落点去重与缩放用例；`TimelineTracks.test.tsx` 83/83，timeline 目录 30 文件 / 488 用例，web 全量 Vitest 单 worker 273 文件 / 2515 用例全部通过；web `tsc --noEmit` 与变更文件 ESLint 通过。审查后补充：跨轨非法/异类落点保留跟手浮层并留在源轨（音频同样）；10.24.2.6 与 10.24.3.2 的导出表述改为与 10.11.7.14 一致（导出拒绝拖动/裁剪/播放头定位，保留片段选择）。
8. 2026-11-26 浮层首帧根因修复前的只读复用（接第 3 条，用户确认「按缓存复用改」）：根因为浮层副本沿用 `!floating` 跳过胶片层，只显示拉伸海报。运行时新增 `cacheOnly` 只读订阅：命中已缓存块直接交付，缺失键保持海报，不打开源、不进入待计划、不新建或并入在途请求、不延长会话或参与失败判定；`TimelineClipFilmstrip` 透传，`TimelineTracks` 的浮层渲染胶片层并启用只读缓存。规则 10.15.3.2.4 / 10.15.3.3.5 / 10.15.9.52 / 10.24.3.2 已回写。自动化（串行）：定向 3 文件 / 119 用例（runtime 28、组件 8、`TimelineTracks` 83），web 全量 Vitest 单 worker 273 文件 / 2519 用例通过，web `tsc --noEmit` 与变更文件 ESLint 通过。浏览器实测（页面内合成 pointer 事件）：跨轨拖动中浮层胶片显示与拖动前源片段相同的 4 个 blob URL，无新增块；Esc 取消后浮层/标线清理、片段数恢复 3/4/1、未保存。缓存缺失回退海报由 runtime 与组件用例覆盖，未构造真实浏览器缺失场景。
9. 2026-11-26 首帧海报闪烁根因修复（接第 8 条，用户要求「按根因解决，不用考虑工作量，不用考虑向后兼容」）：实测浮层首帧胶片容器存在但 `<img>` 为 0，随后才出现缓存 blob；根因为浮层逐轨重挂载、`FilmstripTiles` 初始 `plan=null/urls=[]`、相交观察器与 effect 分成多次 React 提交。修复为轨道行外单一稳定拖动层（key 仅随片段 id 变化），跨轨只改容器 `top`；`FilmstripRuntime.cachedPlan`/`cachedTiles` 同步读取已缓存计划与 URL，`TimelineClipFilmstrip.initialSnapshot` 在同一渲染提交绑定 `<img>` 并跳过相交门控；不改变 `cacheOnly` 的不新起解码语义。组件用例覆盖「快照首帧直接显示块」，runtime 用例覆盖快照只读、无新请求/无引用变化、元数据未缓存与缺块返回空。规则 10.24.3.2 / 10.24.4.2 已按最终实现回写。
11. 2026-11-26 导出胶片与审查根因修复（接第 9/10 条，用户要求「按根因修复全部，另外导出的时候，轨道上的视频会显示完整的图片，而不是缩略图，这个也从根因修复，不要考虑工作量，也不需要向后兼容」，随后明确「确认修复」）：导出曾复用 `previewSuspended` 并调用 `filmstripRuntime.clearCache()`，revoke 全部 blob URL 且让片段层卸载 `<img>`，下层海报露出。现改为运行时 `setFrozen(true/false)` 与播放/隐藏共用 `isActive()` 中心门控，只阻断新打开源/计划/批次，保留缓存、URL、在途任务与 `Input`；片级保留 `<img>` 且继续显示，不用 `invisible` 露出底层海报，恢复后等观察器新的相交回调重新订阅，`dispose()` 才清缓存。修复跨轨提交导致 `ClipBlock`/胶片重挂载：常驻视觉呈现提升到内容根、按 `clip.id` 稳定的平铺层，跨轨提交只改 `rowTop`，轨道行只保留命中占位；删除多余的 `orderIndex` 参数。阈值与内容位移统一按 `deltaPixels`，自动滚动仍在阈值后启动；相交状态改为显式 unknown/hidden/visible，无 IntersectionObserver 时不隐式订阅；删除死状态 `TileRequestState` 终态、`sessionHasWaiters` 别名和旧 `copySelection()` 包装，调用方统一 `createSelectionSnapshot()` + `copySelectionSnapshot()`。规范 10.15.3.3.3、10.15.5.4、10.15.7、10.15.9.52、10.24.3.1–3.2、10.24.4.2 与 `canvas-clipboard.md`/`canvas-multi-selection-toolbar.md` 已同步；历史条目中的旧导出清理顺序明确标为由现行冻结语义取代。自动化（串行）：web `tsc --noEmit` 通过；变更文件 ESLint 0 error（本轮修正一处未使用 `orderIndex`）；定向 8 文件 / 212 用例、全量 web Vitest 单 worker 273 文件 / 2527 用例、server `canvas-hashes` 13 用例均通过（全量 web 中既有 `UseFileAccessUrl` act warning 不影响结果）。真实浏览器复验（开发预览已有时间线节点，未保存/未新建数据）：确认导出设置后胶片 `<img>` 数量与 blob URL 在挂起期间逐项不变；但发现两个层叠回归——提升呈现层没有正 `z-index`，被后绘制的不透明轨道行背景盖住，且 `invisible` 仍会让底层单张海报露出。已分别为呈现层设置稳定 `z-index: 1`（低于把手 z-10）并移除导出时的 `invisible`。最终浏览器硬刷新后复验：时间线中 8 个常驻呈现层计算 `z-index` 均为 1；2 条不透明行（非选中）和 1 条半透明行（选中）之上，6 个胶片层共 26 个 blob `<img>` 保持可见，内层 class 均为 `absolute inset-0`。导出设置确认后，在进度 24%/42% 时胶片数量与呈现层级均不变，无 `invisible`，本次页面错误监听记录为空；取消导出结束走查，未保存草稿。未验证：真实 OS 级物理鼠标拖动的按下/松手逐帧、慢速导出时的冻结时序、缓存缺失/签名失效场景；用户验收与 commit/push 未进行。
10. 2026-11-26 松手海报闪烁根因修复（接第 9 条，用户反馈「按下去不会显示封面大图了，但是松手还是会闪一下封面大图」）：浏览器逐帧复现为 `pointerup` 后一帧浮层仍在、源片段仍隐藏且源 `<img>` 为空，下一帧才恢复 blob；根因为旧实现把源片段从 DOM 卸载，松手时新建 `ClipBlock`/`FilmstripTiles` 的首帧 `plan=null`，订阅与 tile 都在后续 effect 中出现。改为源片段始终留在原轨道并只切换 `data-drag-placeholder` + `invisible`，订阅与 tile DOM 跨整个拖动会话存活；浮层仍为只读缓存快照副本。松手同一 React 提交中原片段直接恢复可见并保留原有 blob `<img>`，不再经过空胶片/海报态。新增 `TimelineTracks.test.tsx`「视频片段松手首帧保留源片段已解码块，不回退海报」：拖动中源块存在且隐藏、浮层使用 `cacheOnly`、松手后首个 `<img>` 节点身份不变且订阅只解除一次。浏览器逐帧复验（同一片段同轨与跨轨，页面内合成 pointer 事件）：`release-1` 与拖动中共享相同 blob URL，`release-2` 源片段恢复可见且浮层清理；未保存草稿。规则 10.24.3.2 / 10.24.4.2 已按最终实现回写。

**复查修复（2026-11-27，第五轮：换位动画）**

用户要求「按这个方案实现，只给被挤开的素材加动画」，并在复核中指出只给呈现层加类名仍不够：`transition-colors` 会覆盖 `transition-[left]`，取消时同一帧移除动画类则回位瞬移。已按根因修复：被挤开片段的呈现层只保留 `transition-[left] duration-150 ease-out motion-reduce:transition-none`，不再叠加 `transition-colors`；命中占位、拖动浮层和被拖片段不加位移动画。拖动目标跨过邻段中点后，使用基线布局与预览布局的像素差计算 `displacedClipIds`；回到原目标、取消、窗口失焦、外部数据变化与松手均用 `restoringClipIds` 保留动画类一个 150ms 周期，让 `left` 连续过渡，随后由定时器回收，避免永久动画态。测试锁定被挤开呈现层的位移过渡、无 `transition-colors`、浮层/被拖片段无动画、回位期间保留过渡类及 150ms 后清理。后续只读复核又发现三项同路径残留：① `finish()` 把会话集合直接交给函数式 state updater，而 React 到 render 时才执行 updater，集合随后已被 `clear()`，导致取消回位仍在同一帧移除动画类；② `clearPreview()` 在空集合路径也会覆盖正在进行的恢复态；③ 上一次恢复态可在 150ms 内被新会话的被拖片段继承。已分别改为在 `clear()` 前复制快照、仅在被挤开集合非空时写入恢复态、新会话入口清空恢复态，并在渲染时被拖浮层片段排除动画类。取消用例扩展为 Escape/`pointercancel`/窗口 blur 三种路径均断言恢复动画与定时器清理，并新增跨会话恢复态隔离用例。自动化（串行）：`TimelineTracks.test.tsx` 91/91，web `tsc --noEmit`、变更文件 ESLint、全量 web Vitest 单 worker 273 文件 / 2531 用例通过。浏览器复核确认换位时被挤开呈现层的计算样式为 `transition-property: left`、`transition-duration: 0.15s`，被拖片段与浮层无过渡，Generated CSS 含 `transition-property: left`；浏览器内合成指针回放存在事件序列不稳定（部分序列未进入拖动），取消路径的最终逐帧由上述新增用例覆盖。用户验收与 commit/push 未进行。

**复查修复（2026-11-26，第四轮：裁剪拖动双层）**

用户反馈拖动素材时长及音频裁剪时视觉上明显是双层。根因不是「呈现层 + 命中层」架构本身，而是命中占位根节点仍按普通片段渲染状态边框，且裁剪期间把手被 `dragging` 条件隐藏；裁剪时两层同宽、同处 z-15，任何命中层外观都会叠成第二个轮廓。修复为命中占位根节点只保留定位、`bg-transparent`、光标与指针命中，不再生成任何边框/圆角/阴影/背景/选中环；选中与非法态只由呈现层绘制。裁剪会话期间命中层仍渲染两个 `z-10`、`cursor-ew-resize` 的把手。随后用户继续反馈「选中的时候，所有的素材还是能看到两个边框」：浏览器计算样式确认命中层 `borderWidth=0`、`backgroundColor=transparent`、`boxShadow=none`，第二圈来自呈现层同一个节点上同时叠加的 1px `border-primary` 与 2px `ring-primary/60` box-shadow；将选中/非法态收敛为单一 1px 状态边框，保留 1px 几何基准（10.15.2），不再使用 ring。两条旧测试对非法态的断言从命中层改到呈现层，并收紧命中层无视觉类、裁剪期把手仍可见、选中呈现层无 ring 的断言。自动化（串行）：`TimelineTracks.test.tsx` 87/87，web `tsc --noEmit`、变更文件 ESLint、全量 web Vitest 单 worker 273 文件 / 2527 用例通过。浏览器合成指针走查（dev 预览，未保存草稿）确认：裁剪中 hit 计算样式背景透明、四边边框 0、阴影 none、z-15，presentation 独占 1px 边框/底色且 z-15，两个把手 opacity 1、z-10、ew-resize；commit 后层级恢复且两层保留。未验证：真实 OS 级鼠标拖动、慢速裁剪逐帧、不同缩放/主题下的肉眼走查；用户验收与 commit/push 未进行。

**复查修复（2026-11-26，第三轮：跨轨提交后的常驻呈现层）**

用户确认「跨轨提交后片段视觉/胶片被卸载重建」的根因修复方案后实施：常驻片段视觉从轨道行提升到内容根，按 `clip.id` 作为同一 React 实例的 key，跨轨提交只改变行顶偏移；轨道行保留同 id 命中占位和裁剪把手。浮层的 `cacheOnly` + `initialSnapshot` 仍只用于拖动副本，不用于常驻呈现。规则 10.24.3.2 / 10.24.4.2 已按实现回写。

自动化：`TimelineTracks.test.tsx` 新增「跨轨提交后同一片段呈现层保持挂载，胶片块与订阅均不重建」，断言提交前后呈现节点与胶片 `<img>` 身份不变、仅 `top` 改变、常驻订阅未重建且浮层订阅只解除一次；定向 1 文件 / 86 用例通过（`--maxWorkers=1`）。修正测试替身：jsdom 无相交观察器，胶片按观察器回调决定订阅，显式给测试内片段相交知识。未验证：`tsc`、ESLint、全量 Vitest、真实浏览器提交后的逐帧走查与父级历史提交联动尚未由本次定向运行覆盖；用户验收与 commit/push 未完成。

**复查修复（2026-11-26，第二轮）**

用户对 HEAD 039ea6aa 之后未提交代码执行审查后要求「根因修复全部」。10.24 相关修复：① 跨轨目标改为双轴可视区判定（泳道横向 + 轨道区纵向），轨道头、标尺、工具栏与滚出视口的行不再命中；同轨仍只按行命中，横向可越出泳道（10.24.3.1）。② 回到源轨的非法落点先清跨轨预览与 `latest`，松手零提交。③ 同一目标轨与槽位的重复 `pointermove` 不重建预览文档。④ 缩放/适配改变比例时按新 `scrollLeft` 重算进行中的会话，保留已拖出的时间位移，并按新比例重建跨轨浮层（10.12.6 第 6 条）。⑤ 修正 10.24.2 第 2 条与 10.11.2.1 矛盾的边界表述：落点恰在片段起点时按「第一个布局起点 >= 落点」插到该片段之前，取位只看落点、不读取播放头。组件回归：`TimelineTracks.test.tsx` 81/81（含轨道头横向区域、滚出纵向视口、回源轨非法态、预览去重、缩放中会话、落点恰在目标片段起点插入其前与跨轨浮层缩放重建用例）；全量 web Vitest 单 worker 273 文件 / 2513 用例通过；`tsc --noEmit` 与变更文件 ESLint 通过。真实浏览器未重跑这些新增分支；用户验收与 commit/push 待进行。

**单节点对齐修订（2026-11-28，已确认）**

用户要求「连 DOM 结构也对齐」。新增 10.24.6；用户已确认按推荐实现（单节点保留内容根、64px 全高命中、片段节点转发素材拖放、把手为根节点直接子元素；其中把手结构已由 2026-11-28「改外侧」修订取代，见 10.24.6.2.5 与 10.24.6.8.6），并追加「跨轨放置时后面的素材要往后移」。10.24.6 取代 10.24.3.2/10.24.4.2 的双层条款，以及 10.24.3.2 中「目标轨保持基线布局」的表述；其余跨轨规则继续有效。

**2026-11-30 第三次修订实现与验证（跨轨目标行间隙滞回、视频热区收窄与去重回源根因修复）**

用户走查反馈：跨轨接近目标轨道时先出现粗竖线、素材贴到轨道后又回到拖动位置（未松手），产生抖动。诊断（已验证事实）：① `hitTestTimelineTrackRow` 对 6px 行间隙返回 `gap`，`resolveDropTarget` 将其视为无目标并清空跨轨预览，浮层被打回源行；② 视频顶部新建轨热区 28/36px 覆盖第一条轨道行，行主体部分位置优先命中热区而非行目标；③ 目标轨与落点未变的去重分支以源轨 `anchorRef` 调用 `syncFloating`，纵向移动未改变落点时浮层引用退回源轨。按用户「按推荐实现」确认的方案实现：`DragSession` 新增 `heldCrossTrackId`，单片段命中同类目标行后进入该行相邻 6px 行间隙仍保持目标行（回到源轨、进入其他轨道、离开轨道视口、命中热区、目标失效或非单片段时清除），间隙内松手按保持的目标行提交，尚未解析目标行时从源轨直接进入间隙仍无目标；车道命中与间隙保持共用 `resolveCrossTarget`；视频顶部热区改为 12px 进入/20px 退出，音频底部维持 28/36px；去重分支改为传入解析出的目标轨 `{ trackId: resolution.trackId, clipId }`。规则 10.24.3.1、10.24.3.2、10.24.4.3、10.24.4.4 ⑥/⑫ 与本节已回写。自动化（串行）：新增「目标行命中后进入行间隙保持目标、回源轨清除、间隙内松手提交」用例（修复前以「expected '70px' to be '0px'」失败），重写视频热区边界用例（10px 显示插入线、18px 仍在退出边界内、22px 进入首行行目标并按跨轨提交）；`TimelineTracks.test.tsx` 148/148；timeline 目录 32 文件 / 622 用例；web 全量 Vitest 单 worker 280 文件 / 2688 用例；web `tsc --noEmit` 通过；变更文件 ESLint 0 error。真实浏览器走查（preview，localhost:3000，画布 mtxij9lscl5m0a 的时间线节点，页面内合成 pointer 事件，未保存草稿）：覆盖轨片段拖向主轨时浮层定位到目标行（top=910）并显示跨轨标线；指针移入两行之间的 6px 行间隙后浮层仍为 910、标线保留；回到源行浮层回 840、标线清除；再次进入目标行与间隙后 Escape，浮层/标线/占位清理、片段数不变、零提交，过程中 `console.error` 0 条。主轨片段向上拖：视口顶部 +6px 与 +16px（滞回退出边界内）均显示 video 新建轨插入线；+24px 时插入线消失并命中第一条覆盖轨行（跨轨标线、浮层 top=840）；Escape 后清理。未验证：OS 级物理鼠标、明暗主题与多视口走查。行切换过渡、吸附锁存与自动滚动滞留按推荐方案未纳入本次实现，作为后续手感项。用户验收与 commit/push 未进行。

##### 10.24.6 单节点片段结构与即梦对齐（2026-11-28，已确认）

> 2026-11-28 用户确认即梦为单内容层后要求「连 DOM 结构也对齐」。本节把静止片段的「提升呈现层 + 行内命中占位层」合并为每个片段一个可交互 `ClipBlock` 根节点；确认后取代 10.24.3.2 与 10.24.4.2 中关于两个独立列表、命中占位和双层几何的表述，其余跨轨规则继续有效。状态「已确认」（2026-11-28 用户明确确认按推荐实现并追加跨轨后移要求）。

1. **单节点与实例稳定**
   1. 每个静止片段只渲染一个带 `data-clip-id` 的 `ClipBlock` 根节点，挂在滚动内容根、按 `clip.id` keyed、按 `rowTop` 绝对定位；该根节点承担媒体/胶片视觉、片段选中/移动的 `onPointerDown` 与 `aria-label`；裁剪把手改由内容根的选中把手覆盖层承载（10.24.6.2.5），不再作为根节点子元素。删除行内命中 `ClipBlock` 以及 `data-clip-presentation`/`data-clip-hit` 双属性；测试与浏览器选择器改按单一节点断言。
   2. 单节点不得放回 `[data-track-id]` 行内：跨轨提交会更换 React 父级并重挂胶片，违反 10.24.3.2/10.24.4.2 的实例稳定契约并重演已修复的松手/跨轨闪动。轨道行继续保留背景、行盒上下各 3px 留白（10.8.4.2）、空轨选择/放置区域和 `[data-track-id]` 行矩形，但不再承载片段节点。
   3. 拖动期间源单节点仍在原位置挂载并以 `data-drag-placeholder` + `invisible` 隐藏，另有一个稳定浮层副本（`data-clip-floating`、`pointer-events-none`、z-20）。浮层副本是拖动预览，不属于常驻双层；其 key、`cacheOnly`、`initialSnapshot`、几何与首帧语义按 10.24.3.2 继续执行。
2. **几何、裁剪与命中**
   1. 单节点和浮层统一 `top = 片段行内顶（行盒顶 + 3px）`、`height = TIMELINE_TRACK_HEIGHT`（64px），删除行内命中占位的 `top-1/bottom-1` 56px 内缩。片段覆盖的 64px 表面全部归片段命中；轨道选择保留在空轨与片段未覆盖的行区域（含行盒上下各 3px 留白）。
   2. 根节点不裁剪，负责边框、圆角、阴影、底色、选中/非法态和鼠标光标；内部增加唯一视觉裁剪容器（`absolute inset-0 overflow-hidden`、继承圆角）承载海报、胶片、波形、标题栏与时长角标。裁剪把手不再作为根节点子元素，改由内容根的选中把手覆盖层渲染（10.24.6.2.5）；根节点不得为把手保留内侧命中带，也不得用 `overflow` 或负外边距把把手伸到片段外。
   3. 状态外观只在根节点绘制一次 1px 边框，禁止 ring、第二圈轮廓或命中层背景。层级保持：常驻单节点 z-1，裁剪预览 z-15，选中把手覆盖层 z-16，浮层 z-20，播放头 z-30。把手覆盖层必须高于所有常驻片段根节点与裁剪预览，低于浮层/播放头；不得用片段根内的 z-10 子元素冒充外侧把手。
   4. 胶片计划、`FILMSTRIP_TILE_HEIGHT` 与视觉内容高度按 64px 呈现复核；若仅扩大命中而不改变视觉高度，不得顺手改变现有胶片块几何或解码档位。
   5. 裁剪把手只在所属片段被选中且素材可解析时渲染；未选中片段不渲染任何把手，悬停/焦点不得显示。把手位于内容根的选中把手覆盖层（`data-trim-handle-layer`）：该层 `pointer-events-none`、`absolute inset-0`、z-16；两个把手为 8px 宽、`TIMELINE_TRACK_HEIGHT`（64px）高的命中条带（`pointer-events-auto`、透明背景、`cursor-ew-resize`），左右条带分别紧贴片段外侧：左手柄 `left = clipLeft − 8`，右手柄 `left = clipLeft + clipWidth`。条带内居中绘制即梦式可见条：静止 4×20px，悬停或该侧裁剪中放大到 6×24px，全圆角 `bg-primary` 并带轻投影；悬停或裁剪中同时显示 3 个 `bg-primary-foreground` 握把点。可见条居中使静止态与片段保留 2px 视觉间隙（放大后 1px）；命中条带覆盖整段 8px（含视觉间隙），相邻片段被覆盖的边缘在选中期间归把手。内容左边界或派生跨度右边界不足时，把手钳制到 `[0, contentWidth − 8]`，即边界处落在片段内侧，保证可见与可命中；不得通过负外边距、父级 `overflow` 或扩大内容宽度实现。覆盖层跟随片段当前渲染几何（含裁剪预览的实时 `left/width`、跨轨提交后的 `rowTop`）与横向滚动；只随选中片段变化，不参与胶片分支、订阅或缓存键（10.24.6.5.2）。外侧把手位于所有片段根节点之上：按下把手始终对所属选中片段进入 `trim-left`/`trim-right`，即使与相邻片段边缘重叠；2px 间隙与把手外的区域仍按下方片段/轨道命中，相邻片段被覆盖的边缘在选中把手存在期间不可用于选择该相邻片段。把手不是片段根子元素，素材箱 HTML5 拖放事件不会冒泡到片段根或轨道行，因此两个把手必须把 `dragenter/dragover/dragleave/drop` 转发给选中片段所属轨道的既有处理器（10.24.6.3.2），并携带 `data-trim-track-id` 供 `dragleave` 识别同轨移动。
3. **指针与放置**
   1. 静止片段根节点 `onPointerDown` 使用显式 `trackId` prop 调用 `beginClipDrag(..., 'move')`；片段主体任意位置（含左右边缘）都先选中并进入移动会话，不进入裁剪。裁剪只由选中把手覆盖层的 `[data-trim]` 元素按下触发，直接以 `trim-left`/`trim-right` 调用同一 `beginClipDrag`；不得再在片段根内用 `event.target.closest('[data-trim]')` 分支。`onSelectClip`、`preventDefault`、`stopPropagation` 与 5px 阈值语义不变，不再依赖行祖先解析轨道。
   2. 素材箱 HTML5 拖入落在片段表面时，由单节点把 `dragenter/dragover/dragleave/drop` 转发到该片段所属轨的既有 `handleSourceDragOver`/`handleSourceDrop`；落在选中片段的裁剪把手上时同样由把手转发到所属轨道（10.24.6.2.5），空轨、轨道空白区仍由行处理。三条路径必须复用 `resolveSourceDropTarget`/`secondsFromClientX`，禁止复制落点计算；`dragleave` 的轨道识别必须同时接受行、片段根与把手的轨道标识，避免把手↔片段或把手↔把手之间移动时误清标线。
   3. 跨轨双轴命中、自动滚动、缩放重算、取消/接管/外部变化、导出禁用、选区与播放头语义不变。
4. **跨轨让位与补位预览**
   1. 只有主轨参与跨轨时才发生让位/补位：目标为主轨时，目标轨从插入下标起的片段按被拖片段时长实时右移；源轨为主轨时，被拖片段之后的片段实时左移补位。不涉及主轨的跨轨（覆盖轨↔覆盖轨、覆盖轨↔文本轨、文本轨↔文本轨）源轨与目标轨都不位移；同类不同轨目标必须精确放得下，放不下时按 10.24.3.5 改为新建同类覆盖轨（目标轨片段不位移、不画落点标线，改画边界插入线）；悬停异类可视覆盖轨行同样按 10.24.3.5 直接新建被拖类型轨、不落到该既有轨；悬停源轨自身重叠仍不可放置、零提交；源轨为覆盖轨/文本轨时其余片段保持原绝对起点（与提交后的覆盖轨空隙规则一致，见 10.24.2.2）。拖动预览与 `pointerup` 提交后的主轨布局一致，松手不产生位置跳变。音频跨轨不适用：自由起点、重叠拒绝，源轨与目标轨的其余片段 `start` 都不变。
   2. 让位与补位只是渲染偏移：`baseData` 与草稿在松手前不变；被拖片段本身不写入目标轨，插入槽位保持为空，浮层继续跟随指针，因此不出现「已放置」外观（10.24.3.2）。同类目标放不下时同样不写文档，且不产生任何让位/补位偏移；悬停不同轨的同类覆盖轨/文本轨放不下、或悬停异类可视覆盖轨行时改为新轨目标并画边界插入线，音频重叠或悬停源轨自身重叠时浮层停在目标行落点并显示不可放置反馈。
   3. 偏移量 = 被拖片段时长 × 当前 `pxPerSecond`，缩放/适配后按新比例重算。让位/补位片段只对 `left` 使用 150ms `ease-out` 过渡（`prefers-reduced-motion: reduce` 时瞬移），取消或离开目标轨时反向恢复；浮层与被拖片段不加位移动画。
   4. 源轨被拖片段节点仍在原位置挂载并隐藏（`data-drag-placeholder`），补位只改其余片段的呈现 `left`，不改变节点身份与胶片订阅；目标轨插入标线仍位于插入槽位，槽位宽度即被拖片段宽度。

5. **不变量（继续有效）**
   1. 常驻单节点持有该片段唯一的正式胶片订阅；跨轨提交只改变 `rowTop`，同一 `ClipBlock`、`FilmstripTiles`、`<img>` 与订阅保持存活，不得用缓存快照或模块级交接替代。
   2. 裁剪预览仍按当前 `in/out/width` 只读缓存排块、缺失槽位逐块回退、海报 `?w=` 档位稳定、松手先发布最终草稿；不得因把手出现/消失切换胶片分支或重挂胶片。
   3. 导出挂起时既有 tile 与容器保留可见；恢复后等新的相交回调。浮层与常驻单节点的 `width/height/top` 几何一致，无 `scale()`、无整体透明度衰减。
6. **测试与验收**
   1. 唯一性：每个静止片段恰一个 `[data-clip-id]` 根（排除 `data-clip-floating`），不存在 `[data-clip-hit]`/`[data-clip-presentation]`；该根包含视觉内容与片段命中，但不再包含裁剪把手。选中且素材可解析的片段另在内容根渲染唯一 `[data-trim-handle-layer]`，内含两个 `[data-trim]` 把手；未选中时该层不存在。
   2. 实例稳定：跨轨提交前后同一节点、同一胶片 `<img>`，仅 `top` 变化；起拖、跨轨、松手首帧不重建常驻胶片，浮层订阅只解除一次；Escape/pointercancel/blur/外部变化恢复原状。
   3. 命中：64px 片段表面命中；片段外行内 3px 留白、标尺、轨道头与泳道外不命中片段（3px 留白仍归轨道行命中与轨道选择）；素材卡拖到片段表面或选中片段的裁剪把手上，均解析为所属轨并提交一次，把手↔同轨片段移动 `dragleave` 不清标线；空轨与空白区行为不变。
   4. 跨轨让位：只有主轨参与时发生位移——目标为主轨时插入下标起的片段实时右移，源轨为主轨时被拖片段之后的片段实时左移补位；覆盖轨↔覆盖轨、覆盖轨↔文本轨、文本轨↔文本轨与音频跨轨的两端都不发生位移。不同轨同类覆盖轨/文本轨目标放不下、或悬停异类可视覆盖轨行时按 10.24.3.5 新建被拖类型轨（目标轨不位移、画边界插入线）；音频重叠或悬停源轨自身重叠时进入不可放置态、零提交。松手前零提交；提交后主轨布局与拖动预览一致、无位置跳变；取消或离开目标轨后恢复。缩放/适配后按新比例重算，让位片段只对 `left` 过渡。
   5. 视觉：单一 1px 状态边框，无 ring/第二圈；只有选中片段的两个把手可见、可操作且不被裁剪，8px 命中条带紧贴片段外侧，可见条静止 4×20px、与片段保留 2px 视觉间隙，悬停/裁剪中放大到 6×24px 并显示 3 个握把点；未选中片段悬停不显示把手，片段边缘按下先选中并移动；选中把手覆盖层高于相邻片段与裁剪预览、低于浮层/播放头；时间 0 与派生跨度末端边界把手钳制在内侧仍可见；相邻片段被外侧把手覆盖的边缘命中归把手；明暗主题、1024×768/1557×745、2 视频轨 + 2 音频轨；真实鼠标至少覆盖拖动/裁剪/素材拖入。
   6. 自动化：timeline 定向、web 全量 Vitest 单 worker、web `tsc --noEmit`、变更文件 ESLint；jsdom 不验证绘制顺序与真实指针命中的项必须在「当前状态」列明。
7. **影响与风险**
   - 文件：`TimelineTracks.tsx`（合并两个调用点、事件转发、几何/层级、跨轨让位偏移）、`TimelineTracks.test.tsx`（相关选择器、实例与让位断言）、`specs/canvas/timeline/canvas-timeline-node.md`；`TimelineClipFilmstrip.tsx`/`filmstrip.ts`/`geometry.ts` 仅在 64px 几何或可见性契约需要时调整；`TimelineClipImagePoster.tsx`/`TimelineClipWaveform.tsx` 仅在视觉裁剪容器需要时调整。
   - 主要风险：外侧把手被相邻片段根节点或滚动容器裁掉/遮盖；时间 0 与派生跨度末端边界钳制；外侧把手占用相邻片段边缘命中；64px 命中吞掉原顶部/底部 4px 轨道选择带；素材箱拖放事件不再冒泡到行；选中/非法态重复轮廓；跨轨/裁剪胶片重挂；让位偏移与提交布局不一致造成松手跳变；jsdom 无法验证真实绘制与 pointer 命中。
   - 不采用：把单节点放回轨道行内换取祖先一致；用缓存快照/模块级交接掩盖跨轨重挂；保留 `data-clip-hit` 兼容层；跨轨写预览文档或移动真实片段节点来制造让位。
8. **确认记录与当前状态**
   1. 2026-11-28 用户确认全部推荐项：单节点保留内容根；64px 全高命中；片段节点转发素材箱拖放；把手为根节点直接子元素并由内层视觉容器裁剪。用户同时追加「跨轨放置时后面的素材要往后移」，已按第 4 条纳入视频/图片跨轨的实时让位与源轨补位。
   2. 状态「已确认」，开始实现；实现与验证完成后在本节追加自动化、浏览器走查与未覆盖项，用户验收及 commit/push 另行确认。
   3. 2026-11-28 实现完成（工作区未提交）。自动化：`npx tsc --noEmit` 通过；变更文件 ESLint 通过；`TimelineTracks.test.tsx` 96/96（含新增图片片段跨轨让位/补位用例）；timeline 目录 30 个文件 / 515 用例通过；web 全量 Vitest 单 worker 273 个文件 / 2542 用例通过。
   4. 真实浏览器走查（本地 dev，2 视频轨 + 1 音频轨，6 个静止片段）：静止片段均为单节点（`[data-clip-hit]`/`[data-clip-presentation]` 为 0，行内片段数为 0），根节点 64px、两个 z-10 把手为直接子元素、视觉容器 `overflow-hidden` 且 `pointer-events-none`。视频片段跨轨拖动中，源轨后续片段实时左移 75.2px（75.2→0）、目标轨插入下标起实时右移 75.2px（132.8→208、409.6→484.8），目标轨标线与浮层同步，源节点仍挂源轨并隐藏，片段数保持 6（松手前零提交）；提交后布局与预览一致（0/132.8/208/484.8），同一根节点与同一胶片 `<img>` 原地存活，浮层与标线消失。Escape 取消路径：目标轨 208/484.8→501.6/778.4 实时让位后恢复为 208/484.8，零提交；反向拖动同样在松手前实时让位/补位并在取消后恢复。音频片段位置不参与位移。右把手拉长 +44.8px 时预览节点 z-15、宽度 120px，胶片 `<img>` 覆盖整个可见宽度；松手后同一根节点，MutationObserver 记录被替换的胶片 `<img>` 在同批次移除/重建、`<img>` 数量始终为 2 且全部 `complete`，无空图层；随后缩短回 75.2px，再通过一次跨轨回拖把该片段移回源轨，走查结束时布局恢复为 A/B 0/75.2、T1/T2 132.8/409.6。
   5. 未覆盖/未验证：素材箱 HTML5 拖放的真实鼠标路径仅由 jsdom 测试覆盖；明暗主题与 1024×768/1557×745 视口未在本轮重新走查；隐藏/后台标签页下 CSS 过渡时序无法稳定测帧，浏览器断言以 React 写入的 `style.left` 目标值与类名代替；缩放/适配中的让位重算仅由组件测试覆盖。当前状态保持「已确认」，用户验收及 commit/push 另行确认。
   6. 2026-11-28 用户先要求「鼠标 hover 不显示把手，把手只在选中时呈现」，并在评估后明确选择「改外侧」。内侧可见性修复已先行实现并记录于「当前状态」；外侧方案按本节修订实现：把手移入内容根的选中把手覆盖层（z-16），仅选中且素材可解析的片段渲染，左右各 6px、外侧 2px 间隙，相邻片段边缘命中归把手，时间 0/派生跨度末端边界钳制到内容内侧；片段根节点不再包含把手，片段边缘按下始终为选中+移动。外侧结构取代 10.24.6.1.1/2.2/2.3/2.5/3.1/6.1/6.5 中把手为根节点直接子元素、z-10、内侧位置的表述；10.8.4.4 中角标不得遮挡左右 6px 把手的旧前提同步失效（角标仍不得遮挡名称/静音）。状态「已确认」，实现与验证记录见「当前状态」。

#### 10.25 导出能力探测失败与不可判定状态（2026-11-29，已确认）

> 2026-11-29 未提交代码审查发现：10.17.4 只定义「探测成功且可编码」与「探测成功但不支持」，未定义探测模块加载或探测运行本身抛错/拒绝时的状态；原实现把该场景显示为静态「不支持列表」，与错误清单要求的「错误可区分」冲突。本节是单一权威；10.17.4 对本状态只引用「文件名 + 编号 + 标题」，不复制或改写本条正文。状态「已确认」：用户于 2026-11-29 明确批准三态、独立文案与「不自动重试」；实现顺序越界已由本次确认补正，但真实浏览器探测异常仍未构造，代码状态不标「已实现」。

1. 目标：把编码能力探测的**基础设施失败**与「浏览器/编解码不支持」严格区分，避免把环境异常误报为静态能力结论；不改变探测参数、预设集合、导出档位与导出流程。
2. 状态机：`checking`（预设或档位探测在途 / 结果未到）→ `supported`（探测成功且至少一个档位可编码）、`unsupported`（探测成功但没有任何档位可编码）、`probeFailed`（探测模块加载或探测调用抛错/拒绝，无法判定能力）。「结果不可判定」必须由显式 `probeFailed` 表达，禁止并入 `unsupported`，禁止以空列表静默兜底；预设切换后旧结果不得用于新预设。
3. `probeFailed` 时导出按钮禁用，禁用原因与导出设置提示使用独立、可本地化的 `timeline.export.probeFailed` 文案（中英键必须同时存在），不得复用 `unsupported` 文案。探测成功后的 `supported` / `unsupported` 行为按 10.17.4 保持不变。
4. 重试与范围：`probeFailed` 不自动重试，也不写失败记忆（下次重新打开编辑器或再次切换预设时重新探测）；不改变导出设置弹层、分辨率会话选项与 `prepareTimelineExport` 的重新探测语义。
5. 测试与验收：组件级测试锁定三态渲染与禁用原因，至少覆盖「探测拒绝 → `probeFailed` 文案」「探测成功但空列表 → `unsupported` 文案」「探测成功且非空列表 → 可导出」；i18n 键集合一致性测试覆盖中英键存在与相等。自动化按串行执行 web `tsc --noEmit`、变更文件 ESLint、timeline 定向与 web 全量 Vitest 单 worker；真实浏览器若无法稳定构造探测异常，在「当前状态」记录未验证，不得宣称已走查。
6. 已确认决策（2026-11-29）：① 批准上述三态与独立文案；② `probeFailed` 探测异常时不自动重试，避免掩盖持久环境故障。规则已确认不等于代码已验收；顶层 Spec 与代码状态仍按 AGENTS 第十二章分别记录。

#### 10.26 头部与工具栏图标按钮提示精简（2026-12-02，已确认）

> 2026-12-02 用户对照时间线编辑器界面确认：快捷键图标按钮、上传图标按钮都不需要 Tooltip，同时移除工具栏「轨道」标题和当前时长。状态「已确认」（用户 2026-12-02 明确要求）。

1. 快捷键入口：仅保留 `aria-label` 与点击打开快捷键 `Popover` 的行为，不再额外挂 Tooltip；禁用原因与键位表继续在 Popover 中表达。
2. 上传入口：仅保留 `aria-label` 与禁用 `Button`，不再额外挂 Tooltip；上传中、片段达到上限等状态仍通过可访问名称表达，素材数量上限按 10.28 取消；入口位置、折叠态行为与错误提示不变。本节取代 10.8.2.8、10.18 引言与 10.19 引言中「上传入口保留 Tooltip」的口径。
3. 轨道工具栏：不再显示「轨道」标题与当前时长；左组编辑按钮和右组吸附/缩放/适配/px/s 读数不变。本节取代 10.8.3.1、10.8.3.6 与 10.10.4 第 35 条中要求标题/时长显示或截断的口径。
4. 测试与验收：组件测试断言快捷键与上传按钮悬停不出现 `tooltip`、Popover 与 `aria-label` 不回归、工具栏不渲染「轨道」标题与当前时长；相关单测、类型检查、lint 与真实浏览器走查通过。

#### 10.27 视频轨可见性（OpenCut 对齐，已实现）

> 2026-12-02 用户要求对照 OpenCut 为时间线轨道增加小眼睛，先要求“按 OpenCut 来，先写 Spec”，随后明确“确认并实现”。本节定义视频轨可见性规则；浏览器走查补齐后状态「已实现」，实现进度与验证结果见第 13 条。

1. 目标与范围：只新增视频轨可见性开关，使用轨道头的小眼睛图标表达；隐藏轨道仍保留在时间线文档中，可继续选择、移动、裁剪、分割与删除片段，但不参与编辑器预览画面和客户端导出画面。音频轨不提供可见性开关、不新增 `hidden` 字段；本次不新增独奏、锁定、片段级隐藏或按类型过滤（文字/图形/特效轨本项目不存在）。
2. OpenCut 对齐依据：OpenCut classic `pre-rewrite` 中 `apps/web/src/timeline/types.ts` 为 `VideoTrack` 定义 `hidden: boolean`，`apps/web/src/timeline/track-capabilities.ts` 的 `canTrackBeHidden` 对非音频轨返回真；`apps/web/src/timeline/components/index.tsx` 用 `ViewIcon`/`ViewOffSlashIcon` 切换并在右键菜单提供 Hide/Show track；`apps/web/src/preview/element-bounds.ts` 与 `apps/web/src/services/renderer/scene-builder.ts` 在构建预览/导出场景时过滤 `hidden` 轨道。本节只采用这些已核对语义，不复制其数据结构或实现。
3. 文档模型：视频轨新增必填布尔字段 `hidden`；音频轨保持不含该字段（类型层不存在）。`parseTrack` 必须把 `hidden` 纳入视频轨白名单并校验严格布尔值，缺省、错误类型或音频轨携带 `hidden` 均按非法文档整包拒绝（无兼容默认值）。本节取代 2.2/4.8/10.8.4.1 中视频轨“只含音量/静音控制”和“轨道头只保留类型图标与静音”的口径；其余不变量不变。
4. 编辑器交互：视频轨头静音按钮旁新增一个 `icon-sm` 可见性按钮；轨道列宽由 64px 调整为 100px，三个控件以 2px 间距成组居中排列，不贴两侧边缘，不使用负间距。类型图标使用 `size-6` 24×24 容器，静音与可见性按钮使用 `icon-sm` 32×32 热区，三枚 SVG 字形均按图标 1em 契约渲染、经浏览器实测一致为 14×14。使用 `components/ui/AppIcon` 的统一可见/隐藏图标出口：`hidden=false` 显示眼睛、`hidden=true` 显示闭眼/划线眼睛；按钮必须有 `aria-label` 与 `aria-pressed`，标签为“隐藏/显示 + 轨道类型/序号/名称”。音频轨头不渲染该按钮。轨道头宽 100px、行盒高 70px（片段 64px 上下居中，10.8.4.2）、静音按钮可见性、focus-visible 与明暗主题契约不变；按钮不增加 Tooltip，禁用原因（若有）通过 aria 表达。可见性切换是一次离散编辑，进入编辑器本地历史一步；连续点击不合并、不产生拖动预览。
5. 时间线显示：隐藏视频轨在时间线中保留全部片段、轨道头和泳道，仅片段呈现降低不透明度并显示可辨识的隐藏态；隐藏不改变选中、拖动、裁剪、吸附、换位、跨轨落点、轨道重排或删除确认语义。隐藏轨可作为拖动源和目标，片段在隐藏前后保持同一文档字段；轨道重排时 `hidden` 随轨道一起移动。
6. 预览：引擎构建可见视觉轨道列表时排除 `hidden=true` 的视频轨，其片段不进入画布绘制、图片档位解码、图片/音频预取与字节预热预算；隐藏轨不参与 10.11 的视频叠放顺序，但文档中的相对顺序保留，重新显示后恢复原叠放位置。视频源声音与画面解耦：有声隐藏视频轨仍按静音/音量规则进入音频事件投影并参与混音（OpenCut 对齐：可见性只影响画面，不把 `hidden` 当作静音）；音频投影不参与视觉帧就绪门控、图片解码与字节预热，且只为 `hasAudio && channels > 0` 的视频源创建音频事件。实现口径见 `specs/canvas/timeline/timeline-media-engine-architecture.md` 第 5 节第 7–10 条。播放时钟、播放头定位、合成时长和素材缺失判定不因隐藏轨道改变；隐藏轨素材仍按 `source-probe` 规则在加入/上传时完成可解码性校验，预览阶段不为隐藏轨创建视觉解码槽。
7. 导出：导出计划与渲染在构建视觉轨道列表时排除隐藏视频轨，隐藏轨中的视频源声音仍按音频列表规则参与混音；导出尺寸、帧率、时长与缺失素材阻断规则不变；隐藏轨仍计入素材台账与 400 片段上限，不因隐藏被裁剪或释放；32 KB 整文档上限按 10.28 取消。隐藏全部视频轨时允许导出纯音频画面（最终黑底）；「至少添加一个视频或图片片段」的阻断仍按文档视觉片段判定，仅对完全没有视觉片段的纯音频文档生效，不因隐藏而放宽。
8. 持久化与历史：撤销/重做必须恢复可见性；自动写回、保存、导出前提交、剪贴板复制/粘贴与节点卡片显示携带 `hidden`。非法载荷（音频轨含 `hidden`、视频轨 `hidden` 非布尔、旧版本字段缺失）整包拒绝；不保留缺省兼容。节点卡片首个视觉片段海报仍按 10.11/10.15 的纯函数从文档片段选取，不因隐藏改写为“下一个可见片段”，避免卡片与文档语义分叉。
9. i18n：新增中英键分别表达“隐藏轨道”“显示轨道”，标签包含轨道类型/序号/名称时复用现有轨道命名参数；键集合一致性由现有 timeline i18n 测试覆盖。不新增通用 Tooltip 文案。
10. 技术影响：模型/解析 `timeline/model.ts`；编辑提交 `timeline/operations.ts` 与 `TimelineEditor.tsx`；轨道头与片段呈现 `TimelineTracks.tsx`；预览 `playback-engine/document.ts` 的视觉投影与音频事件投影（见 `specs/canvas/timeline/timeline-media-engine-architecture.md` 第 3、5 节）；导出 `export/plan.ts` 与 `export/render.ts` 的视觉轨道过滤；剪贴板 `web/src/lib/clipboard*` 与 `canvas-clipboard-format.ts` 的既有严格解析路径；相关组件/纯函数/i18n 测试；本 Spec 与 `specs/canvas/timeline/canvas-timeline-model-revision.md` 的接口描述（若存在冲突以本节为准）。检查器只提供现有轨道音量/静音与顺序编辑，不另增可见性控件，避免同一规则出现两个入口。
11. 验收标准：① 模型测试覆盖视频轨 `hidden=true/false` 序列化、音频轨拒绝携带 `hidden`、类型错误和字段缺失整包拒绝；② 组件测试覆盖视频轨眼睛按钮的 `aria-label`/`aria-pressed`、图标状态、点击提交一步历史、音频轨无眼睛按钮、隐藏片段仍可选中拖动；③ 预览测试覆盖隐藏轨不分配视频/图片槽位、不绘制、重新显示恢复叠放、音频仍混音；④ 导出测试覆盖隐藏轨不出现在画面计划、音频仍输出、素材与片段上限不减少；⑤ 剪贴板与撤销/重做往返保留 `hidden`；⑥ 浏览器走查覆盖 1/2 视频轨、隐藏全部视频轨、隐藏后播放/定位/导出、明暗主题与 1024px 布局；⑦ 类型检查、linter、相关单测与 web Vitest 单 worker 串行通过。
12. 待确认事项：无。用户已明确“确认并实现”；实现完成并经用户 2026-12-02 指示“补齐走查”完成浏览器复验后，本节状态为「已实现」。
13. 当前状态：已实现；可见性实现已随 1cdcaf12 提交（上限移除见 10.28 / cb0ffcac）。自动化：web `tsc --noEmit` 通过，ESLint 0 error（6 条既有 `<img>` warning）；一轮实现时 timeline 定向 642/642、web 全量 Vitest 单 worker 280 文件 / 2715 用例通过；二轮评审修复后 timeline 定向 646/646、web 全量 280 文件 / 2719 用例通过。浏览器走查（2026-12-02）：两个视频轨的眼睛按钮在明暗主题与 1024px 布局下均可见可用，切换后 `aria-label` 在「隐藏/显示 + 轨道名」间正确变化、隐藏片段透明度降低；全部隐藏后预览纯黑，隐藏状态下播放推进至 00:05:26、暂停后方向键定位至 00:10:20 期间保持黑屏；全部隐藏时导出按钮可用，导出完成生成 1080×1920 输出节点，抽帧采样为纯黑（avg=0/max=0），输出节点已清理；恢复两轨可见后预览恢复，关闭编辑器画布「已保存」。2026-12-02 二轮评审修复（未提交）：隐藏视频轨图片预取排除、单片段拖动浮层保留隐藏态、隐藏/有声谓词收敛为模型 helper；新增隐藏图片预取与重新显示叠放、隐藏轨单片段拖动浮层隐藏态用例。图标尺寸经浏览器实测回写为三枚 14×14 字形（类型图标 24×24 容器、按钮 32×32 热区），与原「SVG 均为 24×24」表述不符，已按实测修正本节第 4 条。浏览器复验（评审修复后）：在 canvas `mtxij9lscl5m0a` 的时间线节点上隐藏视频轨并实际拖动片段，拖动浮层 `data-hidden=true`、computed opacity 为 0.4；取消拖动后浮层清理且无提交。片段满额时上传按钮禁用仅由组件测试覆盖，未在浏览器构造 50 片段。

#### 10.28 取消素材数量与文档体积限制（2026-12-02，已实现）

> 2026-12-02 用户要求“先写 Spec，去掉素材 50 和 32kb 限制”。本节记录移除时间线素材数量硬上限与整文档体积硬上限的产品规则、实现边界与验收；浏览器走查补齐后状态「已实现」。已验证事实（本节实现前）：Leosa 在 `web/src/features/canvas/timeline/model.ts` 定义 `TIMELINE_MAX_SOURCES = 50`、`TIMELINE_MAX_DOCUMENT_BYTES = 32 * 1024`，`operations.ts` 由 `addTimelineSource`/`paste` 路径返回 `source-limit`，`parseTimelineData` 以整文档 UTF-8 字节数返回 `document-size`；即梦当前线上静态 bundle 仅发现片段容量函数 `50 - totalClips`，未发现时间线专属 32 KB 文档上限。上述 Leosa 常量与限制已按本节删除，验证结果见 10.28.8。

10.28.1 目标与范围
1. 取消素材箱条目（视频/音频/图片合计）50 条硬上限：上传、从画布资产添加、内部复制/粘贴均只按 `src` 去重，不再因素材数量达到 50 而拒绝。
2. 取消单个时间线节点 `TimelineNodeData` 序列化后 32 KB UTF-8 整文档上限：`parseTimelineData` 不再以整文档字节数拒绝合法结构。
3. 本节不改变当时的片段总数 50、轨道数量上限、180 秒时长边界、1 帧量化、重叠判定、`src` 去重、字段级长度/像素限制、保存/撤销/导出/台账规则。
4. 非目标：不新增分页/虚拟化/分片/服务端新协议/数据库迁移/后台异步保存；不借本节扩大当时的导出 180 秒/50 片段等边界；不新增“无限大文档承诺”。

> 后续修订：片段总数上限已于 2026-12-05 调整为 400；180 秒时长边界已由 `specs/canvas/timeline/canvas-timeline-model-revision.md` 第 1 节取消；2+2 轨道数量上限已由该文件第 3 节取消。本节保留 2026-12-02 当时口径，现行规则以模型修订与顶部说明为准。

10.28.2 业务规则
1. `sources` 为数组，允许空，数量不设硬上限；仍要求 `source.id` 与 `source.src` 全局唯一，仍校验源类型、时长、尺寸、字段级 label/name 长度与严格受管 key。
2. 添加素材的唯一容量约束是文档片段总数 400：新增后总数将超过 400 时，上传/添加/粘贴在发起上传或写草稿前拒绝并提示片段上限；素材数本身不再触发错误。
3. `parseTimelineData` 仍整包拒绝结构、版本、字段类型/枚举、ID 唯一性、时间边界、同轨音频重叠、字段级长度和图片像素越界；只删除整文档字节数检查。`document-size` 不再作为解析失败原因保留在有效契约中。
4. `TimelineEditError` 不再有 `source-limit`；`timeline.editError.source-limit` 中英文案删除。片段上限错误 `clip-limit` 文案与触发时机不变。
5. 素材面板不显示标题或数量，不显示 `/50`，不显示“素材已达上限”态；上传按钮禁用条件只保留片段满、导出中、探测/上传中及既有能力限制。
6. 隐藏视频轨仍计入素材条目、片段上限与台账；不因取消素材上限而裁剪、合并或回收隐藏轨素材。

10.28.3 数据与持久化边界
1. 时间线仍以单个不透明 JSON 节点存于画布 `canvasData`，本节不新增数据库字段、迁移或台账字段；时间线文档版本由 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §1.8 升至 v5，本节不改变该版本决策与服务端存储方式。
2. 取消 32 KB 后，大于原上限的合法文档必须能完成解析、编辑提交、常规 upsert 增量保存与卸载整节点快照保存，不得出现“编辑成功但下一次解析拒绝”的内部矛盾。
3. `KEEPALIVE_BODY_LIMIT = 64 KB` 已于 2026-12-28 随旧保存链路删除（[canvas-save-operations-sync.md](../canvas-save-operations-sync.md) 规则 3、11）：现行保存为 operations 分片提交（单批 ≤500 条与字节预算，大型时间线数组按叶子整值替换），不存在 64 KB 传输预算；不通过恢复 32 KB 上限规避。若现有链路无法可靠承载目标测试数据，应先报告根因和方案，不叠加特判。
4. 本地撤销/重做最多 50 个快照（10.x 既有实现），取消文档上限后内存占用按最坏情况线性增长；实现应保持快照数量上限不变，不引入永久缓存；验收需覆盖大文档的连续编辑/撤销不崩溃。
5. 服务端导出产物、配额、GC 与运行时限制不变；素材数量不再由导出上限反推为时间线文档约束。

10.28.4 受影响调用链
1. 模型层：`model.ts` 删除 `TIMELINE_MAX_SOURCES`、`TIMELINE_MAX_DOCUMENT_BYTES` 与 `TimelineParseFailure` 的 `document-size`，删除解析中的素材数上限与整文档字节数检查；保留 `TIMELINE_MAX_CLIPS` 和所有字段级 helper。
2. 编辑层：`operations.ts` 删除 `TIMELINE_MAX_SOURCES` 导入、`source-limit` 错误类型及 `addTimelineSource`/粘贴相关检查，保留 `clip-limit` 与原子提交语义。
3. 编辑器 UI：`TimelineEditor.tsx` 删除素材数上限检查与提示，`TimelineSourceBin.tsx` 删除 `atSourceLimit`/`max: TIMELINE_MAX_SOURCES`/标题与计数显示（含 `/50`），保留 `src` 去重、使用次数与滚动布局；大量素材时素材箱内部滚动可用。
4. 文案与测试：zh/en 删除 `timeline.editError.source-limit`；`model.test.ts` 将“超过 32 KB 拒绝”改为“超过 32 KB 的合法文档通过解析并保留数据”；`operations.test.ts` 删除/替换 `source-limit` 断言并补充超过 50 素材添加与粘贴通过；clip-limit 用例不变。
5. 保存与撤销：不修改 `save-manager.ts` 既有传输预算常量；以超过 32 KB 的文档覆盖模型解析、常规保存、卸载快照、撤销/重做、重新打开路径；若现有保存链路存在可复现容量缺陷，另立修复项，不扩大为协议重构。

10.28.5 异常与边界
1. 空 `sources` 仍合法；相同 `src` 仍去重，不重复添加。
2. 超过 50 素材但片段未达到 400 时可继续添加/粘贴；片段达到 400 时按既有 `clip-limit` 拒绝，不产生未引用上传文件。
3. 文档超过 32 KB 后仍按字段级规则校验：超长 label/name、非法像素、非法时间、非法 ID、外链/非严格 key 等仍整包拒绝。
4. 大文档保存失败仍按既有保存错误呈现，不静默吞异常、不自动丢弃素材或片段；本地历史保留上限不变。
5. 本节不承诺浏览器内存/存储无限：超大文档的卡顿或失败应按真实链路报告，不恢复固定文档上限掩盖。

10.28.6 验收标准
1. 新增模型测试：51 个合法素材解析通过；超过 32 KB 的合法文档解析通过且字段值无损；超过 32 KB 但 label 超长/非法 key/非法 ID 的文档仍按对应原因拒绝。
2. 新增编辑测试：第 51 个素材添加成功；素材数超过 50 时复制/粘贴成功；片段仍受 50 上限约束；删除 `source-limit` 后类型检查通过。
3. UI 走查：「已导入」标签面板不显示标题与数量，没有 `/50` 和素材上限态；大量素材时素材面板内部滚动正常；片段满时仍显示片段上限提示。
4. 保存链路：超过 32 KB 的时间线文档完成一次常规保存、卸载快照保存、撤销/重做与重新打开；保存失败按既有错误提示，不静默。
5. 即梦对照证据按本节「已验证事实」记录，不把未发现的 32 KB 上限表述为“确认即梦无上限”。
6. 自动化按仓库规则串行执行 web `tsc --noEmit`、变更文件 ESLint、timeline 定向测试与 web 全量 Vitest 单 worker；浏览器走查结果写入「当前状态」。
7. 用户已明确确认并实现本节；自动化验证与浏览器走查全部通过（含超过 32 KB 文档的解析、常规保存、卸载兜底、撤销/重做与重新打开）后，状态方可由「已确认」改为「已实现」；验证结果写入「当前状态」。

10.28.7 确认事项
1. 用户已确认：素材条数完全无硬上限、整文档无字节上限，且保留片段 50/轨道上限/字段级校验/保存链路现状作为边界（轨道上限已于 2026-11-29 由 `specs/canvas/timeline/canvas-timeline-model-revision.md` 第 3 节取消）。

10.28.8 当前状态
已实现；代码已随 cb0ffcac 提交。模型、编辑操作、编辑器 UI 与中英文案中的素材数量/整文档字节限制已移除；字段级校验与片段 50 上限保留。2026-12-02 二轮评审修复（未提交）：上传入口在文档片段总数达到 50 时禁用，并通过禁用原因可访问名称表达；新增 50 片段禁用的组件测试。素材箱头部已移除「素材」标题与数量，`timeline.bin.title/count` 中英文案删除，头部仅保留折叠与上传入口。自动化：web `tsc --noEmit` 通过；ESLint 0 error（6 条既有 `<img>` warning）；timeline 定向 642/642 通过；web 全量 Vitest 单 worker 280 文件 / 2715 用例全部通过（10.28 主体实现时）；二轮评审修复后 timeline 定向 646/646、web 全量 280 文件 / 2719 用例通过。浏览器走查（2026-12-02）：确认素材箱头部不再显示标题与计数；通过剪贴板载荷创建 51 素材 / 60 视频轨、文档 33,451 bytes（> 32 KB）的合法时间线节点，编辑器显示 51 个移除按钮与 60 个可见性按钮，素材箱内部滚动正常（clientHeight 236 / scrollHeight 1999）；可见性切换的撤销/重做正常；关闭编辑器后画布「已保存」，重新打开与整页刷新后 51 素材、60 轨道与隐藏态均保留；隐藏轨道后立即派发 `pagehide` 触发 `flushOnUnload` 的 keepalive 保存，刷新后数据仍保留；清理走查节点后画布「已保存」，原时间线节点未受影响。未覆盖：真实文件上传路径的 51 素材（走查素材为带合法存储 key 的构造载荷，不涉及上传链路）。

#### 10.29 可视轨左裁剪端点语义（2026-12-02，已确认）

> 2026-12-02 用户反馈：“有个bug，图片素材，从开头往前拉动时，现在时长时从后面增加的，你能懂我的意思吗？你可以参考下opencut，不要改代码，先讨论”，随后补充“所有轨道都是这样的吧，你可以看一下”，并要求按覆盖轨、主轨、图片、视频与音频轨分别给出方案。本节记录根因、OpenCut 对照与左裁剪语义。2026-12-02 用户回复「按此确认」并指示「开始实现」，四项决策见 10.29.8，本节状态「已确认」；实现与验证见 10.29.9。本节取代 4.3、10.11.2.3、10.11.2.6 与 10.11.3.7 中可视轨左把手及左切的相关表述；4.3 与 10.11.2.3 的音频左把手规则不变。

10.29.1 现状与问题
1. 已验证事实（`operations.ts` 的 `trimClip`）：可视轨（主轨与覆盖轨）左把手只改源内 `in`/`out`，从不修改时间线 `start`。视频左把手 `durationTicks' = clamp(curTicks - deltaTicks, 1, …)`、`inTick' = outTick - durationTicks'`；图片左把手 `outTick' = clamp(outTick - deltaTicks, 1, …)`；`start` 保持原值。因此拖左把手时片段左边缘不动，右边缘随时长移动。
2. 用户症状：图片片段左边缘向左拖动（意图延长）时，时长从尾部增加、左边缘不动。只读临时脚本矩阵（未入库，单位：秒）确认：覆盖轨图片 `[5,10]` 左拖 −2s → `[5,12]`（预期 `[3,10]`）；覆盖轨图片在 7s 左切 → `[5,8]`（预期 `[7,10]`）；主轨图片 `[0,5]` 左拖 −2s → `[0,7]`（预期不从尾部增长）；主轨与覆盖轨视频左拖同样只移动右边缘；音频轨左拖已正确（`start` 与 `in` 同步移动、右边缘固定）。
3. OpenCut 对照（已验证事实）：pre-rewrite 分支 `apps/web/src/timeline/group-resize/compute-resize.ts` 的左侧 resize 为 `startTime += deltaTime`、`duration -= deltaTime`、`trimStart += sourceDelta`、`trimEnd` 不变，即右边缘固定、左边缘跟随指针；图片（`sourceDuration` 为空）左延不设源内上界，只受左邻居与 0 限制。Leosa 当前可视轨左把手与该语义相反。

10.29.2 目标与范围
1. 目标：可视轨左把手改为「拖哪条边缘就动哪条边缘」——覆盖轨左边缘跟随指针、右边缘固定；主轨为无空隙序列，左拖不得再从尾部增长时长；播放头左切在覆盖轨上使起点落到播放头并保留 `[playhead, end)`。
2. 范围：`trimClip` 可视轨左分支、复用它的 `cutClipToPlayhead` 左切、拖动预览与提交链路、相关单元/组件测试与浏览器走查。把手与预览由布局纯函数推导，不需要改 UI 组件。
3. 非目标：不改右把手语义；不改音频轨左裁剪（已正确）；不把主轨改为自由起点或允许空隙；不改分割、换位、删除涟漪、右把手预算、项目帧率量化、1 个项目帧最短、空操作不产生历史等既有约定；可视轨左裁剪的时间吸附按 10.11.2.3 2026-12-08 修订执行。

10.29.3 业务规则（左把手；`d` 为指针水平位移换算的秒数，向右为正，按当前项目帧率量化；`end = start + 派生时长` 为固定右边缘；帧率口径见 `specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 3；下述直接加减 `in/out` 的公式为 rate 1 的退化写法，rate ≠ 1 时按本文 4.3 与 `specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 4.2 先得到新时间线时长、再对源边界单次取整，固定边缘仍按派生布局计算）
1. 覆盖轨图片：`start' = clamp(start + d, max(0, 同轨前一片段终点), end - 1 帧)`；`in` 恒为 0，`out' = end - start'`。右边缘不变，左边缘跟随指针；图片无源内上界，可向左延长至前一片段终点或 0 为止。
2. 覆盖轨视频：`start' = clamp(start + d, max(0, 同轨前一片段终点, start - in), end - 1 帧)`；`in' = in + (start' - start)`，`out` 不变。右边缘不变；`start - in` 下界保证 `in' >= 0`，`in = 0` 时继续左拖为无操作（不能凭空延长素材头）。
3. 主轨图片：主轨无空隙、起点由顺序与累计时长决定，左边缘不能脱离序列自由移动。只支持缩短：`d > 0` 时 `out' = clamp(out - d, 1 帧, out)`，后续片段左移补空（涟漪）；`d <= 0` 钳制为无操作，禁止从尾部加长（本次反馈的根因症状）。
4. 主轨视频：同上只支持缩短：`d > 0` 时 `in' = clamp(in + d, in, out - 1 帧)`，`out` 不变，后续片段左移补空；`d <= 0` 钳制为无操作。
5. 音频轨：维持现状（已符合右边缘固定）：`in' = clamp(in + d, 0, out - 1 帧)`，`start' = start + (in' - in)`；rate ≠ 1 时源边界按本文 4.3 与变速 Spec 规则 4.2 以派生时长映射，右边缘保持；`start' < 0` 或与前一音频片段重叠时返回 `overlap` 拒绝（4.3 既有规则）。音频不套用可视轨的主轨/覆盖轨钳制。
6. 通用：可视轨左裁剪继续使用 10.11.2.3 的帧量化、1 帧最短、时间吸附（2026-12-08 修订：主轨排除源主轨全部片段，覆盖视频轨/文本轨排除自身；Shift 临时关闭）、指针取消恢复起拖前文档、预览与提交同源等约定；钳制后结果与起拖前相同则不产生历史（10.11.2.8）。
7. 顺序不变量：覆盖轨片段数组按起点升序；`start'` 不早于前一片段终点、`end` 不变且不超过后一片段起点，保证左裁剪不改变同轨顺序，无需重排。

10.29.4 播放头左切
1. 覆盖轨（图片/视频）：左切复用新左裁剪语义，取 `d = playhead - start`：起点落到播放头、右边缘不变；图片 `out' = end - playhead`，视频 `in' = in + (playhead - start)`、`out` 不变。保留 `[playhead, end)`，不再出现「起点不动、右边缘左移」。
2. 主轨：保持涟漪缩短，内容保留 `[playhead, end)`；片段在序列中的起点仍由顺序决定，后续片段左移补空。
3. 音频轨：维持 10.8.7 现状，保留 `[playhead, end)`。
4. `cutClipToPlayhead` 继续复用 `trimClip`；剪辑点必须严格位于片段内部、两侧各不少于 1 帧的既有校验不变。

10.29.5 异常与边界
1. 覆盖轨图片向左延长到前一片段终点或 0 即止；与前一片段已无空隙时左拖无操作。
2. 覆盖轨视频 `in = 0` 时不能向左延长；`in > 0` 时最多延长到 `in = 0`，左边缘与 `in` 同步停止。
3. 覆盖轨左裁剪缩短到 1 帧为止；继续拖动无操作，不会出现负时长。
4. 主轨左拖 `d <= 0` 始终为无操作：不改变文档、不产生历史，即使片段是主轨首片段或唯一片段也不从尾部加长。
5. 主轨左把手缩短仍受既有文档边界（400 片段等）与涟漪规则约束，本节不新增预算或上限。
6. 音频重叠、非法时间、缺失轨道/素材等既有拒绝语义不变。
7. 覆盖轨左右拖动到边界时，预览与提交使用同一钳制结果；取消恢复起拖前文档。

10.29.6 技术影响
1. `web/src/features/canvas/timeline/operations.ts`：`trimClip` 可视轨分支按「主轨 / 覆盖轨 × 图片 / 视频」拆分左把手规则；覆盖轨左分支首次修改 `start`（视频同时修改 `in`，图片修改 `out`），主轨左分支在 `deltaTicks <= 0` 时直接返回原文档。右把手语义不变；同轮修复覆盖轨右裁剪把秒当 tick 传给 `nextClipStartTick` 的缺陷，右界改按 `endTick` 比较，重复写回收敛为 `writeVisualClip`。
2. `cutClipToPlayhead` 继续复用 `trimClip`，覆盖轨左切自动获得「起点 = 播放头、右边缘固定」，不需要新增分支；主轨与音频左切行为不变。
3. `trackClipLayouts`、`TrimHandleOverlay`、`TimelineTracks` 的拖动预览与提交逻辑不需要修改：把手位置由预览文档布局推导，新语义下自动跟随；主轨左拖无操作时预览文档不变。
4. 测试：新增覆盖轨图片/视频左拖延长与缩短、覆盖轨左切、主轨左拖 `d <= 0` 无操作、主轨左拖 `d > 0` 涟漪缩短（视频与图片）、音频左拖保持不变（右边缘固定）、覆盖轨右裁剪不受更早片段压缩的回归用例；更新断言旧左把手行为的既有用例。
5. 不修改数据模型、序列化、持久化、导出、UI 结构与中英文案。

10.29.7 验收标准
1. 覆盖轨图片 `[5,10]` 左拖 −2s → `[3,10]`；左拖 +2s → `[7,10]`；起点受前一片段终点与 0 钳制；最短 1 帧。
2. 覆盖轨视频 `in > 0` 时左拖使起点与 `in` 同步移动、右边缘不变；`in = 0` 时继续左拖无操作；缩短到 1 帧为止。
3. 覆盖轨图片在 7s 左切（片段 `[5,10]`）→ `[7,10]`；视频左切保留 `[playhead, end)` 且 `in` 前移、`out` 不变。
4. 主轨图片/视频左拖 `d <= 0` 文档不变、无历史；左拖 `d > 0` 时长缩短、后续片段左移，结果不少于 1 帧。
5. 音频左拖行为与当前一致：`start` 与 `in` 同步移动、右边缘固定，重叠仍拒绝。
6. 拖动预览与提交同源，取消恢复起拖前文档，无操作不产生历史。
7. 实现后按仓库规则串行执行 web `tsc --noEmit`、变更文件 ESLint、timeline 定向测试与 web 全量 Vitest 单 worker，并在真实浏览器走查覆盖轨图片/视频与主轨两类场景；结果写入「当前状态」。
8. 本节「已确认」只能由用户明确设置；实现完成并验证全部通过后，状态方可由「已确认」改为「已实现」。

10.29.8 确认事项
1. 用户已确认：主轨左拖 `d <= 0` 采用「无操作」以避免从尾部增长；不把主轨改为允许空隙或自由起点，若未来需要则另行立项。
2. 用户已确认：接受主轨左把手缩短时「把手原位、右边缘左移、后续片段跟进」的涟漪表现，不隐藏主轨左把手，不改为其他编辑方式。
3. 用户已确认：覆盖轨图片左延不设源内时长上限（仅受相邻片段与 0 限制），与 OpenCut 图片无 `sourceDuration` 上界一致。
4. 用户已确认：覆盖轨视频左延到 `in = 0` 即止、不能凭空延长素材头。

10.29.9 当前状态
已确认并完成实现（工作区未提交）；用户 2026-12-02 回复「按此确认」。实现集中在 `operations.ts` 的 `trimClip` 左分支：主轨左拖仅在向右拖动时缩短并涟漪，覆盖轨左裁剪改为右边缘固定、起点跟随指针（图片改 out，视频同步改 in），`cutClipToPlayhead` 复用同一实现；音频轨与右把手不变。自动化（串行）：`operations.test.ts` 78/78；timeline 定向 32 文件 / 650 用例；web 全量 Vitest 单 worker 280 文件 / 2723 用例；web `tsc --noEmit` 通过；变更文件 ESLint 0 error。真实浏览器（preview 合成 pointer 事件，未保存草稿，均在松手前 Escape 取消）：覆盖轨视频左拖 +48px 时左把手与片段左缘右移、右把手不动；左拖 −48px 时左缘左移、右把手不动；主轨视频左拖 −48px 文档与几何完全不变；取消后几何恢复。未覆盖：覆盖轨/主轨图片的浏览器走查（图片语义由 `operations.test.ts` 覆盖）；OS 级物理鼠标；用户验收与 commit。

2026-12-02 补充修复（用户反馈）：拖动左右把手时预览画面跟随边缘帧、播放头竖线与时间码不动符合预期；但松手提交后预览画面未回到播放头帧，取消（Esc）路径正常。根因：`previewTrimEdge` 提交分支只发布草稿，随后草稿 effect 的 `engine.setData(draft.data)` 不传时间，引擎暂停态 `getTime()` 仍返回拖动时设置的边缘帧 `pausedTime`。修复：提交后显式 `engine.setData(draft.getData(), playheadRef.current)`（沿用 `exporting` 守卫），并修正注释。回归：新增 `TimelineEditorTrimPreview.test.tsx` 覆盖提交后回到播放头帧与取消后回到播放头帧；修复前提交用例红（引擎 1.5s ≠ 播放头 1.2s），修复后绿。自动化（串行）：timeline 定向 33 文件 / 652 用例；web `tsc --noEmit` 通过；变更文件 ESLint 0 error。真实浏览器（preview 合成 pointer 事件，画布 `mtxij9lscl5m0a`，已撤销本次裁剪）：主轨选中片段右把手左拖 24px，拖动中预览画布内容指纹变化、播放头时间码保持 `00:03:05`；松手提交后片段宽度 239.19→215.19px，画布指纹恢复为拖动前值（播放头帧）；Ctrl+Z 撤销后片段宽度恢复 239.19px、画布保持播放头帧。未覆盖：OS 级物理鼠标；用户验收与 commit。

2026-12-02 根因修复评审发现的覆盖轨右裁剪缺陷：`nextClipStartTick` 按 tick 比较片段起点，但可视轨右裁剪传入 `endTick / TIMELINE_FPS`（秒），同轨更早片段会被误当作「后一片段」，`budget` 塌缩为 1，视频被压成 1 帧、图片延长变为无操作。修复为传入 `endTick`，并把重复的 `mapVisualClip → fail → reflow` 写回抽为 `trimClip` 内的 `writeVisualClip`（右裁剪变量改名 `nextClipStart`）。回归：`operations.test.ts` 新增覆盖轨视频右裁剪不被更早片段压缩、受后一片段约束、图片右拉延长，主轨图片左拖涟漪，音频左拖右边缘固定；`operations.test.ts` 81/81、timeline 33 文件 / 655 用例（单 worker）、web `tsc --noEmit`、变更文件 ESLint 均通过。未覆盖：本次右裁剪修复的浏览器走查（由新增单测覆盖）；用户验收与 commit。

#### 10.30 时间线原声分离与 dB 片段音量（2026-12-04 随 `specs/canvas/timeline/timeline-audio-separation.md` 已确认；2026-12-05 已实现）

1. 分离/恢复业务规则以 `specs/canvas/timeline/timeline-audio-separation.md` 为单一权威，本节只记录对既有条款的取代与引用，不复制其正文。该 Spec 已确认并已实现：虚拟分离（复用同一 `sourceId`，不新增文件/素材/服务端请求）、同源冲突阻断、分离音频独立、无可用轨自动建轨、目标轨增益、工具栏/右键菜单/检查器三处入口、字段 `sourceAudioEnabled`、schema v8（v7 读取迁移、v6 链式迁移、v5 及更早拒绝，见 `specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 1.4–1.5 与 `specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 1）。
2. 音频轨源能力：音频轨片段可引用 `TimelineAudibleSource`（`kind === "audio"` 的音频源，或 `hasAudio === true`、`channels` 为 1/2 的视频源）；片段角色由轨道 `kind` 决定，`AudioFrameRef.kind` 取 `source.kind`。取代 2.2 第 7 项与 4.1 的「音频轨只接受音频源」。
3. 片段音量：视频/音频片段 `volume` 为 dB `[-60,20]`、默认 0；轨道 `volume` 仍为 0–1；图片片段 `volume === 0`。混音增益为 `track.volume * 10^(clip.volume/20)`，允许 `+20 dB`；主输出限幅按 `specs/canvas/timeline/timeline-audio-separation.md` §5 第 8 条，本节不重复。取代 2.1 的片段 0–1 注释、2.2 的 `volume ∈ [0,1]`、4.8 与 5.7 的旧增益口径。
4. 预览与导出筛选：视频轨片段仅在 `isAudibleVideoSource(source)` 且 `sourceAudioEnabled !== false` 时进入音频投影/导出音频列表；音频轨片段全部进入；导出计划与预览投影集合一致。实现口径见 `specs/canvas/timeline/timeline-media-engine-architecture.md` §5 第 7/8/10/11 条。
5. 入口：工具栏在删除按钮后条件渲染「分离音频/恢复原声」图标按钮（仅单选视频轨视频片段时显示；图片、音频片段、多选不显示）；片段右键菜单新增同名项；检查器新增「原声」区块。三处共用同一命令与可执行判定。检查器片段音量滑杆改为 dB（-60..+20、0.1 dB、`N dB`），轨道音量滑杆保持 0–100%。取代 10.8.3.1 的固定 6 按钮组成与 10.8.6.4 的检查器内容清单中与音量单位相关的部分。
6. 音频片段视觉：音频轨片段（含视频源）使用 OpenCut 风格紫色底 `#8F5DBA`、白色底部波形、20px 名称条与片段内 dB 音量线；视频轨片段保持原视觉；行高仍 64px。取代 10.8.4.5 的音频 peaks 默认视觉口径；详见分离 Spec §6 第 7/8 条。
7. 增益归属：分离音频只受目标音频轨轨道级音量/静音控制，原视频轨轨道级控制不再作用于它；片段级音量/静音在分离时复制，之后独立。见分离 Spec §2 第 5 条、§5 第 6 条。
8. 自动建轨例外：无可用音频轨时，分离自动追加一条音频轨，是内容放置的一部分且不创建空轨；内容放置（素材箱“+”、上传、画布候选）与分离的自动建轨边界以 `specs/canvas/timeline/canvas-timeline-model-revision.md` §3 第 9 条为准。
9. 验收按 `specs/canvas/timeline/timeline-audio-separation.md` 执行，不在此重复。技术影响涉及 `timeline/model.ts`、`operations.ts`、`playback-engine/`、`audio/`、`export/`、`editor/`、`lib/audio-peaks/`、`styles/globals.css` 与 i18n，详见该 Spec「技术影响」。
10. 本节状态随主 Spec「已实现」；实现、自动化检查、真实浏览器走查、真实导出与实机听感验收见主 Spec「当前状态」，代码随 `ddfd49af` 提交。

#### 10.31 预览图层 contain 与预览视口裁剪（OpenCut 对齐，2026-12-05，已实现）

> 2026-12-05 用户反馈：16:9 合成插入 9:16 素材时画面被拉成 16:9；下方时间线增加轨道行后，预览画面会盖住传输条的播放按钮。经对照 OpenCut classic / OpenReel，用户确认预览区以 OpenCut classic 为结构主参考。本节为第一阶段（正确性）：只修每层 contain、预览视口裁剪与传输条隔离，不新增预览缩放/平移/全屏（第二阶段已由 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §7 纳入）。状态「已实现」（2026-12-05 用户确认并验收，采用画布绝对定位的推荐方案）；已按本节实现，主体随 dfdd16ae、alpha 修复随 6436f3be 提交并推送，验证结果见 10.31.3。

1. **问题与根因（已验证事实）**：当前 `present()` 把每个图层的 `targetRect` 设为整个画框；WebGL2 后端按该矩形设置 viewport 并把纹理铺满，导致非画框比例的源被拉伸。Canvas2D 后端在 `targetRect` 内再次 `contain`，因此降级路径未暴露该缺陷；导出使用 contain，也正确。预览舞台没有 `overflow-hidden`，画布尺寸由 `ResizeObserver` + rAF 异步更新；时间线增加轨道行使舞台变矮时，画布可在更新前以旧尺寸越界，覆盖同一 Card 内的传输条。
2. **坐标分层**：预览区固定三层语义——合成画框（`previewFrameRect` 在舞台内容盒内按合成比例 contain 得到的逻辑矩形，尺寸为 `frame.width × frame.height`，宽高比等于合成宽高比）、渲染表面（backing，由 compositor 按画布逻辑尺寸与 DPR 管理；分辨率上限/预算的目标规则见 10.15.4.1.2，接入状态见 10.31.3 第 4 条）、预览视口（舞台内容盒，负责裁剪与背景）。图层适配只在合成画框内进行；不得用舞台尺寸、backing 像素或 Card 尺寸推导图层矩形。`previewFrameRect`、padding 0、画布直角、backing/DPR/图片档位规则不变（10.15.4.1）。
3. **每层 contain（业务结果）**：每个可见视频/图片层都必须先按源显示尺寸在合成画框内 `contain` 得到基础矩形，再应用片段 `transform`/`opacity`；变换后可超出画框并被预览视口裁剪。16:9 画框中的 9:16 源在未变换时左右留透明黑边，9:16 画框中的 16:9 源上下留透明黑边，不得拉伸。层内黑边透明，下层可见，最终黑底只在最底层可见（5.1）。具体 `RenderDescriptor` 坐标、`sourceRect`/`targetRect` 构造、后端绘制与预览/导出一致性以 `specs/canvas/timeline/timeline-media-engine-architecture.md` §6 第 6–9 条为单一权威，本节不复制其正文。
4. **绘制一致性（验收口径）**：WebGL2、Canvas2D 与导出对同一层的相对构图必须一致；不得出现「预览降级路径正确、主路径拉伸」或反向差异。具体后端契约见 `specs/canvas/timeline/timeline-media-engine-architecture.md` §6 第 6–9 条，本节只验收用户可见结果。
5. **预览视口裁剪**：预览舞台必须是裁剪视口：`relative`、`overflow-hidden`、`min-h-0`、`flex-1`，保持 `bg-neutral-900` 与 padding 0；画布采用 OpenCut 式显式定位——以舞台内容盒为包含块，按 `previewFrameRect` 与当前 zoom/平移得到的画布矩形绝对定位（`left/top/width/height`；默认 Fit 时即 `previewFrameRect` 的 `x/y/width/height`，见 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §7），不再依赖 flex 居中或内容溢出。画布的可见区域不得超出舞台内容盒；舞台裁剪在尺寸测量前即生效，`ResizeObserver` 尚未回调时也不得让画布越过舞台边界。Card 根节点的 `overflow-hidden` 不能替代舞台裁剪。
6. **传输条隔离**：传输条（播放/时间、比例、静音/音量、警告）是舞台的兄弟节点，位于裁剪视口之外，保持 `shrink-0` 与不透明 `bg-card` 背景；不得用绝对定位压在舞台上，也不得依赖画布 z-index 低于传输条来避免遮挡。添加/删除轨道、拖动时间线面板或窗口缩放只改变舞台高度；传输条始终完整可见、可点击，画布不得覆盖播放按钮、时间、比例或音量控件。
7. **尺寸更新与保留帧**：舞台尺寸变化仍按 10.15.4.1.3 的 `ResizeObserver` + rAF 合并更新画框，backing 防抖 120ms 与 10.14.2 保留帧不变；舞台为 0/隐藏时按 10.15.4.1.4 保留上次画框/backing，恢复显示时强制测量。画布 CSS 几何（`left/top/width/height`）由画框测量、当前 zoom 与平移共同写入（`specs/canvas/timeline/canvas-timeline-preview-editing.md` §7）；compositor/backend 的 `resize()` 只重建 backing 与 viewport，不得写 canvas CSS 尺寸，避免防抖中的旧 backing 重建覆盖新画布尺寸。裁剪是布局兜底，不是尺寸更新的替代；验收必须在可见标签页确认画框随舞台缩小。
8. **范围**：本节不新增画中画、独立预览窗口或工具栏重排；比例控件仍在传输条右格（10.17），传输条三段式组成不变，右格缩放/全屏入口按 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §7.8 扩展。预览缩放/平移/全屏已由该 Spec §7 纳入（第二阶段）；原失效引用 10.15.4.2.7 的现行相关条款为 10.15.6 第 7 条与 10.8.5.1（前者「不移动预设控件」已由 10.16/10.17 取代，后者「不新增全屏」由该 Spec 修订）。数据模型、播放时钟、音频、导出流程、持久化与服务端不变。

##### 10.31.1 验收标准

1. 16:9 合成 + 9:16 视频或图片源：预览完整显示竖向画面，左右黑边（层内透明，最终黑底），不拉伸；目标矩形宽高比等于源宽高比（取整误差内），水平居中。16:9 源铺满画框；9:16 合成 + 16:9 源上下留黑边；1:1、4:3、3:2、2.39:1 源同理。
2. 同一 descriptor 下 WebGL2 与 Canvas2D 的目标矩形一致（取整误差内）；强制 Canvas2D 时上述画面结果与 WebGL2 一致；导出中同一层的相对矩形（占画框比例）与预览一致。图片保留 alpha，层内黑边透明，下层内容可见。
3. 在 1557×745 与 1024×768 的可见标签页中，时间线从 1 轨增加到 2/3/4 轨（或拖高时间线面板、拖拽分隔条）：预览舞台变矮，画布的可见区域被舞台裁剪、底边不进入传输条；播放按钮、当前时间、比例、静音/音量控件的中心点 `elementFromPoint` 命中各自控件而非 canvas；无横向/纵向溢出，传输条始终可见可点击。
4. 快速连续添加/删除轨道、拖拽分隔条、窗口缩放时，即使画框更新滞后一帧，画布也不得覆盖传输条；无整幅黑帧（10.14.2 保留帧仍有效）。
5. WebGL2 不可用、强制 Canvas2D 或降级到 Null 时不崩溃；既有 10.15.4.1 的画框、10.15.4.2 的预设与 10.15.9 第 55 条的图片档位部分继续通过；backing 分辨率上限/预算缺口见 10.31.3 第 4 条，其接入生产由 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §7.7 要求；缩放/全屏入口由该 Spec §7.8 追加，不在本节验收范围。
6. 自动化：纯函数/描述符测试覆盖 16:9 画框 + 9:16 位图、16:9 + 16:9、9:16 画框 + 16:9 位图的 `targetRect` 比例与居中；WebGL2/Canvas2D 对同一 descriptor 的绘制矩形一致（取整误差内；Canvas2D 以纯函数/绘制 spy 断言，WebGL2 以 viewport 计算或共享矩形 helper 断言）；组件测试断言舞台为裁剪容器、传输条是舞台兄弟且不在裁剪容器内。
7. 真实浏览器走查：16:9 合成 + 9:16 视频与图片、9:16 合成 + 16:9 视频、1:1/4:3/2.39:1 源；1→4 轨；DPR 1/2；明暗主题；WebGL2 与强制 Canvas2D；控制台无新增错误。走查记录写入「当前状态」。

##### 10.31.2 技术影响

- `web/src/features/canvas/timeline/editor/TimelineEditor.tsx`：`present()` 按 `specs/canvas/timeline/timeline-media-engine-architecture.md` §6 第 7 条构造每层 `targetRect`（不再整框）；预览舞台增加 `overflow-hidden` 与画布 `absolute` 定位（`left/top/width/height` 来自 `previewFrameRect`）；传输条保持舞台兄弟、`shrink-0` 与不透明背景，不新增 z-index 兜底。
- `web/src/features/canvas/timeline/compositor/backends/canvas2d-backend.ts`：删除渲染内的二次 `containRect`，直接按 `targetRect` 绘制；`resize()` 只重建 backing，不写 CSS。
- `web/src/features/canvas/timeline/compositor/backends/webgl2-backend.ts`：保持按 `targetRect` 映射 viewport；不得恢复整框铺纹理；`resize()` 只重建 backing 与 viewport，不写 CSS。
- 两个后端共用 backing 尺寸 helper（只改画布像素缓冲）；画布 CSS 几何由 `applyFrame` 独占，避免旧 backing 重建覆盖新尺寸。
- `runBacking` 应用新 backing 时同步更新 `frameSizeRef`；descriptor 不得在 backing 生效后继续使用旧画框尺寸。
- 测试：新增/更新时间线与 compositor 的纯函数、组件测试；不新增服务端路由、数据库迁移、依赖、上传或持久化字段。
- 参考结构：OpenCut classic 的裁剪视口 + canvas mount 绝对定位 + `computeVisualTransform` 每层 contain；OpenReel 的 `object-contain`/`max-*` 不作为本项目的结构方案（与 10.15.4.1.1 的「不让 CSS 二次布局」冲突）。

##### 10.31.3 状态与待确认事项

1. 状态「已实现」（2026-12-05 用户确认 10.31，同日用户验收通过）；实现与验证结果记录在「当前状态」。
2. 已确认决策：画布 mount 采用 OpenCut 式「舞台裁剪 + 画布按 `previewFrameRect` 绝对定位」（本节验收按此编写）。不采用保留现有 flex 居中的备选方案。
3. 实现、自动化检查、可见浏览器走查与端到端导出对照已完成，用户验收已于 2026-12-05 确认通过；状态按 AGENTS 第十二章更新为「已实现」。提交与推送已另行确认完成（主体 dfdd16ae，alpha 修复 6436f3be）。
4. **范围外发现（已由后续 Spec 修复）**：媒体引擎迁移后 `previewBackingSize` 仅被测试引用，生产 compositor（WebGL2/Canvas2D）按原始 DPR 分配 backing，10.15.4.1.2 的 2560 长边/4,000,000 像素预算未接入。该问题与本节同属预览 backing/坐标区域，但不是用户本次反馈的两个问题；其接入生产现由 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §7.7 要求（2× DPR、2560 长边、4 MP），现行要求以该 Spec 为准。
5. **实现与验证（2026-12-05，已提交并推送 dfdd16ae）**：已实现每层 `targetRect` contain（`buildPreviewDescriptor`）、舞台 `overflow-hidden` + 画布绝对定位、Canvas2D 去二次 contain；同时修复两处尺寸竞态——后端 `resize()` 只重建 backing、不写 CSS；`runBacking` 应用新 backing 时更新 `frameSizeRef`。自动化：新增 5 个测试文件共 15 用例通过；web `tsc --noEmit`、变更文件 ESLint 通过；web 全量 Vitest 仅 1 个既有失败（`canvas-clipboard-format.test.ts` 期望 `schemaVersion` 3，提交的 model 为 4，与本节无关；HEAD 已复现）。
   - **画框与源比例（已验证）**：隔离项目 `/canvas/mx9v7fosnztfel`「验收-媒体引擎-20261205」。16:9 合成 + 9:16 图片（864×1536）与 9:16 视频（720×1280）在 WebGL2 下画框 904×508.5，竖向画面完整、左右黑边、不拉伸；9:16 合成 + 16:9 视频（1280×720）在 WebGL2 下画布 336×598，上下黑边；强制 Canvas2D 时同一画布中心列黑区上边界 204px，与期望 `(598−336×9/16)/2≈204.5px` 一致，顶部/中心/底部采样为黑/画面/黑。WebGL2 另以 9:16 图片在 1:1（画布 748×748）与 2.39:1（904×378.5）画框下走查，均等比居中、两侧黑边，无拉伸。
   - **其它源比例（已验证，Canvas2D 像素级）**：16:9 合成、backing 904×509 下，1:1（600×600）目标矩形 510×509 @ x=197；4:3（800×600）678×509 @ x=113；3:2（900×600）764×509 @ x=70；2.39:1（956×400）904×379 @ y=65；与 `containRect` 期望误差 ≤1px。WebGL2 未逐比例截图，由 `layerViewportRect` 单测覆盖同一 `targetRect` 映射。临时 PNG 上传后已通过「移除素材」删除全部片段与源，走查后节点恢复为原 5 个源、主轨片段 `start=0/4`；个人素材库计数仍为 230。
   - **层内黑边透明（已验证，Canvas2D）**：重叠节点、9:16 合成、t=3s，主轨 9:16 视频、叠加轨 16:9 视频；上下黑区采样 (119,88,79)/(130,89,64)，为下层画面而非黑色，中心为上层画面。WebGL2 构造器已启用 `BLEND` + `blendFuncSeparate`；真实透明 PNG 的层内 alpha 像素见下一条（发现的 WebGL2 缺陷已修复）。
   - **轨道、视口与传输条（已验证）**：1 轨图片节点舞台 904×748、16:9 画布 904×508.5；4 轨混合节点在 1478×1042 视口下把时间线高度调到最小 37.328 / 最大 80.364，舞台 904×322.8 / 904×748，画布均在舞台内；1557×745 默认高度下舞台 983×301、16:9 画布 535×301；1024×768 视口舞台 530×324、9:16 画布 182.25×324。各档位播放、当前时间、比例、静音、音量控件的中心点 `elementFromPoint` 均命中自身而非 canvas；文档无横向/纵向溢出。缩小瞬间旧画布 661×372 超出舞台约 49px 时被舞台裁剪，播放按钮仍命中；CSS 约 100ms、backing 约 150ms 内更新。
   - **DPR、主题与降级（已验证）**：DPR 2 下画布 CSS 336.375×598、backing 673×1196（2×），9:16 + 16:9 黑边正常；明暗主题下舞台保持 `bg-neutral-900`，传输条随主题且保持可点击；强制 `getContext('webgl2'|'2d')` 返回 null 时编辑器正常挂载、Null 后端不崩溃，播放/比例控件仍可命中。走查后恢复深色主题与 DPR 1。
   - **控制台（已验证）**：首次加载/热更新阶段的 `playheadVideoFrame`、`buildPreviewDescriptor defined multiple times` 错误来自旧页面实例（日志标注 earlier page load）；整页刷新后 dev overlay 仅 1 条 Insight、无 Issues，当前页面无新增 console error。
   - **真实透明 PNG 层内 alpha（2026-12-05 走查发现并修复，已通过）**：隔离项目 `mx9v7fosnztfel`「验收-双视频双音频」节点、t=5.0s，在叠加轨（视频轨 2）放置 1920×1080 RGBA 测试图：左 1/3 不透明红 (255,0,0,255)、中 1/3 半透明绿 (0,255,0,128)、右 1/3 全透明但 RGB 为蓝 (0,0,255,0)，下层为主轨视频；预览画布 904×509、DPR 1。期望：左侧红；中间为 50% 绿与下层混合；右侧与下层逐像素一致。
     - Canvas2D（已验证正确）：下层左/中/右为 (142,185,216)/(150,201,229)/(94,170,214)，叠加后为 (255,0,0)/(75,228,114)/(94,170,214)；中间绿通道 228 与期望 `0.5×255 + 0.5×201 ≈ 228` 一致，右侧与下层完全相同。
     - WebGL2（修复前，未通过）：同帧下层为 (127,184,219)/(151,201,228)/(95,170,214)，叠加后为 (255,0,0)/(75,164,114)/(95,170,214)；左侧与右侧正确，中间绿通道 164 比期望 228 低 64，R/B 正常。
     - 根因（已验证）：媒体 Worker 的 `createImageBitmap` 默认产出预乘 alpha 位图；测试图中间像素的原始纹理读回为 (0,128,0,128)，以 `premultiplyAlpha: "none"` 创建时为 (0,255,0,128)。WebGL2 以 `UNPACK_PREMULTIPLY_ALPHA_WEBGL=false`（默认）按直通 alpha 上传，`SRC_ALPHA` 混合再乘一次 `texel.a`，半透明像素被二次预乘；不透明与全透明像素不受影响。Canvas2D `drawImage` 自行处理预乘，故正确。
     - 修复（已验证）：`VideoLayer.bitmap` 明确为预乘 alpha；媒体 Worker 所有位图创建显式 `premultiplyAlpha: "premultiply"`；WebGL2 shader 改为 `vec4(texel.rgb * alpha, texel.a * alpha)`，混合改为 `ONE, ONE_MINUS_SRC_ALPHA`；Canvas2D 不变。新增 `webgl2-backend.test.ts` 覆盖 shader、混合因子与 opacity；timeline 测试 58 文件 / 707 用例通过，web `tsc --noEmit` 与变更文件 ESLint 通过。
     - 修复后复验（已验证）：同一场景 WebGL2 采样为 (255,0,0)/(75,228,114)/(94,170,214)，与 Canvas2D 完全一致；中间绿通道 228 等于期望，右侧与下层 (94,170,214) 逐像素一致。隐藏叠加轨时下层左/中/右为 (133,183,219)/(151,201,228)/(94,170,214)（下层视频帧与修复前走查略有差异，比较以同帧上下层为准）。
     - 导出复验（已验证）：同一节点导出 1080p MP4，1920×1080、10.027s、4,634,312 bytes；t=5.5s 叠加帧左/中/右为 (255,1,0)/(72,227,114)/(96,171,215)，t=6.5s 为 (255,1,0)/(72,228,114)/(92,168,212)，t=4.5s（无叠加）为暗色下层画面；左侧不透明红、中间约 50% 绿、右侧随下层视频变化，确认导出保留 alpha。导出节点已删除，MP4 保留在对象存储。
   - **端到端导出对照（已验证）**：在隔离项目「验收-双视频双音频」节点（1920×1080、8s、2 视频轨 + 2 音频轨）以导出设置 1080p 实际导出 MP4；编码、上传与派生视频节点创建均完成。产物 1920×1080、8.021s、4,809,672 bytes；页面内重新解码导出文件并逐帧取样：
     - t=0.5s（9:16 图片叠加层）：1920 宽帧内非黑内容 x=656..1263（宽 608），x<656 与 x>1263 为纯黑；期望 `containRect` x=656.25、宽 607.5，误差 ≤1px。
     - t=3.5s（9:16 视频主轨，图片叠加层已结束）：y=540 行内容 x=657..1263（宽 607），期望同上，误差 ≤1px；覆盖 `CanvasSink` `fit: contain` 的视频导出路径。
     - t=4.5s（16:9 视频主轨）：全帧抽样内容覆盖 x=0..1919，铺满帧宽，无 pillarbox。
     - 预览对照：同一节点 t=0 的 904×508.5 画布截图中，9:16 图片内容 CSS x≈307.9..594.3（宽 286–288），期望 308.98..595.02（宽 286.03）；换算占画框比例 left≈0.341、right≈0.657，与导出帧的 0.3417..0.6578 差异 <0.002（预览侧含截图缩放/JPEG 误差约 1–2px）。
     - 结论：图片层与视频层在导出成片中的相对矩形与预览、与 `containRect` 期望一致；端到端导出对照通过。导出产物节点已通过撤销移除，派生 MP4 仍保留在对象存储。
     - 历史说明（2026-12-06）：以上为默认变换（`transform` 为零值、`opacity` 为 1）下的导出证据；现行导出要求在基础矩形等宽高比画面之后再应用片段 `transform`/`opacity`，见 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §9。
   用户验收（2026-12-05）：已确认通过，本节状态更新为「已实现」。

#### 10.32 音频区向上新建轨（2026-12-08，已确认）

> 2026-12-08 用户反馈音频素材向上拖动时无法新建轨道、只有向下（末轨下缘热区）才能建轨，并明确要求「增加向上建轨」。本节为音频区新增逐行顶部 12/20px 热区：音频片段、音频素材与多选音频成员可悬停任一条音频轨行顶部，在该行上方新建音频轨。音频行主体（素材落轨/重叠回退、片段跨轨/重叠拒绝）、底部 28/36px 热区与音频不参与可视覆盖层定位插入的规则不变。用户于 2026-12-08 确认「确认修订」，本节状态「已确认」，按本节实现。

> 2026-12-08 修订（实现后用户反馈）：向上建轨仍有两个缺口——源轨自身行顶部被排除，音频片段从自身行向上拖动无法建轨；音频内容越过音频区上边界进入紧邻可视行时仍按异类轨禁止，向上拖动显示禁止反馈。现将源轨自身行顶部热区纳入（要求纵向向上达到 5px 起拖阈值，纯横向移动保持同轨）；音频内容进入紧邻音频区的可视行且越过边界 20px 后按音频区顶部建轨，20px 内保持同轨移动以避免横向拖动轻微上漂误建轨；多选音频整组同轨拖动同时启用跟手浮层（`specs/canvas/timeline/canvas-timeline-multi-selection.md` G5）。本节状态保持「已确认」，按修订后规则实现。

##### 10.32.1 目标与范围

1. 目标：为音频内容提供与可视区顶部热区对等的向上建轨入口，并可按悬停音频行指定插入位置；建轨只在松手时原子发生，悬停只显示插入线。
2. 适用内容：音频片段跨轨拖动、素材箱音频素材的 HTML5 拖入、多选整组中的音频成员（`specs/canvas/timeline/canvas-timeline-multi-selection.md` G6）。视频/图片/文本内容不适用，悬停音频区仍按 10.24.2.1 与 10.23.3.4 不可放置。
3. 不改变：音频轨行主体命中——素材箱音频仍有既有音频轨放置与重叠回退；音频片段跨轨仍按目标轨绝对起点与重叠拒绝；音频行主体不因放不下改走新轨（与可视覆盖层的「放不下→新轨」不同）；音频底部 28/36px 热区仍追加到音频区末尾。
4. 不新增按钮、菜单、键盘或空轨创建入口；不新增音频轨层级或主轨属性，音频轨仍为平级；不改 schema、持久化字段、导出计划与文件引用台账。

##### 10.32.2 热区与插入位置

1. 每条音频轨行在行盒顶部提供 12px 进入 / 20px 退出热区：未进入时指针位于行盒顶部起 12px 内进入；已进入后向下移动不超过行顶 20px 仍保持；超过 20px、进入其他行或离开轨道视口后退出。滞回只向下延伸，不向上一行延伸；热区随轨道内容滚动，横向只认泳道可视区。
2. 顶部热区优先于音频行主体命中；未进入热区时行盒自 12px 以下、已进入后自 20px 以下按既有行主体语义。正在拖动的音频片段同样解析源轨自身行的顶部热区，但仅在纵向向上位移达到 5px 起拖阈值时生效；纯横向移动即使指针位于行顶 12px 内也保持同轨语义。音频素材没有源轨，全部音频行顶部热区可用；多选整组以锚点片段所在轨为源轨，规则相同。
3. 插入边界按音频显示顺序计算：悬停音频行在该顺序中的下标为 i、音频轨数量为 n，则顶部热区边界为 i（新轨位于该行上方），取值范围 0..n−1；i=0 即音频区顶部（主轨下方）。顶部热区之外，底部热区边界为 n（音频区末尾），沿用既有 28/36px 与末轨下缘锚点。
4. 边界转换为 `data.tracks` 数组插入下标后，在松手提交内插入；音频显示顺序为 `data.tracks` 中音频轨的数组顺序。顶部热区与底部热区的新轨目标都携带数组下标；底部热区取 `data.tracks.length`（等价于追加）。新轨不预创建：悬停只显示插入线，松手后才存在。
5. 插入线：顶部热区在悬停音频行上缘画 2px 插入线（内容坐标，随内容滚动），样式与既有新建轨插入线一致；底部热区仍画在内容底部（全部行盒高 − 2px）。同一时刻只画一条线，随解析结果切换；离开热区/轨道后清理。
6. 音频内容（含纯音频多选组）越过音频区上边界、进入紧邻音频区的可视行时，按“音频区顶部（边界 0）建轨”处理：插入线画在首条音频轨上缘，松手在音频数组首位建轨。音频区上边界以上 20px 内保持同轨移动；超过 20px，或已在源轨顶部热区激活新建轨手势时，才转为该建轨目标。混合类型组包含非音频成员时仍不可放置；更上方的可视行与轨道视口顶部热区不响应音频内容。

##### 10.32.3 放置与提交

1. 素材箱音频素材：松手时一次 `draft.commit` 在解析出的数组下标建一条音频轨，并在新轨按 10.23.3.6 放置片段（`start` 为 tick 域量化落点，见 `specs/canvas/timeline/canvas-timeline-audio-time-precision.md` 规则 2；新轨为空，无重叠回退），选中新片段与新轨；播放头不变，横向落点仍按 10.23.3.3。
2. 音频片段跨轨：松手时一次提交同时建轨并按 10.24.2.3 迁移片段（落点锚定被拖片段原始起点、tick 量化、`start` 非负；新轨为空，不存在重叠；源轨清空按空轨规则删除），播放头不变，选区指向新轨与被移动片段。
3. 多选整组：锚点音频单元解析到顶部热区时，所有走新轨路径的音频来源层级单元按显示顺序组成连续新轨块，从该边界起插入（块首轨位于悬停行上方）；底部热区仍追加到末尾。可视成员仍按 10.24.3.5 在可视区解析；整组一次提交，失败零提交（G6 同步修订）。
4. 失败与取消：悬停、离开热区、Esc、`dragend` 无 drop、导出中与任意校验失败均零提交、不产生空轨；错误码沿用 `reportEditError` 与 `timeline.editError.<reason>`，不新增文案。
5. 命中优先级：与内容类型匹配的热区优先于行主体；音频底部热区与音频行顶部热区在纵向上不重叠。音频内容悬停可视区（紧邻音频区上方的可视行按 10.32.2 第 6 条处理）、可视内容悬停音频区、导出中均不解析音频新轨。

##### 10.32.4 技术影响与测试

1. `operations.ts`：新增 `timelineAudioInsertIndexAtDisplayBoundary(data, boundary)`（0..音频轨数量 → `data.tracks` 数组下标；按实际音频轨顺序，无音频轨的 0 边界返回数组末尾）；`addTimelineTrackAt` 的 `kind` 扩展到 `"audio"`（音频下标 0..`data.tracks.length`，可视轨仍要求位于主轨之后）；`TimelineClipMoveTarget.new.trackType` 扩展到音频并保留 `insertIndex`；`TimelineMoveGroupPlacement` 音频分支增加必填 `newTrackInsertIndex`，`moveMoveGroup` 的音频新轨块按该下标插入并保持来源单元显示顺序。
2. `source-placement.ts`：`SourceDropPlacement.insertIndex` 与 `ClipNewTrackTarget.insertIndex` 对所有新轨目标给出数组下标（音频底部热区为 `data.tracks.length`）；`placeSourceAtDrop` 与 `commitClipToNewTrack` 的音频新轨分支统一走 `addTimelineTrackAt` / `moveClipToTrack`，删除 `findLast` 追加取轨与音频 append 特判。
3. `TimelineTracks.tsx`：音频热区解析由单一底部热区扩展为底部热区 + 逐行顶部热区；顶部热区用行实测矩形与 `relativeY` 判定 12/20px，返回音频显示边界、数组插入下标与插入线 `top`；源轨自身行的顶部热区按纵向向上 5px 起拖阈值解析，纯横向移动保持同轨；音频内容位于紧邻音频区的可视行时，按该行下缘到指针的距离判定 20px 滞后带，带内返回同轨、带外（或已激活新建轨手势）返回音频区顶部新轨目标；`DropResolution`/`SourceDropTarget` 的音频新轨目标携带非空 `insertIndex` 与 `lineTop`；`applyNewTrack` 的单片段与会话 `newTrack`/组 `newTrackInsertIndex` 均传递插入下标；`NewTrackInsertLine` 优先使用解析出的 `top`，底部热区仍回退内容底部。音频行顶部热区常量（12/20px）、上边界滞后带常量与既有视频顶部/音频底部热区常量就近定义在同一模块，按内容类型分离。
4. `TimelineEditor.tsx` 的提交链路只传递音频新轨插入下标；预览、导出、持久化、schema 与服务端不改。
5. 测试：`operations.test.ts` 覆盖音频边界换算（0/中间/末尾/无音频）、音频数组插入与校验、单片段新轨迁移、组块插入顺序；`source-placement.test.ts` 覆盖音频素材顶部热区建轨位置、底部追加、片段新轨提交；`TimelineTracks.test.tsx` 覆盖逐行顶部热区 12/20px、第一行/中间行插入线位置与数组下标、源轨自身顶部纵向建轨与纯横向不建轨、紧邻可视行 20px 滞后带与越带建轨、行主体既有语义不回归、底部热区仍追加、可视内容悬停音频区仍不可放置、多选音频组同轨跟手与组块顺序；编辑器层断言一步历史与撤销恢复。自动化按串行执行 web `tsc --noEmit`、变更文件 ESLint、timeline 定向测试与 web 全量 Vitest 单 worker。

##### 10.32.5 验收标准

1. 音频素材悬停任一条音频轨行顶部 12px 时显示该行上缘插入线；已进入后下移到行顶 20px 内仍保持，超过后恢复行主体目标；离开行/轨道后插入线清理。
2. 在第一行顶部松手：新音频轨位于主轨下方（原第一行之前），片段放入新轨；在中间行顶部松手：新音频轨位于该行上方；音频轨显示顺序与 `data.tracks` 数组顺序一致，撤销一次恢复建轨前状态。
3. 音频片段跨轨到其他音频行顶部：新轨建在该行上方并移入片段，落点仍锚定片段原始起点，播放头不变；源轨变空时同一提交删除。片段在源轨自身行内纯横向移动不出现向上建轨插入线；纵向向上达到 5px 且指针位于行顶 12/20px 内时，在该源行上方显示插入线并建轨。
4. 音频片段从源行向上越出音频区、进入紧邻音频区的可视行：距音频区上边界 20px 内仍按同轨移动（可继续拖入前方空隙）；超过 20px 后插入线移到首条音频轨上缘，松手在音频数组首位建轨；更上方的可视行与视口顶部热区仍不响应音频内容。
5. 音频行主体拖放/跨轨、音频底部热区追加、音频重叠拒绝、可视内容悬停音频区不可放置均不回归；多选音频组从顶部热区建轨时新轨块按显示顺序连续插入，整组一次提交、失败零提交；多选音频组同轨拖动时整组跟手位移。
6. 真实浏览器走查覆盖：单条与多条音频轨的第一/中间行顶部、滚动与缩放后行坐标、底部热区、源轨自身纵向建轨、紧邻可视行滞后带、多选音频组同轨跟手、素材箱与已有片段两条入口、明暗主题与 1024/1557 宽度；未走查项在「当前状态」列明。

#### 10.34 导出画质档位与自定义视频码率（2026-12-14，已确认）

> 2026-12-14 用户先讨论 OpenReel 式导出设置，明确「入点/出点范围导出不做」，随后确认「这一版就带自定义码率」。本节修订 10.17 的导出设置与档位探测：在分辨率之外增加画质三档与自定义视频码率，并在确认导出前显示预计大小；输出规格、渲染管线、上传与派生节点流程不变。2026-12-14 用户回复「按建议定稿」，本节状态「已确认」，按本节实现。同日用户确认自定义码率改为「滑块 + 数字输入联动」（10.34.2.5）。

##### 10.34.1 目标与范围

1. 目标：让用户在导出时按用途选择画质/体积，并可直接输入视频码率；导出设置仍保持轻量弹层，不引入 OpenReel 式完整自定义面板。
2. 范围：导出设置、能力探测与导出取消/状态衔接，以及相关测试；受影响文件清单见 10.34.8 第 1 条。
3. 不变：输出 mp4（H.264 + AAC）、音频 128 kbps / 48 kHz / 双声道、视频帧率等于文档 `fps`、整条时间线、fastStart；导出后上传派生文件并创建视频节点；导出设置只属于本次编辑器挂载，不写文档、历史或存储。
4. 非目标：入点/出点范围导出（用户 2026-12-14 明确不做）；容器格式、编码器、导出帧率、音频参数、平台预设、保存自定义预设、目标体积/两遍编码、智能渲染、静帧导出、响度归一化；自定义分辨率。导出设置不改变合成画幅。

##### 10.34.2 导出设置界面与默认值

1. 「导出设置」popover 在现有分辨率行之外增加「画质」行与预计大小行；继续使用 shadcn `Popover` / `Select` / `Slider` / `NumberInput`（compact）与主题 token，不改为大对话框。
2. 画质选项：高画质、标准、小体积、自定义；默认「标准」。
3. 分辨率沿用 10.17：1080p / 720p；1080p 可用时为默认，否则回落到首个可用档位。
4. 预设画质只列出当前分辨率下经编辑器打开时能力探测支持的档位；某分辨率没有任何支持的预设档位时，该分辨率不进入可选列表。自定义与预设共用该分辨率闸门：只有该分辨率至少一个预设档位可编码时，该分辨率与自定义才可选；自定义值本身不参与编辑器打开时的矩阵枚举，确认时按精确值探测。
5. 选择「自定义」后显示「视频码率」行，与分辨率/画质行同构（2026-12-14 用户确认）：标签在左，右侧同一行内为 `Slider` + `NumberInput variant="compact"`（单位走 suffix），导出设置 popover 适当加宽以容纳滑杆；范围与步进同 10.34.3；滑块与数字输入双向同步，拖动或键盘调节时实时更新输入与预计大小；数字输入仍是精确输入与校验入口，空值/非数字/超出范围/步进不合法时确认禁用并显示行内错误。首次选择时以当前分辨率的标准档码率初始化。切换走再切回保留本次会话最后输入；分辨率变化后超出新范围时钳制到最近边界并同步滑块与输入，仍在范围内则保留。输入为空时滑块以标准档位值占位；按下滑块即采纳该占位值，避免点击占位位置无响应。非空非法值不经滑块改写：越界值按边界钳制展示，步进不合法保留原值，确认仍由行内错误禁用。
6. 预计大小：使用与导出计划相同的时长、分辨率和有效码率，经现有体积估算函数计算；分辨率、画质或自定义码率变化时更新；仅提示，不阻断导出。输入无效时显示占位而不显示估算值。
7. 设置只属于本次编辑器挂载：不写入时间线文档、本地历史、浏览器存储或剪贴板；关闭重开回到默认。

##### 10.34.3 码率档位与自定义范围

1. 标准档沿用现行码率：1080p 3.5 Mbps、720p 2.5 Mbps。
2. 高画质与小体积为显式档位码率，不使用全局倍率；已确认值：

| 分辨率 | 高画质 | 标准 | 小体积 |
| --- | --- | --- | --- |
| 1080p | 8 Mbps | 3.5 Mbps | 2 Mbps |
| 720p | 5 Mbps | 2.5 Mbps | 1.5 Mbps |

3. 自定义码率以 Mbps 输入、内部换算为 bps；已确认范围：1080p 1–15 Mbps、720p 0.5–10 Mbps，步进 0.1 Mbps。范围只作产品防呆，最终可用性由 10.34.4 的能力探测决定。
4. 有效码率是导出计划、能力探测、编码配置与体积估算的唯一来源；调用点不得自行换算或写死档位码率。

##### 10.34.4 能力探测与导出闸门

1. 编辑器打开时的预设探测从「按分辨率」扩展为「分辨率 × 预设画质」矩阵：对每个组合用 `timelineVideoCapabilityOptions(缩放后宽高, 文档 fps, 档位码率)` 探测 H.264；AAC 仍只探测一次。结果三态保持 10.25：支持 / 不支持 / 探测失败。
2. 导出按钮闸门：至少一个预设组合可编码时启用；全部不支持或探测失败时按 10.25 的独立文案禁用。探测失败与不支持严格区分，不自动重试。
3. 预设画质只列当前分辨率下支持的档位；自定义不参与编辑器打开时的矩阵枚举。
4. 用户点击「确认」时，先按当前设置（分辨率 + 有效码率）执行一次精确能力探测：
   - 支持：关闭 popover，按现有流程开始导出；`prepareTimelineExport` 仍按 10.17.4 用同一设置再次探测，参数不得分叉。
   - 不支持：留在导出设置，显示「当前设备不支持该码率，请降低码率或选择其它档位」类行内错误，不开始导出、不进入导出进度。
   - 探测失败：留在导出设置，显示 10.25 的 `probeFailed` 独立文案，不误报为不支持。
5. 确认探测在途时确认按钮禁用并显示检测中；用户改变设置、关闭 popover 或关闭编辑器后，旧探测结果不得回写或启动导出（latest-wins / 取消）。
6. 自定义码率达到编码器不支持的值时，不得静默回退到标准档；必须由用户调整。
7. 确认导出后（含画布保存 flush 等待）立即关闭设置弹层；从确认到导出结束导出入口禁用，不得重新打开。设置控件保持挂载，导出期间外层隐藏；导出结束后再次打开保留本次编辑器会话设置。

##### 10.34.5 计划、编码与渲染

1. 导出设置由单一 `resolution` 扩展为 `TimelineExportSettings`：分辨率、画质、可选自定义码率；有效码率经 `timelineExportBitrate(settings)` 产生。
2. `buildTimelineExportPlan(data, settings)`、`estimateTimelineExportBytes(duration, settings)`、`prepareTimelineExport(data, settings, signal?)`（可选中止信号：取消立即结束能力探测等待，AAC 准备期间取消后不再启动后续探测，晚到探测结果与异常丢弃）与 `checkTimelineExportSupport(width, height, frameRate)`（返回预设支持矩阵）同步改签名；`plan.videoBitrate` 取有效码率。
3. `encoding.ts` 的 `timelineVideoCapabilityOptions` 接收缩放宽高、文档 fps 与有效码率，`createTimelineVideoSource` 接收 canvas 与有效码率，码率参数只来自有效码率，探测与编码共用同一码率质量与硬件加速取值；`CanvasSource` 仍只在编码模块构造。
4. `render.ts` 的封装、音频、上传与清理不变；准备阶段仅新增可选中止等待（第 2 条）；只消费计划中的有效码率，不新增容器或编码器分支。
5. UI：`TimelineExportControl` 的 `resolutions` prop 改为设置支持矩阵，`onExport` 参数改为 `TimelineExportSettings`；`TimelineHeader` / `TimelineEditor` 同步类型与状态。禁用原因、可访问名称与 10.25 三态文案保持。
6. i18n 同步新增/更新画质、档位、自定义码率、范围错误与预计大小等中英文键，并迁移全部调用方；不保留无调用方的旧键。

##### 10.34.6 异常与边界

1. 自定义输入为空、非数字、超出范围或步进不合法：确认禁用并显示行内错误。失焦时越界或步进不合法的非空数值保留原值，不自动钳制或取整；空串与非数字文本按共享 `NumberInput` 契约在失焦后清空回显示态（不视为有效输入）。滑块拖动/键盘调节只产生范围内的合法值，不替代输入校验。
2. 切换分辨率或能力矩阵变化导致活动分辨率回退时，自定义值超出新范围则钳制到最近边界并更新显示；仍在范围内则保留。
3. 自定义码率在确认探测中不支持：留在导出设置并提示；用户可降低码率、换档位或取消。
4. 探测器抛错：显示 `probeFailed`，不写失败记忆，不自动重试（10.25）。
5. 设置变化、能力矩阵变化导致有效设置自动回退、关闭 popover 或编辑器卸载时取消在途确认探测；晚到结果丢弃。
6. 全部预设组合不可编码：导出按钮禁用，按 10.25 文案说明；自定义与预设共用该闸门，不绕过。
7. 现有空时间线、仅音频、无视觉片段、源缺失/截断、上传失败、取消等导出异常不变。

##### 10.34.7 验收标准

1. 打开导出设置：分辨率 1080p（可用时）、画质标准；预计大小有值；只列可编码的预设档位。
2. 切换高画质/标准/小体积，预计大小随之变化；确认后导出计划的有效码率与档位表一致。
3. 选择自定义：输入框与滑块以标准档码率初始化；两者双向同步，滑块调节实时更新输入与预计大小；合法值可确认；非法值确认禁用并显示错误；切换分辨率按规则钳制或保留。
4. 自定义合法值导出：输出视频的实际码率/体积与目标档位同量级（允许编码波动）；预计大小仅作提示。
5. 自定义不支持值：确认时留在导出设置并显示码率不支持文案，不产生导出进度、不上传、不创建节点。
6. 探测失败：显示 `probeFailed`，不显示为不支持；不自动重试。
7. 现有 10.17 分辨率行为、10.25 三态、取消/禁用原因、AAC 探测与导出后节点创建不回归。
8. 单测覆盖档位映射、有效码率、体积估算、探测矩阵与探测参数；组件测试覆盖默认值、切换、自定义输入、范围校验、钳制、确认探测与错误路径；浏览器走查覆盖三档与自定义导出（至少 1080p 标准、720p 小体积、一个自定义值）以及不支持路径（可构造时），并用 ffprobe 或导出文件元数据核对码率/尺寸；类型检查、ESLint、timeline 定向测试与 web 全量 Vitest 按仓库规则串行执行。

##### 10.34.8 技术影响与测试组织

1. 受影响文件：`web/src/features/canvas/timeline/export/plan.ts`、`encoding.ts`、`render.ts`、`output-node.ts`、`web/src/features/canvas/timeline/source-probe.ts`、`web/src/features/canvas/timeline/editor/TimelineExportControl.tsx`、`TimelineHeader.tsx`、`TimelineEditor.tsx`、`web/src/components/ui/slider.tsx`、`web/src/lib/file-access/abort.ts`、`index.ts`、`web/src/lib/i18n/zh-CN.json`、`en-US.json`。
2. 测试文件：`web/src/__tests__/features/canvas/timeline/` 下的 `export-plan.test.ts`、`export-support.test.ts`、`export-encoding.test.ts`、`export-render-truncation.test.ts`、`TimelineExportControl.test.tsx`、`TimelineHeader.test.tsx`、`TimelineEditorExportSupport.test.tsx`、`playback-engine-document.test.ts`、`text-export-plan.test.ts`，以及 `web/src/__tests__/architecture/timeline-export-encoding-contract.test.ts`、`web/src/__tests__/lib/file-access-abort.test.ts`、`web/src/__tests__/lib/i18n/timeline-keys.test.ts`、`web/src/__tests__/components/Slider.test.tsx`；新增或扩展导出设置纯函数/探测矩阵用例，架构约束测试继续锁定 `CanvasSource` 只在 `encoding.ts` 构造、探测与编码共用参数 helper。
3. 服务端、数据库、schema、持久化、台账、上传协议与派生节点流程不变。
4. 本节作为 10.17 的修订，不另立独立 Spec；实现后在本节「当前状态」记录证据。

##### 10.34.9 已确认决策与当前状态

1. 档位码率（2026-12-14 用户回复「按建议定稿」）：1080p 高画质 8 Mbps、标准 3.5 Mbps、小体积 2 Mbps；720p 高画质 5 Mbps、标准 2.5 Mbps、小体积 1.5 Mbps。
2. 自定义码率：Mbps 输入、步进 0.1；范围 1080p 1–15 Mbps、720p 0.5–10 Mbps。范围只作产品防呆，最终可用性由导出前精确探测决定。
3. 闸门：自定义与预设共用分辨率闸门——只有该分辨率至少一个预设档位可编码时，该分辨率与自定义才可选；自定义值本身不参与编辑器打开时的矩阵枚举，点击确认时按精确值探测。
4. 探测与错误：点击确认时按最终设置做一次精确探测；不支持显示 `timeline.export.customBitrateUnsupported` 行内文案并留在导出设置，探测异常显示 10.25 的 `probeFailed`，均不自动重试、不静默回退。确认探测是 UI 结果，不新增 `unsupported-bitrate` 错误码；计划校验新增 `custom-bitrate` 失败原因，最终 `prepareTimelineExport` 预检沿用 `unsupported`。
5. 防抖探测：不做输入过程中的防抖探测，只在点击确认时精确探测。
6. 滑块 + 数字输入联动（2026-12-14 用户确认推荐项）：自定义码率同时提供滑块与数字输入并双向同步；范围与 0.1 Mbps 步进不变；滑块只产生合法值，数字输入保留空值/非法值校验路径。数字输入复用 `components/ui/number-input` 的 compact 形态（与多角度/打光面板的滑杆组合一致）；标签与滑杆组合同一行，与分辨率/画质行对齐；导出设置 popover 加宽以容纳滑杆。
7. 当前状态：已确认（2026-12-14 用户回复「按建议定稿」）。实现代码已随 `4819aed6` 提交并推送，第五至十五轮复查修复已随 `ebe755ea` 提交并推送。实现与验收记录：
   - 类型检查、ESLint 通过；timeline 定向测试与 web 全量 Vitest（351 文件 / 3553 用例，单 worker）通过；编码契约基线随探测调用点收敛为 1 处（`canEncodeTimelineVideo`）同步更新。
   - 代码复查（2026-12-14，用户要求「检查一下是否有bug和死代码，不需要向后兼容」）：自定义码率的范围/步进校验继续由 plan 单一实现，滑块、数字输入与错误文案的步进统一取 `TIMELINE_EXPORT_CUSTOM_BITRATE_STEP`；删除旧 `resolutions` 链路，新增公共导出均有调用方，无 `parseCustomBitrate`/`readMbps` 残留。修复边界问题：停在预设档位时切换分辨率，隐藏的自定义值此前未按新范围钳制，切回「自定义」会显示无法确认的旧越界值；现按 10.34.6.2 始终钳制并补组件回归测试。复查后类型检查、ESLint、timeline 定向测试与 web 全量 Vitest 复跑通过。
   - 第二轮复查（2026-12-14，同一要求）：能力矩阵在编辑器打开期间变化导致活动分辨率自动回退时，自定义码率同样按新范围钳制（10.34.6.2），不再出现输入值越界而滑块已钳制的矛盾；预设档位确认探测不支持时统一显示 `customBitrateUnsupported` 文案（10.34.4.4）；导出期间设置控件隐藏但保持挂载，导出结束再次打开保留本次会话设置（10.34.2.7）；`handleExport` 在画布保存 flush 等待窗口用同步 ref 占位，杜绝再次确认启动第二条导出链路（§6 第 11 条）。重复规则收敛：分辨率闸门统一为 `timelineExportAvailableResolutions`（10.34.2.4）、画质回退统一为 `fallbackPresetQuality`，`checkTimelineExportSupport` 直接构造支持矩阵（无中间 Map 与不可达回退），移除 `TimelineExportControl` 内冗余 `mountedRef`（编辑器自身的挂载 ref 保留）；§6 第 1–3 条同步到 10.34.3.4 / 10.34.4 的码率与探测口径。复查后类型检查、ESLint（0 error，仅既有 warning）、timeline 定向 7 文件 / 79 用例与 web 全量 Vitest（351 文件 / 3558 用例，单 worker）通过。
   - 第二轮浏览器走查（2026-12-14）：自定义 6 Mbps 启动导出后，导出入口仍挂载于 `hidden` 容器、不可见；点「取消导出」返回编辑器，再次打开设置仍为自定义 6 Mbps（预计 20.3 MB）。能力矩阵自动回退钳制与预设档位不支持文案在本机不可构造（1080p 各预设均受支持），由组件测试覆盖；当前页面无新增控制台错误（编译/水合错误均标记为 earlier page load）。
   - 第三轮复查（2026-12-14，同一要求）：修复导出启动窗口的弹层残留——Radix popover 经 body Portal 渲染，外层 `hidden` 只隐藏触发器、不隐藏已打开的弹层；现确认导出即关闭弹层，并以 `exportStarting` 响应式状态从确认到画布保存 flush 完成同步禁用导出入口（10.34.4.7），窗口期内无法重开设置或二次确认。能力矩阵自动回退改变有效设置时，晚到的旧确认探测结果按 `settingsKey` 在提交阶段失效，不再以旧设置启动导出（10.34.6.5）。自定义码率输入为空时滑块以标准档占位，按下滑块即采纳占位值（10.34.2.5）。死代码清理：删除 `fallbackPresetQuality` 不可达的 `?? "custom"` 回退、预计大小与自定义错误文案中不可达的兜底分支；`selectResolution` 的同步钳制保留并注明与自动回退的职责差异。新增回归测试：自动回退丢弃在途探测、flush 期间导出入口禁用不可重开、空输入滑块占位采纳、弹层关闭后隐藏与设置保留。复查后类型检查、ESLint（0 error，9 条既有 warning）、timeline 定向测试（94 文件 / 1382 用例）与 web 全量 Vitest（351 文件 / 3559 用例，单 worker）通过。
   - 第三轮浏览器走查（2026-12-14，项目 mxkkt3ldip1z0s）：自定义码率清空后确认禁用并显示行内错误；按下滑块占位即采纳 3.5 Mbps，确认恢复可用、预计 12.8 MB。确认导出后导出入口切换为导出中禁用文案、弹层关闭（Radix 退出动画约 150ms），窗口期内点击不重开；取消导出返回编辑器，重开设置保留自定义 3.5 Mbps。控制台无新增错误（`formatBytes`/`parseCustomBitrate` 编译错误与 hydration 报错均为 earlier page load 的旧记录；`setPointerCapture` 报错来自无真实指针的合成 pointerdown，属走查工件）。
   - Spec 同步（2026-12-14，用户回复「同步修订」）：`canvas-timeline-frame-rate.md` 规则 7.3 的探测参数由字面 `{ width, height, frameRate }` 改为引用本节 10.34.4；矩阵探测包含档位码率，缓存键仍为 `宽x高x帧率`，打开导出设置不重复矩阵探测、确认时按最终设置精确探测。仅文档修订，实现不变。
   - 第四轮复查（2026-12-14，同一要求）：修复缺失的 `timeline.editor.exporting` 中英 i18n 键——导出启动窗口的禁用原因此前把原始键名写入 aria-label 与 Tooltip；补齐键并在 flush 回归测试中断言可访问名称。确认探测的取消改由有效设置变化唯一驱动：除 `settingsKey` 提交阶段失效外，移除事件处理器的无条件失效，码率在边界继续步进等同值事件不再静默取消在途探测（10.34.6.5）；新增「探测在途重新选择当前档位」「自定义码率在边界步进」两条回归测试。按实现收窄 10.34.2.5 的滑块占位口径为「输入为空」，非空非法值只做钳制/原值展示。死代码与向后兼容复查未发现新增无调用方 API、旧 `resolutions` 链路或兼容分支；新增 i18n 键成对且有调用方。浏览器复验确认导出入口的禁用原因渲染为「导出：正在导出」，不再出现原始键名；复查后类型检查、ESLint（0 error，9 条既有 warning）、timeline 定向测试（94 文件 / 1384 用例）与 web 全量 Vitest（351 文件 / 3561 用例，单 worker）通过。
   - 第五轮复查（2026-12-14，同一要求）：统一导出生命周期——移除仅覆盖 `canExport` 的 `exportStarting`，确认导出即在画布保存 flush 前进入 `exporting` 并创建 `AbortController`，flush 窗口内的关闭入口（含 Escape）随导出态禁用，`requestClose` 与再次导出另由同步占用标志拦截，编辑、上传、添加、拖放、快捷键与预览控制随导出态禁用（§6 第 11 条、10.23.4.7、10.34.4.7），取消导出在 flush 等待期间也可生效且不进入渲染（§6 第 11 条）；flush 意外抛错并入统一异常通知，不再成为未处理拒绝。导出设置弹层按 `exportStatus` 渲染状态文案，已打开的弹层在能力矩阵重算（`checking`）或探测失败（`probeFailed`）时不再误报为 `unsupported`（10.25）。`Slider` 与自定义码率 `NumberInput` 补充以 Mbps 为单位的 `aria-valuetext`（`Slider` 转发到 thumb 而非 root）；导出设置控件卸载清理改用 `useLayoutEffect` 失效在途确认探测（弹层关闭仍由 `handleOpenChange` 失效）。经核查 Radix 受控 `Select` 对当前值不触发 `onValueChange`，「重选当前分辨率误钳制」不成立，仅修正对应测试注释。文案口径修正：`canvas-timeline-frame-rate.md` 规则 7.3（帧率经探测参数传入，编码帧率只写入 `CanvasSource`/视频轨，不进编码配置对象）、10.34.6.1（空串与非数字文本按 `NumberInput` 契约失焦清空）与 `encoding.ts` 函数注释。新增/更新回归测试覆盖 flush 窗口内关闭与编辑禁用、flush 期间取消、弹层状态文案与 `aria-valuetext`；复查后类型检查、ESLint（0 error，9 条既有 warning）、受影响组件测试 4 文件 / 49 用例、timeline 定向与编码契约测试 94 文件 / 1387 用例、web 全量 Vitest（351 文件 / 3565 用例，单 worker）通过。
   - 第六轮复查（2026-12-14，同一要求）：独立审计未发现本次差异引入的无调用方 API、兼容分支或残留状态；修正文档口径（第五轮记录中「打开弹层」改为「已打开的弹层」——`checking`/`probeFailed` 时触发器禁用、无法新开；`useLayoutEffect` 明确为导出设置控件卸载清理；`TimelineHeader` 隐藏容器注释同时引用 10.34.2.7 / 10.34.4.7；`output-node.ts` 注释与调用方 `finishClose()` 对齐）。修复两处生命周期缺陷：flush 等待期间取消导出原要先等保存返回才生效（最长约 15s 无反馈），现取消立即结束等待并恢复编辑，在途保存继续由 `SaveManager` 收敛，且取消后仍不进入准备/渲染；导出成功通知捕获的旧 `requestClose` 可在后续导出期间绕过关闭闸门并静默中止导出，现关闭入口统一读取同步占位的 `exportBusyRef`，旧闭包不再生效，被拒绝的定位意向也不会遗留到之后的关闭。新增回归测试覆盖 flush 未返回时取消立即恢复、旧通知定位不关闭编辑器；修正测试中探测落定导致触发器外层结构切换（Tooltip → PopoverTrigger）后的陈旧节点引用，统一按当前 DOM 重新查询后点击。两处修复由组件测试覆盖，未做浏览器走查（flush 窗口与双导出通知时序在本机不可稳定构造）。复查后类型检查、ESLint（0 error，9 条既有 warning）、受影响组件测试 4 文件 / 50 用例、timeline 定向与编码契约测试 94 文件 / 1388 用例、web 全量 Vitest（351 文件 / 3566 用例，单 worker）通过。
   - 第七轮复查（2026-12-14，同一要求）：修复取消与卸载生命周期缺陷——`prepareTimelineExport` 新增可选中止信号，能力探测等待经 `lib/file-access` 新增的共享 `raceAbort` 在取消时立即以中止原因拒绝并丢弃晚到探测结果/异常；`handleExport` 在 flush、准备、渲染每个异步步骤后统一检查挂载/关闭/中止，晚到的准备或渲染成功不再继续渲染、提交输出节点或弹成功通知（此前取消在准备阶段不生效，且渲染在取消后晚到成功仍会提交）。编辑器卸载失效（`mountedRef`、上传/导出中止）移入 `useLayoutEffect` 清理，关闭提交到被动清理之间不再有异步续段窗口；能力探测晚到回写增加挂载守卫。删除编辑器局部 `flushCanvasSaveOrAbort`，flush 等待复用 `raceAbort`（取消立即结束等待，在途保存继续收敛）。独立审计未发现本次差异新增的无调用方 API、死代码、旧 `resolutions` 链路或兼容分支。口径修正：`requestClose` 注释与第五轮复查记录中关闭/导出闸门的引用改为 §6 第 11 条，上传/添加/拖放引用 10.23.4.7，弹层关闭/入口禁用引用 10.34.4.7，并修正第五轮「全部同步禁用」的机制表述（关闭入口与 Escape 随 `exporting` 禁用、`requestClose` 与再次导出由同步占用标志拦截，其余编辑/上传/预览随 `exporting` 禁用）；`encoding.ts` 注释明确宽高与帧率由 `CanvasSource`/视频轨消费，`TimelineHeader` 注释按条款拆分引用；10.34.5 第 2 条补记 `prepareTimelineExport` 可选信号参数。新增/补强回归测试：准备阶段取消立即恢复且不进入渲染、渲染在取消后晚到成功不提交输出节点、卸载中止在途导出且不提交、旧通知定位被拒后不遗留到正常关闭选中、flush 取消后添加与预览恢复可用、`prepareTimelineExport` 取消与预中止用例，以及 `file-access-abort.test.ts` 覆盖 `raceAbort` 立即拒绝与丢弃晚到结果。复查后类型检查、ESLint（0 error，9 条既有 warning）、web 全量 Vitest（352 文件 / 3574 用例，单 worker）通过；本轮无浏览器走查（取消/卸载时序由组件与单元测试覆盖）。
   - 第八轮复查（2026-12-14，同一要求）：独立审计（生命周期、死代码与 Spec 一致性）复核未发现其余新增缺陷。修复编辑器外部卸载后的旧通知定位闭包：`locateOutput` 在已关闭或已卸载时直接选中输出节点，`requestClose` 同时校验挂载状态，避免宿主为另一时间线打开新编辑器时被旧 `onClose` 关闭；新增「编辑器卸载后旧通知定位直接选中输出节点，不触发旧关闭」组件回归测试。重复实现收敛：删除 `source-probe.ts` 局部 `waitForProbe`，探测等待复用 `lib/file-access` 的 `raceAbort`（预中止分支同时获得晚到异常处理；该等待包装在第九轮随无调用方传入的 signal 参数移除，见下）。移除不具判别力的 Radix 受控 Select 同值重选测试（同值选项不触发 `onValueChange`，未经过组件取消逻辑；同有效设置保护由自定义码率边界步进用例覆盖）。修正 `handleExport` 晚到等待检查的条款引用为 §6 第 6 条，并修正第五、七轮记录中关闭/导出门控的机制表述（关闭入口与 Escape 随 `exporting` 禁用，`requestClose` 与再次导出由同步占用标志拦截）；10.34.8 补全受影响文件与测试清单。补齐晚到异常用例：`raceAbort` 中止后任务拒绝、`prepareTimelineExport` 取消后能力探测拒绝，并将第七轮记录中的「丢弃晚到结果/异常」改为与本轮用例对应的完整口径。复查后类型检查、ESLint（0 error，9 条既有 warning）、web 全量 Vitest（352 文件 / 3576 用例，单 worker）通过；本轮无浏览器走查（改动为卸载后旧闭包、等待辅助去重与测试判别力，由组件/单测覆盖）。
   - 浏览器走查（项目 mxkkt3ldip1z0s，25.0s 合成，ffprobe 核对）：1080p 标准 → 1920×1080/30fps、视频 3.51 Mbps、AAC 128 kbps / 48 kHz / 双声道、11.39 MB；720p 小体积 → 1280×720/30fps、1.43 Mbps、4.88 MB；1080p 自定义 2.2 Mbps → 1920×1080/30fps、2.05 Mbps、6.81 MB。实际码率与目标同量级（编码波动），预计大小为含容器开销的保守上限。
   - 界面走查：默认 1080p 标准；预计大小随档位/码率更新；自定义首次以标准档初始化，步进不合法（3.55 Mbps）时确认禁用并显示行内错误；1080p→720p 时 12 Mbps 钳制为 10 Mbps；关闭重开回到默认。
   - 滑块联动走查（2026-12-14）：控件复用多角度/打光面板同款组合，标签在左、`Slider` + compact `NumberInput`（suffix Mbps）同一行，与分辨率/画质行对齐；popover 宽 352px，标签/滑块/输入框中心线一致；范围同 10.34.3、步进 0.1，与数字输入双向同步；点击轨道中点跳到 8 Mbps 时输入与预计大小（26.2 MB）同步；输入 6.1 Mbps 时滑块与预计大小（20.6 MB）同步；数字框 ArrowUp 步进到 6.2 Mbps；3.55 Mbps 非法值仍禁用确认并显示行内错误与预计大小占位；刷新页面后控件正常渲染。
   - 第九轮复查（2026-12-14，同一要求）：修复 `prepareTimelineExport` 的 AAC 准备阶段取消缺口——等待虽经 `raceAbort` 立即结束，但异步任务在 `ensureAacEncoder()` 完成后仍会启动视频/音频能力探测；现于其后检查中止并以 `throwIfAborted(signal)` 退出，新增「AAC 准备期间取消后不再启动能力探测」回归测试（移除检查点时红灯复现，恢复后通过）。死代码与过时注释清理：`probeTimelineSource` 移除无调用方传入的 `signal` 可选参数与 `raceAbort` 等待包装，直接返回共享探测请求；`lib/file-access/abort.ts` 的 `abortReason` 收回模块私有，并从 `lib/file-access/index.ts` 公共导出移除；修正 `source-probe.ts` 关于失败写入缓存的过时注释与 `TimelineExportControl` 中「重选当前档位」触发同设置事件的无效示例。测试判别力补齐：新增「保存冲刷已结算但取消先于续段时仍不进入准备」「准备在取消后晚到成功仍不进入渲染」组件测试，分别锁定 `handleExport` 在 flush 与准备续段前的 `stopRequested()` 守卫（同时移除这两处守卫时两条测试均失败）；新增导出设置控件卸载后晚到确认探测不触发导出的组件测试。Spec 同步：10.34.1.2 的范围改为引用 10.34.8 第 1 条受影响文件清单，10.34.5.2 补充 AAC 准备期间取消后不再启动探测与晚到异常丢弃，10.34.5.4 明确准备阶段新增可选中止等待，并修正第八轮记录中 `raceAbort` 复用的当前状态说明。复查后类型检查、ESLint（0 error，9 条既有 warning）、timeline 定向测试与 web 全量 Vitest（352 文件 / 3580 用例，单 worker）通过；本轮无浏览器走查（改动为取消后停止探测、死代码清理与测试判别力，由组件/单测覆盖）。
   - 第十轮复查（2026-12-14，同一要求）：复核当前未提交差异、导出生命周期与死代码，未发现新的可复现运行期缺陷。死代码清理：`TimelineExportControl` 将活动分辨率、自定义码率范围、合法性、滑块值与分辨率收敛为单一的 `activeUi` 派生结果（本轮名为 `customBitrateUi`，第十一轮扩展并更名），删除当前调用链下不可达的滑块 `aria-valuetext` 空值分支、重复的范围/值关联判断及相应派生变量；滑块 `aria-valuetext` 直接由同一派生值生成，数字输入仍保留空输入时的空值文本分支。其余取消/卸载守卫、`raceAbort`、探测缓存与 i18n 键核对无新增死代码或兼容分支。复查后类型检查、ESLint（0 error，9 条既有 warning）、timeline 导出控件与顶栏定向测试（2 文件 / 31 用例）与 web 全量 Vitest（352 文件 / 3580 用例，单 worker）通过；本轮无浏览器走查（改动为等价派生结构整理，由既有组件测试覆盖）。
   - 第十一轮复查（2026-12-14，同一要求）：运行期独立审计未发现新的可复现缺陷。死代码与兼容清理：`buildTimelineExportPlan` 移除默认 settings 参数（10.34.5.2 要求显式传入），同步更新编辑器调用及 `export-plan` / `text-export-plan` / `playback-engine-document` 测试调用；`TimelineExportControl` 将活动分辨率、画质与可用档位、自定义码率校验/钳制、有效设置与设置键收敛为单一 `activeUi` 派生结果，`customError` 与 `settingsKey` 统一在 `activeUi` 内生成（`customError` 在自定义码率非法时为错误文案、否则为 null；`settingsKey` 仅在有效设置存在时生成），移除收敛后不可达的重复空值判断与冗余守卫（`selectQuality` 保留并接收 `nextResolution` 参数；分辨率切换与能力矩阵自动回退的钳制仍分别由 `selectResolution` 与 `activeResolution` effect 承担）；删除 `TimelineEditor.handleExport` 在 `syncToNode` 成功返回后重复的 `closedRef` 检查（节点删除关闭时 `syncToNode` 已返回 false）。重复实现收敛：`render.ts` 抽取 `probeTimelineExportEncoders`，确认探测与导出预检共用同一 AAC 注册 + 音视频能力探测序列，`prepareTimelineExport` 仍经 `raceAbort` 包裹并保留 AAC 准备期间取消检查。测试判别力：`prepareTimelineExport` 预中止用例改用空时间线锁定中止先于计划校验（临时移除起始 `throwIfAborted` 时红灯复现，恢复后通过）；`timeline-keys.test.ts` 显式锁定 `editor.exporting` 键，弥补第四轮 flush 测试 mock 翻译只断言调用键名的不足；晚到结果/异常用例把 `await Promise.resolve()` 改为宏任务等待，使未处理拒绝可被 Vitest 捕获（临时移除 `raceAbort` 预中止任务 catch 时红灯复现，恢复后通过）。RTL `unmount()` 会同步冲刷被动效应，现有卸载用例仍不能区分 `useLayoutEffect` 与 `useEffect` 清理时机，布局阶段失效由代码审查约束。复查后类型检查、ESLint（0 error，9 条既有 warning）、timeline 导出/计划/i18n 定向测试（8 文件 / 90 用例）与 web 全量 Vitest（352 文件 / 3580 用例，单 worker）通过；本轮无浏览器走查（改动为等价派生收敛、参数显式化与测试判别力）。
   - 第十二轮复查（2026-12-14，同一要求）：修复能力重算期间误钳制缺陷——能力重算（checking）时支持矩阵短暂为空使活动分辨率无定义，原钳制 effect 先把 `previousActiveResolutionRef` 写为 `undefined`，恢复同一分辨率时被误判为分辨率变化，将键入中的越界自定义码率（1080p 输入 20）改写为 15 并解除确认禁用，违反 10.34.6.1 / 10.34.6.2；现 effect 在活动分辨率无定义时直接跳过以保留上一次有效分辨率，恢复同一分辨率不钳制，真实回退到其它分辨率仍按新范围钳制。新增组件回归测试覆盖 checking 短暂为空后恢复 1080p 保留 20、滑块显示 15 且确认禁用，随后回退 720p 仍钳制为 10（修复前红灯复现 `20 → 15`，修复后通过）。死代码清理：删除 `TimelineExportPlan.resolution` 无调用方的冗余字段与计划结果赋值，同步删除 `export-plan.test.ts` 的四处断言。测试判别力：Escape 导出保护测试在导出前先选中片段，断言导出期间按 Escape 不清空选区（临时移除 `exporting` 守卫时红灯复现选中状态丢失，恢复后通过）；`export-support.test.ts` 剩余的晚到结果用例改为宏任务等待，与第十一轮口径一致；修正第十一轮记录中关于 `customError`、`settingsKey`、`selectQuality` 与钳制实现的失实表述，并澄清 `prepareTimelineExport` 注释的中止边界。复查后类型检查、ESLint（0 error，9 条既有 warning）、相关定向测试（9 文件 / 100 用例）与 web 全量 Vitest（352 文件 / 3581 用例，单 worker）通过；本轮无浏览器走查（缺陷与修复由组件回归测试覆盖，能力重算时序在浏览器内未单独构造）。
   - 第十三轮复查（2026-12-14，同一要求）：运行期独立审计未发现当前未提交差异中新的可复现运行期缺陷或明确死代码；复核 `requestClose` 依赖收敛后选择变化 effect 的关闭重试，旧实现同样由 `hostInvalidRef` 阻止重试，且模态打开期间画布选择不可变化、节点删除由宿主卸载编辑器，不构成回归。测试判别力：`export-support.test.ts` 的「AAC 准备期间取消后不再启动能力探测」在用例内先完成一次矩阵探测以锁定 AAC 注册就绪后再重置 mock，取消稳定发生在探测续段前，不再依赖用例顺序或动态导入时序（单独执行该用例并临时移除 `probeTimelineExportEncoders` 中的 `throwIfAborted(signal)` 时红灯复现 `canEncodeAudio` 被调用，恢复后通过）；新增有效时间线预中止用例，宏任务等待后断言不调用 `canEncodeVideo` / `canEncodeAudio`，原空时间线预中止用例改为只锁定中止先于计划校验。Spec 同步：10.34.8 测试清单补入 `playback-engine-document.test.ts`、`text-export-plan.test.ts`、`lib/i18n/timeline-keys.test.ts`；修正第十轮记录中 `customBitrateUi` 的更名说明与第十一轮记录中 `customError` / `settingsKey` 生成口径及预中止用例覆盖范围。复查后类型检查、ESLint（0 error，9 条既有 warning）、相关定向测试（4 文件 / 53 用例）、web 全量 Vitest（352 文件 / 3582 用例，单 worker）、`check:spec-links`（534 条链接 / 1402 处路径引用）与 `git diff --check` 通过；本轮无浏览器走查（仅测试与 Spec 修订）。
   - 第十四轮复查（2026-12-15，同一要求）：独立只读审计与逐项复核未发现当前未提交差异中新的可复现运行期缺陷、无调用方导出、死代码或旧实现兼容残留；运行期代码无需修改。文档与测试补强：`canvas-timeline-frame-rate.md` 规则 7.3 探测参数补列文档 fps，与本节 10.34.4.1 一致；10.34.5.3 修正 `timelineVideoCapabilityOptions` / `createTimelineVideoSource` 的签名口径（前者接收缩放宽高、文档 fps 与有效码率，后者接收 canvas 与有效码率，码率参数只来自有效码率）；`TimelineExportControl.test.tsx` 补充弹层已打开时状态为 `unsupported` 的文案断言，覆盖 `status !== "supported"` 三态映射。复查后类型检查、ESLint（变更文件 0 error，2 条既有 warning）、相关定向测试（10 文件 / 110 用例）与 web 全量 Vitest（352 文件 / 3582 用例，单 worker）、`check:spec-links`（534 条链接 / 1402 处路径引用）与 `git diff --check` 通过；本轮无浏览器走查（仅 Spec 与测试断言修订）。
   - 第十五轮复查（2026-12-15，同一要求）：独立只读审计与逐项复核未发现当前未提交差异中新的可复现运行期缺陷、无调用方导出、死代码或旧实现兼容残留；实现、测试与规则正文无需修改。本轮核对导出设置状态机（活动分辨率/画质回退、自定义码率初始化/钳制、能力重算期间跳过钳制、`settingsKey` 失效、卸载与晚到探测丢弃）、编辑器导出生命周期与中止守卫、探测/预检取消路径及 `raceAbort`、`source-probe` 缓存和计划/编码参数单一来源；复核确认滑块按下占位采纳与 Radix 事件顺序无误、变更导出均有调用方、旧标识无代码残留。复查后类型检查、ESLint（变更文件 0 error，2 条既有 warning）、相关定向测试（13 文件 / 135 用例）、timeline 全量 Vitest（93 文件 / 1396 用例，单 worker）、web 全量 Vitest（352 文件 / 3582 用例，单 worker）、`check:spec-links`（534 条链接 / 1402 处路径引用）与 `git diff --check` 通过；本轮无浏览器走查（仅只读审计与 Spec 记录）。
   - 不支持路径在本机不可构造（走查档位与自定义值均受支持），未走查，由探测与组件测试覆盖。实现代码已随 `4819aed6` 提交并推送，第五至十五轮复查修复已随 `ebe755ea` 提交并推送；状态保持「已确认」，待用户验收完成后方可改为「已实现」。

## 技术影响

### 前端

- 节点注册与创建：`web/src/lib/constants.ts`（`NODE_TYPE`、节点尺寸）、`web/src/features/canvas/types.ts`（`TimelineNodeData`、`AnyNode`）、`web/src/features/canvas/nodes/canvas-node-types.ts`、新建 `TimelineNode.tsx`、`node-defaults.ts`（工厂与 ID 前缀）、`hooks/use-add-node.ts`、`controls/CanvasContextMenu.tsx`、`hooks/use-canvas-pointer.ts`、`root/CanvasSurface.tsx`、`agent/tools/executors.ts` 的 `NODE_FACTORIES`（只补编译所需工厂，不暴露 Agent 工具）。`VALID_CONNECTION_*` 白名单保持不含时间线；但必须修改 `shared/connection-rules.ts`：让 `timeline-node` 在输入与输出两侧都不具备连接能力（新增/扩展能力判定），并让 `pruneEdgesToCapability` 清洗 source 或 target 为时间线的历史边；`ConnectionCreateMenu`/`use-canvas-connections` 不修改。补 `connection-rules` 单测。
- 编辑器：新建 `web/src/features/canvas/timeline/`：
  - `model.ts`：视频/音频/图片源的判别联合、`parseTimelineData`（含字段级长度/像素上限，不再含整文档 32 KB 上限）、不变量、ID/预设/量化纯函数，以及 `clipDuration`/`clipEnd`/`sourceTimeAt`/`isImageClip`/`isVisualTrack`/`quantizeFrame`/`floorToFrame`/`firstVisualClip`/`utf8ByteLength` 等共享 helper；所有编辑与导出路径只经这些 helper 判断时间与源类型，禁止散落 `source.kind` 分支；
  - `draft.ts`：深拷贝、不可变更新、本地历史；
  - `editor/`：全屏模态、轨道/片段/素材面板/检查器/设置；
  - `preview/`：主时钟、视频/音频媒体元素池、图片解码缓存（可中止 `fetch` + `createImageBitmap` 首帧，按源 key + 档位，LRU ≤4 张/≤256 MB）、WebAudio 图、rAF 绘制；
  - `export/`：渲染计划、CanvasSource/AudioBufferSource、视频/图片分层绘制（图片按原图解码到输出尺寸）、分块混音、上传，以及 iterator/`Input`/`Output`/位图的显式清理；
  - `source-probe.ts`：Mediabunny 视频/音频探测、图片尺寸与可解码预检（`loadMediaDimensions` + `decode()`/小尺寸 `createImageBitmap`）、按 key 缓存；
  - 纯函数测试与组件测试。
  模态挂载在画布级覆盖层（`root/overlays/GlobalOverlays.tsx` 或等价宿主）；状态加入 `stores/canvas-document-store.ts` 的 `NODE_UI_STATE_KEYS`（作为媒体编辑态自动进入派生的 `MEDIA_EDITOR_NODE_ID_KEYS`），同步 store 注释中的互斥清单/计数，接入 `hooks/use-canvas-panels.ts` 的宿主校验/清理与 `NodeToolbar.tsx` 入口。
- 布局修订（第 10 节，已确认）：只改 `web/src/features/canvas/timeline/editor/` 的宿主、头部、资产栏、检查器、轨道与工具栏组件、i18n、布局 hook 与几何常量；新增 `web/src/components/ui/resizable.tsx`（shadcn Resizable，底层 `react-resizable-panels` v4）并删除自研 `TimelineSplitter`；面板折叠使用 `components/ui/collapsible` 与 `ResizablePanel` 的 `collapsible`/`collapsedSize`；分隔条拖拽、键盘与取消由 Resizable 组件承担，不扩展 `window-pointer-session`。布局状态只保存在本次编辑器挂载的组件状态中，不写节点、`draft`、`canvas-document-store`、localStorage/sessionStorage；不改 `model`/`operations`/`preview`/`export`、保存与剪贴板。
- 第二轮布局与操作对齐（10.8，已确认）：只改 `timeline/editor/` 的素材面板、轨道/工具栏、检查器、头部、布局 hook 与几何常量、`operations.ts` 的左右切纯操作、`preview/engine.ts` 的主增益会话状态、`components/ui` 的左右切图标与 i18n；`TimelineHeader` 移除撤销/重做，`TimelineInspector` 移除分割/删除，`TimelineTracks` 承接工具栏命令；不改文档结构、导出、服务端与持久化。详见 10.8.11。
- 标题只读与编辑器交互修订（10.9，已确认）：只改 `editor/TimelineEditor.tsx`、`editor/TimelineHeader.tsx`、`editor/TimelineTracks.tsx`、`editor/shortcut-target.ts`、`preview/engine.ts`、`preview/image-cache.ts`、`nodes/NodeTitle.tsx`、`nodes/TimelineNode.tsx`、`hooks/use-editable-title.ts`、`operations.ts` 与 `.ui-select-none` 样式及对应测试；删除 `setTimelineLabel`，`TimelineHeaderProps` 删除标题回调，`NodeTitle` 新增可选 `normalizeTitle`；不改文档结构、导出、保存、服务端与持久化。
- 剪贴板：`shared/canvas-clipboard-format.ts` 增加 `timeline-node` 的 base 字段与嵌套校验（`src` 用严格受管 key 判定，不复用允许外链的 `isAllowedMediaRef`）；`shared/canvas-edit-actions.ts` 的 `pasteClipboard`/`pasteNodes`/内部回退路径在粘贴前调用 `parseTimelineData`，非法整包拒绝。系统载荷与内部剪贴板两条路径都要测试。
- 显示：`NodeTypeDisplayMeta.tsx`（`NODE_TYPE_I18N`、`NODE_TYPE_ORDER`、`getNodeTypeIcon`）、`lib/constants.ts` 的 `NODE_TYPE_COLOR`、`ConfirmCard.tsx` 的节点类型键、`zh-CN.json`/`en-US.json`。`TimelineNode.tsx` 卡片显示首个视觉片段的海报（视频/图片均 `?w=480` 渲染期派生）；`explorer/CanvasExplorer.tsx` 增加时间线分支：与卡片共用首个视觉片段纯函数，显示首个视觉素材（视频或图片）的 `?w=64` 海报（渲染期派生，不持久化）、标题、合成时长与片段数；无视觉素材时显示音频/空状态图标，数据无效时显示类型图标；不启用媒体悬浮预览、不挂 `<video>`。
- 保存状态：`persistence/save-manager.ts` 新增 `setTransientUnsaved(active)` 并纳入 `hasUnsafeLocalChanges`；同步 `specs/canvas/canvas-save-status.md` 规则 12。
- 派生节点：新增 `commitTimelineOutputNode`（或给 `commitDerivedNodes` 增加 `connect: false` 选项），无连线、不改选择；复用 `withHistoryBatch`、无碰撞放置与视频节点工厂。
- 上传：优先复用 `entities/asset/upload.ts` 的 `uploadMany`/`uploadOne`（已含批次、重试、错误分类与 `source` 参数），仅给 `RawUploadOptions` 增加可选 `signal` 以满足编辑器取消；图片、视频、音频走同一入口，图片尺寸取上传结果的服务端 `width/height`（缺失时按 3.5 探测）。不得复制 `client-video.ts` 的私有上传逻辑，也不得改动既有单节点媒体编辑的上传行为；若 `uploadMany` 的进度/取消契约无法满足，再抽取共享入口并同步 `uploadDerivedFile` 的调用方。不复用 `upload-pipeline.ts` 的画布节点创建副作用。导出仍遵守「上传失败不回退服务端」。
- 复用：
  - 上传限额与直传模式：`web/src/lib/upload-formats.ts` 的 `loadUploadLimits()` / `invalidateUploadLimits()` / `getUploadMode()`（导出预检必须强制刷新，不使用可能过期的缓存）；素材上传复用 `lib/utils/upload` 的批次/校验与 `apiUploadWithProgress`，不复用 `upload-pipeline.ts` 的画布节点创建副作用；
  - 媒体上传/取消/错误分类：`editing/client-media/client-video.ts`、`support.ts` 的 `mapFraction` 与探测缓存；
  - 图片尺寸/缩略：`lib/file-access/` 的 `resolveMediaUrl`/`resolveMediaUrlWithRetry` 与 `credentialsForDelivery`（含签名刷新与分发凭据）、`lib/file-url.ts` 的 `withManagedFileWidth`、`lib/utils/image-utils.ts` 的 `loadMediaDimensions`（仅尺寸探测）；时间线像素路径新增 `fetch + createImageBitmap` 辅助（首帧冻结、EXIF 定向、alpha、`close()`），不使用会继续播放动态图的 `<img>`；
  - 裁剪数学：`editing/clip-range.ts`（最小范围、钳制、比例换算）；
  - 音频 peaks：`lib/audio-peaks`（轻量波形绘制，不逐片段建 wavesurfer）；
  - 指针会话：`startWindowPointerSession`；
  - 状态/撤销：`canvas-document-store`、`withHistoryBatch`；
  - 视频海报：既有 `?w=480` 渲染期派生。
- **不引入**代理 / 雪碧图预览生成路径（现统一为 `useVideoPreviews`，服务端由独立媒体 worker 生成）；v1 不因时间线触发新的 ffmpeg 重型池任务。现有上传完整性体检不属于时间线新增行为。
- 依赖：新增 `@mediabunny/aac-encoder`（npm 最新 1.66.0，peer `mediabunny ^1.0.0`；当前安装 Mediabunny 1.61.4，兼容范围成立，实施前锁定与 1.61.4 兼容的具体版本并核验许可证），在导出模块用 `registerEncoder` 注册，并以注册后的 `canEncodeAudio("aac", { sampleRate: 48000, numberOfChannels: 2 })` 作为唯一能力判定；若目标浏览器矩阵确认原生 AAC 可用，可在用户确认后移除该依赖。
- AAC 注册的跨模块影响：`registerEncoder` 是进程级全局能力且无注销 API；导出模块在首次加载时注册（建议动态导入；若静态引入则时点提前），此后 `editing/client-media/client-video.ts` 的 `canEncodeAudio("aac")` 也会变为可用，原先回退服务端的非 AAC 音轨转编/音频截取会改走客户端。实施时必须回归既有单节点媒体编辑用例（片段截取、音频截取、分离音轨等），并在测试与 Spec 中记录该行为变化；若不接受，需另行评估不注册全局编码器的独立封装方案（当前 Mediabunny 未提供）。
- 浏览器：目标桌面 Chrome/Edge（WebCodecs、MediaElementAudioSourceNode、OffscreenCanvas）。Firefox/Safari 未验证；不支持时预览可降级、导出禁用。
- 可视轨序列化修订（10.11，已确认并实施）：`model.ts` 的片段类型/解析/布局 helper、`operations.ts` 的可视轨插入/换位/涟漪、编辑器拖动、预览槽位与导出时间换算已按 10.11.8 调整；音频轨实现不变。本节其余条目继续有效。
- 轨道胶片与预览画幅（10.15，已确认）：新增 `timeline/editor/filmstrip.ts` 与胶片组件/hook（客户端 Mediabunny `CanvasSink` 采样、可见性调度、会话缓存、blob URL 生命周期），`source-probe.ts` 增加视频显示尺寸的会话结果，`TimelineTracks.tsx` 在 `ClipBlock` 内挂载且浮动副本不调度；`model.ts` 扩展预设与最近比例匹配，`operations.ts`/`TimelineEditor.tsx` 在首个视觉片段添加的同一历史步骤写入画幅；`preview/engine.ts` 以 `setFrameSize`/等价入口按画框 CSS 尺寸与 DPR 计算 backing，新增 `previewFrameRect`/`previewBackingSize` 纯函数、`syncSlots()` 重算图片档位与 pinned 集合、暂停态重绘以及 `TimelineImageCache.clear()`，删除 960 上限，`TimelineEditor.tsx` 增加预览区 `ResizeObserver`/`matchMedia` DPR 监听并移除舞台 `p-4` 与画布 CSS contain；`export/plan.ts` 的码率改为预设/尺寸显式映射。服务端、数据库、上传、台账、剪贴板与媒体池不变；导出流程不变，仅随 9 预设扩展输出尺寸与码率档位；不新增依赖。

### 服务端

- 台账已包含时间线 `data.sources[].src` 引用提取（`server/utils/canvas-hashes.ts` 在 `directorState` 提前 return 之前处理，测试与 `specs/canvas/canvas-file-ref-ledger-coverage.md` 规则 1 已同步，含仅图片素材、无 directorState 的用例）。10.15 不新增台账字段、不修改 `canvas-hashes`。
- 不新增路由、队列、任务表、迁移、媒体池参数或异步媒体任务；不改变现有上传、配额、签名、GC 逻辑。
- 素材/导出上传继续走既有 `POST /api/files/upload`；源读取继续走 `web/src/lib/file-access/` 的签名/流地址与 Range；S3 桶 CORS 仍按 `specs/storage/storage-s3-backend.md` 的部署要求（含音频元素的 Origin/ACAO）。

### 数据与持久化

- 时间线文档存于 `canvasData` JSON，无 Prisma schema 变更、无数据库迁移；当前文档版本为 `schemaVersion: 8`，读取 v7 时迁移为 v8、v6 链式迁移，v5 及更早与其它版本一律按无效拒绝（`specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 1.4–1.5；`specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 1.6–1.9；字段契约见 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §1）。可视片段持久化 `transform`/`opacity`，视频源持久化 `width/height`。
- 常规画布保存使用增量（变更节点/边 upsert + 删除），卸载兜底另有整节点快照路径；时间线文档随所在节点 upsert，不新增保存协议。素材数量与整文档体积不再由 50 条/32 KB 约束；数据量增长对保存 delta、50 步历史快照与 64 KB keepalive 的风险转入 10.28 的实现约束与验收，不通过恢复文档硬上限解决。
- 导出产物是普通 `file_objects` 行（`source: "derived"`），沿用内容寻址、配额、台账与 GC。

### 测试

- 纯逻辑单测：`parseTimelineData`/不变量（含视频/音频/图片判别联合、图片 `in === 0`、`hasAudio === (channels > 0)`、严格 key 负例：外链/blob/data//api/files/ URL/非严格裸路径/空串）、素材箱去重、添加/移动/裁剪/删除、分割（含 `in > 0`/`start > 0`、切点贴边、1 帧边界）、图片默认 5 秒与左右裁剪、重叠判定、400 片段/1 帧边界、帧量化边界（0.1、1/3、30.123456、179.9667）与源时长向下取整、吸附、合成预设、轨道顺序、首个视觉片段选取、纯图片/混合导出计划与大小预估、无音轨视频不参与混音、图片源台账（含仅图片素材、无 directorState）、剪贴板两条路径校验、`schemaVersion` v5 解析与 v4 及更早拒绝、可视片段 `transform`/`opacity` 与视频源 `width/height` 校验、label/name 字段级长度上限、图片像素上限、`connection-rules` 的时间线输入/输出能力与历史边清洗；10.28 确认后新增素材数超过 50 与文档超过 32 KB 的合法文档解析/保存回归用例。
- 组件/交互测试：节点渲染（视频/图片首帧海报、首个视觉片段排序）、编辑器打开/保存/放弃/导出前提交、指针会话取消/提交、键盘隔离、系统剪贴板与内部剪贴板两条路径、未保存草稿 beforeunload、节点注册键一致性、`CanvasExplorer` 时间线行的海报/时长/片段数与无效数据降级、图片片段检查器不显示音量/静音、图片缓存 ≤4 张/≤256 MB 的驱逐、取消后晚到 `ImageBitmap` 的 `close()`。
- 布局修订（第 10 节，已确认）的测试：`geometry` 纯函数单测覆盖高度公式、`min(200px,40vh)`/`max(下限,60vh)` 钳制与当前轨道头常量；`components/ui/resizable` 包装组件单测覆盖结构、separator 角色、6px 布局轨道/1px 视觉线与命中区约束；编辑器布局与焦点行为按当前 10.3/10.8 规则及验收第 17–23 条走查（Resizable 的拖拽/键盘/取消语义由库自身保证，业务侧只验证接线与提交）（含 1/2/3/4 轨、16:9/9:16/1:1、1557×745 与 1024×768、明暗主题、4 轨纵向滚动同步与 Dialog Escape 分流）；两侧面板无折叠态与焦点回移。第二轮布局与操作对齐（10.8，已确认）的测试见 10.8.11.5–10.8.11.7：左右切纯函数、64px 轨道头、快捷键目标判定、素材面板标签/筛选/已添加、工具栏顺序与禁用原因、传输条主音量/静音会话隔离与不重建引擎、检查器常驻展开；真实浏览器走查覆盖 240/280/360px 两侧面板与 1024×768 窄预览列。标题只读与交互修订（10.9，已确认）的测试：引擎暂停 seek 门控（rAF 合并、单飞去重、预取槽不随播放头 seek、先释放后创建、视频解析失败与图片解码失败不再无限重试）、`shouldSuppressTimelineSelectAll` 目标判定（含 range/checkbox 仍消费）、`TimelineHeader` 只读标题与空标题回退、`Dialog` 的 `data-autofocus` 优先于可编辑控件、`useEditableTitle` 规范化写入；真实浏览器走查覆盖拖动播放头不闪黑与 `Ctrl/Cmd+A`。
- 真实浏览器走查（人工）：Chrome/Edge 下 2 视频 + 2 音频、视频+图片混合时间线、纯图片幻灯片、跨源 CORS 有声预览与图片绘制、APNG/动态 GIF/WebP/AVIF 首帧、EXIF 方向、4K/40 MP 图片的下载与解码内存、预览音画同步、定位/播放/暂停、图片左右裁剪/分割/吸附、1080p/720p 导出、180 秒纯图片导出体积与静音 AAC 块长、仅音频导出禁用、取消（含晚到 bitmap）、上传失败、运行时上限调低、标签页关闭、AAC/H.264 不可用环境；另需回归 AAC 扩展注册后既有单节点客户端媒体编辑（片段截取、音频截取、分离音轨）的行为变化。
- 服务端仅跑 `canvas-hashes` 相关测试；不新增服务端集成测试。lint、类型检查、测试按仓库规则串行执行，web Vitest 单 worker。

## 与现有 Spec 的关系

- [timeline-preview-proxy.md](timeline-preview-proxy.md)（已确认）：预览定位按该 Spec 消费既有 `proxy.scrub`；非目标、5.8、10.15.6.1/4、验收 13 与关系段中「预览监视器不请求代理」的表述已按此修订。播放、音频与波形按 [timeline-proxy-only-editing.md](timeline-proxy-only-editing.md) 使用单一代理编辑源；胶片条按 10.15.3.6 以该代理派生的统一雪碧图为基线、代理解码为回退（[timeline-sprite-filmstrip.md](timeline-sprite-filmstrip.md)）；导出、图片预览与纯音频 m4a 保持原源。
- [timeline-proxy-only-editing.md](timeline-proxy-only-editing.md)（已确认）：视频源的预览、播放、音频与波形使用单一代理编辑源，胶片条以同一代理派生的统一雪碧图为基线、代理解码为回退（[timeline-sprite-filmstrip.md](timeline-sprite-filmstrip.md)），代理未就绪/失败显示占位，原源只用于导出与手动降级；生成触发前移到加入时间线；短代理共享 Blob、长代理 Range；`proxy.scrub` 编辑档。本文 5.8、10.15.3.6、10.15.6.1/4、验收 13/56 引用该 Spec，不复制其规则。`timeline-proxy-first-media.md` 已废弃。
- `specs/media/client-video-editing.md`：时间线导出是新的多输入能力，不在其单节点范围；复用其客户端管线、上传/取消/上传失败不回退契约，不重复定义其规则。图片片段不在其单节点图像编辑范围；时间线图片只做 `contain` 静态绘制，不调用其编辑管线。预览定位按 `timeline-preview-proxy.md` 消费既有 `proxy.scrub`，播放/音频/波形按 `timeline-proxy-only-editing.md` 使用单一代理编辑源，导出、图片预览与纯音频 m4a 不使用视频代理/雪碧图，图片预览只用既有 `?w=` 缩放缓存；10.15 的轨道胶片以代理派生的统一雪碧图为基线、客户端 `CanvasSink` 解码为回退，仍属时间线内部的缩略图实现，不改变其「雪碧图/代理客户端化」非目标，也不改变其拖动 scrub 仍走服务端预览的边界。
- `specs/canvas/canvas-file-ref-ledger-coverage.md`：其规则 1 字段清单与测试已包含 `data.sources[].src`（`canvas-hashes.ts` 已实现）；本文只引用，不复制清单。10.15 的胶片与预览 backing 都是渲染期派生，不新增持久化 key，不改变规则 1 的字段清单与 `canvas-hashes`。
- `specs/canvas/canvas-undo-redo-integrity.md`：时间线编辑器加入 `NODE_UI_STATE_KEYS` 与撤销守卫；保存/导出前提交一次为一个 `withHistoryBatch` 步骤。
- `specs/canvas/canvas-editing-panel-pointer-sessions.md`：时间线拖动/裁剪会话必须纳入共享指针会话范围与回归测试。
- `specs/canvas/canvas-video-poster-first.md`：不新增例外；其规则只约束 VideoNode 静态/hover 会话，时间线全屏编辑器的媒体元素不属于该范围。
- `specs/canvas/canvas-audio-peaks-cache.md`：时间线音频片段是 peaks 新消费者；复用缓存/单飞/串行解码，不改变其并发策略，也不为每片段创建 wavesurfer。图片片段无音频，不参与 peaks。
- `specs/canvas/canvas-save-status.md`：新增 `setTransientUnsaved` 并入唯一 beforeunload 谓词；修订其规则 12 提示表；「已保存」仍不表示导出/上传完成。
- `specs/canvas/canvas-selection-chrome-scheduling.md`：全屏编辑器只对单选节点打开，选择变化/节点删除时关闭；播放头不得走逐帧主线程 React 动画。
- `specs/web/web-module-contracts.md`：时间线属于 `features/canvas` 内部模块；新增模块归属/公共入口时同步更新；不得跨 feature 导入资产库。10.15 的胶片模块保持 feature 内部，不新增公共导出；若拆分独立模块，同步登记归属。
- `specs/storage/storage-signed-direct-delivery.md`：时间线源与导出下载复用 `web/src/lib/file-access/`，不持久化签名 URL；媒体元素统一 `crossOrigin`。10.15 的胶片解码同样经 `resolveMediaUrlWithRetry` + `credentialsForDelivery` 读取，blob URL 仅会话内使用，不写入文档/剪贴板/存储。
- `specs/storage/storage-s3-backend.md`：CORS 必须允许时间线媒体元素与图片的 Origin/ACAO；否则预览音频静音，图片绘制会污染 canvas 并导致导出失败。
- `specs/canvas/canvas-media-resolution-lod.md`：视频/图片卡片海报与 Explorer 缩略的 `?w=` 仅渲染期派生，节点只存原始 key；不改变 LOD 规则。10.15 的视频胶片基线读取代理派生的统一雪碧图，未命中或密度不足时在客户端解码既有 `proxy.scrub` 派生（10.15.3.6），均不经过 `?w=` 图片派生；预览画框放大只改变 backing 与图片显示档位，不改变 LOD 的派生与缓存规则。
- `specs/storage/derived-deletion-linkage.md`：导出产物是普通派生文件，不新增 `_cache/_posters/_renditions` 命名空间。10.15 的胶片解码与预览 backing 不落文件；胶片条只读既有 `_renditions` 下的统一雪碧图与代理（10.15.3.6），不新增命名空间或删除联动。
- `specs/media/media-processing-concurrency.md`：预览定位按 `timeline-preview-proxy.md` 为播放头附近源请求既有 `proxy.scrub`，播放、音频与波形按 `timeline-proxy-only-editing.md` 使用单一代理编辑源，导出不请求视频代理/雪碧图/服务端媒体渲染；视频胶片条按 10.15.3.6 为相交源读取同一 Bundle 的统一雪碧图、以同一代理的解码为回退；代理与雪碧图生成会占用服务端媒体队列与任务（属已确认的读放大取舍），但不新增代理/雪碧图路由或第二套配方（`proxy.scrub` 升级编辑档，雪碧图沿用统一 `sprite.storyboard`）；图片 `?w=` 属于既有 sharp 缩放缓存，现有上传完整性体检与重型池行为不变。10.15 的胶片回退解码仍在客户端 `CanvasSink` 完成，服务端只负责代理与统一雪碧图产物生成（同一 Bundle）；预览 backing 提升只增加客户端绘制与既有 `?w=` 图片档位请求。其决策 15「预览产物（雪碧图/代理/母版）维持服务端」继续适用于预览产物；轨道胶片不是预览产物，也不是其已放弃的「隐藏 `<video>` 逐点 seek」方案（本节用解封装/解码 API，不建 `<video>`）。
- `specs/storage/storage-user-quota.md`：导出产物计入配额；视频/音频/图片素材沿用既有配额口径。
- `specs/canvas/canvas-clipboard.md`：时间线载荷沿用画布剪贴板版本/校验框架，新增视频/音频/图片源与图片片段的嵌套校验及内部回退测试。
- `specs/storage/file-access-ownership.md`：素材 `src` 归属沿用读时 404 策略，不新增客户端/服务端写入边界校验。
- `specs/platform/system-settings-db.md`：普通素材上传读取运行期上传限额；导出产物走 derived 授权，不套用该限额，也不写死 100 MB 作为产品上限。

## 异常与边界

- 空时间线：可保存、可复制；导出禁用；卡片显示空状态。
- 仅音频时间线：可编辑/保存/预览；导出禁用并提示至少一个视觉片段。
- 纯图片时间线：可编辑/保存/预览/导出；没有可听音频，导出生成等长静音 AAC 轨；主时钟用 `performance.now()`，不要求 AudioContext。
- 图片源：没有固有时长；添加时默认 5 秒，`in = 0`，片段时长由 `out` 表示；左右裁剪/分割按 4.3/4.4 的图片规则；图片片段时长不受源时长限制。
- 图片节点显示变换：`rotation`/`flipH`/`flipV` 当前没有渲染消费方，不进入时间线；需要变换后的画面时，先执行旋转/翻转派生并添加新图片节点。
- 多图节点：只添加主图 `src`，不展开 `multiResultKeys`；其它结果图需先设为主图或作为单独节点。
- 动态图：GIF/APNG/动态 WebP/动态 AVIF 按首帧静态处理，不在预览/导出中播放动画。
- 图片 alpha/EXIF：保留 alpha，按 EXIF 方向显示；`contain` 黑边透明，最终黑底；不为图片做裁剪/旋转/Ken Burns。
- 图片过大/解码失败/CORS：按源不可用处理，预览占位、导出阻断；图片按合成尺寸缩略解码，不常驻原图。
- 源时长未知/不可探测：视频/音频拒绝添加并提示，不猜测时长；图片宽高不可得时同样拒绝；探测结果按 key 缓存。
- 源截断：容器标称时长可能大于可解码时长；导出逐片段解码到 `out`，在 `out` 前结束则失败并提示源截断；预览在断点停帧并标记。
- 源缺失/不可解码：素材与片段保留并标记缺失；视频/音频静音、图片占位；导出阻断并列出缺失项；删除片段/素材后恢复可导出。
- 源被换源：已建素材保持旧 key（快照语义）；新片段使用新 key。
- 长源：源文件与片段时长均不设 180 秒上限；添加/裁剪后的片段长度与合成总长由源内可用范围和内容实际终点决定；越界仅按 1 帧下限、源时长与轨道规则拒绝或钳制。
- 极短片段：最小 1 帧；裁剪/分割钳制，不允许 0 时长；分分割两侧不足 1 帧时禁用。
- 同轨重叠：移动/裁剪/添加都不允许落点；不做自动涟漪或覆盖。
- 多轨视频/图片重叠：按轨道顺序叠放；上层 `contain` 黑边透明，不遮挡下层；图片 alpha 保留；最终黑底。
- VFR/旋转/SAR：预览与导出统一按显示方向、30 fps 归一；导出使用源解码器的显示尺寸。
- HDR/色彩：v1 不做 HDR 转换，按浏览器/编码器默认 SDR 处理；不保证与源色彩完全一致（含 HDR AVIF 与宽色域图片）。
- 音频 >2 声道（含视频音轨）：添加时拒绝；单/双声道均可，导出统一双声道；图片源无音轨，不适用。
- 音频峰值保护：预览与导出主输出限幅（−1 dBFS、20:1、0.98 headroom），防止硬削波（`specs/canvas/timeline/timeline-audio-separation.md` §5 第 8 条）；仍不做响度归一化，`+20 dB` 仍可能带来动态压缩与源底噪放大。
- AudioContext 被浏览器挂起：首次播放手势时恢复；恢复失败提示用户点击播放。
- CORS 失败：带 `crossOrigin` 的媒体元素/图片可能整体加载失败，该片段按不可用处理并提示；若元素可加载但音频图不可用，视频可静默预览；不回退第二套元素；导出同样依赖桶 CORS/Range，失败时源探测/解码报错。图片 CORS 失败还会污染 canvas，必须按不可用处理，不能继续绘制。
- 标签页隐藏/失焦：rAF 可能节流；恢复可见时按主时钟重锚并重新对齐；不后台导出。
- 预览预取预算不足：放弃预取，允许切点短暂空档；不得超出 8 个媒体元素。
- 导出前有未保存草稿：先提交草稿（不关闭编辑器）；提交失败则中止导出；导出取消不自动回滚已提交数据。
- 取消/卸载/关闭标签页：中止渲染与上传、释放资源、丢弃产物；不产生半成品节点。
- 内部路由切换：沿用 `specs/canvas/canvas-save-status.md` 的既有内部导航不拦截语义，编辑器草稿会丢失；v1 不新增路由守卫（需另立 Spec）。
- 导出 > 本次可写上限：预估阶段阻断；渲染后超限丢弃并提示；不拆分上传。
- 上传失败/配额不足：保留编辑器与草稿，提示原因；不自动回退服务端。
- AAC/H.264 编码不可用：导出禁用并说明；预览可降级；不静默改变输出格式。
- 运行时上传上限被调低：导出预检读取实际限额并阻断；不整段渲染后才 413。
- 剪贴板非法数据：系统载荷与内部剪贴板两条路径都整包拒绝，不部分粘贴；不把非法 `src` 写入节点。
- 旧客户端打开含时间线节点的画布：无兼容层；未知类型按 React Flow 默认节点渲染，不保证可用；`schemaVersion` 不支持时卡片数据无效。
- 并发保存/多标签页：沿用画布既有保存冲突/租约行为；时间线不新增并发协议。
- 节点删除/项目删除：编辑器关闭、草稿丢弃；素材引用随画布保存更新；导出产物按普通派生文件规则处理。
- 导出产物无连线：输出节点仅按位置放置；需要溯源时由标签/后续能力表达，v1 不建立边。

## 验收标准

> 现行权威提示（2026-11-29，2026-12-05 清理）：本文件中固定 180 秒编辑/目标轨上限、2+2 轨上限、100 MB 输出产品上限、schemaVersion 2 与固定 `180 × pxPerSecond` 内容宽/滚动公式等旧口径，已由 `specs/canvas/timeline/canvas-timeline-model-revision.md` 第 1–4 节与数据契约 v3/v4 取代；其中 180 秒、2+2、100 MB 与 schemaVersion 2 相关现行条款已于 2026-12-05 删除或改写，历史状态记录保留原样。第五次修订的拖动有效跨度与吸附验收见 10.11.3.10、10.24.4.4 与 10.24.5。其余条款在未被后续章节取代的范围内继续有效。2026-12-07 起文档版本为 v8（v7/v6 链式迁移，v5 及更早拒绝）；数据契约以 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §1 与 `specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 1 为权威。

1. 能从右键菜单/添加节点创建 `timeline-node`；卡片显示首个视觉片段的海报/标题/时长/片段数（图片作为首个视觉片段时同样显示海报）；静态卡片不挂载 `<video>`；双击打开全屏编辑器；时间线节点无法拉线/被连线。
2. 能从画布视频/音频/图片节点与上传添加素材与片段；图片默认 5 秒、按 `in=0`/`out=时长` 表示；图片宽高只取服务端上传结果或原图探测（不采用节点 600×默认内容高度等占位值），尺寸探测后再完成一次像素解码，解码失败或超过长边 8192/总像素 40 MP 拒绝添加；多图节点只添加主图，`rotation/flipH/flipV` 不进入时间线；动态图按首帧静态处理；素材箱去重；保存后删除片段，素材仍在素材箱，可重新添加且不重传；未保存草稿放弃时，上传文件按既有 GC 规则处理；外链、blob/data、`/api/files/` URL 与非严格裸路径被拒绝；源探测失败时拒绝添加并提示；视频/音频时长、音轨以探测结果为准，`data.duration` 只作展示兜底。
3. 任意数量轨道内可添加、移动、裁剪、分割、删除片段；视频轨可添加视频与图片片段；图片左右裁剪、分割、移动后的时长/起点正确；视频/音频在 `in > 0`/`start > 0` 时分割后的源内切点正确；帧量化边界（0.1、1/3、30.123456）无浮点误判；同轨不重叠；吸附播放头/片段边缘/0 点；400 片段、1 帧限制在编辑操作中即时生效；超过 180 秒的时间线可正常编辑与保存（导出口径见 `specs/canvas/timeline/canvas-timeline-model-revision.md` 验收 1）；素材数量与整文档体积不设硬上限（10.28），不出现「编辑成功但保存被解析拒绝」。
4. 可通过拖动热区新建轨道；轨道数不设显式上限，主轨不可删除，非主轨空轨自动删除；合成预设从 8 个比例预设中选择；切换后视频/图片片段的 in/out/start 不变，预览/导出先按新画布 contain 得到基础矩形，再应用片段 transform/opacity；图片 alpha 与 contain 黑边透明；轨道上移/下移改变视觉叠放；以上各为一步本地历史。标题改名走节点卡片（按 80 字符/240 字节规范化），编辑器头部只读，不进入编辑器本地历史（见 10.9.1）。
5. 预览可播放/暂停/定位；2 视频 + 2 音频同时播放时稳态音画偏差 ≤ 1 帧，定位/切点后 250 ms 内收敛；视频+图片混合与纯图片时间线可播放；图片先按源显示尺寸 contain 得到基础矩形，再应用片段 transform/opacity，alpha 保留，动态图（GIF/APNG/动态 WebP/动态 AVIF）预览为静态首帧，不占 8 个视频/音频媒体元素；图片缓存 ≤4 张且总字节 ≤256 MB，超预算先驱逐非当前片段；静音/音量（轨道 + 视频/音频片段）生效；视频元素经 GainNode 静音而非 `element.muted`；播放头更新不做逐帧 React 写入。
6. 跨源 S3/MinIO 预览有声：视频/音频媒体元素设置 `crossOrigin="anonymous"`，图片经带 CORS 与 `credentialsForDelivery` 的 `fetch` 解码，且桶返回 ACAO；图片跨源绘制不污染 canvas；CORS 失败时给出可关闭提示，该片段按不可用处理（元素可加载但音频图不可用时视频可静默预览）。
7. 编辑器保存后节点数据更新，画布撤销一次回到保存前；服务器保存失败不阻塞关闭，画布显示未保存；取消/未保存关闭有确认；画布撤销在编辑器打开期间被阻断；本地撤销/重做可用；编辑期间节点 data 与历史快照内容不变。
8. 复制/粘贴时间线节点保留素材箱、轨道、片段与合成设置；图片源/图片片段同样通过校验；系统剪贴板与内部剪贴板两条路径的非法载荷都整包拒绝；`schemaVersion` 不支持时卡片显示数据无效；节点注册键一致性测试通过。
9. 导出前自动提交未保存草稿（不关闭编辑器）；导出 1080p/720p mp4：视频+图片混合与纯图片时间线都可用；时长等于合成时长、H.264/AAC、fastStart；图片先按源显示尺寸 contain 得到基础矩形，再应用片段 transform/opacity，按原图解码到采样尺寸（基础矩形 × max(1, scaleX, scaleY)，不经有损 `?w=` 中间图）并保留 alpha；视频 sink 产出基础矩形等宽高比画面后再应用同一变换；动态图导出为静态首帧；导出开始即暂停预览；全静音段与最后一块音频时长正确；视频内部 ≤1 帧、含 AAC priming 的音画偏差 ≤2 帧；导出产物不套用普通素材上传限额，受用户存储配额约束；生成新的视频节点，**不建立连线**、不改变选择；编辑器保持打开，通知可定位输出节点。
10. 仅音频时间线导出禁用；空时间线导出禁用；纯图片时间线可导出（静音 AAC 轨）；导出取消、标签页关闭、上传失败均不产生半成品节点，取消时释放迭代器/`Input`/`Output` 并 `close()` 晚到 `ImageBitmap`；AAC/H.264 不可用环境导出禁用并说明。
11. 普通素材上传仍按运行时 `upload.max_file_mb` 限额；时间线导出产物走 derived 授权，不以该限额预检、不在渲染后按固定体积丢弃；授权失败、配额不足或上传中断时中止并提示具体原因，不整段渲染后才失败。
12. 时间线素材箱源被台账计数：保存后 `file_refs` 包含各 `sources[].src`（视频/音频/图片），仅含图片素材且无 `directorState` 的时间线同样计数；GC 不回收被引用源；移出素材箱/删除节点后引用释放；导出产物计入配额；素材与整文档体积不再设 50 条/32 KB 上限（10.28），按 10.28 的保存链路验收检查大数据量行为。
13. 编辑器关闭后画布媒体元素数量回到静态态；无每个片段常驻的 `<video>`/wavesurfer 实例；图片解码缓存 ≤4 张、总字节 ≤256 MB 且不常驻原图；时间线预览定位按 `timeline-preview-proxy.md` 为播放头附近视频源请求 `/api/files/video-previews` 并只消费代理件；播放、音频与波形按 `timeline-proxy-only-editing.md` 使用单一代理编辑源并共享同一接口/状态；胶片条按 10.15.3.6 消费同一代理；导出、图片预览与纯音频 m4a 不请求该接口；性能走查记录 PerformanceObserver 长任务（10 秒播放窗口内无 >200 ms 任务；>50 ms 次数记录在案）。
14. 未保存草稿触发浏览器离开确认；保存/放弃/关闭后清除标志；不新增第二个 `beforeunload` 监听。
15. 类型检查、lint、web 相关测试、`canvas-hashes` 测试通过（串行执行，web Vitest 单 worker）；真实浏览器走查覆盖 Chrome/Edge 与至少一个不支持环境（模拟禁用 H.264/AAC 编码），并回归 AAC 扩展注册后既有单节点媒体编辑行为。
16. 无服务端路由、数据库 schema、迁移、媒体池或上传限额变更；服务端仅 `canvas-hashes` 台账提取改动。
17. 阶段 A 高度：1557×745、48px 头部、6px 分隔条布局轨道、1/2/3/4 轨时自动高度为 146/216/286/356px，受 200px 下限钳制后默认时间线高度为 200/216/286/356px（±2px；1 轨被下限钳制；以实测横向滚动条高度为 6px 的环境为基准，实测不同则按 10.3.2 重算），最后一条轨道完整可见；预览 canvas CSS 高度按工作区可用高度重排；拖到上下限时高度等于 `min(200px,40vh)` / `max(下限,60vh)`；双击回到 `auto` 并按当前轨道数重算；重开编辑器恢复 `auto`。
18. 阶段 A 分隔条（Resizable）：6px 布局轨道（`w-1.5`/`h-1.5`），中央 1px 线位（`before:w-px`/`before:h-px`；默认透明，hover/拖拽/键盘聚焦时 `bg-border`，两侧/上下各 3px 留白，不使用抓手）、命中区 ≥8px（组件按 `resizeTargetMinimumSize.fine = 10px` 扩展）；拖拽/键盘/双击/Enter 不产生撤销步骤；ArrowUp/Down 连续按每次按组件原生 5% 步长累加，Home/End 到上下限；拖拽 `pointerup` 提交当前尺寸（不得回跳到拖拽前高度），双击恢复 `auto`；`pointercancel`/窗口 `blur` 结束会话但不回滚实时尺寸、不改变 `auto/manual`，拖拽中 Esc 不被组件消费（会话继续并在 `pointerup` 提交，分隔条聚焦时 Dialog 不关闭）；分隔条聚焦时 Space/Home/End/Delete/Backspace/S/方向键不触发时间线快捷键，播放头不变；两侧宽度分隔条 Enter 无操作、双击恢复默认宽度；ARIA 数值按百分比输出；单击或双击分隔条不得关闭编辑器，也不得触发画布双击创建菜单（双击只恢复 `auto`/默认宽度）。
19. 阶段 A 滚动：4 轨且手动高度 200px 时，轨道头与片段行的 `scrollTop` 同步、Y 偏差 ≤1px；标尺纵向固定、横向随片段区滚动；最后一行不被横向滚动条遮挡；布局开合前后播放头位置不变、播放不中断。
20. 阶段 A 面板：资产栏与检查器均无折叠态，默认 280px、可在 240–360px 间拖拽调整；检查器作为独立 Resizable 面板与预览列用竖向分隔条分开，根容器为 Card；宽度调整不卸载预览画布/`TimelineTracks`，不取消在途上传/探测；检查器轨道名输入框聚焦时 Esc 只结束编辑，不清空选区、不关闭编辑器；宽度只在本次打开期间保留，重开恢复默认。分割/删除按钮不再位于检查器。
21. 阶段 A 会话隔离：布局操作前后节点 `data`、撤销栈长度、剪贴板载荷、保存载荷深比较不变；不写 localStorage/sessionStorage/`canvas-document-store`；beforeunload 谓词不变。
22. 阶段 B：素材区保持两段式列表（素材箱 + 当前画布可加入的媒体节点），不新增可折叠组；上传入口位于标签行尾部（2026-12-03 修订，取代原素材箱头部/折叠态入口口径）；计数/去重/移除确认不变，素材数量上限按 10.28 取消；资产栏宽度 240–360px 可拖拽；轨道头 128px 下名称截断且静音按钮可见；图标按钮有 `aria-label`/Tooltip，吸附有 `aria-pressed`；不新增拖放上传；指针命中与 8px 吸附阈值无回归。（10.8 已确认后，素材区改为双标签/筛选/双列网格、轨道头 64px；10.27 进一步改为 100px；本条其余项继续有效。）
23. 矩阵与主题：第 17–22 条在 1557×745 与 1024×768、16:9/9:16/1:1 下无横向溢出、预览完整；阶段 A/B 在明暗两套主题下分隔条（1px 线，与相邻面板保持 3px 视觉间距；按 2026-12-03 用户确认，以“可见 + 10px 命中区/悬停光标/焦点环”作为可操作性依据，不单独要求 UI 3:1）；两侧面板无折叠态与折叠图标条，面板内文本与控件对比度符合 WCAG 2.1 AA（文本 4.5:1、UI 3:1）；预览监视器与媒体内容的固定黑色舞台/白字信息条按 10.5.3 保持不变。
24. 回归：第 1–16 条全部保持通过；v1 的选区/Esc/保存/导出/预览行为不变；阶段 C 确认后另行验收视觉收敛（不含配色对齐与固定深色）。

## 已确认决策

1. **支持图片节点**：2026-11-15 用户明确要求时间线在视频/音频之外支持图片节点。本 Spec 已纳入图片素材、图片片段、纯图片预览与导出。
2. **图片默认时长**：2026-11-15 按推荐值确认，图片片段默认 5 秒，可裁剪/延长；添加时钳制到剩余时长，不足 1 帧拒绝。
3. **图片尺寸上限**：2026-11-15 按推荐值确认，图片源长边 ≤ 8192 且总像素 ≤ 40 MP，超限拒绝添加/粘贴/解析。
4. **动态图策略**：2026-11-15 按推荐值确认，GIF/APNG/动态 WebP/动态 AVIF 在预览与导出中按首帧静态处理；卡片/Explorer 缩略沿用既有图片节点 `<img>` 行为（可能动画），不作为时间线播放。
5. **轨道范围**：2026-11-15 按推荐值确认，当时 v1 支持最多 2 视频轨 + 2 音频轨（新建时间线仍默认 1 视频 + 1 音频）；2026-11-29 模型修订已取消显式 2+2 上限，轨道创建与空轨清理以模型修订第 3 节为准。视频轨承载视频与图片片段，音频轨只承载音频片段；图片放在视频轨，不新增独立图片轨；全画面 `contain` 叠放作为未变换基础矩形继续有效；片段级位移/缩放/旋转/不透明度已由 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §1–§2 纳入，本决策中「不做位移/透明度」被取代。
6. **导出口径**：2026-11-15 按推荐值确认，v1 客户端导出，最高 1080p，时长由合成时长决定（2026-11-29 模型修订取消 180 秒上限）；2026-11-29 模型修订取消 100 MB 产品上限，导出产物走 derived 授权，不设固定单文件上限，受用户存储配额约束；纯图片时间线允许导出，生成等长静音 AAC 轨；不做无音轨 MP4 备选或服务端异步渲染。
7. **保存模型**：2026-11-15 按推荐值确认，采用「本地草稿 + 显式保存」；一次保存为一个撤销步骤，关闭时确认放弃未保存修改；不采用实时写入节点数据。
8. **预览预取**：2026-11-15 按推荐值确认，每个活动轨保留「当前 + 下一片段」两个视频/音频媒体元素（最多 4 视频 + 4 音频，共 8 个），图片另设最多 4 张解码缓存；预算不足时放弃预取并接受切点空档。
9. **AAC 编码路径**：2026-11-15 按推荐值确认，引入 `@mediabunny/aac-encoder` 并注册，使 H.264+AAC 导出不依赖浏览器原生 AAC；接受注册为全局能力、会改变既有单节点管线在无原生 AAC 环境下的回退行为，并在实现时回归。
10. **v1 边界**：2026-11-15 按推荐值确认，转场、变速、画中画/位移、字幕/文本轨、图片裁剪/旋转/翻转/Ken Burns、图片序列、动态图播放、资产库直接添加、源重新链接、草稿恢复均放到后续阶段。其中「画中画」继续为非目标；「位移」及片段级缩放/旋转/不透明度已由 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §1–§2 纳入，本决策该部分被取代。
11. **连线与导出产物**：2026-11-15 按推荐值确认，时间线节点不参与连线；导出产物只按位置放置、不建边；导出后保持编辑器打开、不改变选择，通知提供「定位输出节点」。
12. **素材归属**：2026-11-15 按推荐值确认，沿用 `specs/storage/file-access-ownership.md` 的读时 404 策略，客户端只校验严格 key 形态，不新增写入边界校验。
13. **编辑器布局对齐**：2026-11-15 用户确认第 10 节布局对齐修订，包括 48px 头部、自适应/可拖拽时间线、可折叠资产栏与检查器、纵向滚动同步、阶段 B 素材区维持两段式列表与资产栏宽度/轨道头/图标工具栏、阶段 C 视觉收敛；不对齐即梦配色、优先 shadcn 组件与主题 token、跟随应用明暗主题；阶段 B 在阶段 A 验收后实施，阶段 C 实施需单独确认。
14. **导出能力探测失败状态**：2026-11-29 用户确认 10.25 三态、独立 `timeline.export.probeFailed` 文案与不自动重试；探测异常不得并入 `unsupported`，下次重新打开编辑器或切换预设时重新探测。

全部 v1 决策已于 2026-11-15 确认；用户已于 2026-11-15 选择「时间线节点」作为下一方向并指示开始实现。v1 实现已完成（见「当前状态」），状态保持「已确认」，待浏览器走查、既有管线回归与用户验收后标记「已实现」。2026-11-15 布局对齐修订（第 10 节）已由用户明确确认，状态为「已确认」；阶段 A/B 的当时实现与走查见「当前状态」历史记录；2026-12-03 两侧面板折叠态已移除，以本节当前规则和验收 17–23 为准；commit/push 仍须单独确认。2026-11-15 用户选择「布局 + 操作」范围并确认 10.8；#13 中素材区两段式、轨道头 128px 与检查器默认展开按 10.8 调整。

## 待确认事项

2026-12-09 新增 10.24 第八次修订「主轨行顶部向上建轨热区」（10.24.3.6）、10.23 对应修订与模型修订「修订决策（九）」已由用户确认「确认修订」，状态「已确认」：可视内容悬停主轨行顶部 12/20px 时在主轨正上方新建同类型轨，主轨行主体、文本与音频规则不变；按 10.24.3.6 实现。

2026-12-08 新增 10.32「音频区向上新建轨」已由用户确认「确认修订」，状态「已确认」：音频片段、素材箱音频素材与多选音频成员可悬停任一条音频轨行顶部 12/20px，在该行上方新建音频轨；第一行顶部为主轨下方，底部热区仍追加到末尾，音频行主体（素材落轨/重叠回退、片段跨轨/重叠拒绝）不变。同日实现后用户反馈补充第七次修订：源轨自身行顶部按纵向向上 5px 阈值建轨、音频区上边界外溢 20px 滞后带、多选音频组同轨跟手；当前按修订后 10.32 实现。无待确认事项。

2026-12-05 缩放补块与缺块占位修订已确认：用户回复「确认并实现」，修订（新增 10.15.13，修订 10.15.12.1/2/4/5/6/7/8/9 与 10.15.1、10.15.2.7、10.15.3.2.3、10.15.3.3.3、10.15.3.4.3、10.15.8.1/3/4、10.15.9 第 51/52/57/59 条）转为「已确认」，按以下口径实现：A 显示计划按实时宽度、解码订阅保持 150ms 防抖；B 缺块优先最近已解码块、海报最后兜底，并列取左侧；C 仅宽度变化且解码尺寸不变时不重挂整层，代次 key 按 `src`/`in`/`out`/有效 DPR/解码尺寸判定，临时海报计划切换到精确计划不强制重挂。实现、自动化与浏览器走查已完成，证据见「当前状态」；2026-12-05 用户验收通过，代码随 04854473 提交并推送，10.15.12/10.15.13 标为「已实现」。

2026-12-05 新增 10.31「预览图层 contain 与预览视口裁剪」，状态「已实现」（用户确认采用「舞台裁剪 + 画布按 `previewFrameRect` 绝对定位」的推荐方案；2026-12-05 用户验收通过），按本节实现。仍待确认：范围外发现 backing 预算未接入（10.31.3 第 4 条），是否单独立项修复。

2026-12-03 验收 23 对比度口径已由用户确认（接受官方默认样式）：明暗主题下的 1px 分隔线不单独要求 UI 3:1，改为按“可见 + 10px 命中区/悬停光标/焦点环”作为可操作性依据；两侧面板已无折叠态与折叠图标条，面板内文本与控件仍按文本 4.5:1、UI 3:1 验收。验收 23 已按此更新，无待确认事项。

2026-12-03 已放行调整：用户要求把上传按钮从独立头部移到标签行右侧，并把「素材箱」改名为「已导入」；这两项已写入 10.8.2/验收 25，本轮可直接实现。用户同时询问“是不是把资产库也加进来比较合适”：现有资产库是画布页级弹窗（`features/assets` 的 `AssetsDialog` + 页面 `assetsOpen`），现有插入回调只创建画布节点；时间线编辑器若新增「资产库」标签，必须经 app → CanvasRoot → TimelineEditorHost → TimelineEditor → TimelineSourceBin 注入 port/slot，并定义 `AssetItem → TimelineSource` 的探测/去重/引用/导出口径，不能由 timeline 直接导入 assets feature。建议分两阶段：本轮先做上传入口与改名；「资产库」作为下一个独立 Spec/能力，待确认入口形态（标签内嵌列表 vs 打开既有弹窗）与插入语义后再实现。10.8.13 记录该草案，未确认前不改对应业务代码。

2026-11-29 第五次修订（拖动期间有效跨度与吸附可见性）已由用户指示“确认并实现”确认，无待确认事项；实现范围包括有效拖动的提交/取消回收、起点/终点双边吸附与参考线、同轨覆盖轨浮层跟随吸附值，以及音频右裁剪/素材箱绝对起点/可视裁剪预览。受影响条款见 4.3、10.11.3.10、10.12.5、10.23.3.3/5/6、10.24.2.2/3、10.24.3.1/2、10.24.4.3/4、10.24.5。

2026-11-29 新增 10.25「导出能力探测失败与不可判定状态」，用户已明确确认三态语义、独立 `timeline.export.probeFailed` 文案与「探测异常不自动重试」，状态为「已确认」，无待确认事项；组件级三态状态渲染与 i18n 键一致性已有自动化用例并通过，真实浏览器探测异常仍未构造。10.25 的规则确认不等于代码已验收，顶层/代码状态按 AGENTS 第十二章记录。

10.24 已有片段同类跨轨拖动已于 2026-11-26 由用户确认推荐口径并放行实现，原有规则状态「已确认」；2026-11-29 第三次修订的起拖阈值调整已由用户指示“确认并实现”确认（10.11.3.1/10.24.3.1），第四次修订的落点锚定与吸附已由用户指示“按推荐实现”确认（10.11.3.10/10.24.2/10.24.3），实现与验证均已完成（见 10.24.5）；用户验收与 commit/push 仍待确认。

10.23 时间线素材箱到轨道拖放已于 2026-11-24 由用户确认交互规则并放行实现：异类轨不可放置且显示禁止光标，其余按推荐默认值；本节状态「已确认」，尚无待确认交互事项；commit/push 与用户验收仍待确认。

10.22 即梦素材卡外观重做已于 2026-11-23 由用户明确确认实现；之前列出的固定/自适应尺寸、默认面板宽度、音频波形颜色、移除操作保留方式与已添加禁用 `+` 五项建议均按 10.22 口径落地：响应式 16:9、保持面板宽度范围、固定亮青波形、同组保留移除按钮、禁用 `+` 只表达原因。用户验收与 commit/push 仍待确认。

v1 范围无待确认事项，所有决策已于 2026-11-15 按推荐值确认（见「已确认决策」）。布局对齐修订（第 10 节）已于 2026-11-15 由用户明确确认（素材区维持两段式、不新增可折叠组；不对齐即梦配色、优先 shadcn 组件；跟随应用明暗主题；阶段 B 在阶段 A 验收后实施），无待确认事项；阶段 B 已实现并通过浏览器走查（工作区未提交）；阶段 C 的实施仍需单独确认。2026-11-15 新增并确认 10.8 第二轮修订，其 5 项范围/口径见 10.8.12。2026-11-16 10.10 已由用户确认（保持自由拖动），无待确认事项，决策见 10.10.5。2026-11-16 新增 10.11（可视轨序列化与拖动换位）草案，状态「待确认」，5 项确认事项见 10.11.10；确认前现有自由拖动实现继续有效。2026-11-16 用户回复「确认实施」，10.11 已确认（四项默认见 10.11.10），无待确认事项。2026-11-17 新增 10.12（时间线视野）并经用户确认四项产品决策，状态「已确认」，无待确认事项；实现已完成（工作区未提交），自动化检查与浏览器走查已执行，用户验收与 commit/push 待进行。2026-11-17 用户反馈播放中 seek 闪黑并选择「根因修复」，新增 10.13（播放态绘制帧门控），状态「已确认」，10.13 本身无待确认事项；实现、自动化检查与真实浏览器播放态 seek 复验已完成（工作区未提交；后台页媒体 seek 恢复未验证），用户验收与 commit/push 待进行。2026-11-17 独立只读对抗审查发现两项 10.13 范围外的既有残留：① `checkDrift` 直接写 `currentTime`，绕过 `seekSlot` 的单飞约定（10.9.4.3），长 seek 时可能重复重定位并拉长保持帧窗口；② 播放中切换合成预设经 `setData`/`resizeCanvas` 重建画布缓冲，会丢失 10.13 要保留的上一帧。用户回复「修残留」，两项已立项为 10.14（状态「已确认」）并完成修复、自动化检查与真实浏览器复验（工作区未提交），无待确认事项；用户验收与 commit/push 待进行。2026-11-17 10.14 对抗审查新发现 1 项范围外既有缺陷（`connectAudio` 建源失败使 `clockNow()` 时钟域在播放中切换、首帧即判定结束），用户回复「修复缺陷」后已修复（见「当前状态」）。2026-11-18 用户确认 10.15（轨道胶片缩略图与预览画幅自适应）：胶片采用客户端逐块解码、无服务端代理/雪碧图，其余 7 项按推荐值确认，决策见 10.15.10；状态「已确认」，无待确认事项。实现须另行确认；实现前现有 2.7 的四预设、5.8/10.8.4.5 与 960 预览口径继续有效。2026-11-18 用户指示开始实现，同日完成实现（工作区未提交），并确认胶片块高按实测 53px 修正；无待确认事项，用户验收待进行。2026-11-19 用户确认图片片段缩略图条（10.15.10.9），无待确认事项；10.15 已实现（工作区未提交），用户验收与提交待进行。2026-12-12 用户确认方向「胶片条切代理」，10.15.3.6 修订稿已确认（代理就绪时用 `proxy.scrub`、未就绪/失败回退原源、不使用雪碧图）；用户回复「确认，开始实现」后进入实现。2026-12-13 单一代理编辑源确认后，未就绪/失败改为占位、不自动回退原源，以 10.15.3.6 与文首注为准。

## 当前状态

> 2026-12-13 统一雪碧图胶片条（已确认，实现完成待验收）：用户确认 `timeline-sprite-filmstrip.md` 后，胶片条与画布截取/帧条面板共享同一统一 `sprite.storyboard` 产物（格高 128、最多 64 格、多行网格，渲染器 v2）。本文 10.15.1.1、10.15.2.1、10.15.3.3.1、10.15.3.6、10.15.6.1/4、验收 56、10.15.10 决策 2、非目标与关系段已改为「统一雪碧图为基线、代理解码为可见窗口回退」；槽位几何、窗口、缓存、逐块回退与性能验收不变。实现与浏览器走查见该 Spec「当前状态」；状态保持「已确认」，待用户验收。
>
> 2026-12-13 单一代理编辑源（已确认，实现完成待验收）：用户确认 `timeline-proxy-only-editing.md`，本文原「代理优先 + 未就绪/失败回退原源 + 播放固定变体」条款由该 Spec 取代。非目标、5.8、10.15.1.1、10.15.3.6、10.15.6.1/4、验收 13/56 与关系段已修订为：编辑期预览/播放/音频/波形/胶片条使用单一代理编辑源，未就绪/失败显示占位，原源只用于导出与用户显式手动降级；代理生成触发前移到加入时间线，编辑器打开补缺。前端实现（已随 `7f33fac5` 提交并推送）：加入时间线触发、打开补缺、`editSourceOf` 单一编辑源、占位与源级状态角标、播放起播/跨源边界门控、手动重试/降级/恢复；类型检查与时间线 91 文件 / 1319 用例通过。浏览器真实短/长代理、失败/降级/导出与带宽对比待走查；状态保持「已确认」。
>
> 2026-12-13 代理优先方案（已确认，阶段 A/B/C 已实现；已被上方单一代理编辑源条目取代）：用户回复「按推荐定稿」，`timeline-proxy-first-media.md` 确认视频源的预览、播放、音频、波形与胶片条统一代理优先（短代理共享 Blob、长代理 Range，播放固定变体、失败回退），导出、图片与纯音频 m4a 保持原源；`proxy.scrub` 升级为编辑档（短边 720、CRF28、AAC 128k、1s GOP）。本文非目标、5.8、10.15.1.1、10.15.3.6、10.15.6.1/4、验收 13/56 与关系段已修订；本条取代上方 2026-12-13 预览代理方案中「播放、音频不变」的表述。阶段 A 已修改业务代码、代理配方与 `media_profiles.proxy.scrub` 行（无表结构迁移）：共享代理状态层、`ProxyMediaCache`、波形 Blob/Range 与胶片条共享 Blob 已实现并完成浏览器走查；阶段 B 已接入播放视频/音频代理并完成回退与长代理走查；阶段 C 已完成导出原源、失败路径、页面隐藏与关闭释放收口（工作区未提交，证据见该 Spec「当前状态」）。
>
> 2026-12-12 胶片条解码源修订（已确认）：用户确认方向「胶片条切代理」——代理就绪时以 `proxy.scrub` 作为胶片解码源，未就绪/失败回退原源，预览监视器不变，不使用雪碧图；新增 10.15.3.6，修订 10.15.1.1、10.15.3.1.1、10.15.6.1/4、验收 56、决策 2、非目标与 5.8 的相关表述。待确认前未改业务代码；胶片条批量稀疏解码改动（10 文件）已随本次提交。用户 2026-12-12 回复「确认，开始实现」，代理消费的前端实现（按源去重、可见触发、初始状态等待、回退与切换边界）已进入实现。
>
> 2026-12-13 预览代理方案（已确认）：用户回复「确认推荐方案」，预览定位（暂停拖动/标尺 seek/settle）改为代理优先，短代理整包 Blob、长代理 Range，未就绪/失败回退原源；播放、音频、导出与图片预览不变。非目标、5.8、10.15.6.1/4、验收 13 与关系段已修订；实现已完成并随本次提交入库（未推送）。
>
> 2026-12-11 Slider 尺寸对齐 nova（用户先反馈时间线滑杆轨道粗、圆点大，随后明确「只想改 slider」、不切换 vega 风格以免影响其他组件）：共享 `components/ui/slider.tsx` 按 shadcn `radix-nova` 同源尺寸改为轨道 `h-1`/`w-1`（6→4px）、圆点 `size-3`（16→12px）、`after:-inset-2` 热区、`hover/focus-visible/active` 环 3px，圆点边框改用 `border-ring` 并移除阴影；保留项目的 `cursor-pointer`、`data-disabled` 与 thumb `aria-label` 传递。`Button` 与其他组件未改（`icon-sm` 仍 32×32）。自动化（串行）：Button/Dialog/Slider/TimelineTracks/TimelineInspector 5 文件 285 用例（含新增 Slider nova 尺寸回归）、web `tsc --noEmit`、`slider.tsx` 与 `Slider.test.tsx` ESLint 通过。真实浏览器（localhost:3000，`mtxij9lscl5m0a` 已打开时间线编辑器）：预览监听音量与时间线缩放滑杆的轨道高均为 4px、圆点 12×12，圆点计算边框为 ring 色、无阴影，伪元素热区 26px；`elementFromPoint` 在圆点视觉边缘外 4px 命中 thumb、外 10px 命中 track；工具栏「撤销」等 `icon-sm` 按钮仍为 32×32。未验证：浅色主题实际激活、真实触摸拖动与键盘焦点环的逐像素走查。
>
> 2026-12-10 时间线图标替换（10.33）：用户选定 48×48 多轨剪辑视图 SVG，确认修订后实现 `TimelineFilmIcon.tsx`：沿用组件名、`AppIcon` 导出、`data-icon="timeline-film"`、`1em` 与 `currentColor`，用 `useId()` 为 mask 生成实例唯一 id。自动化（串行）：web `tsc --noEmit` 通过；变更文件 ESLint 通过；`NodeToolbar.test.tsx` 与 `CanvasContextMenu.test.tsx` 共 18 例通过；`npm run check:spec-links` 与 `git diff --check` 通过。真实浏览器预览（localhost:3000，画布 `mmxbgs7ni9ga8q`）：时间线节点标题图标已渲染为新几何，运行时 mask id 为 `_r_13_` 且引用一致；在临时 40px 场景与浅色/深色主题中图形清晰、颜色跟随 `currentColor`；控制台无错误。未独立构造多个真实节点/菜单实例同页（仅以克隆实例验证独立 mask id，真实页面当时只有 1 个时间线图标）。2026-12-10 用户验收通过后，状态改为「已实现」，代码随 `5625e7c3` 提交并推送。
>
> 2026-12-09 主轨行顶部向上建轨（已确认，实现完成，待走查验收）：用户反馈主轨片段向上拖动无法在文本轨与主轨之间新建视频轨，已对照 OpenCut classic 完成只读诊断（未改代码）；用户要求「起草修订」，新增 10.24.3.6 并同步 10.23、10.24.1/3/4/5 相关条款、模型修订「修订决策（九）」与多选 R3/G6 引用。用户确认「确认修订」后转为「已确认」并按 10.24.3.6 实现：`TimelineTracks.tsx` 拖动路径新增主轨行顶部 12/20px 热区（`primaryTopZoneActive` 会话滞回；源轨为主轨时需纵向向上 5px，纯横向保持同轨序列语义；覆盖轨来源无该约束），素材箱 HTML5 路径新增同一热区（`sourcePrimaryTopZoneRef`，行命中解析维护滞回，捕获阶段命中视口热区时清除；主轨行顶部新建覆盖轨不继承主轨序列的已提交跨度钳制）；插入线画在主轨行上缘，建轨与移动/放置仍走一次提交。自动化（串行）：`TimelineTracks.test.tsx` 195/195（新增 6 例：主轨源轨上移建轨、主轨纯横向不建轨、12/20px 滞回、覆盖轨拖入主轨顶部、主轨多选按 G6 新轨目标、素材箱悬停主轨顶部热区并回落行主体）；timeline 目录 80 文件 / 1063 用例；web 全量 Vitest 单 worker 333 文件 / 3181 用例；`tsc --noEmit` 与 2 个变更文件 ESLint 通过。真实浏览器走查已完成（Test 项目，2026-12-09）：主轨片段上移建轨（插入线在主轨上缘、新轨位于主轨正上方、一步撤销）、纯横向同轨换位、12/20px 滞回（13/20px 保持、21px 退出）、覆盖轨拖入主轨顶部（空源轨同提交删除）与拖入主轨行主体（序列插入）、顶部视口与音频行顶部热区不回归、文本片段与文本面板 HTML5 拖入热区、素材箱视频 HTML5 行主体序列插入与热区滞回/建轨；取消零提交、控制台无错误。用户验收待确认，状态保持「已确认」；commit/push 未进行。同期修正 10.24.3.1 与 10.24.4.3 中音频源轨自身行顶部热区的陈旧表述（按 10.32.2 第 2 条统一为纵向向上 5px 解析、纯横向保持同轨）。
>
> 2026-12-08 音频向上建轨（已确认，实现完成）：用户确认「确认修订」，新增 10.32 并同步 10.23/10.24 相关条款、待确认事项与验收 65/⑭。实现已通过定向与全量 web 测试、`tsc --noEmit` 与变更文件 ESLint；实现已随 7f41ecfe 提交并推送；真实浏览器走查与用户验收待执行，状态保持「已确认」。
>
> 2026-12-08 音频向上建轨补充修订（已随 7f41ecfe 提交并推送）：用户反馈①仍无法向上拖动建轨、②多选同轨移动素材不跟手、③音频前方有空隙却无法前移。根因（已验证）：①源轨自身行顶部热区被排除，音频片段从自身行向上拖动只按同轨处理；音频内容越过音频区上边界进入紧邻可视行仍按异类轨禁止；②同轨整组回到源轨时 `syncFloating` 以 `session.visual` 为启用条件，音频锚点为 false，纯音频组不生成浮层，`dragTranslate` 为空；③横向拖动轻微上漂进入紧邻可视行即落入①的禁止态（或因越过前方片段重叠被拒绝）。修复：源轨自身行顶部按纵向向上 5px 阈值建轨；紧邻可视行增加 20px 滞后带（带内同轨、越带按音频区顶部建轨），更上方可视行与顶部热区仍禁止；整组同轨回到源轨时按 `groupMove` 启用浮层并跟手。新增/更新 `TimelineTracks.test.tsx` 六例；`TimelineTracks.test.tsx` 187 用例、timeline 目录 82 文件 / 1053 用例、web 全量 331 文件 / 3145 用例（单 worker 串行）、`tsc --noEmit` 与变更文件 ESLint 均通过。真实浏览器走查与用户验收待执行；状态保持「已确认」。
>
> 2026-12-08 修订（已确认，实现完成，待验收）：①10.11.2.3 全轨道裁剪吸附（覆盖视频轨/文本轨单边吸附；主轨排除源主轨片段；Shift 临时关闭）；②10.23 素材箱视频/图片拖入定位建轨（文本行/放不下的视频覆盖轨按悬停半区新建视频轨；放得下的视频覆盖轨精确放置不顺延；音频源类型匹配修正）。用户于 2026-12-08 确认「确认，开始实现」，实现已随 7f41ecfe 提交并推送。
>
> 2026-12-08 可视裁剪播放头跟随修复（已随 7f41ecfe 提交并推送）：用户反馈「拉动视频和文本长度时，播放头应该不跟随拉动变化」，并指出裁剪时缺少移动素材时可见的参考线。根因（已验证）：`previewTrimEdge` 为显示被拖边缘帧调用 `PlaybackEngine.seek`，真实引擎在 seek 开始时同步调用 sink `setPlayhead`，sink 直接 `applyPlayheadUi`，把界面播放头与 `playheadRef` 改到裁剪边缘；提交/取消的恢复 seek 因而以被污染的 `playheadRef` 定位，播放头停在边缘；参考线又常与跟随到边缘的播放头重合而被遮住。修复：新增 `trimPreviewActiveRef`，裁剪预览开始时置位，提交/取消时先清除；sink 在置位期间不回写播放头，恢复 seek 回到原播放头帧。回归：`TimelineEditorTrimPreview.test.tsx` 的 PlaybackEngine 替身改为与真实引擎一样在 seek/step 同步回写 sink；先关闭抑制确认两例失败（1.5s vs 1.2s），恢复后通过。`TimelineTracks.test.tsx` 新增音频纯纵向跨轨用例，确认落点保持原起点 19s、与目标轨片段首尾相接且显示参考线。定向两文件 179 用例、web `tsc --noEmit`、3 个变更文件 ESLint 通过；真实浏览器裁剪走查待补。

> 2026-12-06 缩放按钮/键盘有效档位步进（工作区未提交）：用户反馈「拉到最小显示 20 px/s，点加号还是 20 px/s，再点一次 21 px/s」。根因（已验证）：0–100 档对数映射取整后，低倍率区间相邻档位会落到同一整数，例如 0/1 档都是 20 px/s、2/3 档都是 21 px/s；此前按钮/方向键严格按 ±1 档步进，第一次点击只把草稿从 0 档推到 1 档，比例不变，读数自然不变。修复：`TimelineTracks.stepZoomTick` 从当前档位出发跳过映射到当前 px/s 的相邻档位，落到下一个读数不同的有效档位；端点仍提交端点档位以更新禁用态。放大/缩小按钮使用该步进；`Slider` 增加 `onKeyDownCapture`，方向键改用同一步进，拖动仍走原始 `onValueChange` 逐档提交。未改映射公式、父级状态或滑杆拖动粒度。
>
> 回归：`TimelineTracks.test.tsx` 新增「20 px/s 左端放大跳过同值档位，缩小回到端点后禁用」「20 px/s 左端键盘放大跳过同值档位」；单文件 166/166 通过。web `tsc --noEmit` 与 2 个变更文件 ESLint 通过。浏览器（外部可见 Chrome，夹具 `mmxbgs7ni9ga8q`，工作区含本次改动）：21/2 → − → 20/1 → − → 20/0（缩小禁用）；+ → 21/2 → + → 22/4 → + → 23/6 → + → 24/8；− → 23/7 → 22/5 → 21/3 → 20/1；方向键 ArrowRight → 21/2。按钮为页面内 `.click()`，键盘为页面内合成 KeyboardEvent，不是 OS 驱动级物理输入；未提交。
>
> 2026-12-06 缩放滑杆 ±1 档在适配低值后卡死修复（工作区未提交）：用户反馈「先修缩放」，即适配到 12 px/s 后点放大只到 20 px/s 并停住、缩小按钮在 20 px/s 被禁用。根因（已验证）：10.12.3.3 要求的滑杆草稿未实现；`TimelineTracks` 的受控滑杆值始终由 `pixelsPerSecondToZoomSlider(pxPerSecond)` 派生，20 px/s 的反向映射固定为 0 档；首次 `+` 从 0 档提交到 1 档得到 20 px/s，父级回写后再次派生仍是 0 档，下一次 `+` 仍算 1 档→20 px/s，被 `next === pxPerSecond` 提前返回；键盘箭头同样因受控值回 0 档无法前进；`-` 在 0 档禁用。修复：新增 `zoomDraftTick` 局部状态与 `activeZoomTick`（草稿的正向映射等于当前 px/s 时使用草稿，否则回落到派生档位）；`applyZoomTick` 在「比例未变」提前返回前先认领草稿档位；`stepZoomTick` 与滑杆 `value` 使用 `activeZoomTick`；禁用态按 `activeZoomTick` 判定；`fitToWindow` 把草稿重置到适配值的派生档位，避免适配沿用旧手动档位。未改映射公式或父级状态。
>
> 回归：`TimelineTracks.test.tsx` 扩展「适配低于 20 时滑杆显示左端…」并新增键盘用例，断言首次 + 到 20 px/s（滑杆 1 档）、父级回写后再 + 到 21 px/s（2 档），键盘同理；单文件 164/164 通过。web `tsc --noEmit` 通过；2 个变更文件 ESLint 通过。浏览器（外部可见 Chrome，验收项目 `mmxbgs7ni9ga8q`，整页刷新后打开 400 片段节点）：适配 12 px/s/0 档，缩小禁用；+ → 20 px/s/1 档（缩小启用），+ → 21 px/s/2 档；− → 20/1，− → 20/0（缩小禁用）；+ → 20/1，+ → 21/2；再次适配回到 12/0；页面内合成 KeyboardEvent ArrowRight → 20/1，再按 → 21/2。未验证/限制：真实 CDP `Input.dispatchKeyEvent` 在该后台标签页未送达，键盘路径使用页面内合成 KeyboardEvent（非 OS 驱动级物理键盘）；未单独复验滑杆拖动路径；未采集控制台历史；未提交。

> 2026-12-05 时间线空态初始跨度修订（状态「已实现」，2026-12-05 用户验收通过并随 `653f398e` 提交、推送；用户反馈“时间线上来不应该就直接有一个10s的长度吧？”，对照 OpenCut classic / OpenReel 后指示“按推荐方案”）：移除 `TIMELINE_MIN_VISIBLE_SPAN_SECONDS = 10` 与 `TIMELINE_FIT_MIN_SPAN_SECONDS = 10`。`geometry.ts` 的 `timelineSpanSeconds` 只返回文档派生终点（空为 0），新增 `timelineVisibleSpanSeconds(laneWidth, pxPerSecond)`；`TimelineTracks` 的有效跨度 = `max(文档终点, 泳道可视跨度, 拖动预览/放置候选终点)`，标尺 tick、内容层宽度、播放头跟随与标尺指针换算使用同一有效跨度，并通过 `onSeekableSpanChange` 把可寻址上界回报给 `TimelineEditor` 的 seek 钳制；适配改为按实际合成时长 `D`（含拖动候选）计算，空内容保持禁用；`timeline-window.ts` 不再按 10 秒兜底。空时间线在 W≈1493、24 px/s 下有效跨度约 61.2 秒并覆盖整个可视泳道。实现、自动化验证与浏览器功能级复验已完成（preview Browser pane，画布 `mtxij9lscl5m0a`：编辑器泳道 W=1342，标尺与内容层宽 1342px，tick 至 00:50，有效跨度约 54.92 秒；点击标尺中部 seek 到 27.4667 秒，播放头 `translateX(671.2px)`，未被 10 秒钳制；dev server 末次编译 `✓ Compiled`、页面 200，控制台中的 `TIMELINE_MIN_VISIBLE_SPAN_SECONDS` 导出错误为编辑过程中 HMR 的历史条目，当前源码已无该引用）。2026-12-05 用户反馈空时间线点击可定位、拖动回弹到 0，指示按修复方案处理：根因为 `PlaybackEngine` 的 UI 驱动 `seek/beginScrub/updateScrub/endScrub` 按文档合成时长二次钳制，并经 `sink.setPlayhead` 把钳制值写回播放头；现改为只做有限数与 ≥0 清洗，可寻址上界统一由 `TimelineEditor` 按有效跨度钳制（10.12.1.5、验收 51）。修复已完成并通过自动化与浏览器复验：`playback-engine.ts` 的 UI 驱动 `seek/beginScrub/updateScrub/endScrub` 改为 `sanitizeTime`（有限数与 ≥0），播放时钟、自然结束与 `refreshDocument` 的文档替换数据钳制保持不变；新增 3 例引擎回归（越过文档时长、空文档、文档替换数据钳制），先按旧钳制确认 3 例失败再恢复修复。自动化（串行）：web `tsc --noEmit` 通过；2 个变更文件 ESLint 0 error；timeline 目录 58 文件 / 719 用例通过。浏览器（preview Browser pane，画布 `mtxij9lscl5m0a`，时间线节点内容总长 00:53:15（53.5 秒），泳道 1342、24 px/s、有效跨度约 54.92 秒）：从 00:20:00 按住拖动到泳道最右端，拖动中播放头为 `translateX(1330.4px)` = 00:54:28（54.933 秒，超出内容末端约 1.43 秒），预览按空图层清黑；松手后位置保持 00:54:28，未回弹。空文档拖动由引擎回归用例覆盖（项目中无空时间线节点，未为走查创建节点以免改写项目数据）。2026-12-05 用户验收通过；改动随 `653f398e` 提交并推送，状态更新为「已实现」；空文档拖动的浏览器复验缺口保留为已知未验证项。

> 2026-12-05 编辑器工作区 12px 内缩与分隔条按状态显示（已实现；用户先确认 Card 贴边问题按「左右+底部」内缩，随后反馈“Resizable 的线平时不显示，hover 的时候显示更好吧”并回复“按此实现”；2026-12-05 用户验收通过，代码随 `9c365162` 提交，未推送）。实现：①`TimelineEditor.tsx` 包住外层 `ResizablePanelGroup` 的容器改为 `min-h-0 flex-1 px-3 pb-3`，页面左/右/下各内缩 12px，顶部仍贴 header；内缩只在该外层容器，Card 仍铺满面板，`onLayoutChanged` 的高度提交换算与分隔条几何不变（10.3.9）。②`components/ui/resizable.tsx` 的 1px 线位改为默认 `before:bg-transparent`，仅在 `data-separator="hover"`、`data-separator="active"`（拖拽）或 `focus-visible` 时显示 `bg-border`；显示状态由 `react-resizable-panels` v4 原生 `data-separator` 驱动，不新增 JS 状态；6px 布局轨道、10px 命中区、3px 间距、ARIA/键盘/双击不变（10.3.2/10.3.3/10.4.3、验收 18）。`Resizable.test.tsx` 增加默认透明与三种状态类名断言。自动化（串行）：web `tsc --noEmit` 通过；2 个变更文件 ESLint 0 error；`Resizable.test.tsx` 2/2 通过；timeline 目录 58 文件 / 713 用例通过。真实浏览器（preview Browser pane，localhost:3000，画布 `mtxij9lscl5m0a`，1478×1042，暗色主题）：①内缩实测资产栏 Card 左缘 12、检查器右缘距 12、时间线 Card 左/右/下均 12，顶部 y=48 不变；工作区 702、时间线 274，拖拽后双击恢复 auto 仍为 702/274。②三个分隔条默认 `data-separator="inactive"`、`::before` 透明；合成 pointermove 进入命中区后竖/横分隔条均为 `hover`、`::before` 为 `lab(100 0 0 / 0.1)`，移开后恢复透明。③合成 pointerdown+pointermove+pointerup 拖动横向分隔条：拖拽中 `data-separator="active"`、分组 `data-resizing="true"`、线为 `bg-border`，时间线面板 274→246，松手后编辑器保持打开；双击恢复 auto（274，总高 280）。④临时移除 `dark` 类验证浅色主题：hover 线为浅色 `--border`（lab 90.952），默认与移开后透明，恢复暗色后默认透明。控制台无新增错误（仅两条更早页面加载的 404）。未验证：背景页程序化 `focus()` 不匹配 `:focus-visible`（编译后规则 `.focus-visible\:before\:bg-border:focus-visible::before` 已确认生成，真实键盘 Tab 聚焦未走查）；OS 级物理鼠标/触摸；纵向分隔条的 `active` 拖拽（状态规则与横向共用）；push 未进行。

> 2026-12-05 缩放补块与占位 Spec 修订（状态「已确认」，用户回复「确认并实现」）：用户反馈拖动缩放滑块时补出的胶片块为灰色，要求按 A+B+C 先写 Spec。新增 10.15.13（显示计划/解码计划分离、实时排块、宽度变化不重挂、代次边界），修订 10.15.12（回退来源优先最近已解码块、海报为最后兜底、海报失败不再隐藏最近块回退、缩放覆盖范围与验收）及 10.15.1、10.15.2.7、10.15.3.2.3、10.15.3.3.3、10.15.3.4.3、10.15.8.1/3/4、10.15.9 第 51/52/57/59 条。实现发现采样规则与「槽位 `tick` 随宽度不变」的初稿表述冲突：按 10.15.2.5 的块中心采样，纯缩放改变像素/秒，`tick` 必然随宽度变化；已按实际规则修正 10.15.13.3/5，保留 A/B/C 已确认行为不变（已显示 URL 按槽位 `index` 保留）。10.15.13 与 10.15.12 新规则已实现，自动化与浏览器走查结果见下一条。

> 2026-12-05 缩放补块与缺块占位 A+B+C 实现与验证（已随 04854473 提交并推送；2026-12-05 用户验收通过，10.15.12/10.15.13 标为「已实现」）：`TimelineClipFilmstrip.tsx` 改为显示计划按实时 `clipWidth` 同步生成、解码订阅按 150ms 防抖宽度重订；代次由 `src|clipIn|clipOut|有效DPR` 与 `displayTileWidth|decodeWidth|decodeHeight` 组成，纯缩放且解码几何不变时保留已有槽位 DOM 与已显示 URL，尾部槽位即时增删；已交付 URL 按槽位 `index` 保留到新解码计划交付同槽位块时原位替换（实现期修正：块中心采样使 `tick` 随宽度变化，保留只表示显示连续，旧 URL 不代表新 `tick`）。缺块按 `index` 最近已解码块（并列取左）→ 海报 → 不渲染；海报仅在整条胶片没有已解码 URL 时使用。`filmstrip.ts` 新增 `filmstripPlanGeometry`，使同宽高比的临时海报计划与精确计划同代次。自动化（串行）：timeline 目录 58 文件 / 713 用例通过；web `tsc --noEmit` 通过；5 个变更源/测试文件 ESLint 0 error；web 全量 Vitest 单 worker 307 文件 / 2794 用例中 2793 通过，1 条既有无关失败（`canvas-clipboard-format.test.ts` 期望 `schemaVersion 3`，模型自 `ddfd49af` 起为 4，该文件不在本次改动内）。真实浏览器（preview Browser pane，localhost:3000，画布 `mtjjlqurx1qj8f` 的时间线节点 `l-0JmgmCaEcgU5Z`，6 片段，初始 24 px/s）：① 直接跳到 200 px/s（10s 片段 293.6→2446.7px）后 23 个槽位立即全部有图，其中仅 3 个唯一 blob（其余复用最近已解码块），原 3 个 `<img>` 节点仍连接、src 未变、容器未重挂；2.2s 后 23 个唯一 URL，首槽 src 原位替换。② 20→200 px/s 分 11 档快速扫描（245→2447px），每档槽位数均等于 `ceil(clipWidth/110.222)`、空 src 0、全部 blob、`left` 连续，基线 3 个 `<img>` 全程保持连接与 src 不变，无灰带、无整层闪动。③ 在扫描未解码过的 77 px/s 停住后，7 个槽位在约 3.5s 内全部原位换成新解码计划 URL，无空白槽位。④ 页面内临时 no-op `setPointerCapture`（仅合成 pointerId，刷新即失效，不进入源码）后以合成 PointerEvent 真实拖动滑杆 tick 8→100（294→2447px，24 个 pointermove，60ms 间隔）：每步槽位数均等于 `ceil(...)`、空 src 0、`left` 连续；整段拖动只有 3 个唯一 blob（新增槽位全部复用最近已解码块），基线 3 个 `<img>` 全程连接且 src 不变；松手 2s 后 23 个唯一 URL，基线 3 个 `<img>` 仍为原节点、src 原位替换。控制台无新增错误；缩放期间无写请求（画布打开时的一次既有 PUT 发生在编辑器走查之前）。走查发现滑杆键盘单步在 20 px/s 左端无法前进（tick 1 仍映射 20 px/s，受控值不更新），属既有缩放控件问题、与本次胶片改动无关，本次未修改（2026-12-06 已修复，见当前状态首条），键盘路径验证当时改用 Shift+方向键每次 +10 档。未验证：OS 驱动级物理鼠标/触摸（本次为浏览器输入管线合成 PointerEvent 与键盘事件）、180 秒片段 63 块密度下限的浏览器场景、离屏/单块失败/导出挂起下的缩放补块、明暗主题。范围说明：本次只改 `TimelineClipFilmstrip.tsx`、`filmstrip.ts` 及对应测试，未改解码器、缓存键、调度或文档格式。
>
> 2026-12-05 胶片几何与采样口径调整实现与自动化验证（已随 04854473 提交并推送；2026-12-05 用户验收通过，10.15.12/10.15.13 标为「已实现」）：实现 `filmstrip.ts` 的 `FILMSTRIP_TILE_HEIGHT` 由 53px 改为 `TIMELINE_TRACK_HEIGHT − 2 × 1px 片段边框 = 62px`；`planFilmstrip` 改为片段起点锚定与块中心采样，`left = i × displayTileWidth`、采样时间 `clip.in + (i + 0.5) × displayTileWidth / pixelsPerSecond`，块数 `min(ceil(clipWidth / displayTileWidth − 1e−9), 63, outTick − inTick)`，块 0 不早于 `clip.in`，tick 夹取 `[首个可解码帧, outTick − 1]`，1 帧片段只排 1 块并取 `max(inTick, firstPlayableTick)`；图片片段 `planPosterStrip` 随 62px 几何重排块数与位置。同步更新 `filmstrip.test.ts`（20）、`TimelineClipFilmstrip.test.tsx`（16）、`TimelineClipImagePoster.test.tsx`（6）、`TimelineTracks.test.tsx`（162）、`filmstrip-worker-decoder.test.ts`（3）、`filmstrip-runtime.test.ts`（34）的几何、tick 与缓存命中断言。自动化（串行 `--maxWorkers=1`）：timeline 全目录 58 文件 / 708 用例通过；web `tsc --noEmit` 通过；7 个 web 变更文件 ESLint 0 error。真实浏览器走查（Chrome CDP，localhost:3000，画布 `mtxij9lscl5m0a` 的「时间线」节点，24 px/s，8 片段）：6 条胶片/海报条块高均 62px、与片段内容盒一致；16:9 块宽 110.22px、解码 114×64，9:16 块宽 34.88px、解码 36×64；块左缘 0/110.22/220.44…，块数 3/8/10 与 `ceil(clipWidth / displayTileWidth)` 一致；播放头 2.3s 与 6.8s 的预览帧分别与 16:9 片段块 0/块 1 内容一致（块中心采样）；左裁剪预览新入点 2s 后栅格从新起点重排，新采样 tick 全部未命中只读缓存并显示逐块海报，Escape 取消恢复原宽度与 blob 块；右裁剪至 245.6px 时完全在内的块保留 blob，跨越新右端的末块夹取到 `outTick − 1` 并显示逐块海报，Escape 恢复；DPR 2 下 9:16 解码 72×128、条高仍 62，恢复 DPR 1 后 36×64；关闭编辑器后画布仍 148 个节点、无未保存状态。走查发现并确认：右裁剪跨越新右端的末块会随 `out` 重采样，用户选择接受；10.15.3.2.3、验收 52 已按此收窄，`filmstrip.test.ts` 新增边界回归（20/20，随全目录 708 通过）。范围说明：10.15 的胶片解码实现约束已由 `specs/canvas/timeline/timeline-media-engine-architecture.md` 第 3 节（3.9）取代，解码沿用 `fit: "fill"`（密度下限下非等比压缩）；本次只调整几何与采样规则，未改解码路径。未验证：180 秒长片段触发 63 块密度下限、真实物理鼠标/触摸、移动端、右裁剪提交后的末块视觉（本次仅验证拖动预览，提交后计划由单测覆盖）；用户验收已通过（2026-12-05，与缩放补块修订一并验收），代码随 04854473 提交并推送。

> 2026-12-05 新增 10.31「预览图层 contain 与预览视口裁剪」（已实现，2026-12-05 用户确认推荐方案并验收；10.31 主体已提交并推送（dfdd16ae），浏览器走查与端到端导出对照完成；透明 PNG 层内 alpha 走查发现并修复 WebGL2 半透明像素双重预乘，Canvas2D 与 WebGL2 已复验一致，修复已随 6436f3be 提交并推送）：第一阶段范围为每层 `targetRect` 按合成画框 contain、Canvas2D 去二次 contain、预览舞台裁剪、传输条在裁剪视口外；具体 compositor 契约见 `specs/canvas/timeline/timeline-media-engine-architecture.md` §6 第 6–9 条。实现与验证结果见 10.31.3。
>
> 2026-12-05 10.30 状态回写：主 Spec `specs/canvas/timeline/timeline-audio-separation.md` 已实现并随 `ddfd49af` 提交，10.30 同步标为「已实现」。本文整体仍为「部分废弃」，仅预览/解码等被 `specs/canvas/timeline/timeline-media-engine-architecture.md`（已确认）替代的部分不再按本文实现。
>
> 时效说明：本节 2026-11-15/11-16 的历史走查记录描述当时的实现与旧布局口径；现行规则以第 10.3/10.4/10.8 节及验收 17–23、25、29 为准。2026-12-03 后两侧面板无折叠态、宽度默认 280px（240–360px），分隔条为 6px 布局轨道 + 1px 线位（2026-12-05 起默认隐藏，hover/拖拽/键盘聚焦时显示）。

> 2026-12-03 分隔条双击关闭编辑器缺陷修复（代码已随 f7b6db89 提交并推送至 main）。用户反馈“双击分隔条的时候，回到画布了，并且出现了画布上双击的菜单”。根因（已验证事实）：`react-resizable-panels` v4 在 `ownerDocument` 捕获阶段监听 `pointerdown`，命中分隔条命中区（含细指针 10px 扩展）即 `preventDefault()`；Radix DismissableLayer 的「树内按下」标记依赖 React 合成事件 `defaultPrevented`（`composeEventHandlers` 默认跳过已取消事件），该标记被跳过，内容区内的按下被记为外部交互，并在随后 `click` 触发 `onOpenChange(false)` → `requestClose()` 关闭编辑器；真实双击的第二击落到画布 pane，浏览器派发 `dblclick` 打开画布创建菜单。修复：`components/ui/dialog.tsx` 的 `DialogContent` 在 `onPointerDownOutside` 中按 `detail.originalEvent.target` 是否位于内容区 DOM 内校正判定，是则 `event.preventDefault()` 取消关闭（真实外部按下不受影响），并补齐内部 `contentRef` 与转发 `ref` 的组合。回归用例（`Dialog.test.tsx`）：内容区内控件在 document 捕获阶段取消 pointerdown 时 `onOpenChange` 不触发（修复前失败、修复后通过），内容区外 pointerdown 仍关闭。验证：`Dialog.test.tsx` 7/7 通过（新增用例修复前失败、修复后通过）；真实浏览器（localhost:3000，整页刷新后经“编辑时间线”进入）对原失败序列（分隔条合成 `pointerdown`+`click`+双击）复验，编辑器保持打开、无画布菜单、分隔条位置不变、控制台 0 错误；自动化（串行）：web `tsc --noEmit` 通过、变更文件 ESLint 0 error、定向 `Dialog.test.tsx` + `Resizable.test.tsx` + timeline 目录 35 文件 / 667 用例通过（45.02s）、web 全量 Vitest `--maxWorkers=1` 282 文件 / 2735 用例通过（264.11s）。2026-12-03 补充浏览器可信输入走查（CDP `Input.dispatchMouseEvent`，事件 `isTrusted=true`，非 OS 驱动级物理鼠标）：在 1557×745 视口、整页刷新后经“编辑时间线”打开的编辑器上，以单击 + `clickCount:2` 第二击产生真实 `dblclick`，双击分隔条后分隔条回到 auto 位置（top 470）、编辑器保持打开；双击目标为分隔条本身，画布 `.react-flow__pane` 的 dblclick 计数 0，浮层菜单 MutationObserver 观察为 0，控制台 0 错误；单击分隔条同样不关闭编辑器。未验证：OS 驱动级物理鼠标双击（本次为浏览器输入管线级可信事件）。受影响条款：10.3.3、10.6.8、验收 18。

> 2026-12-03 布局分隔条迁移到 shadcn Resizable 的实现与验证（代码已随 f7b6db89 提交并推送至 main；状态沿用本节「已实现」）。实现：新增 `web/src/components/ui/resizable.tsx`（shadcn 官方源码 + `ResizablePanelHandle` 类型导出，业务侧只从该入口导入）并安装 `react-resizable-panels@4.27.0`；删除自研 `TimelineSplitter.tsx` 及其测试；`use-timeline-layout.ts` 只保留高度与折叠/检查器状态（资产宽度交还组件）；`TimelineEditor.tsx` 改为纵向/横向嵌套 `ResizablePanelGroup`（高度面板按 `height − 1px` 同步、资产面板折叠经 `panelRef` 双向同步、检查器保持 300/48px 外壳、双击复位走 `disableDoubleClick` + 显式 `resetHeightResize`）；`shortcut-target.ts` 增加分隔条 Delete/Backspace 例外。按用户要求（“改成官方默认样式”）两处分隔条不传 `className`，保持官方默认 Handle：1px 线（`h-px`/`w-px`、`bg-border`、`after` 伪元素命中区、无抓手）；`TIMELINE_SPLITTER_SIZE`、自动高度与高度提交换算同步改为 1px（3 轨、无横向滚动条时布局高 275 = 1+36+28+70×3，时间线面板 274）。验证中发现并根因修复：`onLayoutChanged` 回调先于 DOM 应用新布局，回调内 `panel.getSize().inPixels` 读到旧像素，提交旧高度后 effect 的 `resize()` 回退每次键盘步进（表现为隔次生效、双击复位失效）；改为以回调的新布局百分比 ×（分组高度 − 1px）换算提交值后连续累加。Spec 10.3.2/10.3.3/10.4.3/10.6.4/10.6.7/10.8.3.7、验收 17/18 与顶部迁移注记按实测修正：v4.27 面板模式拖拽没有 Esc 取消，`pointercancel`/窗口 `blur`/`pagehide` 只结束会话、**不回滚**已实时应用的尺寸且没有取消事件；Esc 不被组件消费，拖拽继续并在 `pointerup` 提交，分隔条聚焦（含拖拽中）由 `onEscapeKeyDown` 阻止 Dialog 关闭。自动化（串行）：web 全量 Vitest `--maxWorkers=1` 282 文件 / 2733 用例在 6px 版本通过（273.12s）；改为 1px 官方样式后重跑 `tsc --noEmit` 通过、变更文件 ESLint 0 error、定向 `Resizable.test.tsx` + timeline 目录 34 文件 / 660 用例通过（45.30s），未重跑全量。真实浏览器（localhost:3000，画布 `mtxij9lscl5m0a`，节点 `l-ktc8LY0TesUhF`，1478×963，预览合成 pointer/keyboard 事件，未保存草稿）：两处分隔条 className 与官方默认完全一致，实测竖分隔条宽 1px、横分隔条高 1px，`bg-border` 在暗/亮主题下分别为 `lab(100 0 0 / 0.1)` 与 `lab(90.952 0 0)`，`::after` 命中区 4px、无抓手（官方示例的 `withHandle` 抓手经用户同日决定去掉），悬停时组件设 `ns-resize` 光标；组件命中区按 `resizeTargetMinimumSize.fine = 10px` 扩展（线上方 4px 按下可起拖，12px 处无效）；键盘 ArrowUp 连续 274→319.7→365.41→411.09（每次 5%×914≈45.7px），Home/End 到上下限（576.8 / 199），双击回 auto 274；高度拖拽实时 294→314、`pointerup` 提交 314；宽度分隔条线外 4px 起拖，280→259.98→240（下限钳制），原生双击复原 280。此前 6px 样式轮次已验证的 Esc 不取消且 Dialog 不关闭、`blur`/`pointercancel` 不回滚、素材栏 Enter 折叠 48/展开 280 与 360 上限、分隔条 Delete/Backspace 不误删（6 片段不变）、视口收缩钳制、expando 探针无重挂载在该轮有效；本轮仅改分隔条样式与厚度，未触及这些路径。验证用合成指针在页面内临时 no-op `setPointerCapture`（仅合成 pointerId，刷新即失效，不进入源码）；本轮页面 rAF 被节流到约 5.7s/帧，浏览器等待改用 `setTimeout`。控制台无新增错误。2026-12-03 补充浏览器可信输入走查（CDP 输入管线，事件 `isTrusted=true`，非 OS 驱动级）：① 鼠标拖动高度分隔条 +40px（470→510，6 步）实时生效、松手提交不回跳；双击回 auto（470）且编辑器保持打开；② 触摸拖动宽度分隔条 5×8px 全程跟踪（247.97→255.97→263.97→271.97→279.95→287.95），`touchEnd` 后保持 287.95；真实 `pointercancel`（`Input.dispatchTouchEvent` `touchCancel`，pointerType=touch）后尺寸保持 303.95、不回滚、编辑器不关闭；宽度分隔条原生双击复位 280；③ 经界面主题按钮真实切换浅色主题（服务端持久化）后整页走查：编辑器白底、两处分隔条 rgb(229,229,229)、资产栏 280→48px 折叠且展开按钮与图标可见（图标 rgb(10,10,10)）、检查器展开/折叠正常、宽度分隔条双击复位 280，随后恢复深色；截图见 `.claude/tmp-walkthrough-light-*.png`。2026-12-03 用户确认接受官方默认样式：浅色主题 1px 分隔线对白底实测对比度约 1.26:1，按用户决策不单独要求 UI 3:1，验收 23 改为“可见 + 10px 命中区/悬停光标/焦点环”作为可操作性依据（折叠面板与折叠态图标条仍按文本 4.5:1、UI 3:1 验收）；受影响条款：验收 23。宽度分隔条鼠标逐步拖动在本机自动化中只记录 1 步：事件日志显示 `lostpointercapture` 坐标来自物理鼠标位置（约 x=1270，非合成指针坐标）且伴随 `buttons=0` 的物理 move，判定为 CDP 合成鼠标与物理鼠标共用 pointerId=1 的测试环境干扰（库在捕获丢失时按设计提交），同一分隔条的真实触摸拖动全程正常，非应用缺陷。未验证：OS 驱动级物理鼠标/触摸输入；真实窗口 `blur`（源码核对与 `pointercancel` 共用提交路径，不回滚）；本次走查回写未提交。取消语义与旧自研分隔条不同（旧实现 Esc/取消回滚起始高度，现按 Resizable 原生不回滚），已按用户「按组件原生行为」的选择记录，需在验收时确认接受。

> 2026-12-02 10.24 第四次修订实现与验证（轨道行盒 70px、片段 64px 上下居中、保留行底分隔线、移除 6px 行间隙滞回；工作区未提交，10.24 状态保持「已确认」，用户验收与 commit/push 待进行）。用户确认「保留横线」与等高居中方案后实现：`geometry.ts` 新增 `TIMELINE_TRACK_ROW_HEIGHT = 70`（原 64px 片段 + 6px 行距）与 `TIMELINE_TRACK_INSET_Y = 3`，`autoTimelineHeight` 按行盒计算；`hitTestTimelineTrackRow` 删除 `gap` 分支，按相邻行盒实测矩形返回 `lane`/`outside`，整行 70px（含片段上下各 3px 留白）归该行；新增 `timelineClipTop(rowIndex) = 行下标 × 70 + 3`。`TimelineTracks.tsx` 的轨道行与 `TrackHeadCell` 统一为 70px 等高、无外边距、保留 `border-b border-border/60` 1px 分隔线；片段 64px 高、`top` 取 `timelineClipTop`（3/73/143…）上下居中；删除 `DragSession.heldCrossTrackId` 与行间隙滞回，`resolveDropTarget` 只按泳道实测矩形命中，行盒外无目标；浮层纵向定位改用 `timelineClipTop`；`ClipBlock` 的 `rowTop` 更名 `clipTop`；音频新建轨插入线贴内容底部，`top = 70N − 2`（线高 2px，不越界产生额外滚动）。测试同步：`geometry.test.ts` 行夹具改为 70px 连续区间并覆盖原间隙位置 66/69.9、边界 70 与行盒外 280；`TimelineTracks.test.tsx` 的 `stubTrackRows`、行中心、浮层/标尺/音频热区/新建线断言全部改为 70px 行盒口径，删除间隙滞回用例并新增整行命中用例。自动化（串行）：web `tsc --noEmit` 通过；变更文件 ESLint 0 error；定向 `geometry`/`TimelineTracks` 2 文件 195 用例通过；timeline 目录 34 文件 663 用例通过；web 全量 Vitest `--maxWorkers=1` 282 文件 2736 用例通过（283.61s）。真实浏览器（localhost:3000，画布 `mtxij9lscl5m0a`，时间线节点 `l-ktc8LY0TesUhF`，编辑器已打开，未保存草稿）：3 条轨道行与轨道头均为 840–910 / 910–980 / 980–1050，计算高度 70px、`margin-bottom` 0、下边框 1px；片段顶为 843/913/983（内容层 `top` 3/73/143px）、高 64px，上下各 3px，视觉居中；截图确认片段在行内居中且行底横线保留。过程控制台可见中间编辑留下的历史 HMR 报错（`TIMELINE_MAX_SOURCES`、`TIMELINE_TRACK_GAP is not defined`、`Tooltip`/`formatTimelineTime` 未定义等），当前源码已无这些引用（`heldCrossTrackId`/`TIMELINE_MAX_SOURCES` 全仓无残留，`TIMELINE_TRACK_GAP` 仅保留在 `geometry.ts` 供行盒常量派生），页面交互与实测几何均为新实现，判定为旧模块实例而非当前代码缺陷。未验证：真实 OS 级指针拖动经过原 6px 行间隙/行底与音频底部新建轨插入线的真实拖动（当前由 jsdom 用例覆盖）；浅色主题；用户验收与 commit/push 未进行。

> 2026-12-02 新增并实现 10.29「可视轨左裁剪端点语义」（用户反馈图片片段左拖从尾部增长、要求参考 OpenCut 讨论并写 Spec，随后回复“按此确认”并指示“开始实现”）：状态保持「已确认」，四项决策见 10.29.8，本节取代 4.3、10.11.2.3、10.11.2.6 与 10.11.3.7 中可视轨左把手及左切的相关表述，音频轨维持现状。实现改 `operations.ts`（`trimClip` 左分支、覆盖轨右裁剪 tick 单位修复、可视写回 helper）、`operations.test.ts`、`TimelineEditor.tsx`（提交后恢复播放头帧）并新增 `TimelineEditorTrimPreview.test.tsx`；自动化（串行）：`operations.test.ts` 81/81、timeline 定向 33 文件 / 655 用例、`tsc --noEmit` 与变更文件 ESLint 均通过（10.29 主体实现时 web 全量 Vitest 单 worker 为 280 文件 / 2723 用例）。真实浏览器（preview 合成 pointer 事件，均取消或撤销未保留）验证覆盖轨视频左右拖动右边缘固定、主轨视频左拖无操作且取消后几何恢复，以及可视裁剪提交后恢复播放头帧、Ctrl+Z 撤销后文档恢复；覆盖轨/主轨图片与覆盖轨右裁剪的浏览器走查未做。代码与 Spec 均未提交，用户验收待进行。

> 2026-12-02 10.27/10.28 走查补齐与状态回写（用户指示“补齐走查”）：10.27 在画布 `mtxij9lscl5m0a` 现有 2 视频轨时间线完成隐藏/恢复、隐藏态播放与方向键定位、全隐藏导出、明暗主题与 1024px 走查；10.28 通过剪贴板载荷创建 51 素材 / 60 视频轨、33,451 bytes（> 32 KB）的一次性时间线节点，完成素材箱滚动、可见性撤销/重做、常规保存后重开与整页刷新、`pagehide` 触发的卸载 keepalive 保存与刷新后回读，并清理节点。两节证据分别回写至 10.27 第 13 条与 10.28.8，状态均由「已确认」改为「已实现」；10.27 代码已随 1cdcaf12 提交、10.28 代码已随 cb0ffcac 提交，Spec 状态修改尚未提交。未覆盖：10.28 真实文件上传 51 素材；10.27/10.28 的 OS 级物理鼠标与真实浏览器关闭确认弹窗路径。

> 2026-12-01 最终走查与状态回写（用户选择「先补齐走查」）：预览标签页（localhost:3000，画布 `mtxij9lscl5m0a`，未保存草稿）复核 10.24 跨轨视觉、快捷键帮助、主题与视口：1557×745 与 1024×768 下编辑器无横向溢出，明暗主题切换后 6 个片段与预览画布保持可用；合成 PointerEvent 验证单片段跨同类轨浮层贴合目标行、6px 行间隙保持、回源清除、Escape 零提交；视频顶部热区 12/20px 与音频底部热区 28/36px 由既有自动化用例覆盖，本轮未构造轨道溢出/滚动场景。标尺拖动期间 canvas 指纹变化，未见整幅黑屏；`console.error` 与未捕获错误为 0。此前记录中「工作区未提交」「状态保持已确认」「commit/push 待进行」均为当时事实；代码现已在 b8baf050/e361f0f2 提交，用户确认按现有证据验收后本文状态改为「已实现」。仍未验证：OS 级物理鼠标、明暗主题与轨道溢出下新建轨热区全场景、真实跨轨松手提交、超大导出与长时间线；这些项保留为已知缺口，push 未进行。

> 2026-11-30 跨轨目标行间隙滞回与视频热区收窄（工作区未提交，10.24 状态保持「已确认」，用户验收与 commit/push 待进行）。用户走查反馈跨轨接近目标轨道时出现粗竖线、素材贴上轨道又弹回拖动位置的抖动；诊断（已验证事实）：6px 行间隙为无目标死区、视频顶部新建轨热区 28/36px 覆盖第一条轨道行主体、目标轨与落点未变的去重分支把浮层引用退回源轨，三者共同造成浮层在源行与目标行之间来回切换。按用户「按推荐实现」确认的方案实现：①`DragSession` 新增 `heldCrossTrackId`，单片段命中同类目标行后进入该行相邻 6px 间隙仍保持目标行，回到源轨/进入其他轨道/离开轨道视口/命中热区/目标失效/非单片段时清除，间隙内松手按保持的目标行提交（尚未解析目标行时从源轨直接进入间隙仍无目标）；②视频顶部新建轨热区收窄为 12px（退出 20px），第一条轨道行主体稳定命中行目标，音频底部维持 28/36px；③根因修复去重分支：浮层同步引用由源轨 `anchorRef` 改为解析出的目标轨，纵向移动未改变落点时浮层不再被打回源轨；④车道命中与间隙保持共用 `resolveCrossTarget`。红证：修复前新增「目标行命中后进入行间隙保持目标」用例以「expected '70px' to be '0px'」失败。自动化（串行）：`TimelineTracks.test.tsx` 148/148；timeline 目录 32 文件 / 622 用例；web 全量 Vitest 单 worker 280 文件 / 2688 用例；web `tsc --noEmit` 通过；变更文件 ESLint 0 error。真实浏览器（preview 合成 pointer 事件，未保存草稿）已验证：目标行与相邻 6px 间隙浮层均停在目标行且标线保留、回到源行清除、Escape 零提交；视频热区 +6/+16px 显示新建轨插入线、+24px 命中首行行目标；过程 `console.error` 0 条。未验证：OS 级物理鼠标、明暗主题与视口走查；行切换过渡、吸附锁存与自动滚动滞留未纳入本次实现（作为后续手感项）；用户验收与 commit/push 未进行。

> 2026-11-30 跨轨让位与目标轨浮层口径修订（工作区未提交，10.24 状态保持「已确认」，用户验收与 commit/push 待进行）。用户需求：涉及主轨时主轨其余片段补位/让位（主轨→别的轨道、别的轨道→主轨）；不涉及主轨的跨轨两端都不补位，目标轨放不下则不允许放置；跨轨拖动过程中素材显示在目标轨道。实现：①`crossTrackRipple.targetIndex` 改为只有主轨目标非 null，覆盖轨目标让位预览移除；目标为覆盖轨时不再进入 `displaced` 过渡集合，目标主轨的过渡集合改按插入下标计算；②`moveClipsToTrack` 对覆盖轨/音频落点型目标统一做精确重叠校验，任一成员与既有片段或其他成员重叠即 `overlap` 整组零提交，覆盖轨插入改为按绝对起点直接排序写入，不再顺延既有片段；主轨目标仍按插入下标 reflow；③同类目标轨放不下时浮层仍定位到目标行落点并显示不可放置态（不画标线、零提交）；`followFloating` 的纵向跟手改由浮层所在行判定（跨轨与放不下为 0，源轨/异类轨/无目标/热区/回源轨继续跟手），会话结束重置。范围：单片段跨轨；多选整组按 `specs/canvas/timeline/canvas-timeline-multi-selection.md` G1–G9 不变（整组覆盖轨目标本就重叠拒绝，主轨目标按序列 reflow）。回归：新增「覆盖轨目标放不下即不可放置，浮层显示在目标行；放得下时既有片段不让位」「覆盖轨↔覆盖轨跨轨：源轨与目标轨都不补位，放不下不可放置」「图片片段跨轨到覆盖轨：放不下不可放置，源码轨按图片时长补位且目标不让位」「moveClipsToTrack 覆盖轨目标放不下即整组拒绝，不顺延既有片段」；更新缩放/滚动/落点边界/音频无效态用例。红证：恢复旧目标让位（覆盖轨目标右移 60px）、旧无效浮层（源行 70px）、旧重叠放行，分别以 192≠132、70px≠0px、ok≠overlap 失败。自动化（串行）：`TimelineTracks.test.tsx` 147/147；`operations.test.ts` 70/70；timeline 目录 32 文件 / 621 用例；web 全量 Vitest 单 worker 280 文件 / 2687 用例；web `tsc --noEmit` 通过；变更文件 ESLint 通过。未验证：真实浏览器拖动复验（含明暗主题与视口走查）；用户验收与 commit/push 未进行。

> 2026-11-30 单片段跨轨浮层纵向偏移缺陷修复（工作区未提交，10.24 状态保持「已确认」，用户验收与 commit/push 待进行）。用户走查发现从上覆盖轨拖到中覆盖轨时，浮层显示在主轨行。根因：单片段跨轨命中合法目标后，浮层容器 `top` 已按目标行定位，但共享的 `dragTranslate` 又叠加了纵向指针总位移（`lastY − startY`），两者相加使浮层落在目标行下一行（指针下移一行即下一行行顶）；该纵向跟手只属于以来源行为基准的多选组常驻节点（G5）。插入标线与提交目标轨一直按指针所在行解析，并未随机落到主轨；浮层错位会诱导用户在主轨行松手，从而真的提交到主轨。修复：单片段跨轨（`session.crossTrack` 已解析）时纵向位移置 0，多选组常驻节点与非法/异类/新建轨热区的既有纵向跟手不变；`followFloating` 注释同步，10.24.4.2 已回写单片段浮层纵向口径。回归：新增「单片段跨轨浮层贴合目标行，不叠加纵向指针位移」（三视频轨布局，断言容器 top = 目标行行顶、纵向位移 0、标线在目标行、松手提交目标行）；音频跨轨用例补 `translateY = 0` 断言；旧逻辑下两例均以「expected 70 to be +0」失败。自动化（串行）：`TimelineTracks.test.tsx` 146/146；timeline 目录 32 文件 / 619 用例；web 全量 Vitest 单 worker 280 文件 / 2685 用例；web `tsc --noEmit` 通过；变更文件 ESLint 通过。未验证：真实浏览器拖动复验、明暗主题与视口走查；用户验收与 commit/push 未进行。

> 2026-11-30 单片段跨轨拖动源轨补位缺陷修复（工作区未提交，10.24 状态保持「已确认」，用户验收与 commit/push 待进行）。用户走查截图发现拖动最上层覆盖轨的片段时源轨全部片段左移约一个片段宽度（7.33s × 24 px/s ≈ 176px），与松手提交后的布局不一致。根因：`TimelineTracks` 的跨轨补位预览用 `sourceIndex: -1` 表示「源轨不补位」，而渲染条件 `clipIndex > sourceIndex` 对任何真实下标都成立，导致覆盖轨源轨整条左移 `shiftPx`；主轨源轨因下标语义恰好正确。修复：`sourceIndex` 改用 `null` 显式表示不补位并在渲染处守卫，覆盖轨源轨不位移、主轨源轨照常补位；覆盖轨源轨的其余片段不进入 `displaced` 过渡集合，避免残留与渲染位置不一致的动画状态。10.24.6.4.1 与 10.24.6.6.4 已回写主轨/覆盖轨源轨口径。回归：新增「覆盖轨作为源轨跨轨：源轨片段保留绝对起点，不做补位」（含目标轨让位、Escape 取消恢复与松手前零提交断言），修复前以「expected 12 to be 72」失败，修复后通过。自动化（串行）：`TimelineTracks.test.tsx` 145/145；web `tsc --noEmit` 通过；变更文件 ESLint 通过。未验证：真实浏览器拖动复验、明暗主题与视口走查；用户验收与 commit/push 未进行。

> 2026-11-29 第五次修订「拖动期间有效跨度与吸附可见性」（已确认，实现中）：诊断确认吸附开关只覆盖覆盖轨/音频/新建轨落点、同轨覆盖轨/音频移动与音频右裁剪，主轨序列重排/可视裁剪/素材箱拖入不吸附，且只有起点吸附、无参考线。回弹根因为移动落点被已提交跨度上界钳制；浏览器实测（当时跨度 23.8s）指针 x=1400 对应约 55.17s、锚定起点约 52.85s，浮层停在 23.8s（`translateX(571.2px)`），关闭吸附仍被钳制；同轨覆盖轨在目标前 7px 处可见浮层 577px、隐藏占位/提交值 584px。拟按 `specs/canvas/timeline/canvas-timeline-model-revision.md` 1.9–1.11 与 10.11.3.10 修复有效跨度、双边吸附、参考线与同轨浮层同源。用户已指示“确认并实现”，开始实现；详情见 10.24.5。

> 2026-11-29 第四次修订「移动落点锚定片段原始起点」（已确认，已实现，待完整走查与验收）：新增 10.11.3.10，并修订 10.11.3.1/10.11.3.2/10.11.3.10、10.24.2.2/3、10.24.3.1/2、10.24.4.3/4。跨轨/新建轨落点改为 `placedSeconds = startSeconds + deltaPixels / pxPerSecond`，保留抓取偏移，统一钳制、帧量化与吸附；插入下标、标线、新建轨起点、覆盖轨/音频/新轨浮层与提交值同源。根因为旧实现取 `secondsFromClientX(lastClientX)` 作为片段起点。自动化（串行）：`TimelineTracks.test.tsx` 128 用例、timeline 32 文件 / 569 用例、web `tsc --noEmit`、变更文件 ESLint 全部通过。真实浏览器：主轨首片段中点向左上拖入顶部热区，水平位移 −31.6px 时浮层仍停在 0s（未跟指针），插入线正常，Escape 零提交；跨轨/新建轨真实松手提交未在浏览器执行。实现详情与证据见 10.24.5 第四次修订记录。

> 2026-11-29 新增 10.25「导出能力探测失败与不可判定状态」，用户已明确确认三态、独立文案与不自动重试，状态为「已确认」（见「已确认决策」和文件末尾 2026-11-29 记录）。工作区既有三态逻辑与 `timeline.export.probeFailed` 文案已获规则批准；组件级状态渲染与 i18n 键一致性自动化用例已通过，真实浏览器探测异常仍未构造，代码状态不标「已实现」。

> 2026-11-28 时间线图标替换为胶片（工作区未提交；状态保持「已确认」，未标「已实现」，待用户验收）：用户先要求评估把时间线时钟图标改为胶片并只输出建议，随后明确「按自绘胶片图标改吧」；看到自绘 16×16 版本后提供 Lucide `film` 的 24×24 SVG 并要求「时间线的图标换成这个试试」，最终图标采用该几何（`viewBox="0 0 24 24"`、2px 描边、`currentColor`、1em 尺寸、`data-icon="timeline-film"`）。新增 `web/src/components/ui/icons/canvas/TimelineFilmIcon.tsx` 并由 `components/ui/AppIcon` 导出；替换 `TimelineNode` 标题图标与非法/空状态/封面缺失三处大图标（`text-4xl`，空状态实测 36px、muted 60%）、`NodeToolbar` 打开时间线按钮（实测 14px）、`CanvasContextMenu` 创建菜单「时间线」项（实测 14px，浅色主题门户菜单前景为深色）与 `NodeTypeDisplayMeta` 的 `NODE_TYPE.TIMELINE` 类型图标（18px 语义色映射）；`CanvasExplorer` 节点时间元数据与项目列表的通用时钟图标保持不变。回归：`NodeToolbar.test.tsx`、`CanvasContextMenu.test.tsx` 各新增 1 例，断言时间线入口渲染 `svg[data-icon="timeline-film"]`。检查（串行）：web `tsc --noEmit`、变更文件 ESLint 通过；定向 2 文件 18 用例、web 全量 Vitest `--maxWorkers=1` 273 文件 / 2550 用例全部通过。真实浏览器（localhost:3000，画布 `mtxij9lscl5m0a`）：卡片标题 13px、工具条按钮 14px、空时间线大图标 36px 与创建菜单均正常渲染，图标颜色经 `currentColor` 跟随所在主题；画布容器固定 `.react-flow.dark` 属既有设计，浅色主题以门户菜单图标颜色（`lab(2.75 0 0)`）验证。走查中临时新建的空时间线节点已用撤销移除，画布恢复 145 节点。未验证：18px 类型图标未在 Explorer 行单独走查（空时间线节点创建期间未展开到对应行），其尺寸由 `fontSize: 18` + 1em 映射推导。2026-11-28 用户回复「通过」，图标视觉验收完成；实现代码尚未提交，状态保持「已确认」，按第十二章须在提交后才可更新为「已实现」；commit/push 未进行。
>
> 2026-11-28 用户先确认实时涟漪方案 B（当前窗口胶片，区别于 10.15.12 的 `repeat-x` 背景方案 B），后又要求「不要改代码，只输出报告和方案」，并在 REA 探测即梦后明确「确认方案，更新 Spec 后修复」。本轮已回写 4.3、10.11.2.3、10.11.3.7、10.11.9、10.15.3.2.3–4、10.15.3.4.3、10.15.9、10.15.12、10.24.3.2 与 10.24.4.2，统一为：同一 `trimClip` 预览文档实时涟漪；胶片按当前预览 `in/out/width` 只读缓存排块并逐块回退；松手提交不得出现旧草稿中间帧。消除灰显/闪动的约束为「稳定海报 URL + 当前宽度槽位」，不是冻结整条胶片几何。修复进行中；自动化与浏览器验收结果以本段后续记录为准，未验证前不标「已实现」。
>
> 2026-11-28 实时涟漪与胶片当前窗口修复实现与验证（工作区未提交；状态保持「已确认」，未标「已实现」，待用户验收）：实现①裁剪预览只保存 `trackId/clipId/edge/posterWidthPx`，胶片几何按当前预览文档的片段与宽度逐帧重算，只读缓存排块、缺失槽位逐块回退，只读预览内层 key 保持稳定；②可视裁剪松手先以 `commitWithResult(..., true)` 发布最终预览文档再结束预览，内容相等的发布不新增撤销步骤；③可见的正式胶片挂载允许从运行时缓存播种，消除预览代次→正式代次重挂时首帧退回逐块海报。自动化（串行）：`draft.test.ts` 新增等值发布不增历史用例；`TimelineTracks.test.tsx` 的阈值/右把手/左把手/图片裁剪用例改为断言 `onTrimPreview(data, null, true)`、当前预览几何与稳定海报 `?w=` 档位；`TimelineClipFilmstrip.test.tsx` 新增延长计划尺寸与松手首帧沿用缓存块回归；定向 2 文件 109 用例、`tsc --noEmit`、变更文件 ESLint 均通过；web 全量 Vitest 单 worker 273 文件 2540 用例全部通过（310.19s）。真实浏览器（Chrome CDP + localhost:3000，画布 `mtxij9lscl5m0a`，片段 `4356766e-1634-45c7-ba7f-c06ceef39569` 原 5s/132.797px，后随 `d051fb60-a28c-4add-844b-a02c90525693`，图片节点 `0c090e71-09b9-435d-96e4-e544917d35ec`）：①缩短 5s→3s，拖动中宽度 132.797→84.797px、胶片 5→3 块均为 blob 且覆盖完整，下游 left 196.797→148.797（48px 实时涟漪）；松手后连续 24 个 rAF 采样均为 3 块 blob、`covered=true`、`previewing=false`，无海报帧；②拉长 3s→5s，拖动中宽度 84.797→108.797→132.797px、块 3→5 均为 blob，下游 left 148.797→196.797、图片节点 left 425.594→473.594；松手后连续 23 个 rAF 采样均为 5 块 blob、覆盖完整、无海报帧；③左把手 5s→4s，宽度 132.797→120.797→108.797px，下游 left 196.797→184.797→172.797，松手后 20 个 rAF 采样均为 blob/覆盖完整；④撤销恢复原文档 132.797px/下游 196.797px，编辑器保持打开。环境备注：修改中间态的 HMR chunk 曾报 `publish is not a function`、`publishState is not defined`、`trimLayout is not defined` 并触发整页重载；重载后上述报错未再出现，交互与采样均正常，开发服务器无错误。未验证：真实鼠标/触摸手势（本次为合成 PointerEvent）、63 块密度下限的长片段、拖动中快速来回、移动端；用户验收与 commit/push 未进行。
>
> 2026-11-28 用户选择「先修 DPR」（测量发现 DPR>2 键抖动）。根因：`planFilmstrip` 将 DPR 钳制到 `[1,2]`，组件状态、订阅代次键与预览键却使用原始 `window.devicePixelRatio`，原始 2.625→3 时计划与缓存键不变但整层 `<img>` 重建。实现：`filmstrip.ts` 新增 `normalizeFilmstripDpr`（非有限值按 1，钳制到 `[1, FILMSTRIP_MAX_DPR]`），`planFilmstrip` 与 `TimelineClipFilmstrip` 的状态初始化、matchMedia 更新统一使用有效 DPR；`trimDprKey`、`outerGenerationKey`、预览键与订阅 spec 均派生自该状态，matchMedia 仍按原始 DPR 监听并在 change 后重新归一化。Spec 同步 10.15.3.2.3、10.15.3.3.2、10.15.7。测试：`filmstrip.test.ts` 新增归一化用例，`TimelineClipFilmstrip.test.tsx` 新增「原始 2.5→3 不重挂载/不重新订阅、3→1.5 换代并重新订阅」回归；定向 2 文件 35 例、timeline 30 文件 517 例、web 全量 273 文件 2544 例（单 worker）通过；web `tsc --noEmit` 与变更文件 ESLint 通过。独立对抗审查（3 维审查 + 逐条证伪，8 个 agent）：确认 1 条 10.15.7 未加限定的 DPR 触发句并已修正，其余 4 条经代码追踪判定为非当前缺陷。真实浏览器仅确认时间线仍正常渲染（20 个胶片 `<img>`、播放头 00:14:28、24 px/s），未做真实 OS/浏览器缩放的 DPR 变化复验。状态保持「已确认」，未标「已实现」；commit/push 未进行。
>
> 2026-11-28 用户要求「鼠标 hover 不显示把手，把手只在选中时呈现」，并询问是否把把手移到素材外侧。已实现前半句并回写 10.24.6.2 第 5 条、10.24.6.3.1 与 10.24.6.6.5：未选中片段的两个把手改为 `visibility: hidden`（不可见且不参与命中，移除 `group-hover`/`group-focus-visible`），选中后才显示；未选中片段边缘的按下先选中片段并进入移动会话，裁剪须先选中；把手挂载结构、6px 宽度、z-10 与左右内侧位置不变，选中切换不重挂胶片。定向验证：`TimelineTracks.test.tsx` 96/96、timeline 目录 30 文件 517 用例、web `tsc --noEmit`、变更文件 ESLint 通过；真实浏览器（localhost:3000）确认未选中把手计算样式 `visibility: hidden`、边缘 `elementFromPoint` 命中片段根节点、选中后两个把手 `visibility: visible` 且边缘命中 `[data-trim]`、胶片 `<img>` 节点与数量未变。外侧评估（未实施）：即梦选中片段的白色把手确在片段外侧并有间隙（2026-11-13 截图）；但当前可视轨为连续片段布局，本地临时样式把把手外移后，前一片段右手柄被后一片段根节点遮盖而不可点击，后一片段左手柄覆盖前一片段边缘并抢占命中，时间 0 的左手柄被横向滚动容器裁切。因此不建议直接 CSS 外移；若要对齐即梦，需另设选中片段把手覆盖层（方案 B）并定义相邻片段 6px 命中归属与时间 0 边界，属结构变更，待用户确认。web 全量 Vitest 单 worker 273 文件 / 2544 用例全部通过（325.77s，exit 0）。状态保持「已确认」，未标「已实现」；commit/push 未进行。

2026-11-27 追加已确认修复：用户明确「确认方案，更新 Spec 后修复」，针对右把手把 3s 片段延长到 10s 时新增 3s–10s 区域灰显，回写 10.15.3.2.4、10.15.3.2 第 4 条、10.15.9 第 52 条、10.15.12 第 3 条与 10.24.3.2，方案为裁剪预览胶片覆盖当前 `in/out` 窗口、只读缓存、缺失槽位逐块回退、拖动中不新起解码。

2026-11-27 10.15.12 实现完成与拖动灰色胶片根因修复（工作区未提交，10.15.12 状态保持「已确认」，用户验收与 commit/push 待进行）。实现：`TimelineClipFilmstrip` 对每个无解码 URL 的 `plan.tiles` 槽位渲染同几何 `<img>` 封面回退块，真实 tile 就绪后同槽位原位替换；片段块只保留一个不可见探针 `<img>` 负责海报加载、失败与签名重试，回退块不挂 `onError`；删除整片 `ResolvedImage` 海报底图；图片片段仍走 `TimelineClipImagePoster`。用户反馈拖动中（未松手）素材胶片呈灰色：根因是换位浮层为新挂载实例，胶片计划依赖运行时源会话元数据，冷缓存下计划为空，而临时逐块计划原先只认探针 `onLoad` 提供的海报固有宽高——探针在浮层首帧尚未加载完成，期间胶片层不渲染任何块，露出片段 `bg-primary/10` 底色；旧实现的整片海报底图恰好掩盖了该窗口。根因修复：`ClipBlock` 同步读取会话显示尺寸缓存 `timelineVideoDisplaySize(source.src)`（添加素材探测或胶片运行时打开源时写入，任何正常添加的片段在拖动时均已就绪）作为临时计划宽高比的主来源，探针海报固有宽高作兜底（与 10.15.12.3「以视频显示尺寸，缺失时以海报固有宽高作为源尺寸」一致），浮层首帧即可按临时逐块计划渲染回退块，不再等待探针 `onLoad`；不新增任何请求。自动化（串行）：web `tsc --noEmit` 通过（顺带修复 `TimelineTracks.test.tsx` 中 `useResolvedMedia` mock 未声明参数导致 `mock.calls` 空元组的既有类型错误，改用仓库通用 `vi.fn<T>(impl)` 写法）；变更文件 ESLint 0 error；`TimelineClipFilmstrip.test.tsx` 13/13、`TimelineTracks.test.tsx` 92/92（新增「视频片段浮层按会话显示尺寸立即排临时逐块计划、不等探针 onLoad」回归）；web 全量 Vitest 默认池 273 文件 / 2535 用例全部通过。未验证：真实浏览器中拖动浮层的逐帧呈现（本轮分类器不可用，浏览器复验未完成）、左裁剪对齐、长片段 63 块密度下限、DPR/缩放换代、离屏与单块失败、导出挂起、元数据未知与 Image/Video 片段共存的真实走查；闭环前不标「已实现」。

2026-11-27 用户反馈视频片段由 10s 裁到 5s 再延长回 10s 时，超出基线订阅范围的区域显示一张连续大图，要求每个缺块都显示同一张封面；先讨论 B 方案（单层 `repeat-x` 背景），随后用户选择 NLE 逐块。已新增 10.15.12（状态「待确认」），并同步修订 10.15.1、10.15.2.7、10.15.3.2.3–4、10.15.3.3.3、10.15.3.3.5–6、10.15.3.4.3、10.15.5.4、10.15.6.1、10.15.6.4、10.15.7、10.15.8.1、10.15.8.3、10.15.9 第 51/52/57/59 条与 10.15.11 的相关表述，不采用单层背景。同日对 10.15.11 做证据分级：图片片段逐块铺同一张 poster 标注为已直接验证（2026-11-17 DOM 实测），视频片段「最多 8 块铺同一张 poster」明确标注为推断（缓存包代码静态分析，未在即梦直接走查），「与即梦 fallback 对齐」限于呈现形态、不等于行为全等。仅修改 Spec，未改业务代码、未运行测试。2026-11-27 用户明确「确认后实现」，10.15.12 状态由「待确认」转为「已确认」（用户设置），开始按本节实现；真实浏览器走查与 commit/push 仍待进行。

2026-11-26 用户明确要求“跨轨拖动”并回复“全部按推荐确认”，新增 10.24（状态「已确认」）：仅限已有片段同类跨轨（视频/图片在视频轨之间、音频在音频轨之间），视频按目标轨插入下标且源轨补齐/目标轨后移，音频按目标起点且重叠拒绝、源轨留空隙，异类轨不可放置，片段音量/静音随片段而轨道设置不随，一次拖动一步历史、播放头不变、选区切到目标片段；画布资产直拖、视频↔音频转换、跨编辑器拖放与自动建轨不在范围。Spec 已回写，实现已由用户另行放行。

2026-11-24 用户确认并放行 10.23 时间线素材箱到轨道拖放实现：异类轨改为不可放置，浏览器显示禁止放置光标；其余规则按推荐默认值确认（仅素材箱有效源起拖、HTML5 DnD + `application/x-leosa-timeline-source` + `source.id`、片段上 drop 按落点插入下标不拆分、drop 不移动播放头/不暂停、只接受轨道泳道与片段表面、标线只显示请求落点）。10.23 状态「已确认」，业务代码与定向测试已完成；根/web TypeScript、根/server lint、web lint（0 error / 6 条既有 `<img>` warning）、web 全量 Vitest（267 文件 / 2421 用例）与 server 全量 Vitest（117 文件 / 1322 用例通过，3 文件 / 14 用例跳过）均通过；最后一次全局拖放清理修改后再次通过定向 lint、web TypeScript 与定向测试（2 文件 / 69 用例）。基础真实浏览器走查通过：素材箱 4 个有效卡片可起拖、写入 `application/x-leosa-timeline-source` 载荷，同类视频轨 drop 后片段数 3/1→4/1，撤销后恢复 3/1，`dragover` 标线出现且 `dragend` 后清理，未保存。未覆盖：异类轨禁止光标的真实视觉确认、滚动/缩放后落点、24 px/s 与 200 px/s、180 秒与 50 片段上限提示、明暗主题及 240/280/360px 面板宽度；这些项仍待补充走查。用户验收与 commit/push 待进行。

2026-11-24 追加补齐剩余真实浏览器走查（独立 headful Chrome + CDP；走查后关闭 Chrome、删除临时 profile 与一次性脚本，未保存画布）。结果：① 异类轨（视频源→音频轨、音频源→视频轨）`dragover` 不显示标线、无提交、无错误通知，专用载荷下 `dropEffect=none`；但原生光标形状未能通过 CDP/桌面截图可靠取证，且目标点计算样式为 `cursor: grab`（片段现有指针样式），因此「浏览器显示禁止放置光标」这一视觉断言仍未证实，按未通过记录。② 200 px/s 下同类视频轨 drop 按落点插入：落线 `left=420px`，落点 2.1 秒；drop 后相邻片段从 `0/1106.67`、`1106.67/1413.33`、`2520/1813.33` 变为 `0/1106.67`、`1106.67/1000`、`2106.67/1413.33`、`3520/1813.33`，插入下标与落点一致、无空隙、不拆分片段；200 px/s 为放大上限。③ 横向滚动 1200px 后在音频轨 drop，音频片段追加在 `left=3080px`（15.4 秒），与滚动后内容坐标同口径；音频重叠仍按现有规则追加，标线保持请求落点不跳末尾。④ 24 px/s 为打开默认值（既有基础走查已确认），本轮从 24 逐级放大到 200 后复核落点；系统原生指针拖拽在当前 headful/CDP 环境未触发 `dragstart`，因此使用页面内真实 `DragEvent` + `DataTransfer` 交给 React 处理器完成 drop 与标线走查，事件契约与实现同源码，但未等同于 OS 级鼠标视觉。⑤ 180 秒总时长预算耗尽后继续 drop 返回「片段至少需要一帧长度。」，片段数保持在可视轨 35 / 音频轨 1，失败零提交；50 片段上限因可视轨先达到 180 秒预算，未能在当前素材组合下独立触发，仍为未覆盖。⑥ 明暗主题下标线颜色随主题切换：深色 `lab(98.26 0 0)`、浅色 `lab(2.75381 0 0)`，轨道底色与边框同步变化，无横向溢出。⑦ 素材栏宽度 240、256、272、360px 下均完成同类轨 drop，片段数 4→5、落点/标尺一致，文档与对话框 `scrollWidth == clientWidth`；调宽不产生草稿历史（撤销栈状态不因调宽变化）。所有走查 drop 均已逐步撤销，最终恢复 3 视频片段 / 1 音频片段且撤销栈为空，未点击保存。剩余待确认：异类轨原生禁止光标视觉、50 片段上限独立触发、OS 级真实鼠标 DnD、用户验收与 commit/push。

2026-11-24 用户反馈「现在拖动不到轨道上」，并指出此前预览/合成事件验证不能证明原生拖放；已确认此前「浏览器走查通过」的结论不成立，根因修复如下。根因（已验证事实）：HTML5 DnD 的 `dragover` 处于 DataTransfer 保护模式，专用 MIME 的 `getData` 返回空字符串；旧实现 `readTimelineSourceDrag` 在 `dragover` 读取 payload 得到空 sourceId，导致同类轨不 `preventDefault`、无 `copy` 光标/标线，真实浏览器不会触发有效 `drop`。修复：`source-drag.ts` 改为 token 会话，只保存 token 与 sourceId，不保存 DataTransfer；`dragstart` 建立会话并在 `dragend`/禁用起拖/卸载时按 token 清理；`dragover` 只检查 `types` 与会话，`drop` 才读取真实载荷并校验 sourceId 与会话一致；无本地会话的外部同名 MIME 拖拽忽略。`TimelineTracks.tsx` 对有效同类目标 `preventDefault` + `dropEffect=copy` + 单个标线，异类/不可交互目标显式 `dropEffect=none` 并清标线；轨道侧只清理标线，不清理会话。`use-file-drop.ts` 放行时间线专用 MIME，画布容器不抢 `dragstart`/`dragover`/`drop`。真实浏览器复验（headful Chrome 157，`localhost:3000`，CDP `Input.setInterceptDrags` + `Input.dispatchDragEvent`，一次性临时项目，验证后已删除）：原生 `dragstart→dragenter→dragover→drop→dragend` 链路触发；`dragover` 的 `getData` 返回 `""` 而 `types` 可见，`drop` 读到 sourceId；视频源落视频轨片段数 3→4、撤销 4→3、重做 3→4；音频源落音频轨 1→2，落点 `left=236px` 对应 x=300、24 px/s；视频源落音频轨 `preventDefault=false`、`dropEffect=none`、无标线、无提交；有效轨 `dropEffect=copy`、标线 `left=236px` 且真实 drop 成功触发（浏览器只在 dragover 被 `preventDefault` 后触发 drop；组件测试同时断言有效目标 `defaultPrevented=true`），drop 后标线清理；`dragCancel` 触发 `dragend` 并清理标线。自动化：web `tsc --noEmit`、变更文件 ESLint、定向 4 文件 83 用例通过；全量 web Vitest 单 worker 268 文件 / 2428 用例全部通过；最终把 `use-file-drop` 中重复的时间线 MIME 常量改为复用 `source-drag.ts` 导出后，再次全量通过；全量 web ESLint 0 error / 6 条既有 `<img>` warning。仍未覆盖：原生 200 px/s/滚动/主题/240–360px 面板等项仍来自上一轮合成事件走查，未全部改用原生 CDP；异类轨「禁止光标」的实际指针形状仍未截图取证（`dropEffect=none` 与未 `preventDefault` 已由真实拖放事件确认）；50 片段上限独立触发仍未覆盖。用户验收与 commit/push 待进行。

2026-11-24 对未提交代码执行审查（要求：Bug、死代码、不保留向后兼容），用户随后要求「根因修复所有问题」，已按根因完成以下修复并补齐回归。① 会话误清：`endTimelineSourceDrag` 原允许无 token 调用并无条件清空活动会话；拖拽卡片 A 期间，卡片 B 因失效/筛选/卸载执行清理会误清 A 的会话，随后标线冻结、drop 静默丢失。现 token 为必填且只有匹配当前会话才清理；起拖卡在 ref 中持有 token，`dragend`/禁用起拖/卸载只清自己的会话，轨道侧只清标线。② 浮层遮挡：`MediaHoverPreview` 新增 `dismissed`，只关闭浮层内容、保持触发元素挂载（避免打断原生拖拽）；素材卡拖拽期间传 `dismissed={dragging}`。③ 重复放置管线：新增 `editor/source-placement.ts`（`placeSourceAtDrop` 补齐目标轨，`finalizeSourcePlacement` 统一画幅匹配与选区），`TimelineEditor` 的 `+` 与 drop 合并为 `handlePlaceSource`，画布候选添加复用同一收口，只提交一次。④ 重复换算：新增 `geometry.secondsFromClientX`，轨道落点与播放头拖动共用同一钳制/量化口径。⑤ 标线范围：标线移入目标轨行内，仅在 `sourceDropTarget.trackId` 对应泳道渲染（`data-source-drop-marker`），不再贯穿所有轨道。⑥ 导出交互：`TimelineSourceBin` 新增必填 `interactionDisabled`，导出中禁用上传、`+`、移除、画布资产添加、文件输入与起拖，统一显示「导出中不可编辑」；编辑器侧上传与候选添加入口同步硬性拒绝。⑦ 删除 `drag.disabled` 与「按钮内起拖」的无效分支。回归：`source-drag` 过期 token 不清新会话；素材卡拖拽关闭预览且其它卡片失效/卸载不清活动会话；操作按钮不起拖；标线唯一、限定目标泳道并在 `dragleave`/drop 后清理；高缩放与滚动偏移换算、片段表面 drop、导出中真实会话仍拒绝；新增 `source-placement.test.ts` 断言放置、一次收口与画幅匹配边界。检查（串行）：web `tsc --noEmit` 通过；变更文件 ESLint 通过；timeline 定向 28 文件 / 424 用例通过；web 全量 Vitest 单 worker 269 文件 / 2440 用例全部通过；web 全量 ESLint 0 error / 6 条既有 `<img>` warning。真实浏览器：本轮应用预览未启用、无 CDP Chrome，上述三项 UI 行为（拖拽关闭预览、标线限定目标泳道、导出中禁用）仅由 jsdom 组件测试覆盖，未做真机视觉复验；上一轮已确认的原生 DnD 主链路与未覆盖项（异类轨禁止光标视觉、50 片段上限独立触发、OS 级鼠标 DnD）不变。10.23 状态保持「已确认」，工作区未提交，用户验收与 commit/push 待进行。

2026-11-25 对未提交代码执行审查后的根因修复（用户要求「根因修复所有问题」；10.23 状态保持「已确认」，待用户验收；工作区未提交）。① 播放头 seek 会话泄漏：`TimelineTracks` 的外部数据变化重置 effect 原先无条件拆除所有指针会话，seek 的 `endSeekSession` 不再执行，父级 `dragSessionActive` 永久停在 true；现仅在片段拖动持有 `dragRef` 时拆除，seek 由 pointerup/cancel 正常收口，新增「外部 data 变化不打断播放头 seek 会话」回归。② 轻预览未闭环：外部提交经 `engine.setData` 清空 scrub 代次，`previewFrame` 被静默丢弃、预览停在提交前；`TimelineEditor.previewSeek` 在父级会话仍有效且 `!engine.isScrubActive()` 时重新 `beginScrub`，`engine-preview` 新增「外部提交清空会话后重新 beginScrub 可继续轻预览」，`isScrubActive` 注释同步为生产用途。③ 标线残留：`dragover` 无活动会话时先清空标线，新增「会话结束后再次 dragover 清理残留标线」回归。④ 放置事务收口：新增 `sourcePlacementRequest` 统一入口归一（有落点走 drop，否则按播放头与首选轨），`source-placement.test.ts` 补齐视频拖放按落点决定插入下标、视频首视觉片段按会话显示尺寸匹配画幅、playhead 缺失源零提交、`+` 与同秒 drop 语义一致等用例；失败零提交与成功恰一次 `draft.commit` 由提交回调断言。⑤ 规范同步：`TimelineSourceBin` 时长角标恢复媒体叠层黑底白字并由测试锁定 class；Spec 10.23.3.3/10.23.5.2 的落点换算引用改为 `geometry.ts` 的 `secondsFromClientX`。自动化（串行）：web `tsc --noEmit` 通过；变更文件 ESLint 0 error（修复 `TimelineEditor` import 排序）；timeline 定向 4 文件 / 114 用例、timeline 目录 28 文件 / 435 用例、全量 web Vitest `--maxWorkers=1` 269 文件 / 2451 用例全部通过。未验证：真实浏览器中的「拖动播放头期间外部提交」场景、真实 DnD 会话结束后的标线清理与角标外观；既有未覆盖项（异类轨原生禁止光标视觉、50 片段上限独立触发、OS 级鼠标 DnD）不变。范围外既有问题（未修复，另行报告）：单一 `detachRef` 无会话所有权，触屏 seek 与鼠标片段操作并发时可能被误拆；并发异步放置均基于 `latestDraftRef` 同一快照，后提交可能覆盖先提交。用户验收与 commit/push 未进行。

2026-11-25 追加根因修复（接上段；用户要求「根因修复这两项并验证」；10.23 状态保持「已确认」，待用户验收；工作区未提交）。① 指针会话无所有权：`TimelineTracks` 的触屏 seek 与片段拖动共用一个 `detachRef`，新会话开始时只拆除旧监听而不经旧会话收口，旧 seek 的 `onSeekCancel` 丢失、父级 `dragSessionActive` 卡在 true，浮层/拖动预览状态滞留。根因修复为单一 `PointerSession { kind, end(cancelled) }` 所有权：`pointerSessionRef` 同一时刻至多一个会话，`beginSeek`/`beginClipDrag` 在接管前先调用旧会话 `end(true)` 完整收口（取消回调、detach、预览清理、父级通知），`end` 幂等且以会话身份守卫，旧指针后续 up/cancel 不再生效；父级状态改为 `sessionActive` 单一 state 经 effect 同步，删除命令式 `onDragActiveChange` 调用；片段 `finish` 无论是否提交都完成清理，外部文档变化只取消片段会话、不打断 seek。② 并发放置共享渲染前快照：素材箱「+」、轨道拖放、画布候选与批量上传原先在渲染前捕获 `latestDraftRef`/`draft.data` 后在异步完成时提交，两个在途上传/探测同 tick 完成时后提交会用旧快照覆盖先提交的片段。根因修复为 `useTimelineDraft` 新增同步读改写的 `commitWithResult`（ref 为权威，`commit`/`undo`/`redo`/`markSaved` 同源发布），`commitSourcePlacement`/`commitNewSourcePlacement` 在提交 updater 内以最新草稿完成放置、画幅匹配与选区计算，批量上传在同一提交内重放整批添加；数量上限由 `ensureTimelineSource`/`addClip` 在提交内强制，并发超限直接返回既有错误码且零提交；失败不写历史。测试新增 5 个：draft「同一 tick 内连续 `commitWithResult` 后一次读取前一次结果并各自进入历史」「无变化提交返回结果但不写历史」、source-placement「同一 tick 内的连续放置在前一次提交上重放，不覆盖已放置片段」、TimelineTracks「第二根指针开始片段拖动时，旧 seek 会话先完整取消」「片段拖动期间新的标尺指针先取消拖动并清理浮层，再开始 seek」。检查（串行）：web `tsc --noEmit` 通过、变更文件 ESLint 0 error、定向 3 文件 83 用例、timeline 目录 28 文件 / 440 用例、全量 web Vitest 单 worker 269 文件 / 2456 用例全部通过。未验证：多指针并发仅由 jsdom 合成 pointer 事件覆盖，未做真实触屏/多鼠标浏览器复验；commit/push 与用户验收未进行。

2026-11-25 第二轮对抗审查根因修复（接上段；只读对抗审查确认 4 项；10.23 状态保持「已确认」，待用户验收；工作区未提交）。① seek 的 `pointercancel` 未按 `pointerId` 过滤：无关指针被系统接管（掌压、副触点等）会结束 seek 会话，发起指针的后续 up 不再提交；现与 move/up 一致，只接受发起指针的取消。② 片段→片段接管使用上一会话拖动预览的渲染轨道建立 `baseLayouts`/`index`/`startTick`，而 `baseData` 取底稿，导致浮层按预览位置左移、向左拖动永远无法换位；现 `beginClipDrag` 只接收 trackId/clipId，一律从 `getData()` 的权威草稿解析轨道、片段与布局，再结束旧会话（同时删除未使用的 `source` 参数）。③ 离散编辑仍以渲染快照预计算 `result.data` 后提交：异步放置发布后、渲染前的点击/松手会用旧文档覆盖新片段；现新增 `applyEdit` 统一把操作函数交给 `commitWithResult` 执行，分割/左右切/删除/换位/轨道与检查器操作全部以最新草稿计算，片段拖动 pointerup 在提交前用 `getData()` 校验底稿未变。④ 保存/关闭/导出读取渲染 `draft.data`/`dirty`，而 `markSaved()` 以 stateRef 前移基线，会丢弃已发布未渲染的放置；现控制器新增 `getSnapshot()`（`{ data, canUndo, canRedo, dirty }`）与高频路径专用 `getData()`，保存写回、关闭确认、导出快照与 seek-end 时长统一读取同步状态。规则 7.10 与 10.11.3 第 9 条已同步上述契约。测试新增 4 个：draft「`getSnapshot` 同步反映已发布但尚未渲染的提交与脏状态」、TimelineTracks「片段→片段接管按底稿解析布局，浮层不偏移且换位可提交」「无关指针的 `pointercancel` 不终止 seek 会话」「外部提交已发布但尚未渲染时，pointerup 不提交旧预览」。检查（串行）：web `tsc --noEmit` 通过、变更文件 ESLint 0 error、定向 2 文件 77 用例、timeline 目录 28 文件 / 444 用例、全量 web Vitest 单 worker 269 文件 / 2460 用例全部通过。未验证：编辑器级时序竞态通过控制器契约与类型化调用点覆盖，未做整树集成测试或真实浏览器多指针并发复验；commit/push 与用户验收未进行。

2026-11-26 对 HEAD 039ea6aa 之后未提交代码的审查缺陷执行「根因修复全部」（工作区未提交，10.23/10.24 状态保持「已确认」，用户验收与 commit/push 待进行）。① 跨轨命中与预览：跨轨目标必须同时位于泳道横向可视区与轨道区纵向可视区，轨道头、标尺、工具栏与滚出视口的行不再是目标；同轨换位/移动仍只按行命中，横向可越出泳道（10.24.3.1）。跨轨预览后回到源轨且落点非法时先清预览文档与 `latest`，松手零提交；目标轨与槽位未变的重复 `pointermove` 不重建预览文档；缩放/适配改变比例时按新 `scrollLeft` 重锚会话，已越阈值保留已拖出的时间位移，未越阈值按缩放时刻指针重计，跨轨浮层按新比例重建（10.12.6 第 6 条）。② 预览引擎与图片缓存：429/503 自动重试耗尽后的冷却由缓存单次定时器到期唤醒引擎并自动开始下一取图周期，不依赖指针事件或 rAF 轮询，定时器在驱逐/prune/clear/dispose 时取消；精确提交在冷却期按可重试提示上报；`preciseCommitDispatchedAt` 改在 `evaluatePendingCommit()` 之前记录，同步就绪图片提交也满足「派发先于首帧上屏」（10.15.4.1.8；详见 `specs/archive/canvas-timeline-preview-scrubbing.md` 2026-11-26 段）。③ 编辑态与异步会话：真正切换项目时清空全部 `NODE_UI_STATE_KEYS` 宿主，同项目恢复保留加载在途态；删除节点仍保留时间线宿主以执行删除提示。上传/探测每个 await 后重查会话有效；探测取消只终止本次等待，不取消共享请求与结果缓存；`uploadOne` 不再接受 signal。④ Agent 与显示：`update_node` 对时间线标题走 `timelineLabelFrom`（80 字符/240 字节），避免超限导致整份时间线文档解析失败；`StaticAudioWaveform` 的 Canvas 以主题模式为重绘依赖，明暗切换后按新 `currentColor` 重画。⑤ 死代码：移除 `TimelineEditor` 具名导出（唯一调用方为默认导入）、`previewErrorSequence`/`nextPreviewErrorId` 与未使用 import。自动化（串行）：web `tsc --noEmit` 通过；变更文件 ESLint 0 error；定向 7 文件 241 用例通过；web 全量 Vitest 单 worker 272 文件 / 2504 用例全部通过。未验证：跨轨命中/缩放中拖动/冷却唤醒/主题重绘均在 jsdom 或 fake timers 下覆盖，未做真实浏览器复验；用户验收与 commit/push 待进行。

2026-11-26 第二轮复查修复（接上段；仍属「根因修复全部」，工作区未提交，状态与验收口径不变）。① 预览等待期提示：缓存进入 429/503 自动重试等待时新增 `onRetryWait` 通知，引擎 `evaluatePendingCommit()` 对 `busy` 层与 `busy-cooldown` 一样 `reportBusy`，提交在等待期不再静默 pending；等待结束仍由缓存事件唤醒，不引入轮询（10.15.4.1.8）。② 冷却定时器上限：单段延迟以 `busyUntil` 为准且不超过 `2^31 − 1` ms，更长 `Retry-After` 到期后按剩余时长重新武装，避免浏览器截断为 0 提前唤醒；冷却到期先 `syncSlots()` 再绘制，使当前与预取的图片都真正重新开始取图周期；自然结束后 `pruneUnpinned()` 立即释放图片位图。③ 上传取消分类：`classifyUploadError` 同时识别调用方 `AbortError` 与会话变更错误，取消归类为 `abort`（不重试、显示已中止），不再落入未知错误。④ 波形残留：`StaticAudioWaveform` 在峰值不可用时仍先清空画布再返回，不保留上一源的波形。⑤ 宿主校验回归：新增 `TimelineEditorHost.test.tsx` 3/3，覆盖节点存在且数据合法时挂载、节点已删除时 `timeline.editor.nodeDeleted` 提示并关闭、数据非法时 `timeline.error.invalidData` 提示并关闭（规则 7.7、2.8）。⑥ 规范修正：10.24.2 第 2 条改为「第一个布局起点 >= 落点（帧量化后）」，落点恰在片段起点时插到该片段之前，与 10.11.2.1 第 1 条一致，并补「落点恰在目标片段起点」与「跨轨预览中缩放重建浮层」组件回归。自动化（串行）：web `tsc --noEmit` 通过；变更文件 ESLint 0 error；定向 5 文件 175 用例 + 宿主 3 用例通过；web 全量 Vitest 单 worker 273 文件 / 2513 用例全部通过。未验证：等待期提示、分段冷却、自然结束释放与宿主提示只在 jsdom/fake timers 下覆盖，未做真实浏览器复验；提交结果路径的引擎代次传递未新增编辑器级集成用例（按代码审阅确认，单测仍覆盖 dispose 作废在途提交）。用户验收与 commit/push 待进行。

2026-11-26 跨轨拖动跟手修复（接上段；工作区未提交，10.24 状态保持「已确认」，用户验收与 commit/push 待进行）。用户反馈「从一个轨道拖到另外一个轨道时，直接就放置了，不能再拖了」：根因为跨轨分支把 `moveClipToTrack` 的结果文档 `applyPreview` 为预览，片段被搬进目标轨、源轨片段消失，浮层又被固定在插入点；目标视频轨为空时插入下标恒为 0，浮层横向不动，视觉上等同已放置。修复：跨轨不再应用结果预览文档，目标轨保持基线布局；源轨片段在拖动期间隐藏；浮层切到目标轨并继续按指针水平位移；目标轨只画插入标线；`moveClipToTrack` 只用于合法性与插入位置计算；`pointerup` 才经父级 `onCommitCrossTrackMove` 提交，取消、Esc 与外部草稿变化零提交；音频跨轨同样渲染跟手浮层。规则 10.24.3.2、10.24.4.2 与本节 10.24.5 第 3、6、7 条已回写。对抗复核后补充：非法/异类跨轨落点保留跟手浮层并留在源轨（音频同样），新增音频由合法目标转入重叠/异类轨的回归；10.24.2.6 与 10.24.3.2 的导出表述改为与 10.11.7.14 一致（导出拒绝拖动/裁剪/播放头定位，保留片段选择）。自动化（串行）：`TimelineTracks.test.tsx` 83/83，timeline 目录 30 文件 / 488 用例，web 全量 Vitest 单 worker 273 文件 / 2515 用例全部通过；web `tsc --noEmit` 与变更文件 ESLint 通过。浏览器走查与未覆盖项见 10.24.5 第 6 条。

2026-11-26 跨轨浮层胶片只读复用（接上段；工作区未提交，10.24 状态保持「已确认」，用户验收与 commit/push 待进行）。用户反馈拖动时素材浮层只剩一张封面：根因为 `ClipBlock` 对 `floating` 副本跳过 `TimelineClipFilmstrip`，浮层只显示拉伸海报，并非跟手修复的回退。按用户确认的「只读缓存复用」实现：`FilmstripSubscriberSpec.cacheOnly` 只绑定已缓存块（缺失键保留海报），不打开源、不进入待计划、不新建或并入在途请求、不延长会话或参与失败判定；`TimelineClipFilmstrip` 透传 `cacheOnly`，`TimelineTracks` 的浮层渲染胶片层并启用只读缓存。规则 10.15.3.2.4、10.15.3.3.5、10.15.9.52、10.24.3.2 已回写。自动化（串行）：`filmstrip-runtime.test.ts` 28/28、`TimelineClipFilmstrip.test.tsx` 8/8、`TimelineTracks.test.tsx` 83/83，定向 3 文件 / 119 用例；web 全量 Vitest 单 worker 273 文件 / 2519 用例全部通过；web `tsc --noEmit` 与变更文件 ESLint 通过。浏览器实测（dev 预览，页面内合成 pointer 事件）：拖动前源片段胶片为 4 个 blob URL；跨轨拖动中浮层位于目标轨且胶片层显示同一组 4 个 blob URL（无新增块/新 URL），插入标线存在，目标轨片段数不变；Esc 取消后浮层与标线清理，轨道片段数恢复 3/4/1，草稿未保存。缓存缺失回退海报未做真实浏览器构造，由 runtime 与组件用例覆盖。

2026-11-26 浮层首帧海报闪烁根因修复（接上段；工作区未提交，10.24 状态保持「已确认」，用户验收与 commit/push 待进行）。用户反馈按下鼠标后浮层先显示全图/海报、随后才出现缩略图。逐帧实测确认首帧浮层胶片容器存在但 `<img>` 数为 0，下一帧才出现缓存 blob。根因为拖动层挂在轨道行内且 key 随目标轨变化，跨阈值/跨轨重挂载；新建 `FilmstripTiles` 的 `plan=null`、`urls=[]`，相交观察器与 effect 又分多次 React 提交。修复：① 把浮层提升到 `[data-track-id]` 行外的单个 `[data-drag-floating-layer]`，key 仅含片段 id，跨轨只改容器 `top`、指针位移写 ClipBlock `transform`，避免重挂载；② `FilmstripRuntime.cachedPlan`/`cachedTiles` 同步读取当前几何下已有缓存条目，不开源、不建请求、不改引用；③ `TimelineClipFilmstrip.initialSnapshot` 在同一渲染提交绑定 `<img>`，并以初始 `visible=true` 跳过快照场景的观察器门控，避免后续回调把块卸载；④ `cacheOnly` 订阅继续只消费命中块，缺失仍回退海报。回归用例：runtime 快照只读/空元数据/缺块 2 例，组件首帧快照 1 例，`TimelineTracks` 浮层唯一性、跨轨 `top`、无效态位置等断言按稳定层调整；定向 3 文件 122/122 通过。规则 10.24.3.2 / 10.24.4.2 与 10.24.5 第 9 条已按最终实现回写。真实浏览器逐帧复验、类型检查/lint/全量测试待本轮收口执行。

> 本节按时间倒序记录（最新在前）。当前：2026-11-30 第三次修订（跨轨目标行间隙滞回与视频热区收窄）已确认、实现与自动化验证已完成（见本节开头）；10.24 已于 2026-11-26 由用户确认推荐口径并放行实现，状态「已确认」，实现已完成（工作区未提交，见本节 2026-11-26 段）；10.23 已于 2026-11-24 确认规则并放行实现，业务代码已完成；同日未提交代码审查发现的会话误清、浮层遮挡、放置管线重复、标线跨泳道与导出入口未禁用均已根因修复，定向测试/类型检查/lint 与全量测试（269 文件 / 2460 用例）通过（见上段）；同日追加的指针会话所有权与取消过滤、片段接管底稿解析、离散编辑原子提交、保存/导出同步快照均已根因修复（见上段），真实原生拖放复验已执行与剩余走查缺口见上段；v1 实现完成且工作区未提交，状态保持「已确认」；第 10 节布局修订为「已确认」，阶段 A、B 均已实现并通过浏览器走查（工作区未提交），10.8、10.9、10.10 均已确认并实现（工作区未提交，10.10 已通过本轮自动化检查与浏览器走查）；10.11 已确认并完成实现、自动化检查与真实浏览器走查（工作区未提交），2026-11-17 用户反馈的裁剪拖动预览与预览失败误报已按根因修复并通过真实浏览器复验（工作区未提交），用户验收待进行；10.12 已确认并完成实现、自动化检查与浏览器走查（工作区未提交），用户验收待进行；10.13 已确认并完成实现、自动化检查与真实浏览器播放态 seek 复验（工作区未提交；后台页 seek 恢复未验证），用户验收待进行；10.14 已确认并完成实现、自动化检查与真实浏览器复验（工作区未提交），用户验收待进行；10.14 对抗审查确认的时钟域缺陷已修复并通过自动化检查（工作区未提交），用户验收待进行；阶段 C 尚未开始；用户验收与 commit/push 尚未进行；2026-11-18 起草并确认 10.15，已实现并通过自动化检查与浏览器走查（工作区未提交；缺口见末段）；2026-11-18 用户反馈裁剪后缩略图重采样，已按源时间栅格修复并通过自动化检查（工作区未提交），用户验收与 commit/push 待进行；2026-11-18 对抗复核确认相交回调批次缺陷，已修复并补回归用例（工作区未提交），用户验收与 commit/push 待进行；2026-11-18 复核残留（单块预算合并、300 秒结算复核、多余导出）已修复（工作区未提交），用户验收与 commit/push 待进行；2026-11-19 用户反馈的裁剪拖动胶片退化与预览不跟随边缘帧已修复并通过自动化检查与真实浏览器复验（工作区未提交），用户验收与 commit/push 待进行；2026-11-19 用户确认图片片段缩略图条（同一海报按视频块几何重复平铺，即梦 `fallback` 同构），Spec 已回写（10.15.1/10.15.2.6/10.15.3.5/10.15.9 第 58 条/10.15.10.9/10.15.11）；同日按 10.15.3.5 实现（`TimelineClipImagePoster` 单实例持有海报解析地址并同时渲染海报与装饰条，块不挂 `onError`；`planPosterStrip` 纯函数；`TimelineTracks` 图片分支替换 `ResolvedImage`），自动化检查（web tsc、ESLint、全量 web 测试单 worker）与真实浏览器复验（平铺几何、缩放/两侧裁剪实时重排、块错误不触发重试、浮层同源同档位）通过（工作区未提交）；对抗审查确认初版「条独立持有第二个 `useResolvedMedia` 且每块挂 `onError`」会在同一签名窗口把成功重签误记为失败并清空条，已按单实例根因重构并通过复验，并补齐缩放重排回归用例（10.15.8.3）；用户验收与 commit/push 待进行；2026-11-19 用户对照即梦截图确认三项界面调整并起草 10.16（顶栏移除画幅预设、预设控件移至预览右下角、画框边界可见、传输条居中），同日完成实现：删除 `TimelineHeader` 的预设选择与 `width`/`height`/`onPresetChange` props，新增 `TimelinePreviewPresetMenu`（舞台右下角内缩 12px、向上右对齐、9 项单选并勾选当前项、导出中禁用），预览舞台改 `bg-neutral-900`、画布加 `ring-1 ring-white/15`（contain 尺寸、backing 与导出不变），传输条改为 `[1fr auto 1fr]` 三段式网格（左格留空、中格播放/时间、右格警告与音量）；自动化检查（web tsc、ESLint、全量 web 测试单 worker：259 文件 / 2258 用例全部通过）与真实浏览器走查（新建一次性画布节点进入编辑器；1557×745、1024×768、640×768 下菜单 9 项且当前项勾选、切换 9:16 后画框 190×338 与 257×456 均为 0.5625、控件距舞台右/下各 12px、传输中格中心与网格中心逐像素一致、容器 306px 时隐藏音量滑杆、文档与对话框均无横向溢出；放大截图确认画布描边与舞台底色可区分）通过（工作区未提交）；用户验收与 commit/push 待进行。2026-11-19 用户对照即梦编辑器截图确认并起草 10.17（比例控件移入传输条音量左侧且只显示比例；删除 16:9 720p 预设；分辨率改为导出设置中的会话选项；控件改用 shadcn 控件），同日完成实现：`model.ts` 改为 8 个纯比例预设（1080 档）并拒绝 1280×720；`export/plan.ts` 新增 `TimelineExportResolution`、`timelineExportBitrate`、`timelineExportDimensions`（720p 等比 2/3、宽高取偶）与按档位体积预估，导出计划带 `resolution` 与缩放后宽高；`export/render.ts` 的 `prepareTimelineExport(data, resolution)` 按档位建计划、上传后二次校验；新增 `TimelineRatioMenu`（传输条右格、静音/音量左侧，ghost `Button` + 8 项 `DropdownMenu` 单选、向上右对齐、当前项勾选、导出中禁用）与 `TimelineExportControl`（导出按钮锚定 `Popover` + `Select`，默认 1080p，确认才导出、取消不导出，分辨率只存组件状态）；删除 `TimelinePreviewPresetMenu` 及其测试；i18n 预设键改为纯比例并新增导出设置键；窄容器改为 <560 隐藏音量滑杆、<420 隐藏「/ 总时长」与比例下拉箭头。自动化检查：web `tsc --noEmit` 通过、ESLint 0 error（7 条既有 `<img>` warning）、全量 web 测试单 worker 260 文件 / 2263 用例全部通过。真实浏览器走查（headful Chrome + 开发库一次性项目，走查后已删除）：1440×900 容器 1051px 时比例控件紧邻主静音左侧（标签「9:16」、宽 51px，右侧依次为主静音与音量滑杆），菜单向上展开、8 项纯比例、9:16 勾选；1024×768 容器 656px 滑杆/箭头/总时长均显示，800×768 容器 443px 滑杆隐藏而箭头与总时长显示，640×768 容器 291px 滑杆/箭头/总时长均隐藏，各级均无横向溢出（grid scrollWidth = clientWidth）；640 下切换 2.39:1（按钮宽 46px）仍无溢出；导出设置 popover 默认 1080p、可切 720p、取消不触发导出、确认后开始导出；9:16 分别以 720p 与 1080p 导出成功，输出节点为 720×1280 与 1080×1920（经真实 S3 上传）。未覆盖：导出中比例菜单禁用仅由组件测试覆盖（真机导出耗时过短未捕获禁用态）；headless Chrome（`--disable-gpu`）无硬件 H.264 编码器，mediabunny 以 `prefer-hardware` 请求 `avc1.64001f` 失败并提示「导出渲染失败」，headful 真机通过——该行为属既有导出管线（`prefer-hardware` 无软件回退），非 10.17 改动，是否调整需用户决策。用户验收与 commit/push 待进行。2026-11-19 用户确认「修复编码回退」后修复该导出编码缺陷：根因为 `CanvasSource` 硬编码 `hardwareAcceleration: "prefer-hardware"` 而能力探测使用默认值——Chromium 将 `prefer-hardware` 视为硬性要求，无硬件 H.264 编码器时探测通过、首帧编码失败（mediabunny 1.61.4 实测无内部回退，失败发生在 `Output.start()` 之后）。新增 `export/encoding.ts`（`TIMELINE_VIDEO_HARDWARE_ACCELERATION = "no-preference"`、`timelineVideoCapabilityOptions` 可带档位码率质量、`timelineVideoEncodingOptions`），`render.ts` 的 `checkTimelineExportSupport`、`prepareTimelineExport` 探测与 `CanvasSource` 编码配置统一改用该模块；新增 `export-encoding.test.ts`（4 用例，断言统一 `no-preference` 且探测/编码同源）。真实浏览器复验：headless Chrome（`--disable-gpu`，仅软件编码器，此前必然报「导出渲染失败」）1:1 时间线下 720p 与 1080p 导出均成功（输出节点 720×720、1080×1080），headful Chrome 720p 导出成功（720×720），均经真实 S3 上传；自动化检查（web tsc、ESLint、全量 web 测试单 worker：261 文件 / 2267 用例）通过（工作区未提交）。`client-video.ts` 的片段截取（`:354`）与裁剪（`:433`）同样硬编码 `prefer-hardware`（其探测亦省略该选项），但该路径失败会回退服务端、不影响用户可用性，未纳入本次修改，需单独确认是否改为 `no-preference`。用户验收与 commit/push 待进行。

2026-11-15 起草，按用户补充要求纳入图片节点，并根据多轮对抗审查、可行性复核与图片支持专项审计（3 个并行只读审计）修订，状态「已确认」。审计后已修正：音视频分割公式（非零 in/start）、32 KB 文档硬上限与 label/name 限长（32 KB 整文档上限由 2026-12-02 的 10.28 提案取消，仍待用户确认；此处为历史记录）、帧 tick 量化与源时长向下取整、图片尺寸权威来源与解码预检、40 MP/8192 像素上限、图片缓存字节预算、台账 `collectNodeRefs` 提前 return、导出画布/迭代器/晚到 bitmap 清理与预览缓存隔离、首个视觉片段排序、严格受管 key 校验。已完成只读调研：画布节点注册/持久化/剪贴板/撤销、图片节点与图片上传/解码、媒体节点播放与单节点编辑、客户端/服务端媒体处理与导出、相关 Spec 约束；未修改业务代码、未新增数据库表/迁移、未启动服务端或测试。2026-11-15 用户先按推荐值确认图片默认 5 秒、图片源长边 8192/总像素 40 MP、动态图在预览/导出按首帧静态（卡片/Explorer 缩略维持既有显示）与轨道范围（最多 2 视频轨 + 2 音频轨，图片放视频轨，不做位移/透明度；其中「不做位移/透明度」已由 `specs/canvas/timeline/canvas-timeline-preview-editing.md` 取代，本条为历史记录），随后表示「全部按推荐确认」，确认导出口径、保存模型、预览预取、AAC 编码路径、v1 边界、连线与导出产物、素材归属；全部待确认事项已确认。实现前置条件：本 Spec 已确认，实现时先同步更新受影响的台账/保存 Spec；尚未开始实现，commit/push/部署仍须单独确认。实现顺序建议：图片/视频/音频源模型与节点骨架 → 数据模型/校验/剪贴板/台账 → 预览时钟与媒体/图片缓存 → 片段编辑 → 导出渲染（含图片分层、AAC 编码路径与运行时限额）→ 浏览器走查与收口。

2026-11-15 实现完成（工作区未提交）。新增 `web/src/features/canvas/timeline/`（`model`/`operations`/`draft`/`source-probe`/`source-candidates`，`editor/` 的宿主、头部、素材箱、轨道、检查器与波形，`preview/` 主时钟引擎与图片缓存，`export/` 计划、Mediabunny 渲染与产物节点）与 `TimelineNode` 卡片；接入节点注册/默认值/类型展示、工具条、全屏宿主、右键菜单与添加节点、连接规则（不可连线）、画布剪贴板、保存状态（transient unsaved）、Explorer 行与 i18n。服务端仅 `server/utils/canvas-hashes.ts` 增加 `data.sources[].src` 台账字段并补测试；`specs/canvas/canvas-file-ref-ledger-coverage.md` 与 `specs/canvas/canvas-save-status.md` 已同步。素材上传入口 `entities/asset/upload.ts` 扩展 `signal`，用于编辑器关闭时中止在途批次。AAC 扩展通过能力探测动态注册：编辑器打开即调用 `checkTimelineExportSupport()` → `ensureAacEncoder()`，因此 `@mediabunny/aac-encoder` 在打开时间线编辑器后全局生效，既有单节点媒体编辑在无原生 AAC 环境下的回退行为可能改变，尚未做浏览器回归。自动化检查已通过：web `tsc --noEmit`、根 `tsc --noEmit`、变更文件 ESLint（0 error；`TimelineNode` 的 `no-img-element` 为按 Spec 使用原生 `<img>` 的已知 warning）、web 全量 Vitest 单 worker（240 文件 / 2010 用例；2026-11-15 修复后复跑 240 文件 / 2012 用例全部通过）、服务端 `canvas-hashes`（13 用例）与架构边界测试。未完成：真实 Chrome/Edge 走查（跨源 CORS、导出、音画同步、性能长任务）、模拟不支持 H.264/AAC 环境、既有单节点媒体编辑回归、用户验收；验收标准 15 尚未全部满足。

2026-11-15 浏览器走查（本机 Chrome + MinIO 跨源签名直链，开发库）与缺陷修复，工作区仍未提交：

- 修复预览画布空白：Radix `DialogPortal` 首帧不挂载内容，预览引擎 effect 在首次提交时读到 `canvasRef.current === null` 后提前返回，且依赖不含画布元素，后续不会重跑，画布保持 300×150 透明。改为 callback-ref 状态 `previewCanvas` 驱动引擎 effect，控件可用性由画布派生（`engineReady`），不再在 effect 内同步回写状态；导出挂起后同样按元素重建引擎。复验：画布 960×540、整幅不透明，视频/图片逐帧渲染，播放 0.9 s 播放头推进约 27 帧，暂停与定位同步。
- 修复上传素材放置失败：`addTimelineSourceClip` 在素材尚未入箱的旧文档上调用 `placeSourceClip`，`sourceById` 查不到新源并返回 `source-missing`；改为基于 `ensureTimelineSource` 之后的文档放置，并在 `operations.test.ts` 补上传路径回归用例。
- 修复播放态失步：`TimelinePreviewEngine.play()` 在引擎启动中/已释放时会静默返回，`togglePlayback` 原先仍无条件置播放态；改为回写 `engine.isPlaying()`。
- 按 lint 约束收口：播放态复位移入引擎 effect 清理函数，`engineReady` 改为派生值，不再在 effect 体内同步 `setState`。

已验证（浏览器，开发环境）：双击卡片与「编辑时间线」按钮打开全屏编辑器；添加画布视频/音频/图片与上传素材、素材去重；片段移动/裁剪/分割/删除、轨道增删与视频轨排序、轨道与片段音量/静音、标题编辑、播放头定位、撤销/重做；保存后重载持久化与关闭确认/放弃；草稿改脏时派发 `beforeunload` 被 `preventDefault`（撤销回初始后不再拦截，关闭后清除标志）；复制/粘贴时间线节点；Explorer 行与卡片摘要；节点无连接手柄且拒绝连线；导出 1080p（H.264 1920×1080 30 fps，视频 8.9667 s + AAC 48 kHz 立体声 9.0027 s，1.09 MB，fastStart）与 720p（1280×720，0.72 MB，时长一致），输出视频节点无连线且编辑器保持打开；导出取消、空时间线与纯音频时间线禁用、模拟无 H.264/AAC 环境时导出禁用并提示；上传不支持格式（`text/plain`）时提示格式不支持且不发请求；动态 GIF（Pillow 编码 2 帧红/蓝）上传后建立 5 秒图片片段，播放跨越该片段时画布中心恒为红色（首帧静止）；完整播放（00:00:00 → 00:08:29）期间 PerformanceObserver 长任务 0 条（>50 ms 0 次、>200 ms 0 次）；未请求 `/api/files/video-proxy` 或 `/api/files/frame-sprite`；关闭后画布媒体元素回到静态态；既有单节点媒体编辑回归通过。

仍未验证：上传失败路径中的服务端/网络错误分类与重试、运行时上传限额调低、4K/EXIF 图片与 APNG/动态 WebP/动态 AVIF 首帧（GIF 已验证）、动态图导出（仅验证了预览与 `createImageBitmap` 首帧解码）、长时（180 秒）导出、生产 S3 CORS、图片左侧裁剪的真实浏览器操作（仅单测覆盖）、吸附阈值行为（仅开关走查）、纯音频预览可听性；浏览器原生离开确认弹窗本身无法在自动化环境截图确认（仅验证了 `beforeunload` 拦截谓词）；用户验收未进行，状态保持「已确认」。

补充观察（兼容性边界，记录以备后续跟进）：ffmpeg 编码的 GIF（静态与动画）在本机 Chrome（Electron 45 / Chrome 156）的 `createImageBitmap` 下报 `InvalidStateError`，而 `<img>` 可正常显示；Pillow 编码的静态/动态 GIF 均可解码。探测按 `image-decode` 拒绝并提示，不是 GIF 通道整体不可用；预览与导出共用 `createImageBitmap`，拒绝与导出能力保持一致。

2026-11-15 布局对齐修订起草（第 10 节，状态「待确认」，未改代码）：依据即梦 2026-11-13 主包的一手文案与当前布局实测，提出阶段 A（48px 顶部工具栏 / 自适应且可拖拽的底部时间线 / 可折叠资产栏 / 可折叠检查器 / 纵向滚动同步 / 布局焦点规则）、阶段 B（已导入资产与画布资产分组 / 资产栏宽度 240–360px / 轨道头 128px / 工具栏图标化）、阶段 C（视觉收敛与固定深色决策）；验收标准见第 17–24 条。该修订经 3 个并行只读审查（Spec 一致性、代码可行性、证据与验收）修订：明确布局状态只存在于本次编辑器打开实例、检查器为手动折叠而非随选择显隐、分隔条占用 6px 并排除全局快捷键、资产栏折叠态上传与阶段 B 上传入口为同一入口、高度公式计入分隔条与预留滚动条、证据区分即梦可证实能力与设计推断。确认前不实施；现有实现与第 1–9 节保持有效。

2026-11-15 用户反馈修订（第 10 节，状态仍「待确认」，未改代码）：不对齐即梦配色，布局与控件优先复用 shadcn 组件与现有主题 token；素材区不新增「已导入资产 / 画布资产」可折叠组，维持现有两段式列表；编辑器跟随应用明暗主题，不采用固定深色。据此改写 10.1–10.5、10.6.7、验收 17–20/22–23 与技术影响；并按复核补齐：Collapsible 不负责焦点恢复需显式回焦、Dialog capture 级 Escape 的分流、标尺不得置于横向滚动容器、滚动条高度按实测、CollapsibleContent 高度约束。待确认事项同步为剩余两项。

2026-11-15 用户确认布局对齐修订（第 10 节）：素材区维持现有两段式列表，阶段 A/B/C 划分与阶段 B 在阶段 A 验收后实施获确认；第 10 节状态更新为「已确认」，阶段 C 的实施仍需单独确认。实现尚未开始，代码未修改，commit/push 仍须单独确认。

2026-11-15 阶段 A 实现并通过浏览器走查（工作区未提交，Spec 状态保持「已确认」）。新增 `editor/use-timeline-layout.ts`（`auto/manual` 高度、视口钳制、实测滚动条、面板折叠，仅会话内状态）与 `editor/TimelineSplitter.tsx`（6px 行/8px 命中区、拖拽预览与提交、取消恢复、键盘 16px、双击回 auto）；改造编辑器头部（48px）、素材栏、检查器、轨道结构：素材栏 280↔48、检查器 300↔48 使用 `components/ui/collapsible`，折叠只卸载内容，文件 input/上传动作与在途状态留在壳层，折叠时回焦持久触发按钮；轨道头与泳道共享纵向滚动，标尺移出横向滚动容器并以 `scrollLeft` 同步，横向滚动条高度按 `offsetHeight - clientHeight` 实测并为轨道头预留同高占位；Dialog `onEscapeKeyDown` 按文本输入 → 分隔条 → 选区/关闭顺序分流；共享 `startWindowPointerSession` 增加可选 Escape 回调；布局控件（分隔条与折叠触发按钮）标记后由全局快捷键守卫跳过，控件自身保留原生键盘操作。浏览器走查（本机 Chrome、开发库、测试画布 `mwhtkuef0k4mph`）：1557×745 下头部 48、三栏 280/977/300、分隔条 6（命中区 8）、2 轨 auto 220（实测横向滚动条 10px，按 10.3.2 重算；6px 基准验收值为 216）、预览 canvas 约 401；1280×720 下上下限 200/432，2/3/4 轨 auto 220/290/360，预览 canvas 375.75/306/235.98；键盘 220→236、Home 200、End 447、双击回 220；分隔条与折叠触发按钮聚焦时 Space 不被全局快捷键拦截（非控件区域仍由全局快捷键 preventDefault）；拖拽预览 270 后 Esc 恢复 220 且编辑器保持打开，拖拽 30px 提交 250；拖拽中视口 600×600→500 高时预览由 320 按最新上限钳到 300，pointerup 提交 300；面板折叠/展开宽度、焦点、`aria-expanded`、同一触发元素、预览画布与 `TimelineTracks` 实例不变、折叠态上传入口保留、检查器轨道名折叠前提交、文本输入框 Esc 只 blur 提交、标尺 `scrollLeft` 同步、4 轨纵向滚动同步、标尺纵向固定、播放头在标尺与泳道对齐、明暗主题切换、600×600 手动高度按视口钳制并在恢复后保留原始值、保存重开后恢复 auto/展开均通过。自动化：web `tsc --noEmit`、变更文件 ESLint、`features/canvas/timeline` 7 文件 64 用例与指针会话 4 用例（单 worker）通过。未验证：折叠期间的真实在途上传（仅确认 input 与状态留在壳层）、1 轨 auto 下限（仅单测覆盖）、375px 移动宽度、阶段 B/C；commit/push 未执行。

2026-11-15 阶段 B 实现并通过浏览器走查（工作区未提交，Spec 状态保持「已确认」）。`geometry.ts` 增加 `TIMELINE_TRACK_HEADER_WIDTH=128`、资产栏 280/240/360/48px 常量、`TIMELINE_RESIZE_STEP=16` 与 `clampTimelineAssetWidth`，并将 `TIMELINE_SPLITTER_HEIGHT` 统一命名为 `TIMELINE_SPLITTER_SIZE`（值 6，auto 高度不变）；`use-timeline-layout.ts` 增加仅会话内的资产栏宽度（默认 280，钳制 240–360，折叠 48，展开恢复上次提交宽度）及拖拽预览/提交/取消状态，不写草稿、历史、剪贴板或浏览器存储；`TimelineSplitter.tsx` 泛化为 `horizontal | vertical`：垂直分隔条独立 6px 列、8px 命中区、`aria-orientation="vertical"`、Left/Right ±16px、Home/End、主键左键拖拽、Esc/blur/pointercancel 取消，折叠时禁用并保留占位，不提供垂直双击复位；`TimelineEditor.tsx` 工作区改为「资产栏 + 6px 分隔条 + 预览 + 检查器」四列，Escape 分流同时识别两个分隔条；`TimelineTracks.tsx` 轨道头 128px（长名称截断、静音按钮可见），工具栏改为 6 个 `icon-xs` 图标按钮（吸附、缩小、适配、放大、添加视频轨、添加音频轨），保留 `aria-label`、Tooltip 与吸附 `aria-pressed`，同类轨道达 2 条时添加按钮禁用并用外层壳保留 Tooltip；`TimelineSourceBin.tsx` 仅移除右边界，两段式列表、上传入口、计数/去重/50 条上限/移除确认不变；i18n 增加 `timeline.layout.resizeWidth`（zh「调整素材栏宽度」/ en「Resize sources panel」），en 添加轨文案改为「Add video track」/「Add audio track」；`geometry.test.ts` 覆盖新常量与宽度钳制。浏览器走查（本机 Chrome、开发库、测试画布 `mwhtkuef0k4mph`）：1557×745 与 1024×768 下素材栏 280、6px 垂直分隔条、轨道头 128、头部/工具栏无横向溢出；1024×768 将素材栏调到 360 时列宽 360/6/358/300、调到 240 时列宽 240/6/478/300，均无文档/面板/传输条横向溢出（本次环境无音频图不可用与导出不支持提示），折叠为 48 时列宽 48/6/670/300、分隔条 `aria-disabled=true` 且移除数值属性、命中区与 tabIndex，展开恢复 360；键盘 ArrowRight/Left ±16、Home 240、End 360，拖拽与 Esc/blur 取消恢复起始宽度，宽度操作不产生撤销步骤；水平分隔条指针拖拽 220→250 后提交、双击复位 220；轨道头长名称省略号显示、静音按钮 24px 可见；六个图标按钮 Tooltip 与 aria-label 一致，吸附 `aria-pressed` 切换，添加视频/音频轨到 2 条后按钮禁用；走查中发现并修复折叠态禁用垂直分隔条可被鼠标点击聚焦、随后 Escape 被吞掉的问题：禁用态不再输出 `data-timeline-splitter` 并使用 `pointer-events-none`，复验点击不聚焦且 Escape 正常关闭，启用态仍可聚焦并保持分隔条 Escape 分流与空格/Delete/Backspace/S 全局快捷键拦截；此前 1557 走查确认折叠/展开后预览画布与 `TimelineTracks` 实例不重建、撤销保持禁用，明暗主题切换与空时间线无控制台错误。自动化：修复后复跑 web `tsc --noEmit`、变更文件 ESLint、timeline Vitest 64 用例、指针会话 4 用例与架构边界 50 用例（单 worker，含新增分隔条禁用态与快捷键拦截回归用例）通过。未验证：真实媒体片段存在时的 8px 吸附/指针命中回归（本次测试时间线为空，吸附代码未改动）、1024×768 素材栏 360px 且同时出现音频图不可用/导出不支持提示时的传输条布局、9:16/1:1 预设下的完整矩阵、阶段 B 验收 22–24 的其它条目及用户验收；阶段 C 与 commit/push 未进行，状态保持「已确认」。

2026-11-15 第二轮布局与操作对齐修订起草（10.8，状态「已确认」，2026-11-15 用户确认后实施）：用户选择「布局 + 操作」范围后，依据用户提供的即梦时间线截图（2000×978）与局部裁剪、缓存主包 `main.2e3a57d822.js` 的 `octo_canvas_timeline_*` 文案，以及当前代码只读核对，提出素材面板双标签/类型筛选/双列网格/已添加与时长角标、时间线工具栏左侧撤销/重做/分割/左切/右切/删除图标组、轨道头 128→64px、片段时长角标、检查器默认折叠、预览主音量/主静音、播放头左右切。已核实当前实现：撤销/重做在头部、分割/删除在检查器、轨道头 128px、`inspectorCollapsed` 默认 false、`S` 快捷键未检查播放态、全局快捷键守卫只排除表单/布局标记而未排除按钮/Tabs/Slider、`trimClip`/`splitClip` 的时间公式、画布候选无时长字段、`masterGain.gain.value=1` 且无主音量 API、`audioGraphAvailable` 初始为 null、检查器 VolumeSlider 仅在提交时写值。即梦实时 CDP 再次被登录墙阻断，未取得实时交互或像素证据；截图中的 5s 标尺、约 40–44px 轨道槽、片段多格胶片条不纳入 10.8（前两者分别是缩放/布局产物，后者不在本轮范围）。10.8 取代 3.1/10.1.1/10.2/10.3.6/10.4.1/10.4.4/10.4.7 与验收 20/22 的部分口径；阶段 A/B 仍为工作区未提交。

2026-11-15 10.8 实现并通过浏览器走查（工作区未提交，Spec 状态保持「已确认」）。实现：`TimelineSourceBin` 改为「素材箱/画布资产」双标签 + 类型筛选 + 双列 16:9 网格 + 已添加/时长/失效角标，标签与筛选状态提升到折叠壳层，上传入口改为头部 `icon-xs` 图标按钮并保留同一 input/在途状态；`TimelineHeader` 移除撤销/重做，`TimelineTracks` 工具栏左侧为撤销/重做/分割/左切/右切/删除图标组，轨道头 64px（类型图标 + 静音，名称走原生 `title` 与检查器），片段增加 `clipDuration` 时长角标；检查器默认折叠、轨道名为唯一改名入口且带可访问名称；预览传输条增加仅会话内的主音量 `Slider` 与主静音（masterGain，不写草稿/历史/导出）；`operations.ts` 新增 `cutClipLeft`/`cutClipRight`（复用 `trimClip` 公式，保留 clip id、片段数与一次历史）；`shortcut-target.ts` 统一判定作用目标并新增 `resolveTimelineShortcut`（撤销/重做优先于交互目标，其余快捷键跳过 `event.defaultPrevented` 与 `input/textarea/select/contenteditable`、`button`、`a[href]`、`tab/radio/slider/separator/button/menuitem/tabpanel`），删除 `data-timeline-layout-control` 专支。走查后按只读对抗审查修复：修饰键组合不再触发时间线命令；失效源在素材箱与画布资产均禁用添加并显示缺失角标；共享 `Slider` 将 `aria-label`/`aria-labelledby` 转发到 Thumb；轨道名输入补可访问名称；禁用原因与上传入口改走 i18n/Tooltip/aria；`.claude` 走查另发现 React Flow 的 `panActivationKeyCode="Space"` 会在窗口级 `preventDefault`，使带 `defaultPrevented` 守卫的 Space 播放失效——根因修复为 `CanvasSurface` 在媒体编辑面板（含时间线）打开时传入 `null`，关闭后恢复 `"Space"`，并补源码契约回归测试。浏览器走查（本机 Chrome、开发库、测试画布）：1024×768 与 1557×745 无横向溢出；上传图标按钮 24×24 且 `aria-label` 正确；画布资产已添加项禁用并显示「已添加」、失效项显示「素材缺失」（失效态由单测覆盖，开发库未构造不可解码源）；检查器默认折叠、轨道名输入可访问名称「轨道名称」；Ctrl+S 在选中片段且播放头位于片段内时不分割，S 分割为 2/3 秒两段，Ctrl+Z 撤销；Ctrl+Delete 不删除，Delete/Backspace 删除后可撤销；Delete/Space 在 `tabpanel` 聚焦时被跳过，Ctrl+Z 仍可撤销；Space 播放/暂停、Ctrl+Space 不触发；关闭编辑器后画布 Space 平移激活键恢复。自动化：web `tsc --noEmit`、变更文件 ESLint、timeline + Slider + i18n + CanvasDotGrid 共 15 文件 121 用例、架构边界 50 用例（单 worker）通过。未验证：主音量/主静音与「拖动滑杆不重建引擎」缺少组件级测试（仅浏览器行为走查）、引擎重建后的主音量/静音重放无自动化测试、音频可听性、`audioGraphAvailable` 为 false/null 时的界面、关闭重开后的会话状态重置、9:16/1:1 完整矩阵、web 全量测试与用户验收；commit/push 未执行。开发库/存储中新增走查用上传文件（同一 1×1 PNG 两次）且测试画布草稿均已放弃保存。

2026-11-16 10.9 修订起草、确认并实现（工作区未提交，Spec 状态保持「已确认」）。用户就 10.8 实现提出三项问题：编辑器内文本可被 `Ctrl/Cmd+A` 全选、暂停拖动播放头时视频预览闪黑、时间线标题不应显示编辑框。根因：`DialogContent` 未设置 `.ui-select-none` 且时间线快捷键判定未消费 `Ctrl/Cmd+A`；暂停态 `seek()` 先写 `currentTime` 再立即 `drawAtTime()`，在 `readyState < HAVE_CURRENT_DATA` 时清空为黑帧，且每次 `applySlotTimes(true)` 强制重定位预取槽；头部标题输入与节点卡片标题存在两个改名入口，且卡片改名绕过 80 字符/240 字节上限，可能产生 `parseTimelineData` 拒绝的文档。实现：`preview/engine.ts` 增加暂停态帧就绪门控（图片缓存命中；视频已加载/`readyState ≥ 2`/尺寸非零/未 seek/与目标相差 ≤ 1 帧）、按槽 seek 单飞与目标去重（`1/(2*fps)` 容差）、预取槽仅在 `in` 变化时 seek、rAF 合并暂停重绘并保留最后有效画面；`TimelineTracks.tsx` 指针拖动按 rAF 合并最新位置；`TimelineEditor.tsx` 的 `DialogContent` 使用 `.ui-select-none`，全局 keydown 最前消费编辑器 chrome 内的 `Ctrl/Cmd+A`（仅文本类 `input`、`textarea`、`contenteditable` 与 `role=textbox` 保留原生全选，`shortcut-target.ts` 新增 `shouldSuppressTimelineSelectAll`）；`TimelineHeader.tsx` 标题改为只读文本并以 `data-autofocus`/`tabIndex={-1}` 接收初始焦点，删除标题输入与回调，`TimelineEditor.tsx` 删除标题草稿/同步/提交，`operations.ts` 删除 `setTimelineLabel`；`NodeTitle`/`use-editable-title` 增加可选 `normalizeTitle`，`TimelineNode` 传入 `timelineLabelFrom`，使卡片改名与文档约束一致。新增 `engine-preview.test.ts`、`TimelineHeader.test.tsx`、`use-editable-title.test.ts`、`Dialog.test.tsx` 的 `data-autofocus` 用例与 `shouldSuppressTimelineSelectAll` 用例。对抗审查确认并修复：`syncSlots` 先释放离开活动窗口的旧槽再创建新槽，避免 2 视频轨满预算时新 current 被静默丢弃；`image-cache` 记录失败键，失败图片不再每帧重试 `resolve`/`fetch`；`resolveSlotUrl` 失败后重新调度暂停绘制；`Ctrl/Cmd+A` 豁免范围收窄到文本类 input 类型。已验证（2026-11-16）：web `tsc --noEmit` 通过；变更文件 ESLint 0 error（仅 `TimelineNode` 原生 `<img>` 的已知 `no-img-element` warning）；web 全量 Vitest 单 worker 250 文件 / 2082 用例全部通过（新增 engine 7、shortcut 24、TimelineHeader 2、use-editable-title 2 等用例）。真实浏览器走查（本机 Chrome + CDP，复用开发服务器，走查项目已删除）：头部 `data-autofocus`/`tabIndex=-1` 且初始焦点落在头部、无标题输入框、`DialogContent` 具备 `.ui-select-none`；编辑器 chrome 内 `Ctrl/Cmd+A` 选中长度为 0，轨道名输入框内 `Ctrl+A` 仍原生选中 0–4，键盘聚焦轨道音量滑杆时 `Ctrl+A` 选中长度为 0；片段内从 2 s 拖到 3.6 s 采样 24 帧 0 黑帧、末帧红像素 (254,0,0)，0 个拖动错误；Space 正常进入播放；节点卡片改名输入 100 字符后按 80 字符/240 字节归一；0 条控制台错误。未验证：多视频轨满预算跨片段跳转、图片/视频源失败路径与暂停绘制重试仅由单测覆盖（浏览器未构造失效源）；用户验收与 commit/push 未进行，状态保持「已确认」。

2026-11-16 10.10 视觉修订起草（状态「待确认」，未改代码）。已核对即梦 2026-11-13 缓存 bundle：播放头线/手柄使用 `bg-dreamina-text-primary`（深色 #fff / 浅色 #000），全屏线宽 1.5px、手柄 6×16px；全屏工具栏 44px 高、28×28 控件、16px 图标、8px 间距。当前实现为 1px `bg-destructive` 线 + 12×12 方块手柄、36px 工具栏、24×24 `icon-xs` 按钮/12px 图标、4px 组内间距。10.10 提出仅改播放头颜色与工具栏按钮尺寸（`icon-sm` 32×32/16px），不改变几何与拖动语义；片段拖动按 10.10.3 待用户选择后实施。真实浏览器走查与本轮自动化检查尚未执行。

2026-11-16 10.10 实现并通过自动化检查与浏览器走查（工作区未提交，Spec 状态保持「已确认」）。实现：`TimelineTracks.tsx` 播放头线、手柄方块与外层容器 3 处颜色 `bg-destructive` → `bg-foreground`；`TimelineToolbarButton` 尺寸 `icon-xs` → `icon-sm`（32×32，Lucide 图标 16px），四个自绘图标改 `text-base`（16px），工具栏行高保持 36px；`ClipBlock` 新增 `dragging` 状态，片段主体 `cursor-grab`、拖动会话 `cursor-grabbing`，裁剪把手 `cursor-ew-resize` 未改。未改文档、数据模型、拖动/吸附/裁剪/重叠拒绝、预览、导出、保存、历史与快捷键；轨道头静音等非工具栏控件仍为 `icon-xs`。新增 `TimelineTracks.test.tsx` 10.10 视觉用例 3 条（播放头前景色、工具栏 32×32/自绘图标 16px、片段 grab/grabbing）。自动化：web `tsc --noEmit` 通过；变更文件 ESLint 0 error；timeline Vitest 单 worker 14 文件 123 用例全部通过。浏览器走查（本机 Chrome、开发服务器、开发库、1024×768）：深色主题播放头线与手柄 `lab(98.26 0 0)`、浅色 `lab(2.75 0 0)`，非红色；工具栏 12 个按钮均 32×32、图标 16×16、行高 36px，1024px 无横向溢出；片段光标 `grab` → 指针按下 `grabbing` → 抬起恢复 `grab`；真实拖动片段 60px 后落点 +60px，撤销恢复；0 条控制台错误。未验证：web 全量 Vitest（本轮未复跑）、裁剪把手 `ew-resize` 与播放头拖动/点击定位未在浏览器重走（相关代码未改，由既有 10.8/10.9 走查覆盖）、用户验收；commit/push 未执行。

2026-11-16 10.11 可视轨序列化与拖动换位草案（状态「待确认」，未改代码）。用户明确「按即梦改造」。已通过 CDP 登录态读取即梦线上编辑器：可视片段无时间线起点、位置按数组顺序累加，拖动为 5px 阈值 + 中点目标索引 + 浮动预览 + `moveTimelineClip(targetIndex)`，音频保留 `startTick`，裁剪自然涟漪，`Shift+←/→` 换位。只读影响盘点覆盖 model/operations/draft、编辑器轨道与快捷键、预览引擎、导出计划/渲染、卡片/Explorer、剪贴板、保存与台账、14 个 timeline 测试文件；确认 10.11.6.3 外层剪贴板版本保持 1（嵌套 schema v2 拒绝旧载荷）。未修改业务代码；待用户确认 10.11.10 后实施。

2026-11-16 10.11 实现完成并通过自动化检查（工作区未提交，Spec 状态保持「已确认」）。实现：`model.ts` 拆分可视/音频片段类型、文档版本升 2、解析时丢弃可视 `start`、新增 `timelineLayout`/`trackClipLayouts`/`TimelineClipLayout` 与派生起点 helper；`operations.ts` 新增 `moveClipToIndex`、可视轨按播放头下标插入与批量 `afterClipId` 顺序、可视涟漪裁剪/分割/左右切/删除/移除素材，音频自由定位与重叠拒绝不变；`TimelineTracks.tsx` 实现 5px 阈值、即时选中、浮动预览层（z-20、无 `data-clip-id`/裁剪把手、指针穿透）、中点目标索引预览、自动滚动（24px 边缘、每帧最多 12px、滚动补偿）、Escape/pointercancel/blur/外部数据变化取消与交互禁用；`TimelineEditor.tsx` 接入起拖暂停、`Shift+←/→` 换位 ±1（边界只消费按键、不暂停、不产生历史）；`shortcut-target.ts` 增加 `reorderVisualClip` 分流；检查器、预览引擎、导出计划/渲染、卡片/Explorer 与吸附目标统一使用布局派生时间；剪贴板嵌套数据改为 v2。对抗审查修复：`clipContainsTime` 对极小负数被 `-0` 误判为命中；可视裁剪/分割/左右切在源缺失时补 `source-missing` 判定；`model.test.ts` 的 180 秒用例误把解析结果再次传入解析器；`export-plan.test.ts` 把源内 `in` 当成时间线派生偏移；按 10.8.3.7 修正 10.11.4.2 与验收 41 中「交互控件内仍执行 ±1 秒定位」的自相矛盾表述（实际为守卫跳过，不换位也不定位）；验收 45 删除不存在的 `TimelineEditor` 测试文件引用（10.11.8.5 未要求新增该测试）。自动化（2026-11-16）：web `tsc --noEmit` 通过；timeline 源与测试、剪贴板测试 ESLint 0 error；timeline 16 文件 + 剪贴板共 239 用例全部通过（含 model 33、operations 34、TimelineTracks 26、engine-preview 12、export-plan 9、geometry 15、shortcut-target 28、剪贴板 51）；web 全量 Vitest 单 worker 251 文件 / 2152 用例全部通过；服务端 `canvas-hashes` 13 用例通过。未完成：真实浏览器走查（换位、涟漪、阈值、取消、自动滚动参数校准、`Shift+←/→`、明暗主题、1024/1557 宽度）因开发库登录态需用户登录，尚未执行；用户验收与 commit/push 未进行。状态保持「已确认」，待验收 36–45 全部通过且用户确认后改为「已实现」。

2026-11-17 10.11 真实浏览器走查完成（工作区未提交，Spec 状态保持「已确认」，待用户验收）。环境：本机 Chrome 157 + CDP、开发服务器 localhost:3000、开发库、测试画布 `mwhnr27fznay4q`（Project 8）；走查用 4 秒 H.264 无音轨测试视频上传为时间线素材，用同一素材放入 2 个可视片段（各 4 秒），标尺 60px/s。结果（对应验收 36–45）：① 阈值与取消：播放中拖动 3px 不暂停（播放头 97→126）、无浮层无换位；11px 时暂停（播放头冻结 127）并出现浮动预览（z-20、`pointer-events-none`、无 `data-clip-id`/裁剪把手、`aria-hidden`，播放头 z-30 在其上层）；Escape 取消后顺序与选中恢复、保持暂停。② 拖动换位：越过中点后浮层预览目标位置，落点完成换位，播放头不变，一次撤销恢复原顺序。③ 涟漪：可视裁剪拖动中实时预览（A 240→200→120px、B 304→264→184px），提交后总时长 8s→6s；播放头处分割为 122+118px 两段且总时长不变；删除片段后总时长 8s→4s 且播放头被钳制；均可撤销。④ 键盘：选中可视片段 `Shift+→` 换位且保持选中；边界处只消费按键、不暂停、不产生历史（撤销只回退一次换位）；边界处播放中按键播放继续（播放头 235→271）；未选中片段时 `Shift+→` 为 +1 秒定位（60px，滚动位置不变）；焦点在可见 range 输入框（片段音量）时既不换位也不定位。⑤ 自动滚动：拖动至右缘时滚动容器 scrollLeft 0→941、每帧约 10.7–12.5px，停止时标尺 transform 精确为 −941，浮层始终在指针下，释放后按正确目标索引落位并可撤销。⑥ 保存与重开：保存提交草稿并关闭编辑器；卡片显示「00:08 / 2 个片段 / 1 视频轨 · 1 音频轨」且封面加载成功（MinIO 地址）；重开恢复 2 个片段/8 秒，1x 播放正常；素材箱行摘要一致。⑦ 主题与宽度：深色播放头 `lab(98.26 0 0)`、浅色 `lab(2.75 0 0)`，对话框底色深色 `lab(2.75 0 0)`/浅色 `lab(100 0 0)`，走查后恢复深色；1024×768 与 1557×745 均无横向溢出、无不可达控件。环境备注：浏览器标签页被遮挡时 rAF 挂起会冻结引擎时钟与自动滚动，走查改用带 `--disable-backgrounding-occluded-windows --disable-renderer-backgrounding --disable-background-timer-throttling` 的可见 Chrome 实例，不属产品缺陷。未验证：音频片段拖动/涟漪（走查素材无音轨）、180 秒上限、移除素材、pointercancel/blur 取消、左缘与裁剪会话自动滚动、真实导出渲染、v1 文档在浏览器中的拒绝、浏览器内剪贴板复制（CDP `Ctrl+C` 落入 OS 剪贴板，误粘出的图片节点已删除、画布经撤销恢复并已保存）；上述未覆盖项由单测覆盖或留待验收。走查画布保留 2 个视频节点 + 1 个时间线节点且已保存；commit/push 未执行。（注：本条 ③ 记录的「裁剪拖动中实时涟漪」及 2026-11-17 修订的「拖动中不贴合、松手后贴合」均已被 2026-11-28 的当前窗口胶片与实时涟漪方案取代，见 10.11.3.7 / 10.15.12 与本节末修订记录。）

2026-11-17 用户反馈修订实现并通过真实浏览器验证（10.11，状态仍「已确认」，待用户验收；工作区未提交）：用户指出即梦裁剪拖动不在拖动中实时贴合——缩短时其他片段保持原位，松手后才贴合；并报告轨道视频偶发「无法预览」。用户确认选择「松手后才贴合」，并要求「无法预览」按根因修复、不能只压制横幅。已核对根因：可视裁剪每次 pointermove 都通过 `trimClip` 生成预览文档并重算前缀和；「无法预览」来自 `preview/engine.ts` 把 `HTMLMediaElement.play()` 因 pause/load/释放中断产生的 AbortError（以及自动播放策略的 NotAllowedError）当作素材失败，且媒体元素加载失败未走签名刷新重试。实现：① `TimelineTracks.tsx` 新增仅渲染用的 `TrimPreview` 状态（不生成预览文档、不写历史）：可视轨拖动中只替换被裁剪片段的渲染文档与几何，右把手固定左边缘、左把手固定右边缘，其余片段保持按下时基线布局；被裁剪片段以行内 `zIndex=15` 临时置于同轨其他片段之上（高于片段把手 z-10，低于换位浮层 z-20 与播放头 z-30）；宽度与时长角标实时更新，总时长与标尺不变；提交仍只调用一次 `trimClip`，Escape/pointercancel/blur 与外部数据变化清除预览；音频轨保持原实时预览。② `preview/engine.ts`：`playSlot` 不再把 `play()` 拒绝当作源失败（源可用性只以媒体元素 `error` 事件为准）；`onError` 忽略 `error` 为空与 MEDIA_ERR_ABORTED(1)，对非解码错误按**失败地址**强制刷新签名一次（`retriedUrls` 集合，符合 storage 规则 3.6），重试前同步置 `loaded=false` 停止驱动该元素；解码错误(3)与同一地址再次失败才上报；`onLoaded`/`onError` 校验槽位仍是当前槽；描述解析被会话切换以 AbortError 取消时不提示。新增/更新单测：`engine-preview.test.ts` 增加 7 例失败分类（play 的 AbortError/NotSupportedError 不上报、code 1 不重试、code 4 强制刷新后恢复、同一地址再次失败上报、新地址可再获一次预算、code 3 直接上报）；`TimelineTracks.test.tsx` 更新右裁剪与取消断言并新增左把手用例与裁剪预览置顶断言。真实浏览器验证（Chrome 157 + CDP、开发服务器 localhost:3000、测试画布 `mwhnr27fznay4q`）：右裁剪拖动中 A 240→210px、B 固定 304，松手后 B 移至 274，撤销恢复；左裁剪 A 左边缘 64→94、B 固定 304，Escape 精确恢复；缩短右边缘提交后向右延长 30px，拖动中 A 宽 150px、B 固定 184px，重叠区（B 左缘 +4/+12px）`elementFromPoint` 命中 A（z-index 15），Escape 后 A 回 120px、撤销恢复 240px；快速播放/暂停 ×8 后无横幅、无红点、无「素材缺失」；用 CDP Fetch 拦截首个媒体请求返回 403 后，引擎自动发起第二次媒体请求并恢复暂停帧与播放（红帧 254,0,0,255），无横幅/红点。自动化：web `tsc --noEmit` 通过；变更文件 ESLint 0 error；上述 2 文件 46 用例、timeline 15 文件 196 用例与 web 全量 Vitest 单 worker 251 文件 / 2160 用例全部通过。未验证：解码错误/二次失败/描述层 503/429/401 的横幅呈现（仅单测覆盖）；`failedSourceIds` 在真实失败后的会话内自动恢复（当前只有移除素材会清除，需另行确认契约）；图片缓存 `?w=` 的 403/503 重试（本次未改）。状态保持「已确认」，验收 40/45 需用户重新走查确认。

2026-11-17 10.12 时间线视野起草并经用户确认（状态「已确认」，未改业务代码）：用户选择「时间线视野」并确认固定 24 px/s、手动 20–200 + 适配 4–200、24px 页式跟随、播放头/中心锚点与显式恢复；新增 10.12，同步改写 4.7/10.6.5/10.8.1.4/10.8.8.1，验收 46–50 待实现后走查。实现尚未开始，commit/push 未进行。

2026-11-17 10.12 时间线视野实现完成（工作区未提交，状态保持「已确认」，待用户验收）。实现：`editor/geometry.ts` 增加 24/20/200/4/24/10/24/24 常量、`fitPixelsPerSecond`（W≤0 或 D≤0 返回 null）、`stepPixelsPerSecond`、`scrollLeftForZoom`、`scrollLeftToReveal`、`scrollLeftToFollow`；`TimelineEditor.tsx` 默认 24、去掉 `onZoomChange` 二次钳制、`pxPerSecondRef`/播放头比例刷新移到 layout 阶段、播放 rAF 接入 follow、seek 接入 reveal、播放开始 resetFollow、自然结束 endPlayback；`TimelineTracks.tsx` 以 `scrollRef.clientWidth` 为 W、ResizeObserver 写 CSS 变量/ref（不进入 React state）、内容层与标尺内层同宽（`width: 180×px` + `min-width: var(--timeline-lane-width)`）、唯一 `setLaneScrollLeft` 写 `scrollLeft` 并同步 expected token/标尺、缩放/适配锚点、24px 页式跟随与确保可见、用户 wheel/滚动条/scroll 差异挂起、指针会话 ref、禁用原因；i18n 3 键。实现中发现并修复：自然结束的挂起快照在 `endPlayback` 内立即清除后，残留播放 rAF 帧会在已挂起时执行一次跟随写入；改为保留挂起到下一次 play 的 resetFollow 或显式 seek 的 reveal（10.12.7.3 已同步）。自动化：web `tsc --noEmit`、变更文件 ESLint、timeline 15 文件 213 用例（含新增自然结束挂起回归）与 i18n/架构边界 7 文件 53 用例单 worker 通过。浏览器走查（预览浏览器，1557×745 与 1024×768，开发库测试画布 `mwhnr27fznay4q`）：打开时 `scrollLeft = 0`（24 px/s 由默认常量/单测与早前走查覆盖）；适配 8s/W1493 → 146.9 px/s、`scrollLeft = 0`、content 26442；200 px/s 下播放从 0 在 7.35s 越过右缘翻页到 `scrollLeft = 1446`（播放头回到左缘 24px 内），自然结束不回拉；用户滚轮/`scroll` 到 100 后挂起，播放结束后 `scrollLeft` 保持 100，下一次 Home 显式 seek 恢复；标尺按住会话期间播放到 8s，`scrollLeft` 保持 0，pointerup 后 reveal 到 131；Home/End/←/Shift+←/→ 的 24px 安全带与选中可视片段 Shift+← 换位不 seek；适配后时间 0 在原点；窗口 1024→1557 往返保持 px 200、`scrollLeft = 500`、播放头 4s，无自动适配/重置，两尺寸均无横向溢出；明暗主题下播放头颜色与布局正常；auto 高度 214（实测横向滚动条 10px）在适配/缩放与窗口变化中不变。未验证：播放跟随的 >50ms 长任务与逐像素重渲染性能（走查后预览页变为 hidden，rAF 暂停；需按 10.12.12.4 用可见 Chrome 补测）、180 秒合成/横向滚动条消失时的 auto 高度重算（当前 8s 项目无法构造）、manual 高度、验收 46–50 的完整矩阵与用户验收；commit/push 未执行。

2026-11-17 10.13 播放态绘制帧门控实现完成（工作区未提交，状态保持「已确认」，待用户验收）。根因（已由临时 jsdom 用例复现）：播放中点击播放头/标尺只重锚时钟，播放 rAF 下一帧先经 `applySlotTimes` 写入 `currentTime`；Chrome 赋值后同步把 `readyState` 降到 `HAVE_METADATA`，而 `drawAtTime` 无条件 `clearRect` 填黑并因 `readyState < 2` 跳过视频层，直到 `seeked` 与下一帧才恢复，画面出现整幅黑帧。修复：`preview/engine.ts` 把暂停态门控重构为共享 `visualFrameReady(time, requireTargetTime)`，播放 rAF 仅在返回 true 时调用 `drawAtTime`，否则保留上一帧；暂停态传 true 继续要求一帧目标时间容差，播放态传 false，收敛交由 5.6 漂移检查；空档/纯音频/末尾无视觉片段仍判定就绪并绘制黑底，失败视觉层跳过。同一判定覆盖播放中显式 seek、5.6 漂移重定位、自然切点/新槽加载、图片解码与可见性恢复。测试：`engine-preview.test.ts` 媒体替身改为模拟 Chrome 赋值同步降 `readyState`、`seeked` 恢复；新增「播放中 seek 在 `seeked` 前不得 `clearRect`/`drawImage`，`seeked` 后按目标时刻绘制」回归；重试用例在重载定位完成后断言 `readyState` 2。自动化（串行）：timeline 15 文件 214 用例单 worker、web `tsc --noEmit`、变更文件 ESLint 均通过。真实浏览器复验（预览浏览器 Chrome，测试画布 `mwhnr27fznay4q`，4 秒视频片段；页面在后台时 rAF 暂停，复验期间以 MessageChannel 临时替代 rAF，并临时探测 `HTMLMediaElement.currentTime`，测试后均已还原）：暂停态 seek 到 0.5s，赋值后 `readyState` 4→1、22ms 后 `seeked` 恢复 4 并绘制目标帧；播放中（播放头 0.86s）点击标尺跳到 3.5s，赋值后 `readyState` 4→1、`seeking = true`，随后 500ms 内画布始终保持上一帧（采样亮度 54，无黑帧），直到播放自然到达末尾才绘制黑底，播放头继续前进到 4s，播放未中断。独立只读对抗审查（2026-11-17，7 个子任务）复核了根因链、同一判定与测试缺口，并确认：轨道行里的播放头线为 `pointer-events-none`，点击只选轨不 seek；用户报告的黑帧来自标尺/把手路径。审查另指出两项 10.13 范围外的既有残留（`checkDrift` 绕过 `seekSlot` 单飞；播放中切换合成预设时 `resizeCanvas` 重建缓冲丢失上一帧），均未修改，见「待确认事项」。未验证：该次播放态 seek 因后台页暂停视频解码未产生 `seeked`，「seek 完成后恢复绘制」未在真实浏览器确认；可见页面下拖动播放头/键盘定位、音频连续性与明暗主题的 10.13.2.3 矩阵待走查；用户验收待进行；commit/push 未执行。

2026-11-17 10.14 播放态重定位单飞与画布尺寸保持实现完成（工作区未提交，状态保持「已确认」，待用户验收）。实现：`preview/engine.ts` 删除独立的 100ms `checkDrift` 直接写入、`lastDriftCheck` 状态与相关调用，播放循环每帧的 `applySlotTimes` 经 `seekSlot` 成为唯一写入路径；`seekSlot` 在元素 `seeking` 期间直接跳过并返回 `false`（不再重写 `currentTime`），预取分支只有返回 `true` 时才记录 `prefetchedIn`；`seeked` 监听清空在途目标后，暂停态先按最新 `pausedTime` 强制重应用槽位定位，再交给暂停绘制调度等待目标帧；新增 `hasPresentedFrame`/`captureFrame`/`presentFrame`，`resizeCanvas` 在改变 backing store 前复制当前画布，换尺寸后按 `contain` 重绘在黑底上，构造首帧不保留。测试：`engine-preview.test.ts` 更新 4 例既有断言（在途 seek 不重写、`seeked` 后按最新目标补写、预取角色切换、音频预取转当前），新增「播放中在途 seek 只写一次 `currentTime`、推进时钟不重写、`seeked` 后按最新时间校正」与「`setData` 改变合成尺寸时以旧画布内容 `contain` 重绘、构造时不拷贝空画布」，并断言快照 `drawImage` 与展示矩形。自动化（串行）：timeline 15 文件 216 用例单 worker、web `tsc --noEmit`、变更文件 ESLint 均通过。真实浏览器复验（预览浏览器 Chrome、开发库测试画布 `mwhnr27fznay4q`、4 秒视频片段；临时包裹 `HTMLMediaElement.currentTime` setter 与预览画布 `clearRect`/`drawImage`，测试后均已还原）：播放中从约 0.9s 点击标尺跳到 2s，引擎视频元素只有 1 次 `currentTime` 写入（2.091，下一帧按重锚后的当前时钟定位），`seeking` 期间 0 次写入；650ms 内 30 次亮度采样最小/最大均为 54，无黑帧；暂停后定位回 0.5s 仅 1 次写入。合成预设 16:9 1080p → 9:16 1080p：画布 960×540 → 540×960，绘制日志先出现新尺寸 `clearRect` + 5 参数 `drawImage(CANVAS)`（保留帧 `contain` 重绘），随后才是 `drawImage(VIDEO)`；因竖屏画布上下留黑，平均亮度 18（16:9 视频约占画布 31.6%，与 contain 面积比一致）；切回 16:9 后画布 960×540、亮度 54，预设选择器与草稿结构均还原（`dirty` 为结构比较，回切后不脏），未保存草稿、未写节点。随后在播放中重复同一预设往返切换（每次停留 350ms）：40 次逐帧亮度采样最小 18、最大 54、0 黑帧；两次新尺寸的首个绘制操作均为 5 参数 `drawImage(CANVAS)`，随后才由 `drawImage(VIDEO)` 接管，播放未中断，切回后预设与画布尺寸还原。控制台无错误（仅既有 React Flow attribution warning 与临时测量产生的 `willReadFrequently` warning）。未验证：长时间停滞 seek 在真实浏览器中的 `seeked` 后校正（后台标签页暂停解码，当前由单测覆盖）；用户验收待进行；commit/push 未执行。

2026-11-17 10.14 独立只读对抗审查（范围 `preview/engine.ts` 与 `engine-preview.test.ts`，规格轴 + 正确性轴）完成。规格轴 4 项发现均为测试覆盖缺口或非缺陷：3 项确认并已补齐回归用例——① 两处暂停态在途 seek 补写后，目标帧未到达保留上一帧、到达后整帧绘制；② 预取槽保持 next 角色但片段 `in` 变化时重新定位，`in` 未变不重复打断预取；③ 播放中 `readyState = 1` 且未在 seek 时保留上一帧，恢复后继续绘制（固定 `visualFrameReady` 的 `readyState` 门控）。暂停态补测断言的是端到端「`seeked` 后应用并绘制」；`seeked` 监听内的 `schedulePausedFrameDraw()` 调用被暂停轮询帧掩盖、属行为冗余，未单独固定。第 4 项（播放态停用目标时间容差）经变异验证为等价变异体：播放循环同一帧先经 `applySlotTimes` 发起 seek，写入会同步置 `seeking`/降 `readyState`，或返回 `false` 表示已在 seek，门控均先在前置分支返回，容差不产生可观察差异，未添加人为构造用例。正确性轴报告 2 项本任务范围外的既有问题：① `prepareAudio` 在 `resume()` await 期间 dispose 的空引用——经对抗验证在 Chrome 157 实测被反驳：dispose 关闭同一 AudioContext 后，待定 `resume()` 以 `InvalidStateError` 拒绝并进入既有 catch，`play()` 由既有 `disposed` 守卫静默返回，调用方也有 catch，不构成缺陷；② `connectAudio` 建源失败时把 `audioGraphAvailable` 置 `false`，使 `clockNow()` 在播放中从 AudioContext 时钟切到 `performance.now()`，而锚点仍为音频时基，首帧 `getTime()` 跳到页面运行时长并立即判定结束（规则 5.10 的静默降级变成中断播放）——已验证为真实缺陷；用户回复「修复缺陷」后已修复（见下一段）。补齐测试后自动化（串行）：engine 24 用例、timeline 15 文件 218 用例单 worker、web `tsc --noEmit`、变更文件 ESLint 均通过。未验证：时钟域缺陷未做真实浏览器或单测复现（仅代码路径与对抗验证确认）；长时间停滞 seek 在真实浏览器中的 `seeked` 后校正；用户验收待进行；commit/push 未执行。

2026-11-17 用户回复「修复缺陷」，修复对抗审查确认的时钟域缺陷（范围 `preview/engine.ts` 与 `engine-preview.test.ts`，规则 5.2/5.10，不改 10.14 的两项残留）。根因：`clockNow()` 在 `audioGraphAvailable` 翻转时切换时基，但播放锚点仍停留在旧时基；`connectAudio` 建源失败发生在 `play()` 锚定之后，首帧 `getTime()` 跳变两个时钟的起点差并直接判定结束。修复：新增唯一入口 `setAudioGraphAvailable`，所有可用性切换先按旧时基取当前 `timelineTime`，再切换标志并在播放中重设 `pausedTime`/`anchorTimeline`/`anchorClock`；`prepareAudio` 与 `connectAudio` 的写入统一经该入口，不在调用点重复重锚。测试：新增「音频建源失败切换时钟时基后继续播放，不误判结束」（AudioContext 替身：音频时钟 0 起、`performance.now` 1000s，`createMediaElementSource` 固定抛错；断言 `onEnded` 未调用、播放态保持、`getTime()` 仍为 1）；变异验证：仅删除重锚两行，该用例失败，恢复后通过。自动化（串行）：engine 25 用例、timeline 15 文件 219 用例单 worker、web `tsc --noEmit`、变更文件 ESLint 均通过。未验证：未在真实浏览器复现建源失败路径（该失败难以自然触发，回归由替身覆盖）；用户验收与 commit/push 待进行。

2026-11-18 10.15 起草（起草时状态「待确认」，同日经用户确认更新为「已确认」；未改业务代码、未新增依赖/迁移/路由、未提交）。用户对照即梦时间线截图提出：即梦轨道视频缩略图更像雪碧图，且预览窗口（如 9:16）与当前实现不同。只读调研结论：即梦不是雪碧图，而是按源时间逐块解码的胶片（块高 56px（全屏）/84px（节点）/缺省 64px、块宽 = 高度 × 媒体比例、`displayTileWidth = max(tileWidth, span/63)`、视口存在时 `span = min(clipWidth, 3×viewportWidth)` 且左右各 1 个视口 overscan、`CanvasSink.canvasesAtTimestamps`、解码高 64×DPR、JPEG 0.72、blob URL、共享缓存、`IntersectionObserver` 256px、失败回退海报）；预览画框由 `ew(compositionAspect, containerAspect)` 填满预览区一条边，合成比例默认取首个视觉片段。当前实现为单张服务端首帧海报（`?w=`）拉伸，预览 backing 固定 960 长边、无 DPR、舞台 `p-4`，因此 16:9 大预览区分辨率不足，9:16 默认仍是 16:9 画幅。10.15 提出客户端胶片（63 块/64px 解码高/64 MiB 缓存/并发 1/可见才解码/不新增服务端任务）与预览画框自适应（2560 长边/4 MP/DPR 2、新增 5 个比例预设、首个视觉片段一次性匹配）。已识别需修订的既有条款：2.7 四预设、5.8/10.8.4.5 不做胶片、10.8.1.2 非目标、10.3.6 禁止面板开合改变画布像素尺寸、验收 17 的预览高度、技术影响与 Spec 关系；另发现 2.7「预设切换清空图片预览缓存」当前未实现，纳入 10.15.4.1.6 一并修正。确认事项、证据与未验证项见 10.15.10/10.15.11。2026-11-18 对抗审查后修订（结论不变）：修正胶片解码宽高比与单次裁切、导出期胶片卸载/恢复、画框/backing 契约与图片重钉、图片 `?w=` 档位/源宽封顶/缓存清空、自动匹配批次与并列总序、导出码率显式映射、台账现状与证据口径。2026-11-18 用户确认 10.15：胶片采用客户端逐块解码、无服务端代理/雪碧图，其余按推荐值确认（10.15.10），状态更新为「已确认」；未改业务代码、未实现、未提交，实现与 commit/push 须另行确认。确认回写后经只读复核修正：解码宽高比改为整数取整容差断言、验收 9 的 `TimelineTracks` 引用改指 10.15.6.6/10.3.4/10.6.5、移除不存在的画布圆角项、第 9 节表同步 9 预设；状态不变。

2026-11-18 10.15 实现完成（工作区未提交，状态保持「已确认」，待用户验收；用户已确认胶片块高按实测 53px 修正）。实现：新增 `editor/filmstrip.ts`（块几何、采样 tick 与解码尺寸纯函数）、`editor/filmstrip-runtime.ts`（Mediabunny `Input`/`CanvasSink` 逐块解码、挂载级共享缓存与引用保护、64 MiB LRU、负缓存、全局并发 1、播放/页面隐藏门控、导出挂起清空与恢复、每源 300 秒仅累计实际工作耗时）、`editor/TimelineClipFilmstrip.tsx`（`IntersectionObserver` 256px 懒加载、装饰层与非交互 tile）；`TimelineEditor.tsx`/`operations.ts` 接入首个视觉片段画幅自动匹配（仅唯一新增可视片段生效，默认 1920×1080，同一提交/撤销）；`preview/frame.ts` 提供 `containRect`/`previewFrameRect`/`previewBackingSize`（DPR 上限 2、长边 2560、4 MP），`preview/engine.ts` 按画框调整 backing、120ms 防抖、画幅/尺寸变化后始终同步槽位并在暂停时补绘、画幅切换清空图片缓存（`TimelineImageCache.clear()` 非终态）且图片 `?w=` 档位按 backing 宽度取档，`export/render.ts` 复用 `containRect`；9 个预设与导出码率显式映射（720p 2.5 Mbps，其余 1080 档 3.5 Mbps）；删除死代码 `findTimelinePreset`。审查后修复 9 项缺陷：单源预算按墙钟计（闲置/暂停也计入，改为仅累计打开/解码/编码耗时）、单块解码抛错后剩余块静默结束（按剩余 tick 重建迭代器）、超时清理先等待 `iterator.return()` 再释放 `Input`（改为先 `dispose` 再非阻塞结束迭代器）、批量上传自动匹配丢弃未知尺寸条目而误判唯一可视片段（按新增可视片段含 null 计数）、播放/页面隐藏门控晚于打开源、源级负缓存跳过已缓存块、导出挂起恢复沿用旧可见状态、块高 56px 与内容盒实测 53px 不符（约 5% 纵向裁切）、`clearImageCache()` 后旧背景请求仍落地且同尺寸 `setFrameSize()` 不同步（改为只清空 + 无条件同步/暂停补绘）。自动化（串行）：web 全量 Vitest 单 worker 257 文件 / 2229 用例通过；最后一次取消守卫回退后复跑 runtime 12 用例、web `tsc --noEmit` 与变更文件 ESLint 通过。真实浏览器走查（Chrome + 签名 MinIO 源）：两片段共享缓存键只解码一次、播放中暂停新解码、裁剪换代、导出挂起时 tile=0 且预览视频=0、取消后 634ms 内重新解码且旧 blob URL 已失效；4 种视口下 contain 几何、DPR2 backing 2560×1440、修正后 tile 94×53 CSS（自然 114×64）符合预期。未实现/未验证：同一缓存键的在途任务单飞与引用计数取消（10.15.3.3.4/3.3.5）未实现，当前同键并发订阅各自解码、片段离开即取消本任务；胶片 150ms 缩放防抖、DPR 重新注册、页面隐藏后的缓存保留、浮动副本不排计划、`TimelineEditor` 的 `ResizeObserver`/120ms 防抖/撤销接线无自动化用例；走查画布留有验收导出的输出节点；用户验收与 commit/push 未进行。

2026-11-18 用户反馈修复（10.15，状态保持「已确认」，待用户验收；工作区未提交）：调整/裁剪轨道片段后胶片缩略图发生变化，而即梦保持已有块不变、只隐藏同源尾部块（例如 10 秒裁到 5 秒）。根因：旧实现以 `clip.in + (left / clipWidth) × (clip.out - clip.in)` 做片段相对采样，左侧裁剪会整体平移所有采样点；末块又按片段剩余宽度缩窄，右侧裁剪会改变该块的 `object-cover` 裁切；在 63 块密度下限生效时 `displayTileWidth` 随 `clipWidth` 变化，整段重采样。修复 `editor/filmstrip.ts`：改为以源时间 0 为原点的栅格采样（第 `i` 块源时间 = `i × displayTileWidth / pixelsPerSecond`，`pixelsPerSecond = clipWidth / (clip.out - clip.in)`），块宽恒为 `displayTileWidth`、两端由片段容器裁剪；tick 向下取整且只做 `firstPlayableTick` 下钳制，右侧裁剪不再改变保留块的 tick、相对源位置与块宽；块数按与片段范围相交的栅格索引、源帧数与 63 上限计算。同步更新 10.15.1/10.15.2.2/10.15.2.5/10.15.3.2/10.15.3.3.6/验收 51/52/10.15.11 的裁剪映射，明确不再「只在 clip.in..out 内采样」。回归：`filmstrip.test.ts` 新增右侧/左侧裁剪不重采样用例，1 帧片段仍只排 1 块、采样该帧且不拉伸；`filmstrip-runtime.test.ts` 覆盖相邻片段因源栅格共享缓存 tick、播放中只显示缓存不新解码。自动化（串行）：timeline 21 文件 267 用例（单 worker）、web `tsc --noEmit`、变更文件 ESLint 均通过。未验证：web 全量 Vitest、真实浏览器裁剪复验；63 块密度下限生效（如 9:16 10 秒片段在 200 px/s 时）时 `displayTileWidth` 仍随片段宽度跨过阈值而重排，属整段均匀采样方案的已知边界（10.15.7）。用户验收与 commit/push 未进行。

2026-11-18 10.15 对抗复核修复（状态保持「已确认」，待用户验收；工作区未提交）：只读对抗审查确认 `editor/TimelineClipFilmstrip.tsx` 的 `IntersectionObserver` 回调以 `entries.some((entry) => entry.isIntersecting)` 判断相交；观察器只观察自身一个节点，但主线程长任务打断时同一节点可在一批回调中累积多条记录（如 `[true, false]`），`some` 会停留在较早的 `true`，片段最终已离屏却保持可见态，且观察器不会再产生纠正回调——tile 不卸载、订阅与缓存引用不释放、已排队任务继续解码离屏块，违反 10.15.3.3.3。修复为取该批最后一条记录的 `isIntersecting`（无记录时不改状态），并补多记录批次回归：挂载后 `[true, false]` 不订阅，`[false, true]` 订阅并显示 tile，再 `[true, false]` 立即卸载并释放订阅。自动化（串行）：`TimelineClipFilmstrip.test.tsx` 6 用例、胶片相关 3 文件 29 用例、web `tsc --noEmit`、变更文件 ESLint 均通过。未验证：真实浏览器中同节点多记录批次的时序复验；用户验收与 commit/push 未进行。

2026-11-18 10.15 复核残留修复（状态保持「已确认」，待用户验收；工作区未提交）：① 单块预算按 10.15.3.3.6 恢复为「解码 + JPEG 编码」合计量：`filmstrip-runtime.ts` 在解码前记录块起始时间，编码超时取剩余预算（下限 1ms），编码超出剩余预算按单块超时处理（停止本任务并写源级负缓存）；单源 300 秒预算在任务结算时同样复核，末块工作把累计耗时带过 300 秒时标记该源本次挂载不可用。新增回归：解码占用 4.9 秒后编码不再获得独立 5 秒、超时后同源新片段不再解码；末块跨过 300 秒后结算仍标记源不可用。② `filmstrip.ts` 中无外部引用的 5 个常量去掉 `export`（`FILMSTRIP_LOGICAL_DECODE_HEIGHT`、`FILMSTRIP_MAX_DPR`、`FILMSTRIP_CLIP_INSET_Y`、`FILMSTRIP_TRACK_BORDER_Y`、`FILMSTRIP_CLIP_BORDER_Y`），仅保留模块内部使用。自动化（串行）：胶片相关 3 文件 31 用例、web `tsc --noEmit`、变更文件 ESLint 均通过。未验证：真实浏览器中的慢编码/超时路径；用户验收与 commit/push 未进行。

2026-11-21 未提交代码只读审查修复（状态保持「已确认」，待用户验收；工作区未提交）。按用户要求检查全部未提交代码的 bug、死代码与不必要的向后兼容，确认并根因修复：① 媒体编辑面板（含时间线）打开时画布 paste 监听仍接管剪贴板，现与 keydown 同样以 `isMediaEditorOpen()` 让出；② `removeNodes` 在同一批原子更新中清空 `timelineNodeId`，使 `TimelineEditorHost` 直接卸载、7.7 删除提示路径永不执行，现删除节点时保留该键（新增派生常量 `NODE_UI_STATE_KEYS_CLEARED_ON_REMOVE`），并删除编辑器内已不可达的删除 effect；③ 标尺/播放头拖动未纳入共享窗口指针会话，拖动中 Escape 会关闭编辑器，现进入会话时通知父级 `onDragActiveChange(true/false)` 并支持 Escape 取消；④ 轨道头静音按钮 pointerdown 冒泡导致点击静音顺带选中轨道，现单元格忽略按钮内目标；⑤ Radix 菜单项角色（`menu`/`menuitemradio`/`menuitemcheckbox`/`option`）未纳入快捷键目标，已补齐并同步 10.8.3.7；⑥ 批量上传共用单一 `afterClipId` 锚点，音频片段插入后覆盖可视锚点、后续可视片段回到播放头落点，现抽出纯函数 `addTimelineSourceBatch` 按「可视 / 音频」分别续接（10.11.2.1）；⑦ `muted:false` 与缺省不等价，静音再取消仍判脏，现 `timelineDataEquals` 比较前归一化；⑧ 导出按钮禁用时无可读原因，现 `disabledReason` 与导出计划 reason 同源并写入 `aria-label` + Tooltip；⑨ 导出图片预检按原图尺寸解码，现按 ≤256 长边小码解码（6.1）；⑩ 预览图片缓存离开活动窗口不释放，现 `pruneUnpinned()` 立即 `close()`（10.15.4.1.6）；⑪ 上传 relay XHR 未接收会话/调用方 signal，现统一经 `withSessionSignal` 合并并传入；⑫ 收口重复实现（`totalClipCount`、`isAbortError`、`throwIfAborted`、`withSessionSignal`）并删除死导出与重复 union 分支；⑬ 时间线卡片封面改用共享 `ResolvedImage`（签名刷新与失败回退）；⑭ 导出失败按 7.1 改用通知组件。自动化（串行）：web `tsc --noEmit`、变更文件 ESLint 0 error、定向 9 文件 198 用例与全量 web Vitest 单 worker 263 文件 / 2290 用例全部通过。未修复的已知缺口（需 Spec 决策）：B1 图片 `?w=` 的 403/429/503 未区分（见本文件 2026-11-17 条目）；C5 胶片同键在途任务单飞与引用计数取消未实现（10.15.3.3.4/3.3.5）。未验证：上述行为未做真实浏览器复验；用户验收与 commit/push 未进行。

2026-11-21 B1 图片失败分类重试实现（接上条未修复缺口，状态保持「已确认」，待用户验收；工作区未提交）：用户确认采用「实现分类重试」。实现：`preview/image-cache.ts` 区分终态 / 过载 / 签名失效——signed 分发 403/404 强制重描述一次并重取一次；429/503 按 `Retry-After`（缺省 500 ms 起指数退避，单次自动等待上限 10 秒）同一加载周期最多 3 次尝试，耗尽后进入冷却（默认 30 秒，`Retry-After` 更长时按其时长），不写入终态失败键；其他非 2xx、网络/CORS、`createImageBitmap` 失败仍为终态且同一实例不重试。重试等待可被条目驱逐、`pruneUnpinned`、`clear()`、`dispose()`、画幅切换与外部 signal 中止；`hasPending()` 不计等待期，新增 `onSettled` 在周期结算时唤醒暂停态重绘。引擎新增 `busyStateOf` 分支与 `retryable` 错误标记，编辑器显示 `timeline.preview.sourceBusy` 且不把源加入 `failedSourceIds`。导出预检改用共享图片缓存（`load` 支持外部 signal），签名刷新与过载重试对预检/绘制同样生效；`Retry-After` 解析抽到 `lib/utils/retry-after.ts` 并由 API 客户端复用。Spec 同步 5.3、5.10、10.9.4.2 与新增 10.15.4.1.8。自动化（串行）：web `tsc --noEmit`、变更文件 ESLint 0 error、定向 image-cache/engine-preview 2 文件 41 用例、全量 web Vitest 单 worker 263 文件 / 2299 用例全部通过。未验证：真实浏览器下的 403 刷新、429/503 退避与冷却恢复、可重试提示呈现；用户验收与 commit/push 未进行。C5（胶片同键在途单飞与引用计数取消，10.15.3.3.4/3.3.5）仍为已知缺口。

2026-11-19 用户反馈修复（10.11.3.7 / 10.15.3.2.4，历史记录，其中「按裁剪前基线片段订阅 + 整层平移」已被 2026-11-28 方案 B 取代；状态保持「已确认」，待用户验收；工作区未提交）：用户指出拖动片段左右裁剪把手时轨道仍只剩一张拉伸缩略图（不是胶片），且预览画面不显示当前拖动边缘帧。根因：① `TimelineTracks` 的 `ClipBlock` 以 `!previewing` 条件在裁剪拖动期间卸载了被裁剪片段的胶片层，只剩 `ResolvedImage` 海报按 `object-cover` 拉伸整块；② 裁剪拖动只写本地 `TrimPreview` 渲染状态，从未把预览文档与边缘时间交给 `preview/engine.ts`。修复：① 可视裁剪拖动中被裁剪片段继续挂载胶片层，但按裁剪前基线片段订阅（`filmstripView`），右把手只由片段容器裁掉尾部块，左把手由 `TimelineClipFilmstrip` 新增的 `offsetPx` 把整层平移 `-(clip.in − 基线 in) × pixelsPerSecond` 露出新 `in` 起的源栅格窗口；拖动中不重建订阅、不触发采样，超出基线范围的外延区域露出海报，提交后按新几何重新订阅并补解。② `preview/engine.ts` 的 `setData` 增加可选时间参数，在新文档上一次完成布局、槽位与暂停定位；`TimelineTracks` 新增 `onTrimPreview` 端口，拖动中把裁剪预览文档与边缘帧时间（左=新 `in` 帧、右=新 `out` 前一帧）交给 `TimelineEditor` 的 `previewTrimEdge` 直接驱动预览引擎，提交/取消时恢复草稿文档与播放头所在帧，播放头与标尺本身不移动。回归：`TimelineClipFilmstrip.test.tsx` 新增「平移不重建订阅或丢失已显示块」；`TimelineTracks.test.tsx` 新增「右把手保持胶片挂载与基线订阅并提交边缘帧时间」「左把手预览新 `in` 帧、取消恢复」；`engine-preview.test.ts` 新增 `setData(data, time)` 一次性定位（在途 seek 不重写、`seeked` 后按边缘帧补写）。自动化（串行）：timeline 21 文件 274 用例（单 worker）、web `tsc --noEmit`、变更文件 ESLint 均通过。未验证：真实浏览器裁剪复验（左右把手视觉、长片段 63 块密度下限下的平移/裁尾、向外延长区域的补解时机、拖动中快速来回的暂停 seek 收敛）；用户验收与 commit/push 未进行。

2026-11-19 裁剪拖动修复真实浏览器复验（历史记录，其中「胶片层保持基线块并整层平移」已被 2026-11-28 方案 B 取代；状态保持「已确认」，待用户验收；工作区未提交）：环境为本机 Chrome 的预览附着页（开发服务器 localhost:3000、开发库），画布 `mtxij9lscl5m0a` 的空时间线节点，从画布资产加入视频 `1/90/905dc42b…mp4`（11.5333s；24 px/s，片段宽 276.8px）；走查后放弃未保存草稿，画布仍为「空时间线」且保持已保存。右把手向左拖 120px（−5s）：片段保持 `data-trim-preview`，宽度 276.8→156.8px，胶片层仍挂载 3 块且 `left` 0/94.22/188.44px 不变、无整层平移，超出新宽度的尾部块由容器裁掉；预览画布指纹在解码完成后改变（600ms 采样仍是拖动前画面，约 2.5s 后稳定），提交后播放头保持在原位，并把播放头定位到边缘帧时间 6.5s（`out − 1` 帧）得到与拖动中完全相同的画布指纹（`77771900`），证明拖动中预览的就是拖动边缘帧；Escape 取消后宽度恢复 276.8px、无平移、预览回到播放头所在帧且编辑器保持打开。左把手向右拖 60px（+2.5s）：左缘 64→124px、宽度 156.8→96.8px、右缘固定，胶片层 2 块 `left` 0/94.22px 不变且整层 `translateX(-60px)`，预览指纹 `892ae0eb`；Escape 后左缘/宽度/平移与播放头帧全部恢复。再次拖动并提交后片段宽 96.8px、起于时间线 0（源 `in`=2.5s），把播放头定位到片段起点得到与拖动中相同的指纹 `892ae0eb`。环境备注：复验开始时页面仍持有改动中途编译的旧 chunk，裁剪时报 `onTrimPreview is not defined`；源码与开发服务器当前 chunk 均含该端口解构（`tsc` 也通过），整页重载后不再出现，属 HMR 旧模块实例而非代码缺陷；素材箱/画布资产的标签切换按 Radix `mousedown` 激活，自动化需派发指针事件而不是仅 `click()`。未验证：63 块密度下限下的长片段（本次片段只有 2–3 块）、向基线外延长时外延区海报与提交后补解的视觉时序、拖动中快速来回的暂停 seek 收敛、真实鼠标/触摸手势（本次用 window 指针事件驱动）、移动端；用户验收与 commit/push 未进行。

2026-11-19 编码回退修复的对抗审查修复（10.17.3/10.17.4，状态保持「已确认」，待用户验收；工作区未提交）：只读对抗审查确认两项与编码回退同源的缺陷并已修复。① 面板闸门与导出预检的探测参数仍分叉：`checkTimelineExportSupport` 以合成尺寸 + mediabunny 默认质量探测，而 `prepareTimelineExport`/`CanvasSource` 使用缩放尺寸 + 档位码率；编码器能力随尺寸与 AVC level 分档，可能在只有 720p 可编码时整体禁用导出，也可能让用户选择不可编码的档位。改为按 `TIMELINE_EXPORT_RESOLUTIONS` 逐档探测（`timelineExportDimensions` + `timelineExportBitrate` + `timelineVideoCapabilityOptions`）并返回可编码档位列表；`TimelineEditor` 记录该列表并经 `TimelineHeader` 传入导出设置，`TimelineExportControl` 只列可编码档位（1080p 不可用时回落到首个可用档位），确认导出仍由 `prepareTimelineExport` 按所选档位重新探测；`timelineVideoCapabilityOptions` 的码率质量改为必填并删除默认质量分支。② 编码调用点缺少回归防护：新增 `createTimelineVideoSource(canvas, videoBitrate)` 作为 `CanvasSource` 唯一构造入口，`render.ts` 改经工厂创建；新增 `architecture/timeline-export-encoding-contract.test.ts`（TypeScript AST 源码断言：`new CanvasSource` 只允许在 `export/encoding.ts` 一处、`canEncodeVideo("avc", …)` 调用点基线 2 且第二实参必须是 `timelineVideoCapabilityOptions(...)`、`hardwareAcceleration` 只允许引用 `TIMELINE_VIDEO_HARDWARE_ACCELERATION`、生产代码无 `prefer-hardware` 字面量，含扫描器自检）；`export-encoding.test.ts` 增至 5 用例（新增 mock `CanvasSource` 断言工厂构造参数即共享编码配置），`TimelineExportControl.test.tsx` 增至 4 用例（新增仅 720p 可编码时只列出 720p 并按其导出）。自动化（串行）：web `tsc --noEmit`、变更文件 ESLint 0 error、全量 web 测试单 worker 262 文件 / 2273 用例全部通过。未验证：档位受限（仅 720p 可编码 / 无档位可编码）仅由组件测试覆盖，未在真实浏览器构造；本次 UI 调整后未重走浏览器导出流程（编码回退本身的 headless/headful 真实导出已在上一段验证）；用户验收与 commit/push 未进行。

2026-11-20 用户界面调整（10.18，状态「已确认」，待用户验收；工作区未提交）：用户指出左侧素材卡片的 Tooltip 不必要、预览画布 1px 外框观感差。实现：`TimelineSourceBin` 的 `CardActionButton` 移除 `Tooltip`/外层禁用壳，直接输出带 `aria-label` 与禁用态的 `Button`（`aria-label` 仍含素材标签、动作与禁用原因；「已添加」角标与缺失警告图标保留为可见原因）；面板头部上传入口、时间轴工具栏等其它 Tooltip 不变；`TimelineEditor` 预览画布的 `ring-1 ring-white/15` 移除，保留 `block`，舞台 `bg-neutral-900` 与 contain/backing/导出口径不变。Spec 同步新增 10.18 并取代 10.8.2.7 的卡片 Tooltip 壳要求与 10.16.3/10.16.5 的描边条款。自动化（串行）：web `tsc --noEmit`、变更文件 ESLint 0 error、timeline 测试 25 文件 / 305 用例全部通过。真实浏览器复验（预览浏览器、开发库 Project 8 `mwhnr27fznay4q`，打开后未保存并关闭，画布仍为「已保存」）：预览画布 className 仅为 `block`、计算样式 `box-shadow: none`；素材卡片添加按钮只有 `aria-label`「添加 tmp-walk-video.mp4」，无 Tooltip 触发属性（无 `data-state`/`aria-describedby`），编辑器内 `role="tooltip"` 数量为 0；面板头部上传按钮仍为 Tooltip 触发（`data-state="closed"`）。未验证：hover 时的观感交互（工具提示消失已由 DOM 契约确认）；用户验收与 commit/push 未进行。

2026-11-20 追加（10.18.1，状态保持「已确认」，工作区未提交）：用户要求卡片名称的 `title` 提示也一并去掉；`AssetCard` 名称行移除 `title={label}`，保留单行截断；警告图标 `title` 不变。自动化（串行）：web `tsc --noEmit`、变更文件 ESLint 0 error、`TimelineSourceBin.test.tsx` 7 用例通过。真实浏览器复验（Project 8，打开后未保存关闭，画布仍为「已保存」）：素材卡片名称元素无 `title` 属性；轨道头等其它既有 `title` 不变。用户验收与 commit/push 未进行。

2026-11-20 原生 title 提示清理（10.19，状态「已确认」，待用户验收；工作区未提交）：用户指出轨道头默认提示「视频轨 1」等不需要，确有需要的信息改用 Tooltip。实现：`TimelineTracks` 抽出 `TrackHeadCell`，默认轨道名不输出原生 `title` 也不包 Tooltip，仅自定义名称以 Tooltip（`side="right"`）展示完整标签；`TimelineHeader` 非空标题改 Tooltip（`side="bottom"`），空标题回退「未命名时间线」无提示；`TimelineInspector` 片段来源名称改 Tooltip（`side="left"`）；`TimelineSourceBin` 缺失警告图标改 Tooltip（`side="top"`，保留 `role="img"`/`aria-label`，移除 `pointer-events-none`）；`TimelineEditor` 传输条两处警告改 Tooltip（`side="top"`）。新增架构测试 `timeline-native-title-contract.test.ts`（内建 DOM `title`/`setAttribute("title")` 源码断言，含扫描器自检）；组件测试覆盖默认轨道名无提示、自定义轨道名与截断标题/来源名称 Tooltip，并补卡片名称无 `title` 的既有验收断言。自动化（串行）：web `tsc --noEmit`、变更文件 ESLint 0 error、全量 web 测试 263 文件 / 2278 用例全部通过。真实浏览器复验（预览浏览器、开发库 Project 8 `mwhnr27fznay4q`，时间线节点 `l-GBAat7QkiUbND`）：默认轨道头无 `title`、悬停无 Tooltip，静音按钮 `aria-label` 仍为「静音 视频轨 1」；检查器改轨名为「主画面」后轨道头无 `title`、悬停 Tooltip 为「视频轨 1 主画面」；顶栏空标题回退「未命名时间线」无 `title`/Tooltip；关闭编辑器并确认「放弃修改」后画布仍为「已保存」。未验证：顶栏非空标题、检查器来源名称与传输条两处警告的 Tooltip 仅由组件测试/源码契约覆盖（浏览器未构造对应状态）；用户验收与 commit/push 未进行。

2026-11-21 未提交代码复查根因修复（状态保持「已确认」，待用户验收；工作区未提交）。按用户要求「根因修复全部」处理两轴只读审查确认的 6 项问题：① 时间线文档 ID 唯一性校验顺序（2.2）：`model.ts` 解析轨道时先占用轨道 ID 再解析片段，此前片段解析会把自身 ID 加入同一集合、轨道 ID 到片段解析后才加入，片段因此能复用自己轨道的 ID；删除轨道返回前的两处重复 `ctx.ids.add`，新增视频轨/音频轨两条回归用例（片段 ID 等于本轨 ID 必须整文档拒绝，reason `tracks`）。② 删除不可达死代码：`export/plan.ts` 失败原因联合删除 `missing-source`（导出预检始终遍历全部源，任一源不可用即整体失败），同步删除 `TimelineExportErrorCode` 同值错误码与 zh/en `timeline.export.missing-source`。③ 删除 `renderAudioChunk` 死分支 `track.muted ? 0 : …`：`audible` 过滤已排除静音轨，增益只需 `track.volume × clip.volume`。④ 导出预检补齐图片实际宽高核对（3.5）：`verifyImageSource` 解码前用 `loadMediaDimensions` 读取图片自然尺寸，与文档 `source.width/height` 不一致按 `source-decode` 失败；`lib/utils/image-utils.ts` 的 `loadMediaDimensions` 增加可选 `AbortSignal`，取消时立即以 `{ w: 0, h: 0 }` 结算并清理媒体元素，避免取消后仍等待最长 10 秒超时。⑤ 导出图片位图生命周期（6.4）：`VisualState` 记录 `imageKey`（视频状态为 null），渲染每帧结束按当前活动图片键 `setPinned` 后 `pruneUnpinned()`，离开活动窗口的位图立即 `close()`；渲染结束/取消的 `finally` 清空钉住并关闭全部位图，不再等到导出缓存 `dispose()`（轨道上限为 2 视频轨，活动图片键至多 2 个，不会触发全部钉住而拒绝新条目）。⑥ `checking` 导出能力检测态的禁用原因（6.12）：此前检测中按钮禁用但 `exportDisabledReason` 为 null；现与 `unsupported`、导出计划 reason 同源，新增 zh/en `timeline.export.checking`。复核中另确认并驳回上一轮审查的两项误报：`canonicalTrack`/`filterTrackClips` 的同构三元分支是判别联合数组收窄所必需（折叠为 `map`/`filter` 会 TS2322，已用临时实验验证）；`TimelineSourceBin` 的无依赖 effect 为有意设计。自动化（串行）：web `tsc --noEmit`、变更文件 ESLint 0 error、定向 model/export-plan/timeline-keys/TimelineExportControl/image-cache 5 文件 70 用例、全量 web Vitest 单 worker 266 文件 / 2330 用例全部通过。未验证：图片宽高不符、导出位图按活动窗口释放、`checking` 禁用原因均无渲染级自动化用例（仓库无 render 集成测试），未做真实浏览器复验；用户验收与 commit/push 未进行。C5（胶片同键在途单飞与引用计数取消，10.15.3.3.4/3.3.5）仍为已知缺口。

2026-11-21 未提交代码复查清理（状态保持「已确认」，待用户验收；工作区未提交）。按复查结论根因处理 3 项：① 无调用方导出去 `export`：`model.ts` 的 `isTimelinePresetSize`、`operations.ts` 的 `trackEndTicks`、`preview/frame.ts` 的 `PREVIEW_MAX_DPR` 均只在本文件使用（web/AGENTS.md 八.2.3）。② 布局换算辅助函数收口：删除仅测试引用的 `clipEndTicks`（等价于 `layout.endTick`）；`clipEnd` 改由 `export/render.ts` 的音频分块窗口复用，`clipContainsTime` 改由 `preview/engine.ts` 的槽位同步、逐帧绘制与可绘制判定三处复用，删除三处重复的 `tick >= startTick && tick < endTick` 谓词；`sourceTimeAt` 原本已由预览/导出复用。③ `TimelineEditor` 的 `formatByteLimit` 回退改用 `TIMELINE_EXPORT_PRODUCT_MAX_BYTES`，删除硬编码 "100 MB" 字面量。回归：`model.test.ts` 的 ticks 断言改为直接读取 `layout.endTick`，其余断言不变。自动化（串行）：web `tsc --noEmit`、变更文件 ESLint 0 error、定向 model/engine-preview 2 文件 66 用例、全量 web Vitest 单 worker 266 文件 / 2331 用例全部通过。未验证：本次为等价清理，未做真实浏览器复验；用户验收与 commit/push 未进行。

2026-11-21 未提交代码复查清理（导出面，状态保持「已确认」，待用户验收；工作区未提交）。按复查结论删除 14 个无外部调用方的导出（web/AGENTS.md 八.2.3），改为模块内私有：`operations.ts` 的 `updateTrack`、`export/render.ts` 的 `readTimelineExportLimit`、`export/plan.ts` 的 `TIMELINE_EXPORT_CHUNK_SECONDS`、`editor/filmstrip.ts` 的 `filmstripTileGeometry`、`editor/geometry.ts` 的 `TIMELINE_FIT_PADDING_PX` / `TIMELINE_FIT_MIN_SPAN_SECONDS` / `TIMELINE_FOLLOW_EDGE_PX` / `TIMELINE_SEEK_MARGIN_PX` / `TIMELINE_SNAP_THRESHOLD_PX`、`model.ts` 的 `TIMELINE_MAX_LABEL_BYTES` / `TIMELINE_MAX_LABEL_CHARS` / `TIMELINE_MAX_TRACK_NAME_BYTES` / `TIMELINE_MAX_TRACK_NAME_CHARS` / `TIMELINE_MAX_ID_LENGTH`；全仓 grep 确认无测试或跨模块引用，无需修改调用方。自动化（串行）：web `tsc --noEmit`、变更文件 ESLint 0 error、定向 geometry/model/operations/filmstrip/export-plan/engine-preview 6 文件 160 用例、全量 web Vitest 单 worker 266 文件 / 2331 用例全部通过。未验证：纯导出面清理，无运行时行为变化，未做浏览器复验；用户验收与 commit/push 未进行。

2026-11-21 C5 根因修订与实现（用户回复「修订并实现」，状态保持「已确认」，待用户验收；工作区未提交）：10.15.3.3.4/3.3.5/3.3.6、10.15.5.4、10.15.7 改为「源会话（`SourceSession`）+ 键级 `TileRequest` 等待者集合 + 全局单并发调度」；明确同键在途单飞与结果广播、零等待者微任务结算、运行中取消丢弃、`Input` 会话级所有权、`insert` 返回规范 URL、缓存饱和时请求保持等待并在引用释放/新订阅后唤醒、显示尺寸/首帧与单源预算跨 `Input` 重开保留、迭代器抛错按键重建、全失败判定按源挂载范围、300 秒末块终检，以及导出挂起「运行时冻结 → 片级 tile 保持可见但退订 → 解冻后按新相交回调恢复」的顺序（此历史记录中的旧顺序现由 10.15.3.3.3、10.15.5.4 取代）。实现：`filmstrip-runtime.ts` 改为源会话持有 `Input`/轨道/元数据/预算/负缓存，每个缓存键至多一个在途请求并由等待者集合驱动投递与取消，全局单并发泵逐块调度；缓存引用按条目身份管理，饱和请求保持等待、不写负缓存；失败结算区分「仍有等待者 → 键级负缓存」与「等待者归零 → 按中止丢弃」。只读对抗审查（生命周期/调度/缓存/Spec 四视角）提出 5 项（其中 2 项为同一全失败问题、1 项为测试断言补强），均已在实现中按根因处理；修复后对 3 项重点问题逐项复核，均判定当前代码不再成立（调度视角无发现）。修复内容：① 全失败判定只在计划时求值 → 改为解码结算后按 `failedTiles`、无成功块且无等待者判定并标记源不可用；② 取消后的在途失败仍写键级负缓存 → 全部解码/空帧/编码失败路径统一 `failOrDiscard`，零等待者按中止丢弃（超时仍按 10.15.3.3.6 记源级负缓存）；③ 可见性用事件缓存快照，惰性监听会漏掉首个订阅前的隐藏事件 → `isActive()` 实时读取 `document.visibilityState`，监听只负责恢复可见时唤醒；④ 饱和测试补充「请求仍在等待」断言，防止被丢弃或被负缓存后仍误通过。回归测试新增/覆盖：同源同 tick 单次打开、同键在途单飞与广播、单边退订续解、最后等待者退订取消且晚到块丢弃、同 tick 退订重订复用、跨几何会话共享、导出挂起取消与 epoch 丢弃（该旧顺序已由现行冻结语义取代，见 10.15.5.4）、全失败源不因新几何重开、零等待者失败不写负缓存、饱和请求保持等待、隐藏态订阅不打开源。自动化（串行）：web `tsc --noEmit`、变更文件 ESLint 0 error、`filmstrip-runtime.test.ts` 25 用例、全量 web Vitest 单 worker 266 文件 / 2342 用例全部通过。未验证：真实浏览器下的同源双片段单次解码、单边退订续解、导出挂起无在途、播放/隐藏闸门、63 块长片段与失败源海报；用户验收与 commit/push 未进行。

2026-11-23 10.21 素材卡片媒体悬浮预览实现完成（用户对照即梦素材卡截图确认「确认，开始实现」，状态保持「已确认」，待用户验收；工作区未提交）。Spec 新增 10.21；`TimelineSourceBin` 的本地 `AssetCard` 把 16:9 缩略图区域接入共享 `MediaHoverPreview`，标题、meta、添加/移除按钮、已添加角标、缺失警告与时长角标仍在触发边界之外；图片/视频且有 `src` 且无缺失警告时启用，音频、缺失源和无 `src` 不启用。未新增 hover 状态、Portal、访问地址解析或媒体解码逻辑，共享组件未改动。`TimelineSourceBin.test.tsx` 新增 2 例，锁定图片/视频接入、音频/缺失源不接入、角标与按钮保持原行为。自动化（串行）：web `tsc --noEmit` 通过；变更文件 ESLint 0 error；timeline 定向 26 文件 / 398 用例通过；全量 web Vitest `--maxWorkers=1` 267 文件 / 2408 用例通过。真实浏览器走查（预览浏览器 / 开发库 Test 项目 `mtxij9lscl5m0a`，打开已有时间线节点；未保存、未新建数据）：素材箱 3 个可预览缩略图均带 `data-slot="hover-card-trigger"`，音频卡无触发；画布资产图片卡有触发，已添加角标仍在触发层内；键盘聚焦 600ms 后视频浮层为 `data-state=open`、`data-media-state=ready`、`visibility:visible`、`z-index:1001`，视频 720×1280、readyState 4、autoplay/muted/loop；图片浮层同源加载 `?w=400`（自然宽 400、高 711），浮层位于卡片右侧且不与卡片操作行重叠；关闭后浮层数目为 0；浮层打开时焦点移到添加按钮可聚焦且按钮可点击，预览不拦截操作。已验证截图：画布资产图片预览浮层显示在素材栏右侧并覆盖在编辑器之上。未验证：鼠标 hover 的真实指针路径（走查用键盘聚焦与合成焦点事件触发，本预览环境未可靠发送物理鼠标 hover）、请求时序的逐条网络证据（只确认浮层打开后才出现 `?w=400`/原视频 URL 且未悬停的卡未创建媒体元素）、缺失源与预览同时出现的视觉组合、240/280/360px 三档宽度与明暗主题的完整矩阵、编辑器卸载后残留监听的内存级证据。即梦调研会话补充证据（只读、未改文件）：当前线上账号的「画布资产」面板有 4 张卡（1 音频 + 3 图片，约 160×90，两列）；图片卡为 360×360 签名缩略图，音频卡为波形。真实鼠标移到图片卡后仅确认 hover 蒙层 opacity 从 0 变为约 0.04，`timeline-fullscreen-asset-add` / hover-overlay 的 DOM/CSS 存在；没有出现新浮层/tooltip，右侧大图 src 与 rect 均不变（约 x=1104,y=64,w=719,h=959），因此当前可访问卡片未复现「hover 切换右侧大预览」。该账号资产库/导入弹窗为空，用户截图只能作为静态证据。即梦侧未验证：hover 延迟、专用浮层位置/尺寸/动画/箭头、关闭逻辑，图片/视频/音频 hover 内容差异，视频是否自动播放/静音/循环；截图右侧大预览的折叠箭头是否由 hover 触发也未验证，可能与选中/检查器状态相关。本项目按用户明确的「复用左侧抽屉预览」落地，与即梦疑似固定右侧大预览不等价；资产弹窗未开启 hover，若以后加入需先确认与检查器共存的触发策略。用户验收与 commit/push 未进行。

2026-11-22 10.20 用户定位暂停与播放态漂移收敛实现完成（用户回复「修订并根因修复吧，即梦的的实现方式是没有问题的，如果你不确定你的修复方式可以根因解决，可以参考下即梦的方式」，状态保持「已确认」，待用户验收；工作区未提交）。修订：5.5/5.6、10.12.8.2、10.13.1.1/2.3、10.14.1.1/2 与新增 10.20 统一口径——用户显式定位先暂停，内部定位不暂停；播放态用「一帧容差 + ±10% 速率伺服 + 延迟补偿单飞重定位 + 120ms 冷却 + 缓冲不 seek」收敛。实现：`preview/engine.ts` 的 `seek()` 走独立停止路径（播放中或启动中先结束循环、暂停元素、作废启动请求，再按目标定位，不先按旧播放头补写中间 seek）；`pause()` 共用停止路径后按当前播放头重定位并调度暂停帧（修正速率伺服残余偏差），启动中定位不再释放预取槽；播放循环按新 `syncPlayingSlot` 处理漂移，媒体槽新增 seek 延迟 EWMA 与冷却字段，`seeked` 记录实际延迟、恢复绘制并进入冷却；`setPlaybackRate` 在暂停、定位、角色切换与缓冲期恢复 1 倍速；独立音频槽不参与速率伺服。`TimelineEditor.tsx` 的 `seek()` 同步 UI 播放态，`pausePlayback()` 不再因 `!isPlaying()` 提前返回以覆盖启动窗口。回归：`engine-preview.test.ts` 媒体替身增加 `playbackRate`，新增/改写 8 例——播放中定位先暂停、启动中定位作废播放请求、慢 seek 补偿与冷却后收敛（不再出现「seeked 后同帧再 seek」自锁）、缓冲期不 seek、视频速率伺服/音频不伺服、暂停时校正伺服残余、播放中 seek 保留上一帧，并删除原自锁用例。自动化（串行）：web `tsc --noEmit`、变更文件 ESLint 0 error、engine 35 用例、全量 web Vitest（266 文件 / 2348 用例，`--maxWorkers=1`）全部通过；`--singleThread` 运行出现跨文件 DOM 污染导致 9 文件 20 用例失败，单独/隔离重跑通过，属该模式的已知隔离差异，最终以 `--maxWorkers=1` 结果为准。真实浏览器走查（预览浏览器、开发库 Project 8 `mwhnr27fznay4q`）：播放中点击标尺跳到 7s，按钮立即从「暂停」变「播放」，播放头稳定停在 00:07:00，2s 后时间与按钮不变；画布指纹在定位后由解码继续更新但播放头/播放态不再推进；另测无 seek 的连续播放 2.2s，播放头由 00:02:07 → 00:04:10，8 次画面指纹全部不同，确认正常帧持续更新。未验证：真实浏览器中的慢解码/慢 seek 自锁场景（当前由 jsdom 可控媒体替身覆盖）、独立音轨播放的听觉连续性、明暗主题与该行为的完整矩阵；未读取即梦实现源码，采用用户确认的行为口径。用户验收与 commit/push 未进行。双轴只读审查后补充：① `playSlot` 的异步 `play()` 在用户暂停/定位后才 resolve 时，曾可能继续播放音频；现由播放会话 token 作废，迟到的 resolve 立即调用 `pause()`，新增回归用例。② 慢 seek 用例改为不手工制造收敛：冷却期由原生播放与速率伺服承接，超过 150ms 的残余偏差在冷却后由带 1s 实测延迟的单飞重定位收敛，断言目标含补偿值。③ 规范轴未发现硬违反、死代码或兼容层，提出的字段封装/命名/重复分支均为判断性重构建议，本轮未做（避免过度抽象）；Spec 轴提出的音轨听觉连续性、组件测试与真实慢解码仍未覆盖，保持为未验证项。

2026-11-22 未提交代码审查根因修复（状态保持「已确认」，待用户验收；工作区未提交）。按双轴只读审查确认的问题逐项根因处理：① `TimelineEditor` 预览引擎 effect 移除 `t` 依赖，翻译函数经布局阶段的 `tRef` 提供最新值，语言切换不再销毁/重建引擎；② 时间线剪贴板解析收口——`parseCanvasClipboard` 只在 `normalizeClipboardNode` 解析一次，`collectSelectionSnapshot` 在复制/创建副本边界解析并规范化一次，`pasteNodes` 删除重复解析，损坏文档在复制边界拒绝且不写内部剪贴板；③ 中止原因与检查收口——`lib/file-access/abort.ts` 新增 `abortReason`，`source-probe` 与 `client-video` 改用共享 `throwIfAborted` 并删除本地 `ensureNotAborted`；④ `acceptsOutput`/`nodeAcceptsOutput` 收回模块私有，`timelineCardSummary` 统一卡片与 Explorer 的封面、时长、片段数派生并 memo 化；⑤ 合同与状态修正——`CanvasSource` 1.61.4 无 duration 属性，输出时长由逐帧 `add` 的末帧时长决定；失败源明确为「不绘制过期帧、保留黑底或其它可用层」；10.15 的已实现表述与「当前状态」顺序，以及 ledger/save/peaks 的未提交增量说明已同步。自动化（串行）：web `tsc --noEmit`、变更文件 ESLint 0 error、定向 5 文件 175 用例、剪贴板回归 46 用例、全量 web Vitest `--maxWorkers=1` 266 文件 / 2349 用例全部通过；`server/__tests__/utils/canvas-hashes.test.ts` 13 用例通过。未验证：真实浏览器中的语言切换重建、剪贴板 UI 与 Explorer 摘要；既有未验证项（独立音轨听觉连续性、慢解码/慢 seek、图片 403/429/503 真机等）不变；用户验收与 commit/push 未进行。

2026-11-23 10.22 素材卡片 shadcn 外观对齐实现完成（用户回复「确认，开始实现，可以新增 ui 文件」，状态保持「已确认」，待用户验收；工作区未提交）。Spec 新增 10.22；新增共享 `web/src/components/ui/badge.tsx`（`cva` 变体：主题态与 `bg-black/55 text-white` 媒体叠层态，紧凑 `rounded-md`/`text-[10px]`/`leading-4`，`data-slot="badge"`）。`TimelineSourceBin` 的 `AssetCard` 改用 `Card` 作根容器（覆盖默认 `gap-6`/`py-6`/`shadow-sm` 为素材网格密度，保留 `group` 与 `focus-within` 可见态），16:9 媒体区保留 `rounded-md`/`object-cover`/音频图标，时长、`已添加`与缺失警告改为 `Badge`，操作时继续用 shadcn `Button` 叠在媒体右下角；操作区仍是 `MediaHoverPreview` 的兄弟节点，未进入 HoverCard 触发层。10.21 的启用条件、标题/meta/aria-label/禁用原因/Tooltip 规则与数据、上传、探测、预览引擎、导出契约均未改。组件测试新增 1 例，断言 Card 根、媒体 Badge、时长角标位于 hover 触发层内而添加按钮不在触发层内；既有音频/缺失源/已添加等用例不回归。自动化（串行）：web `tsc --noEmit` 通过；变更文件 ESLint 0 error；timeline 定向 26 文件 / 399 用例通过；全量 web Vitest `--maxWorkers=1` 267 文件 / 2409 用例通过。真实浏览器走查（预览浏览器 / 开发库 Test 项目 `mtxij9lscl5m0a`，未保存、未新建数据）：素材箱 4 张卡均为 `[data-slot="card"]`，卡片根圆角 10px、无阴影、主题 token 背景/边框，媒体区 16:9、圆角 8px、`object-cover`；3 个时长角标与 1 个音频卡均按既有类型渲染，时长角标 10px/`tabular-nums`/`bg-black/55 text-white`/16px 高且位于媒体左下；画布资产标签下出现 `已添加` 时该角标为 Badge。未悬停时操作 `opacity:0`/`pointer-events:none`；键盘聚焦添加按钮后 `opacity≈0.97`、`pointer-events:auto`，`elementFromPoint` 命中该按钮，按钮不在 hover 触发层内，卡片 `focus-within` 边框由 0.06 alpha 变为约 0.58 alpha；合成 `pointerover` 后缩略图预览 `data-state=open`、`data-media-state=ready`、`visibility:visible`，浮层打开与卡片外观共存。将素材面板宿主宽度临时设为 240/280/360px 并恢复：卡片宽 108/128/168px，三档均无面板或对话框横向溢出；截图确认两列卡片紧凑排布、角标与按钮不遮挡。明暗主题切换：卡片、媒体与角标计算色未变化（当前应用主题仍为深色），固定媒体叠层黑白对比保持不变。未验证：真实物理鼠标悬停路径（预览环境不可靠发送 hover，采用键盘聚焦与合成指针事件）、`已添加`/缺失警告同卡组合的真实视觉、浅色主题实际激活下的完整外观（本轮仅触发 class 而计算色未变化）、编辑器卸载清理与标签切换后的完整截图矩阵；用户验收与 commit/push 未进行。

2026-11-23 10.22 即梦素材卡外观重做实现完成（用户先补充两张截图及「指针是手、hover 右下角半透明黑底圆形加号」，随后回复「确认，开始实现」；同日进一步补充第三张截图，明确 hover 是卡片底部全宽半透明黑色渐变条、`+` 透明圆按钮叠在条上，已回写 10.22.1/4/5；状态保持「已确认」，待用户验收；工作区未提交）。10.22 已改写为「整卡即 16:9 媒体画布」口径，不再保留标题/meta 可见行；新增 `web/src/components/media/StaticAudioWaveform.tsx`，以 `useAudioPeaks` 绘制完整源的静态峰值 canvas，不创建媒体元素或 wavesurfer，波形颜色由调用方通过 `currentColor` 指定；`AssetCard` 根改为 `aspect-video cursor-pointer overflow-hidden rounded-[10px] p-0 border-0`，图片/视频全出血 `object-cover`，音频为固定深蓝灰底 + 亮青 `#009efa` 峰值波形，时长改为 `mm:ss`；`已添加`/时长/警告继续用 `Badge` 叠在媒体上，标签与 meta 改为 `sr-only`；添加/移除按钮改为同组圆形媒体遮层按钮（`+` 为 `bg-black/55 text-white`，移除为更小的半透明黑底），默认隐藏、hover/`focus-within` 显示，仍是 `MediaHoverPreview` 兄弟节点。保留按钮 `aria-label`、禁用原因、缺失警告 `role="img"`/`aria-label`/Tooltip、10.18 操作不包 Tooltip 与 10.21 的 hover 边界；面板默认宽度 280px 未改，卡片按 240–360px 网格自适应，不硬编码 160px。实现中发现并修复静态波形初次布局时序缺陷：canvas 在内联尺寸设置前读取 `getBoundingClientRect()`，曾以 271×136 的回退尺寸绘制并溢出卡片；改为 wrapper/canvas 分层 + `ResizeObserver` 后按容器实测尺寸绘制，复验 canvas 112×48。自动化（串行）：web `tsc --noEmit` 通过；变更文件 ESLint 0 error；`TimelineSourceBin` 定向 11 用例通过；全量 web Vitest `--maxWorkers=1` 267 文件 / 2410 用例通过（仍有既有 `UseFileAccessUrl` act warning，不影响结果）。真实浏览器走查（预览浏览器 / 开发库 Test 项目 `mtxij9lscl5m0a`，未保存、未新建数据）：卡片根计算样式 `aspect-ratio:16/9`、`cursor:pointer`、`overflow:hidden`、`padding:0`、`border-width:0`、`border-radius:10px`；280px 面板下卡片 128×72，临时 240/280/360px 下分别 108×60.75 / 128×72 / 168×94.5，均为 1.778 且无横向溢出；可见 DOM 无标题/meta 行，仅保留 `sr-only` 标签与片段数；时长为 `00:11`/`00:07` 等 `mm:ss`；音频卡为深蓝灰底、亮青 canvas 波形且尺寸 112×48；未悬停时操作条与按钮 `opacity:0`/`pointer-events:none`，键盘聚焦后 250ms 为 `opacity:1`/`pointer-events:auto`，`elementFromPoint` 命中添加按钮。底部操作条横贯卡片宽度，实测 128×21.59px（卡片高度的 29.99%），背景为 `linear-gradient(to top, black/0.55 0%, transparent 100%)`，按钮背景透明、前景白色、hover 反馈 `bg-white/15`、焦点环 `ring-white/70`，操作条与按钮均不在 hover 触发层内；合成 `pointerover` 后缩略图预览 `data-state=open`、`data-media-state=ready`、`z-index:1001`，预览打开时点击添加按钮仍命中按钮。截图确认两列全出血媒体卡、音频波形、底部渐变操作条与右侧圆形 `+`。未验证：真实物理鼠标 hover 路径（采用键盘聚焦与合成指针事件）、浅色主题实际激活后的完整外观（当前应用仍为深色）、`已添加` 与缺失警告同卡组合的真实视觉、编辑器卸载后的内存级清理，以及用户验收；commit/push 未进行。

2026-11-23 10.22 按钮统一与可见度增强（中间版本，已被同日「太丑了，与即梦对齐」反馈取代；工作区未提交）。按用户反馈处理：`CardActionButton` 删除 `variant` 分叉，添加与移除统一为 `size-6`（24px）、`text-white`、`ring-1 ring-white/40` 的透明圆按钮；图标统一 14px（`size-3.5`），hover 使用 `bg-white/15` / `hover:ring-white/60`，焦点环 `focus-visible:ring-white/70`；底部操作条增加 `min-h-7`（28px）下限，解决 240/280px 面板下按钮超出渐变条并被卡片裁切的问题。`TimelineSourceBin.test.tsx` 锁定两个按钮 `className` 完全一致、`size-6`、白色图标、ring、14px 图标、`min-h-7` 与 hover/focus 显隐。自动化（串行）：web `tsc --noEmit` 通过；变更文件 ESLint 0 error；`TimelineSourceBin` 定向 11 用例通过；全量 web Vitest `--maxWorkers=1` 267 文件 / 2410 用例通过（既有 `UseFileAccessUrl` act warning 不影响结果）。真实浏览器走查（预览浏览器 / 开发库 Test 项目 `mtxij9lscl5m0a`，未保存、未新建数据）：280px 面板卡片 128×72，操作条 28px，添加/移除均 24×24、同色 `rgb(255,255,255)`、1px 白色 40% 轮廓，图标 class 为 `size-3.5`；临时 240/280/360px 下操作条 28 / 28 / 28.34px，卡片 108×60.75 / 128×72 / 168×94.5，两个按钮均完整落在卡片内；键盘聚焦后操作条 `opacity:1`，控制台无 error。未验证：真实物理鼠标 hover 路径、浅色主题实际激活后的完整外观、用户验收；commit/push 未进行。

2026-11-23 10.22 操作按钮与即梦对齐（中间版本，已被同日「还是太丑了，不要对齐了，直接用一个无边框的圆吧」反馈取代；工作区未提交）。按即梦截图 16.png 像素测量（悬停卡片约 158×90，白色实心圆盘约 16×15、黑色加号，底部黑色渐变约占卡片高度 30%、底端约 50% 黑）重写 `CardActionButton`：外层 `Button` 为 `size-6`（24px）透明命中区、`rounded-full`、`bg-transparent p-0`、`hover:bg-transparent`，删除 ring 轮廓与 `text-white/80`，仅保留 `focus-visible:ring-white/70`；内层 `data-slot="card-action-disc"` 为 `size-4`（16px）`bg-white text-black` 实心圆盘；添加/移除图标统一 `size-2.5`（10px）黑色，两个按钮 `className` 完全一致。底部操作条改为 `h-[30%] min-h-6`、`pl-1 pr-0.5`、无下内边距的 `from-black/55 to-transparent` 渐变，默认隐藏、hover/`focus-within` 显示。`TimelineSourceBin.test.tsx` 同步锁定外层 `size-6`/透明/无 ring、内层 `size-4` 白色圆盘/黑色前景/10px 图标、添加与移除类名一致，以及操作条 `h-[30%]`/`min-h-6`。自动化（串行）：web `tsc --noEmit` 通过；变更文件 ESLint 0 error；`TimelineSourceBin` 定向 11 用例通过；全量 web Vitest `--maxWorkers=1` 267 文件 / 2410 用例通过。真实浏览器走查（预览浏览器 / 开发库 Test 项目 `mtxij9lscl5m0a`，未保存、未新建数据；期间会话过期后刷新重开时间线编辑器）：360px 面板下卡片 168×94.5，操作条 28.34px，添加/移除外层均 24×24、内层圆盘 16×16、圆盘背景 `rgb(255, 255, 255)`、图标黑色，键盘聚焦后操作条 `opacity:1`；缩放截图确认悬停卡片右下角为两个白色圆形按钮。补充 240/280/360 三档几何走查（临时收窄素材网格宽度，未改源码）：卡片 108×60.75 / 128×72 / 168×94.5，操作条 24 / 24 / 28.34px，添加/移除外层均 24×24、圆盘均 16×16 且背景 `rgb(255, 255, 255)`、前景黑色，三档两个按钮均完整落在卡片内；240px 档聚焦添加按钮后操作条 `opacity:1`、`pointer-events:auto`，`elementFromPoint` 命中按钮。未验证：真实物理鼠标 hover 路径、浅色主题实际激活后的完整外观、「已添加」与缺失警告同卡组合；用户验收与 commit/push 未进行。

2026-11-23 10.22 无边框圆形操作按钮实现完成（用户反馈「还是太丑了，不要对齐了，直接用一个无边框的圆吧，你设计一下」，即梦对齐废止；状态保持「已确认」，待用户验收；工作区未提交）。设计阶段以 3 个独立方案（scrim 融合、磨砂玻璃、工具级深色圆）并行评审、3 名评审一致选定「Scrim pocket」：单一 20px 无边框圆按钮（`size-5 rounded-full border-0 bg-black/40 text-white`），14px 白色图标 + 1px 黑色投影（`size-3.5 drop-shadow-[0_1px_1px_rgba(0,0,0,0.55)]`），以不可见 `after:-inset-0.5 after:content-['']` 把指针命中区扩展到 24px，布局尺寸保持 20px；操作条由 `gap-0.5 pr-0.5` 改为 `gap-1.5 pr-1`，保证两个扩展命中区之间保留 2px 非交互间隔。悬停 `hover:bg-black/60`，按下 `active:bg-black/65`，并用 `hover:text-white` 与 `dark:hover:bg-black/60` 抵消 ghost 变体残留的主题 token；键盘焦点为 `focus-visible:bg-black/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/90`（内嵌环避免被卡片圆角裁切）；禁用态 `bg-black/30 text-white/45`、`disabled:opacity-100`，并取消图标投影。删除内层 `data-slot="card-action-disc"` 白色圆盘；`aria-label`、禁用原因、无 Tooltip、移除确认流程与 `MediaHoverPreview` 兄弟边界不变。Spec 10.22 引言/4/5 与 `web/AGENTS.md` 九.2 例外同步改写为固定黑白媒体叠层口径。自动化（串行）：web `tsc --noEmit` 通过；变更文件 ESLint 0 error；`TimelineSourceBin` 定向 11 用例通过；全量 web Vitest `--maxWorkers=1` 267 文件 / 2410 用例通过。真实浏览器走查（预览浏览器 / 开发库 Test 项目 `mtxij9lscl5m0a`，未保存、未新建数据）：按钮 20×20、无内层圆盘，伪元素计算尺寸 24×24，`elementFromPoint` 在按钮上边缘外 1px 仍命中按钮；按钮背景 `oklab(0 0 0 / 0.4)`、前景白色、`border-width:0`、无 box-shadow，图标 14×14、投影 `drop-shadow(rgba(0,0,0,0.55) 0px 1px 1px)`；真实点击使页面获得焦点后，聚焦按钮背景变为 `oklab(0 0 0 / 0.6)`、box-shadow 为内嵌 2px `rgba(255,255,255,0.9)` 焦点环，操作条 `opacity:1`；禁用按钮为 `oklab(0 0 0 / 0.3)`、`rgba(255,255,255,0.45)`、`opacity:1`、图标无投影，`aria-label` 保留「已添加」原因；240/280/360 三档卡片 108×60.75 / 128×72 / 168×94.5，按钮均 20×20、伪元素 24×24，视觉间距 6px，按钮间隙中点为非按钮元素，右侧扩展命中区在卡片圆角附近仍可命中，三档均在卡片内。未验证：真实物理鼠标 hover 路径（走查以真实点击聚焦 + `focusVisible` 触发操作条与焦点环）、浅色主题实际激活后的完整外观、「已添加」与缺失警告同卡组合的视觉；用户验收与 commit/push 未进行。

2026-11-24 素材箱「已添加」角标实现完成（用户回复「加上」，状态保持「已确认」，待用户验收；工作区未提交）。按 10.22 引言与 3/5 的口径，`TimelineSourceBin` 素材箱卡片在 `clipCountOf(data, source.id) > 0` 时传入 `addedLabel = timeline.bin.added`，复用左上 `Badge`；`usage === 0` 不显示，避免每张卡都出现无信息量的标签。画布资产标签的「已添加」仍按 `src` 匹配素材箱显示，两者语义不同。`TimelineSourceBin.test.tsx` 新增 1 例：用 `placeSourceClip` 构造已使用源，断言 `Badge` 文案、`left-1 top-1` 位置与其位于 `MediaHoverPreview` 触发层内；默认素材箱无片段用例补 `queryByText("已添加") === null`。自动化（串行）：web `tsc --noEmit` 通过、变更文件 ESLint 0 error、定向 12 用例通过、全量 web Vitest `--maxWorkers=1` 267 文件 / 2411 用例通过。真实浏览器走查（预览浏览器 / 开发库 Test 项目 `mtxij9lscl5m0a`，打开已有时间线节点，未保存、未新建数据）：素材箱 4 张卡的左上均出现「已添加」角标，时长角标仍为 `mm:ss`，与底部无边框圆形操作按钮共存，控制台无报错。未验证：真实物理鼠标 hover 路径与浅色主题实际激活后的完整外观；用户验收与 commit/push 未进行。

2026-11-24 时间线分割图标替换实现完成（用户提供 16×16 填充 SVG，要求用于分割按钮；状态保持「已确认」，待用户验收；工作区未提交）。新增 `web/src/components/ui/icons/canvas/TimelineSplitIcon.tsx`：按提供路径以 `currentColor` 填充渲染双轨中间留空的分割符号，并保留 `data-icon="timeline-split"` 与 `focusable="false"` 口径，`AppIcon` 增加导出；`TimelineTracks` 工具栏分割按钮由 `ScissorOutlined` 改为 `TimelineSplitIcon className="text-base"`（`ScissorOutlined` 仍供 `DeletableEdge` 的连线切割入口使用，不删除）。Spec 10.8.3.2 同步记录该图标口径；`TimelineTracks.test.tsx` 在工具栏顺序用例中新增分割按钮 SVG 断言（`data-icon="timeline-split"`、`viewBox="0 0 16 16"`、`focusable="false"`、2 条 `path`）。自动化（串行）：web `tsc --noEmit` 通过，变更文件 ESLint 0 error，timeline 定向 2 文件 63 用例通过；原实现全量 web Vitest `--maxWorkers=1` 267 文件 / 2411 用例通过，补齐 SVG 属性与断言后单文件 51 用例通过，重跑全量 web Vitest `--maxWorkers=1` 亦为 267 文件 / 2411 用例通过。真实浏览器走查（预览浏览器 / 开发库 Test 项目 `mtxij9lscl5m0a`，打开已有时间线节点，未保存、未新建数据）：禁用态分割按钮尺寸 32×32，内部 SVG 16×16、`data-icon="timeline-split"`、`viewBox="0 0 16 16"`、`focusable="false"`、2 条填充 `path`，颜色与前景 token 一致；截图放大确认新图标位于撤销/重做之后、左切之前，形状与用户提供矢量一致。未验证：浅色主题实际激活后与禁用态的对比度；用户验收与 commit/push 未进行。

2026-11-24 10.8.3.2 左切/右切图标替换实现完成（用户提供两组 16×16 填充 SVG，要求分别用于左切/右切；状态保持「已确认」，待用户验收；工作区未提交）。直接重写既有的 `components/ui/icons/canvas/ClipCutLeftIcon.tsx` / `ClipCutRightIcon.tsx`，不再保留旧 24×24 描边剪刀+虚线视觉：两者分别保留 `data-icon="timeline-cut-left"` / `data-icon="timeline-cut-right"`、`focusable="false"`、`color="currentColor"`、`viewBox="0 0 16 16"` 与用户提供的 8 条填充路径；左切组变换为 `translate(12.7113 2.6667) scale(-1 1)`，右切为 `translate(2.6667 2.6667)`。调用方仍是 `TimelineTracks` 通过 `AppIcon` 导入，导出名与 `aria-label`/禁用原因不变，不新增重复图标模块。`TimelineTracks.test.tsx` 扩展工具栏顺序用例，锁定左右切 `data-icon`、`viewBox`、`focusable`、8 条 `path` 与镜像组变换。自动化（串行）：web `tsc --noEmit` 通过，变更文件 ESLint 0 error，`TimelineTracks` 定向 51 用例通过；本次替换后的全量 web Vitest `--maxWorkers=1` 267 文件 / 2411 用例通过。真实浏览器走查（预览浏览器 / 开发库 Test 项目 `mtxij9lscl5m0a`，打开已有时间线节点，未保存、未新建数据）：三个图标均 16×16、2/8/8 条路径，左/右组变换与源码一致，`currentColor` 填充一致；控制台中有一条历史 HMR 报错 `ScissorOutlined is not defined`，刷新后当前页面工具栏 6 个按钮与三枚 SVG 均正常渲染且无新增 error。未验证：浅色主题实际激活后与禁用态的对比度；用户验收与 commit/push 未进行。

2026-11-25 检查器音量控件统一 shadcn Slider 完成，2026-11-26 补充走查（用户要求「按建议改并验证」；状态保持「已确认」，待用户验收；工作区未提交）。按 10.8.5.7 第 7 条与 10.8.11 第 4 条，`TimelineInspector` 的片段/轨道音量由原生 `<input type="range">` 改为 `components/ui/slider`：内部以整数百分比 0–100 维护 draft，`onValueChange` 更新 draft，`onValueCommit` 才以 `pct / 100` 写入一步本地历史；键盘方向键走 Radix 单步提交，无变化点击不会卡住外部值同步，pointercancel 回退到外部值。共享 `components/ui/slider.tsx` 未修改。修复的工作流审查问题：初版只在 `onValueCommit` 清 `draggingRef`，Radix 对无变化 pointerdown/up 不触发 commit，会导致撤销/外部值更新被跳过；现以 `onPointerUp` 清标志、`onPointerCancel` 清标志并回滚 draft，补回归用例。自动化（串行）：`TimelineInspector.test.tsx` 新增 pointercancel 回归后定向 13 用例通过；`TimelineInspector.test.tsx` + `Slider.test.tsx` 此前定向 19 用例通过；全量 web Vitest `--maxWorkers=1` 271 文件 / 2471 用例通过（既有 `UseFileAccessUrl` act warning 不影响结果），web `npx tsc --noEmit` 与变更文件 ESLint 均通过。真实浏览器走查（预览浏览器 / 开发库 Test 项目 `mtxij9lscl5m0a`，打开已有时间线节点，未保存、未新建数据）：① 轨道音量 Thumb `aria-label="轨道音量"`、`aria-valuemin=0`、`aria-valuemax=100`、`aria-valuenow=56` 与可见文本 `56%` 一致；Root/Track/Range/Thumb 的计算 `cursor` 均为 `pointer`，注入 `data-disabled` 后 Root 计算 `cursor` 为 `not-allowed`；键盘 ArrowRight 后 `aria-valuenow`/文本变为 57 且「撤销」按钮由禁用变可用，说明提交一次历史。② 选中视频片段后检查器切换到「片段」，出现 `aria-label="片段音量"` 的 shadcn Slider，`aria-valuenow` 与百分比文本一致，检查器内无 `input[type="range"]`；真实点击滑杆中点使值从 100 变为 50，记录到 `pointerId=1`、`buttons=1/0`、`target=slider-range`，证明真实指针落点换算与 draft 更新可用。③ 1024×768 下 dialog `scrollWidth === clientWidth`，检查器音量区 `clientWidth === scrollWidth`，片段滑杆宽 231px、右边界 968 < 1024，无横向溢出；主音量滑杆按容器规则宽高为 0 而隐藏，播放/静音仍可用。④ 临时切换 `html.dark` 后 range/track 计算背景随主题反相、thumb 保持白底，`cursor` 仍为 `pointer`，浅色截图确认片段检查器与滑杆可见。未验证：真实连续指针拖拽全过程中的拖动中不提交、pointerup 提交与 pointercancel 恢复未获得可靠浏览器证据，仅由单测覆盖；`preview_eval` 合成 PointerEvent 因 Radix `setPointerCapture` 需要真实活动指针而未稳定驱动拖动，产生的 `NotFoundError: setPointerCapture` 属验证探针错误，不能据此判定生产代码通过或失败。浅色走查采用临时切换 `html.dark`，未通过应用「浅色模式」按钮完成完整偏好流程。开发服务器控制台仍保留编译中途的历史 HMR 导出错误（如 `finalizeSourcePlacement`/`createSelectionSnapshot`）、HTTP 404/400 与一次早前 hydration mismatch；当前源码 grep 已含对应导出且本次走查页可交互，但未逐项复现排除。用户验收与 commit/push 未进行。

## 证据与未验证项

已验证（代码/文档）：

- 现有单节点编辑、客户端 Mediabunny 管线、上传/取消/失败契约、运行时上传限额、无服务端多输入渲染、无异步媒体任务、台账显式字段列表、节点注册/剪贴板/面板/撤销机制，均有仓库文件与 Spec 依据（见「技术影响」与「背景与现状」）。
- Mediabunny 当前版本提供 `CanvasSource`、`AudioBufferSource`、`CanvasSink`、`VideoSampleSink`、`AudioBufferSink`、`Output` 与可组合 `Conversion`，可支撑客户端合成与导出；`registerEncoder` 接受 `CustomAudioEncoder` 实现且无注销 API，注册为进程级全局能力（`node_modules/mediabunny/dist/mediabunny.d.ts`）。
- `GET /api/files/upload-limits` 返回 `maxSizeMb` / `maxBatchFiles` / `maxBatchBytes`；`UPLOAD_BATCH_MAX_MB` 默认 128 MiB（`server/http/routes/upload.ts`、`server/core/config/index.ts`）。前端 `loadUploadLimits()` 成功后无限期缓存，只有 `invalidateUploadLimits()` 会清除，普通素材上传与批次预检使用该缓存；导出产物走 derived 授权，不再以该限额做导出预检（`web/src/lib/upload-formats.ts`、`web/src/lib/utils/upload-batches.ts`）。
- `shared/connection-rules.ts` 的 `acceptsInput()` 对非图片/视频类型默认返回 true，`pruneEdgesToCapability()` 只检查 target；时间线若只靠 `canConnect` 白名单排除，仍可能保留/接受历史边，必须显式排除输入与输出能力（`web/src/features/canvas/shared/connection-rules.ts`）。
- `CanvasExplorer.tsx` 的元数据 switch 只覆盖 image/video/audio/text，时间线会落到无时长/片段数的默认分支，且 `MediaHoverPreview` 默认按 image 处理但无 `fileKey`；需补时间线显示分支（`web/src/features/canvas/explorer/CanvasExplorer.tsx`）。
- 图片节点与解码：`ImageNodeData` 含 `src`/`naturalWidth`/`naturalHeight`，`rotation`/`flipH`/`flipV` 当前没有渲染消费方且剪贴板会移除；旋转/翻转动作通过 `ImageNode.handleTransform` 烘焙成派生图片节点。`loadMediaImage` 使用 `img.crossOrigin = "anonymous"`，signed 地址失败时强制刷新一次；上传完成以服务端 `file_objects` 探测的 `width/height` 为权威（EXIF 已归一），占位阶段用 `loadMediaDimensions` 兜底。`withManagedFileWidth` 只构造 `?w=` 逻辑 URL，最终地址由 `resolveMediaUrl` 解析（`web/src/lib/load-media-image.ts`、`web/src/features/canvas/nodes/ImageNode.tsx`、`web/src/features/canvas/upload/upload-pipeline.ts`、`web/src/lib/file-url.ts`）。
- `?w=` 图片派生：服务端把请求宽度归一到 12 档（64–2560，超过 2560 也按 2560），执行 `sharp().autoOrient().resize(tier, undefined, { fit: "inside", withoutEnlargement: true }).webp({ quality: 75 })`；产物是有损 WebP、已按 EXIF 定向、保留 alpha、不放大。APNG 不生成静态档位，`getResizedWebP` 返回 null 后路由回退原图（动态 APNG）；其它图片缩放失败也回退原图，视频海报失败则 404。因此时间线预览（`?w=`）与导出（原图）都不能用 `<img>` 直接绘制，必须用 `createImageBitmap` 取首帧（`server/services/storage/resize-cache.ts`、`server/http/file-read.ts`、`shared/media-tiers.ts`）。
- 图片节点初始尺寸不是真实尺寸：`createImageNode` 固定写 `naturalWidth = DEFAULT_NODE_WIDTH(600)`、`naturalHeight = DEFAULT_NODE_CONTENT_HEIGHT`；生成图片完成时先置 0 再由客户端 `loadMediaDimensions` 回填；资产节点缺尺寸时写占位并置 `pendingNaturalSize`。因此时间线不得把 `naturalWidth/naturalHeight` 当权威尺寸（`web/src/features/canvas/node-defaults.ts`、`use-sse-task-monitor.ts`、`assets/create-asset-node.ts`、`ImageNode.tsx`）。
- `loadMediaDimensions` 只监听 `onload/onerror` 并有 10 秒超时，不设置 `crossOrigin`、不调用 `decode()`；它只能证明尺寸，不能证明完整可解码。时间线添加图片需额外做一次像素解码（`web/src/lib/utils/image-utils.ts`）。
- 仓库当前没有 `createImageBitmap` 调用；时间线需要新增 `fetch + createImageBitmap` 解码 helper，不能复用无 CORS 的显示 `<img>`（`CanvasImage`/`ResolvedImage`）读像素。`loadMediaImage` 带 `crossOrigin` 但返回会继续播放动态图的 `HTMLImageElement`，只适用于既有 ImageNode 烘焙路径。
- `server/utils/canvas-hashes.ts` 的 `collectNodeRefs` 在 `data.directorState` 不是对象时提前 return；`data.sources[].src` 必须在该 return 之前提取，否则仅图片/无导演状态的时间线引用为 0。
- 剪贴板 `canvas-clipboard-format.ts` 的 `isAllowedMediaRef` 允许外部 URL；时间线 `src` 必须用 `shared/url.ts` 的 `isStorageKey`/`storageKeyOf` 严格 key 判定（`{userId}/{hash[:2]}/{hash}{ext}`），不能复用前者；`/api/files/` URL 不是持久化 key 形态。
- `entities/asset/upload.ts` 已提供 `uploadMany`/`uploadOne`（批次、重试、错误分类、`source`），但 `RawUploadOptions` 没有 `signal`；时间线优先扩展该入口而不是复制 `client-video.ts` 的上传逻辑。
- 现有 `client-video.ts` 使用原生 `canEncodeAudio("aac")` + `AudioSampleSource({ codec: "aac" })`，未安装 `@mediabunny/aac-encoder`；该扩展不是既有管线的依赖，而是时间线客户端导出的补充保证。
- Mediabunny 没有图片输入源；图片必须经 `CanvasSource`/`CanvasImageSource` 绘制到输出画布，不能把图片当作 `Input` 轨道（`node_modules/mediabunny/dist/mediabunny.d.ts` 的 `CanvasSource`/`VideoSampleSink`/`AudioBufferSink`）。
- `server/schemas/canvas.ts` 的 `canvasData` 仅为 `z.record(z.unknown())`，服务端不校验节点类型；新增节点不需要服务端 schema、路由或迁移。
- 当前安装 Mediabunny 1.61.4（`package-lock.json` / `node_modules`）；`@mediabunny/aac-encoder` npm 最新 1.66.0，peer `mediabunny ^1.0.0`；`web/package.json` 尚未安装该包，因此本 Spec 将其列为显式依赖（实现前核验与 1.61.4 的实际兼容性与许可证）。
- 节点展示元数据分散在 `NodeTypeDisplayMeta.tsx`（`NODE_TYPE_I18N`、`NODE_TYPE_ORDER`、`getNodeTypeIcon`）与 `lib/constants.ts`（`NODE_TYPE_COLOR`），新增时间线需同步这些位置。

未验证/需实现前验证：

- 长时（180 秒）1080p 客户端导出的实际耗时、内存峰值与不同机器稳定性；当前只有单片段编辑证据，没有时间线规模基准。长时（180 秒）纯图片导出按固定码率估算约 80 MB，fastStart 的内存峰值需实测。
- 40 MP 原图解码、256 MB 图片缓存预算与低内存设备表现；首次请求 `?w=` 图片档位会触发服务端 sharp 派生并受媒体池限流，首帧延迟与 503/429 重试体验需真实环境验证。
- 8 个媒体元素、2 视频 + 2 音频同时播放时的解码器压力、掉帧与音画漂移；需真实浏览器走查。
- S3/MinIO 生产桶 CORS（含音频元素与图片的 Origin/ACAO）与 Range 行为；仓库只记录要求，未验证生产配置。
- 4K/超大图片在预览/导出中的下载体积与解码内存、`?w=` 档位（最大 2560、有损 WebP q75）的视觉与带宽表现，以及 `createImageBitmap` 对 JPEG/PNG/GIF/WebP/AVIF（含动态 GIF/APNG/动态 WebP/动态 AVIF）的首帧冻结、EXIF 方向（含 AVIF 的 irot/imir 方向元数据）、alpha 与跨源 `fetch` 的一致性；需真实浏览器走查。
- 即梦时间线的具体轨道数、导出规格、会员/灰度限制；本文只对齐公开的「多轨粗剪/预览导出」能力，不复制未证实细节。
- 源时长/音轨探测在 MKV/AVI/HEVC 等格式上的覆盖率与截断表现；失败必须拒绝添加，截断必须在导出解码时发现。
- `@mediabunny/aac-encoder` 与 Mediabunny 1.61.4 的实际运行兼容性、目标浏览器原生 AAC 编码支持矩阵与 H.264 分辨率相关能力；实现前需在目标环境验证，必要时将该依赖降为可选。
- `@mediabunny/aac-encoder` 的打包形态（WASM/JS 资源）、CSP 与产物体积未验证；实现前需在目标构建与部署环境验证。

### 布局对齐证据（2026-11-15）

- 已验证（一手，2026-11-13 主包 `__LEOSA_DEV_PATH__/.claude/tmp-jimeng-assets/main.2e3a57d822.js`，mtime 2026-11-13 09:59）：该构件含 165 个唯一 `octo_canvas_timeline_*` 键，其中 158 个带英文默认文案；可直接证实即梦时间线编辑器具备：全屏编辑/查看、可调整时间线编辑器高度（`resize_workspace_label` = "Resize timeline editor height"）、可调整画布资产面板宽度（`resize_canvas_assets_label`）、资产库可折叠（`collapse/expand_canvas_assets_label`）、「已导入资产」与「画布资产」两个面板、播放/编辑工具栏、预览全屏、节点 Edit/View 双入口。
- 已验证（一手，2026-11-03 `zh-Hans` locale `__LEOSA_DEV_PATH__/.claude/tmp-jimeng/zh-Hans.js`）：含 129 个已翻译的 `octo_canvas_timeline_*` 键，与上述面板/轨道/导出文案一致；2026-11-13 新增键在该 locale 中无中文翻译，引用的是英文默认文案。
- 未验证（不能由上述证据推出）：编辑器是否深色、轨道是否位于底部、是否存在常驻检查器、面板折叠动画与焦点行为、精确像素比例；仓库内即梦截图（`tmp-jimeng-canvas-live.png` 2026-11-11、`tmp-jimeng-page.png` 2026-11-13）只覆盖画布页的连续深色工作区、左侧图标栏与浮动顶栏/角落控件，不覆盖全屏时间线编辑器；没有实时截图或 CDP。
- 已验证（本地实测，1557×745）：header 56px；中部 345px；底部 `h-[42vh] min-h-[344px]` 由 344px 下限生效（42vh≈312.9px）；预览 canvas CSS 高度 269px；3 轨内容 274px（含 1px 顶边框为 275px），可见空白左约 69px、右约 63px（含 6px 横向滚动条）；当前纵向滚动不同步需 4 轨（内容约 351px > 344px）才触发。
- 设计推断：预览优先、面板可调/可折叠依据上述一手能力与通用 NLE 惯例，属于本项目设计目标，不是即梦实测布局的复刻；素材区维持现有两段式列表，不采用即梦的资产分组。

### 第二轮布局与操作对齐证据（2026-11-15）

- 已验证（用户提供截图，2000×978 与局部裁剪）：时间线工具栏左侧 6 个图标（撤销、重做、分割、左切、右切、删除）；素材面板两个标签、类型筛选（全部/图片/视频/音频）、双列 16:9 卡片、「已添加」与时长角标、上传入口；预览传输条右侧扬声器与全屏（当时未纳入；2026-12-06 起由 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §7 纳入）；轨道槽较窄且仅静音；片段显示时长与左右裁剪把手；标尺约 5 秒标签。
- 已验证（缓存主包字符串，2026-11-13 主包）：存在时间线/资产/预览相关 `octo_canvas_timeline_*` 键，可证实能力集合；字符串不能证明交互细节。
- 未验证（实时）：2026-11-15 通过 CDP 打开缓存即梦画布，显示登录墙「登录以打开您的画布 / 登录 Dreamina」，无法进行实时交互；截图像素比例、具体控件尺寸、焦点行为与折叠动画未实测。
- 已验证（本仓库代码，只读）：当前撤销/重做在头部、分割/删除在检查器、轨道头 128px、检查器默认展开、`S` 未检查播放态、全局快捷键未排除按钮/Tabs/Slider、`trimClip`/`splitClip` 公式可复用、候选无时长、`masterGain` 固定 1、`audioGraphAvailable` 初始 null、检查器音量仅在提交时写历史。
- 设计取舍（2026-12-03 修订）：轨道头取 64px（非即梦截图中的约 40–44px）以保留类型图标与 24px 静音目标；标签从「素材箱」改为「已导入」以匹配用户口径，仍保留「画布资产」；资产库作为独立待确认入口（10.8.13）；不纳入 5s 标尺、多格胶片条、导出设置、键盘片段重排、跨轨拖拽与多选。（2026-12-06 起「预览全屏」已由 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §7 纳入，不再是排除项；其余取舍不变。）

### 时间线视野证据（2026-11-17）

- 已验证（代码，2026-11-17 只读核对）：默认缩放常量 60（`geometry.ts:17-19`）与编辑器初始 state（`TimelineEditor.tsx:133`）；适配 `Math.max(120, W-24)`、`span=max(10,D)` 且钳制 20–200（`geometry.ts:177-185`）；父级二次钳制 20–200（`TimelineEditor.tsx:1289-1290`）；fit 使用横向泳道 `scrollRef.clientWidth` 与 `compositeDuration`（`TimelineTracks.tsx:479、844-847`）；contentWidth 恒为 `180×pxPerSecond` 且标尺内层/内容层共用（`TimelineTracks.tsx:480、970、1059`）；播放头只写 transform、不写滚动（`TimelineEditor.tsx:276-288、481-493`）；唯一程序化 scrollLeft 写入是拖动/裁剪自动滚动（`TimelineTracks.tsx:783-806`），标尺只读 scrollLeft 同步（470-474）；`beginSeek` 第一次 seek 发生在 `startWindowPointerSession` 之前（`TimelineTracks.tsx:523-527`）；时间轴位于四列工作区之下并横跨对话框（`TimelineEditor.tsx:1096-1100、1251、1266-1311`；`TimelineTracks.tsx:957-1060`），资产栏/检查器开合不改变泳道宽。
- 结构推导（待真实浏览器复核）：1557×745 的泳道宽约 1493px、1024×768 约 960px、2000 约 1936px、2560 约 2496px；出现纵向滚动条时以 `clientWidth` 实测值为准。验收 46/47 的 W 数值按实测重算，不把推导值当硬编码断言。
- 已验证（用户决策，2026-11-17）：固定 24 px/s、打开不自动适配；手动 20–200 + 适配 4–200；24px 页式跟随 + 暂停/seek 24px 确保可见；手动缩放锚定可见播放头/否则视口中心，适配回 0，用户滚动/适配挂起并在下次播放/显式 seek 恢复。决策见 10.12.13。
- 未验证（外部观测，不得作为需求）：即梦全屏默认约 21.4 px/s、轨道视口约 2536px（约 119 秒可见）、缩放滑杆 14–180；其是否自动跟随播放头、缩放是否锚定播放头均未验证。本 Spec 不采用 21.4 作为默认值、不采用 14 作为下限，也不把即梦跟随行为写入验收。
- 对抗审查（2026-11-17，只读）：已修正 4 个阻断点——① 待确认期不改写已确认条款（确认后统一改写 4.7/10.6.5/10.8.1.4/10.8.8.1）；② 锚点必须在 `pxPerSecond` 提交前捕获，播放头取 ref，layout effect 只写一次 pending 锚点并清除；③ 内容宽度变化/浏览器钳制不得误判为用户滚动，增加 layout 阶段对账与 wheel/滚动条提前挂起；④ 验收中的「右端留白 24px」「8 秒内容宽 192px」按 `span=max(10,D)`、`contentWidth=max(W,180×px)` 与 4/200 钳制修正。另修正 Shift+←/→ 与 10.11.4.2 的冲突、指针会话首次 seek 顺序、禁用原因的无障碍表述、默认 24 的测试归属、证据插入位置、标尺档位描述与结束挂起快照顺序。
- 未验证（需实现后走查）：4–20 px/s 概览比例下的片段与裁剪把手可用性；横向滚动条消失导致 `auto` 高度变化的具体像素；纵向滚动条存在时标尺与泳道约一个滚动条宽的既有差异；窗口拖拽逐像素重渲染与跟随 rAF 的 PerformanceObserver 长任务。

### 胶片与画幅证据（2026-11-18）

- 见 10.15.11：即梦胶片/预览的一手缓存包证据、本仓库预览 sizing 与 960 上限、`CanvasSink` 可用性，以及未验证项（签名 Range/CORS、63 块性能、4 MP 视觉、模块 25647 的完整比例数组）。

2026-11-25 第三轮双轴审查根因修复（接上段；用户要求「根因修复所有问题并验证」；10.23 与第 10 节状态保持「已确认」，待用户验收；工作区未提交）。本轮只处理双轴审查针对未提交代码确认的 8 项：① 复制失败静默：规范快照无法生成时，Ctrl+C / 右键菜单 / 多选工具条统一通过 `useAppFeedback().message.error(common.copyFailed)` 即时反馈，Ctrl+C 同时吞掉浏览器默认复制；快照生成与提交拆成 `createSelectionSnapshot` / `copySelectionSnapshot`，避免损坏文档降级为原生文本复制。② `withSessionSignal.run` 在 `finally` 只检查会话信号，调用方在 task 结算后取消会被吞掉；现开始与收口共用同一 `assertCurrent`，会话切换仍优先抛 `SessionChangedError`。③ `TimelineSplitter` 渲染期直接写 ref 会被弃用并发渲染污染；现只在已提交渲染的 layout effect 中发布边界/回调，交互起拖时立即写入本轮 props，提交收口使用已提交的回调快照。④ 共享 Slider 的 Track/Range 补齐启用/禁用指针契约（详见 `web-module-contracts.md` 规则 7.1 同日条目）。⑤ 异类轨 `dragenter` 显式取消事件并设置 `dropEffect=none`，使 Chromium 采用禁止放置光标；`dragover` 保持不取消、不接收 drop。⑥ 导出按钮与禁用原因由 `draft.getSnapshot().data` 派生，与 `handleExport` 同源，已发布未渲染的提交不会让按钮过期禁用。⑦ 非时间线剪贴板 `data` 改为按节点类型白名单规范化（详见 `canvas-clipboard.md` 同日条目）。⑧ 音频波形按素材探测时长解释片段 `[in,out)`，再按峰值固定 64ms 桶宽换算桶下标；`peaks.duration` 仅确认峰值可用，不再错误钳制片段尾部；`TimelineTracks` 传入权威 `source.duration`。回归新增：`session-lifecycle` 2 例（调用方晚取消与会话切换优先级）、`canvas-clipboard-format` 未知字段 1 例、`Slider` 四部分光标 2 例、`TimelineSplitter` 拖拽期间新回调 1 例、`TimelineTracks` 禁止 `dragenter` 2 例、`TimelineClipWaveform` 时长错位 1 例、`UseCanvasKeyboard` 复制失败反馈 1 例。检查（串行）：web `tsc --noEmit` 通过；变更文件 ESLint 0 error；定向 10 文件 / 217 用例通过后修正波形桶换算并单独复验 1 例；全量 web Vitest `--maxWorkers=1` 271 文件 / 2466 用例全部通过。2026-11-25 浏览器预览补验（用户要求优先用预览；已验证事实）：① 预览中新建项目、添加时间线节点并打开编辑器；图片源拖到视频轨时 `dragover` 被 `preventDefault` 且未显示禁止态，音频源/图片源拖到异类轨时 `dragenter` 均 `defaultPrevented=true`、`dragover` 不取消、无标线、无提交；合成 `DragEvent` 不显示 OS 原生指针形状，因此“原生禁止光标视觉”仍未证实（仅证实浏览器禁止放置决策）。② 导出按钮在空时间线为 `导出：时间线为空。`，加入首个图片片段后同步变为 `导出`，证明快照状态可直接驱动按钮；纯 UI 无法稳定命中“已发布未渲染”的并发渲染间隙，该特定竞态仍未在浏览器中单独复现。③ 2s WAV 片段裁短后尾部仍有波形列，峰值缓存 duration=2s/32 桶；探测时长与峰值时长不一致的真实素材未取得，时长错位视觉仍未独立证实。④ 共享 Slider 四部分启用/禁用计算样式与 Radix 禁用态见 `web-module-contracts.md` 同日条目。⑤ 损坏时间线的复制失败提示与系统剪贴板状态仍受构造手段限制未验证。上一轮自动化检查结论不变；用户验收与 commit/push 未进行。

2026-11-28 把手样式对齐即梦（接同日「改外侧」；用户要求「把手的样式和即梦对齐一下可以吗」；工作区未提交，状态保持「已确认」，用户验收与 commit/push 待进行）。即梦一手证据（REA 采集 DOM/CSS）：把手是片段外侧 8px 宽按钮条带；`::before` 为居中 4×20px、圆角 999px 的可见条，悬停/聚焦或该侧裁剪中放大到 6×24px，投影 `0 1px 2px #0000003d`；`::after` 为 3 个 2px 直径竖排握把点（容器 2×10px，悬停/裁剪中显示）；光标为自定义 SVG + `ew-resize` 回退。本仓库实现：选中把手覆盖层（z-16）内两个 8×64px 命中条带，可见条居中（静止态与片段保留 2px 视觉间隙），静止 4×20px，悬停或该侧裁剪中 6×24px 并显示 3 个握把点，150ms 过渡（`motion-reduce` 关闭）；颜色沿用主题 token `bg-primary`/`bg-primary-foreground`（暗色实测 lab 90.95/7.78，浅色反转），投影取即梦值；光标使用标准 `ew-resize`，不复制即梦自定义光标 SVG；把手为指针操作，不实现即梦的键盘聚焦/方向键裁剪，10.24.6.2.5 已相应删去「聚焦」状态。`trimHandleLefts` 保持条带紧贴片段外侧并钳制在 `[0, contentWidth−8]`；把手继续转发素材箱 dragenter/dragover/dragleave/drop 到选中片段轨道，`dragleave` 识别 `data-trim-track-id`。几何抽到 `geometry.ts`：`clipWidthPx`、`TIMELINE_TRIM_HANDLE_HIT_WIDTH`、`trimHandleLefts`，片段根与把手共用宽度表达式。自动化（串行）：`npx tsc --noEmit` 通过；四个变更文件 ESLint 0 error；`geometry.test.ts` 30 例 + `TimelineTracks.test.tsx` 98 例 = 128/128 通过（新增几何边界与把手作为素材拖放落点回归）；web 全量 Vitest `--maxWorkers=1` 273 文件 / 2548 用例全部通过（exit 0）。真实浏览器（localhost:3000 预览，画布 `mtxij9lscl5m0a`，片段 `62152398-14f4-4b7b-8979-a8f1a5b4cbc8`；已验证事实）：覆盖层 z-16；左把手命中 8×64 且自片段左缘开始（时间 0 边界钳制），右把手命中左缘等于片段右缘（片段宽 75.1875px 时 139.1875），可见条 4×20、投影 `rgba(0,0,0,0.24) 0 1px 2px`、过渡 0.15s、握把点 2×10 且 opacity 0、光标 `ew-resize`；位于相邻片段覆盖区的命中点经 `elementFromPoint` 返回 `[data-trim]`；合成 PointerEvent 裁剪会话中该侧类名切到 `h-6 w-1.5`、握把点 opacity 1，过渡完成后实测 6×24（负载下约 400ms）；暗色条 lab 90.95、点 lab 7.78，浅色条 lab 7.78、点 lab 98.26；未选中时不存在把手层；裁剪全过程胶片 `<img>` 数量稳定 20。未验证：真实指针悬停（`:hover` 不能由合成事件触发）仅验证生成的 `group-hover/trim` 规则与裁剪态类名；即梦自定义 SVG 光标未复制；触屏/笔指针与键盘聚焦未走查；控制台日志缓冲区含此前编辑中间态的 HMR 错误（`trimLayout`/`lifted`/`TRIM_HANDLE_*`），当前页面渲染与本次交互未新增错误，但不能据此宣称控制台无历史错误。2026-11-28 用户回复「通过」，本轮把手样式验收通过；commit/push 仍未进行，Spec 状态保持「已确认」。

2026-11-29 双轴审查根因修复（工作区未提交；10.15/10.23/10.24 状态保持「已确认」，用户验收与 commit/push 未进行）。导出能力探测失败（模块加载 / 探测运行异常）不得落为「分辨率不支持」：探测结果新增不可判定状态，编辑器显示探测失败提示而不是静态不支持列表；探测成功时结果不变。三态语义已回写为 10.25「导出能力探测失败与不可判定状态」，状态「待确认」，用户确认前不得视为已批准；组件级状态渲染未覆盖。波形绘制循环抽为单一纯函数，静态波形与时间线片段波形共用，并按前两个声道合成峰值；波形不变量 `isValidPeaks` 由 Worker 回复校验与持久层读取校验共用，防止长度不一致或字节不对齐的畸形记录进入缓存。`Retry-After` 解析保持忠实于响应头（超长值留给预览图片缓存的长冷却语义分段），上传退避在消费点按 30 秒硬顶钳制，防止网关超长值绕过既有退避上限；媒体错误提示改用同一解析边界，支持 HTTP 日期并拒绝非法负数。非法负数不得落入 `Date` 解析；该语义属于本轮实现修复，若需固化为业务规则须另行确认。未验证：探测失败提示未做组件级测试覆盖（i18n 键一致性与类型检查已覆盖契约）；真实浏览器中的 HTTP 日期 Retry-After 与畸形 Worker 回复未构造。

2026-12-02 视频轨可见性（10.27）实现完成，状态保持「已确认」，待用户验收；工作区未提交。实现范围：① `model.ts` 为 `TimelineVideoTrack` 增加必填 `hidden: boolean`，`parseTrack` 严格校验视频轨布尔值并拒绝音频轨携带该字段，`createTimelineTrack("video")` 默认 `hidden: false`；② `operations.ts` 新增 `setTrackHidden`，仅允许视频轨并通过 `applyEdit` 进入一步本地历史；③ `TimelineTracks.tsx` 在视频轨头静音按钮旁新增 `AppIcon` 眼睛/闭眼按钮（`aria-label` + `aria-pressed`，无 Tooltip），隐藏片段保留节点与交互并降低不透明度，`TimelineEditor.tsx` 接线；④ 预览引擎排除隐藏轨的画布绘制、图片解码、字节预热、视觉帧门控与精确提交目标；因项目画面与声音共用 HTML 媒体元素，有声隐藏视频轨仍创建仅音频媒体槽参与混音，但该槽不绘制、不预热、不参与视觉就绪；⑤ 导出计划与渲染排除隐藏轨画面，隐藏轨视频源声音仍进入 `audioClips`，纯视觉为空但含视觉片段的文档允许导出黑底加音频；⑥ 中英新增 `timeline.tracks.hideTrack` / `showTrack`，不新增 Tooltip 文案。自动化（串行）：`npx tsc --noEmit` 通过；变更文件 ESLint 0 error（i18n JSON 被配置忽略）；定向 6 文件 414 用例通过；timeline 目录加剪贴板共 33 文件单 worker 全量一次通过（693/693，另一次在同一工作树出现 8 文件 / 21 用例的既有 DOM 清理污染，逐文件复验均通过）；i18n 键一致性单测 1/1 通过。`canvas-clipboard-format` 视频轨 fixture 设为 `hidden: true`，验证严格解析往返保留可见性。真实浏览器预览（画布 `mtxij9lscl5m0a`，全屏时间线编辑器）：两个视频轨均出现眼睛按钮，点击后标签从「隐藏」变「显示」、`aria-pressed=true`、对应片段降低不透明度，两条视频轨全部隐藏后所有片段仍保留且显示隐藏态；音频轨头没有可见性按钮。未验证：隐藏轨真实播放/音频连续性、客户端导出后在播放器中的实际画面与声音、明暗主题在 1024px 视口下的像素样式、撤销/重做按钮在本次页面会话中的点击（编辑器在检查期间已关闭）；控制台仍有既有 Next.js `params/searchParams` 警告与历史 HMR chunk 错误，本次新增按钮点击未产生可见新错误。用户验收与 commit/push 未进行。2026-12-02 规格细节复核：曾尝试将可见性按钮改为 `icon-sm`，浏览器实测发现 64px 轨道头内「类型图标 + 24px 静音 + 32px 可见性」末按钮右溢 4px，用户指出布局错位；根因是两个按钮共用该固定宽度但尺寸不一致。已恢复与静音按钮同款 `icon-xs`（24px），并把 10.27 第 4 条同步修订为 `icon-xs`；`npx tsc --noEmit`、变更文件 ESLint、定向 6 文件 414 用例复验通过，浏览器 DOM 复核三个控件完整落在头部内；进一步消除亚像素溢出，头部左右内边距由 8px 收至 4px、控件间隙由 2px 收至 0，实测三个控件边界均在 `[1.5, 61.5]` 内且按钮保持 24×24；`TimelineTracks.test.tsx` 154 例复验通过。用户随后指出外层仍拥挤且三个图标大小/间距不一致，最终方案为根因修复：将 `TIMELINE_TRACK_HEADER_WIDTH` 由 64px 加宽至 100px，类型图标容器设为 24×24，静音与可见性按钮统一 `icon-sm`（SVG 24×24、热区 32×32），三个控件以 4px 间距成组居中；`geometry.test.ts` 常量断言同步更新为 100px，`geometry` + `TimelineTracks` 共 193 例复验通过，浏览器 DOM 复核控件边界 `[1.5, 97.5]` 且组内间距初为 4px；用户要求进一步缩小后改为 2px，外层轨道头宽度保持 100px 不变；浏览器 DOM 最终复核头部宽 99px（含 1px 边框，CSS 100px）、gap 2px，三个控件边界 `[3.5, 95.5]`，左右留白各 3.5px、整体居中。

2026-12-02 快捷键删除目标修正（10.8.3.7，用户确认按方案 A 修复；工作区未提交）。用户反馈：素材从素材箱点击添加到轨道后片段已选中，工具栏删除按钮可删除，但 `Delete/Backspace` 无效。根因（已验证事实）：素材箱「+」为原生 `<button>`，Chrome/Windows 点击后焦点留在按钮上；`isTimelineShortcutTarget` 把 `button` 等交互目标一律判为不处理，删除分支不可达。修复：`resolveTimelineShortcut` 在其余无修饰键之前单独处理 `Delete/Backspace`——只有文本编辑目标（文本类 `input`、`textarea`、`[contenteditable="true"]`、`[role="textbox"]`）内让位，非文本控件不再拦截；原 `isTextSelectionTarget` 更名 `isTextEditingTarget` 供 `Ctrl/Cmd+A` 与删除共用；删除分支从 switch 移除。回归：`shortcut-target.test.ts` 覆盖按钮/滑杆/菜单项内删除生效、文本编辑目标内不生效（37 例）；新增 `TimelineEditorDeleteShortcut.test.tsx` 复现“添加后焦点留在按钮上按 `Delete`”，修复前同场景临时用例以片段数 1≠0 失败（临时文件已删除），修复后通过。自动化（串行）：timeline 目录 34 文件 / 657 用例、web `tsc --noEmit`、变更文件 ESLint 均通过。未验证：真实浏览器手动按键走查（点击按钮保留焦点为 Chrome/Windows 标准行为，已在 jsdom 还原验证）；用户验收与 commit 待进行。

2026-12-02 添加后的焦点交接（10.8.2.12，用户确认按方案 A 实现；工作区未提交）。用户反馈：点击素材箱「+」后焦点留在按钮上，按 `Delete` 时按钮外圈被点亮。根因：添加完成后选区进入时间线、DOM 焦点仍停在素材箱按钮上，键盘交互使残留焦点匹配 `:focus-visible`；Space 也会重复添加。实现：① `TimelineViewportController` 新增 `focus()`，聚焦轨道横向视口（`role="region"`、`tabIndex={-1}`、`aria-label` 取 `timeline.tracks.region`、`preventScroll`、`outline-none`）；② `TimelineSourceBin` 的添加回调返回成功结果，按 `click.detail === 0` 区分键盘/辅助技术激活：指针激活成功且焦点仍在触发按钮或已回落到 `body` 时调用 `onFocusTimeline`，焦点已移到其它控件或添加失败不交接；画布资产的异步路径在 `await` 前捕获触发按钮；③ `TimelineEditor` 新增 `focusTimelineRegion`，`handlePlaceSource`/`handleAddCandidate` 返回成功结果。测试：SourceBin 新增 4 例（指针交接、键盘保留、失败不交接、异步画布资产），编辑器回归拆为键盘激活（焦点留在按钮、`Delete` 生效）与指针激活（焦点交回时间线区域、`Delete` 生效）。自动化（串行）：timeline 目录 + i18n 键一致性共 35 文件 / 663 用例、web `tsc --noEmit`、变更文件 ESLint 均通过。真实浏览器复验（2026-12-02，运行中的编辑器，画布 `mtxij9lscl5m0a`，页面内合成 `detail=1` 点击与 `Delete` keydown）：把播放头定位到 20s 的空闲区后点击素材箱「+」，添加成功且选区落在新片段；`document.activeElement` 为 `role="region"`、`aria-label="轨道编辑区"` 的轨道视口，添加按钮不再持有焦点且 `:focus-visible` 为 false，视口自身 `:focus-visible` 也为 false；随后 `Delete` 删除该新片段成功；两次撤销回到添加前状态（6 个原片段 ID 与位置一致，撤销按钮禁用、重做可用），关闭编辑器无丢弃确认。未验证：真实 OS 级鼠标/键盘事件与 Space 连续添加走查（浏览器证据使用页面内合成事件，`detail` 与焦点交接路径按真实值构造）；用户验收与 commit 待进行。

2026-12-02 轨道头与轨道行盒模型对齐修复（10.8.4；本次修复未提交）。用户反馈轨道实际高度、左侧与轨道外层疑似错位。浏览器实测（画布 `mtxij9lscl5m0a`，编辑器运行中）：轨道行 64px + 6px `margin-bottom`，片段 `top` 与所属行完全一致；轨道头列 100px（99px 内容 + 1px 右边框）与轨道视口 left=100 对齐，时间 0 的片段 left=112 与标尺 `00:00` 刻度线 left=112 一致（标签文字 117 为 5px 内偏移）；外层 1478px = 100px 头部 + 1378px 视口，二者同高 220px，底部 10px 滚动条占位一致；轨道行宽 1569.59px 为横向滚动内容宽（12px 两侧 gutter + 64.4s × 24px/s），不是错位。唯一错位：`TrackHeadCell` 高度取 `TIMELINE_TRACK_HEIGHT + TIMELINE_TRACK_GAP`（70px），轨道行取 64px + 6px `margin-bottom`，导致头部底边/选中底色比轨道行低 6px、控件中心低 2.5px。修复：`TrackHeadCell` 改为 `height=64px`、`marginBottom=6px`，与轨道行共用同一盒模型；新增 `TimelineTracks.test.tsx` 用例断言头部单元格与轨道行的 `height`/`marginBottom` 一致。自动化（串行）：`TimelineTracks` 156 例、timeline 目录 + i18n 键一致性 35 文件 / 664 用例、web `tsc --noEmit`、变更文件 ESLint 均通过。浏览器复验：头部单元格 64px + 6px，底边 894/964/1034 与轨道行一致，控件中心 861.5 vs 轨道行 862（0.5px 来自 1px 下边框的内容盒），头部列高 220px 与轨道视口一致。上次修复已提交 `5f40d59c`；未验证：明暗主题下选中底色接缝的像素走查（本轮仅深色主题）；用户验收与本次 commit 待进行。
- 2026-12-08 统一覆盖层定位插入实现完成（10.24 第五次修订；已随 7f41ecfe 提交并推送，状态保持「已确认」，待用户验收）。实现：`model.ts` 新增 `timelineDisplayTrackOrder` 作为显示顺序唯一来源（覆盖轨逆序 → 主视频轨 → 音频轨）；`operations.ts` 新增 `addTimelineTrackAt`（校验 `insertIndex > primaryIndex`）、`timelineVisualInsertIndexAtDisplayBoundary` 与 `canPlaceTextClipAt`，`moveClipToTrack` 增加可视新轨目标（`trackType` + `insertIndex` + `placement`），`moveMoveGroup` 按成员类型交错创建文本/视频覆盖轨并保持相对显示顺序；`geometry.ts` 轨道命中增加 `relativeY`，新增带 3px 滞回、方向模式与半区判定的 `resolveTimelineInsertionSide`；`timeline-drag.ts` 记录 `startY`；`TimelineTracks.tsx` 指针拖动与文本面板 HTML5 拖动共用落点解析（顶部热区、同类覆盖轨半区、异类可视轨按方向新建、文本落主轨建轨于覆盖层底部、视觉↔音频阻断、仅边界显示插入线），`applyNewTrack` 统一单片段与整组新轨提交；`source-placement.ts` 的 `ClipNewTrackTarget` 携带 `insertIndex`，`TimelineEditor.tsx` 在单次 `applyEdit` 内建轨并放置/迁移文本片段。自动化（串行）：web `tsc --noEmit` 通过；变更源码/测试 ESLint 0 error；timeline 目录 82 文件 / 1024 用例通过（终稿后复跑）；web 全量 Vitest 单 worker 331 文件 / 3116 用例通过（在最终去重构与注释修订前执行，其后以 tsc、ESLint 与 timeline 全目录复验）。真实浏览器（dev localhost:3000，画布 `mmxbgs7ni9ga8q`）：合成 PointerEvent 验证视频/图片片段自主轨拖入文本覆盖轨行时显示 `video` 插入线于行上缘 `0px`、浮层留在源行且无落点标线；文本片段拖入主轨时显示 `text` 插入线于覆盖层底部（`31px`），拖入顶部 12px 热区时显示 `0px`；两次走查 Escape 均完全清理，轨道 2 / 片段 6 不变；刷新后复核当前 chunk 含 `visibleNewTrackLine`、`resolveTimelineInsertionSide`、`timelineVisualInsertIndexAtDisplayBoundary`，编辑器打开与拖动期间错误监听 0 条。未走查（由组件/操作测试覆盖）：松手提交新建轨（会改动用户草稿，未执行）、同类覆盖轨放不下转新轨、多选整组新轨分配、文本面板 HTML5 拖放、明暗主题切换与 1024×768/1557×745 视口。
- 2026-12-08 文本裁剪预览不跟随边缘帧实现完成（10.11.3.7 / 验收第 52 条修订；已随 7f41ecfe 提交并推送，待用户验收）。实现：`TimelineTracks` 的 `onTrimPreview` 新增可选 `seekToEdge`，`applyVisualTrimPreview` 按 `previewTrack.kind !== "text"` 传入——视频/图片仍把画面定位到拖动边缘帧，文本只换预览文档；`TimelineEditor` 的 `previewTrimEdge` 仅在 `seekToEdge` 为 true 时执行边缘 seek，文本期间引擎保持播放头帧重绘，提交/取消仍恢复播放头帧。回归：`TimelineTracks.test.tsx` 新增文本裁剪传 `seekToEdge=false`、视频裁剪传 `true` 的断言；`TimelineEditorTrimPreview.test.tsx` 新增文本裁剪预览与提交均停留在播放头帧、预览文档已更新的用例。自动化（串行）：定向 2 文件 191 用例、timeline 目录 82 文件 / 1055 用例、web 全量 Vitest 单 worker 331 文件 / 3147 用例、web `tsc --noEmit` 与四个变更文件 ESLint 均通过。未验证：真实浏览器文本裁剪拖动走查未做（由上述两层测试覆盖）。
