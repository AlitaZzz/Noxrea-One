# 会话身份单一权威（Session Identity Authority）

状态：已实现（2026-12-16 用户确认验收并设置；实现与验证结果见「当前状态」）

## 目标

1. 将 `leosa-user` 展示缓存与已确认登录会话分离：展示缓存只用于首帧显示，不作为登录态判断依据。
2. 所有“已登录才执行”的副作用只认已确认会话。
3. 所有判定无有效会话的路径统一清理本地展示身份与缓存 cookie；游客 / 公开页面与静默探测不弹提示、不跳转，但同样执行清理（401 分流与公开首页见 [public-home-login-modal.md](public-home-login-modal.md) 规则 5「会话建立、过期与登出」）。

## 范围

- `entities/user` 的展示缓存、会话确认状态、选择器与失效命令。
- 全局 401 处理的会话状态分流与本地失效清理（分流规则见 [public-home-login-modal.md](public-home-login-modal.md) 规则 5「会话建立、过期与登出」）。
- `proxy.ts` 对确定为未登录请求的展示缓存清理。
- `AppProviders` 的上传格式预热条件与 `SettingsModal` 的用户展示来源。

## 非目标

- 不改变登录、注册、登出入口，JWT / httpOnly cookie 过期规则与 `/api/auth/me` 响应。
- 不改变 SSR 首帧用户名 / 头像 / 主题直出能力（`useCurrentUser()` 的 stale-while-revalidate 保留）。
- 不放开 `/api/files/upload-limits` 鉴权，不修改服务端上传路由。
- 不改变画布、项目、资产等业务数据的账号作用域规则。

## 背景与已验证事实

- 预览浏览器访问 `/login` 时出现 `GET /api/files/upload-limits → 401` 与前端 `[upload] 拉取 upload-limits 失败，使用兜底限制 UnauthorizedError`。
- 浏览器残留非 httpOnly 缓存 cookie `leosa-user`（展示缓存），httpOnly 登录凭据已缺失或失效。
- `store.ts` 模块加载时用 `readCachedUser()` 初始化 `user`；`AppProviders` 的 `UploadFormatsWarmup` 以 `useSessionUser()` 非空作为已登录判断，导致缓存用户占位也会预热需要鉴权的接口。
- 登录页位于 `(auth)` 路由组，不调用 `initializeSession()`；全局 401 的 `handleUnauthorized()` 在 `/login` 直接提前返回，不清理残留展示身份，问题每次刷新复发。（2026-12-16 历史背景；2026-12-24 起登录改为公开首页上的弹窗，登录页已移除，路由与 401 分流见 [public-home-login-modal.md](public-home-login-modal.md) 规则 1「首页与访问分流」与规则 5「会话建立、过期与登出」。）
- `proxy.ts` 在无 token / 过期 token / 吊销时跳转 `/login`，其中只有吊销分支清理 `leosa-auth-token`，`leosa-user` 一直保留。

## 业务规则

### 1. 展示缓存与已确认会话分离

1.1 `leosa-user` 仅作为展示缓存（SSR 首帧与客户端初始展示、设备本地缓存的初始账号作用域键），不构成登录有效证明。

1.2 用户 store 增加会话确认状态 `sessionStatus`：

- `unknown`：尚未经过 `/me` 或登录/注册成功确认；即使存在缓存用户也保持 `unknown`。
- `authenticated`：`/me` 成功返回用户，或登录/注册成功；此状态下的 `user` 为已确认会话用户。
- `guest`：`/me` 返回空/401，或会话失效、登出；`user` 清空。

1.3 `useCurrentUser()` 保持现有展示语义（`initialized` 前返回 `store.user ?? cachedUser`，之后返回 `store.user`）；`useSessionUser()` 仅在 `sessionStatus === "authenticated"` 时返回用户，缓存占位、未确认与访客一律返回 `null`。展示 UI 使用 `useCurrentUser()`，“是否已登录”类判断与副作用只使用 `useSessionUser()`。

1.4 `initializeSession()` 只返回已确认会话用户：`/me` 成功返回用户，未登录、401、空响应或仅有展示缓存时返回 `null`。

### 2. 失效会话统一清理

2.1 `entities/user` 提供本地失效命令 `invalidateSession()`：同步清空 `user` / `storage`、置 `initialized = true` 与 `sessionStatus = "guest"`，经既有 store 订阅清除 `leosa-user` cookie 并触发会话切换；不请求服务端、不导航。`logout()` 复用该本地清态后再向服务端注销。

2.2 全局 401 处理按当前会话状态分流（已确认会话 → 过期流程：`logout()`、一次性过期提示标记与回公开首页登录；游客 / 未确认会话 → 仅调用 `invalidateSession()` 本地失效清理，不提示、不导航、不调用服务端登出）。分流与提示规则由 [public-home-login-modal.md](public-home-login-modal.md) 规则 5「会话建立、过期与登出」定义，本文不重复；本地失效统一复用 2.1 的 `invalidateSession()`。

2.3 `/me` 返回 401 或空响应时，store 清空 `user` / `storage` 并置 `guest`；既有 `user` id 变化触发缓存 cookie 清除与会话切换。

2.4 `proxy.ts` 在确定为未登录的受保护路由与 `/` 请求（无 token、本地过期/损坏 token、后端实测吊销）回落到公开首页登录前，响应中同时过期 `leosa-user`（吊销同时过期 `leosa-auth-token`）；后端不可达且 `WEB_AUTH_GATE_MODE=fail-closed` 时仍保留 cookie（后端恢复后可继续会话，不属于吊销）。`/inspirations` 为公开页、不经过 `proxy.ts`，其残留展示缓存由客户端 `/me` 探测 401 静默清理（[public-home-login-modal.md](public-home-login-modal.md) 规则 5「会话建立、过期与登出」）。`leosa-user` cookie 名使用单一共享常量，供根布局、`entities/user` 与 `proxy.ts` 共用。

### 3. 登录态副作用仅认已确认会话

3.1 `UploadFormatsWarmup` 仅在 `useSessionUser()` 非空（已确认会话）时调用 `loadUploadFormats()`；公开首页 / 游客态的缓存占位、未登录或未确认状态不发起 `/api/files/upload-limits` 请求。

3.2 `AppProviders` 的 QueryClient 账号键使用展示身份 `useCurrentUser()?.id`（含首帧缓存），保留按账号切换重建缓存的现有语义，且不因 `/me` 确认而额外重建。`SettingsModal` 的展示用户改用 `useCurrentUser()`。

## 技术影响

- 前端共享常量：新增 `web/src/lib/user-cookie-name.ts`，根布局、`entities/user/user-cookie.ts` 与 `proxy.ts` 共用；`USER_COOKIE` 不经 `entities/user` 公共入口转发。
- `entities/user`：`store.ts` 增加 `sessionStatus` 与 `invalidateSession`；`selectors.ts` 收紧 `useSessionUser`；`commands.ts` / `index.ts` 导出 `invalidateSession`；`initializeSession` 仅返回已确认用户。
- `lib/api/client.ts`：未授权处理器返回处理结果（`expired` / `silent`）；过期分支写一次性标记并调用注入导航，静默分支仅本地清理；分流规则见 [public-home-login-modal.md](public-home-login-modal.md) 规则 5「会话建立、过期与登出」。
- `providers/AppProviders.tsx`：401 处理器按会话状态分派 `invalidateSession` / `logout`（见 [public-home-login-modal.md](public-home-login-modal.md) 规则 5「会话建立、过期与登出」）；预热改认已确认会话；QueryClient key 改读展示身份。
- `proxy.ts`：确定为未登录的受保护路由与 `/` 响应过期 `leosa-user`（`/inspirations` 公开页不在 matcher）。
- `features/auth/components/SettingsModal.tsx`：改用 `useCurrentUser()`。
- 同步更新 `specs/web/web-module-contracts.md` 规则 4 的引用与模块归属表。

## 异常与边界

- `/me` 网络故障（非 401）且仅有展示缓存：保留展示缓存、`initialized = true`、`sessionStatus` 保持 `unknown`，不触发登录态副作用；后续请求仍由服务端 401 兜底。
- 游客 / 公开页 401 清理幂等：重复触发不会提示、不会导航、不会重复登出请求；只有已存在用户身份变化时才触发会话切换，否则也执行会话切换以失效在途任务（当前分流见 [public-home-login-modal.md](public-home-login-modal.md) 规则 5「会话建立、过期与登出」）。
- `proxy.ts` 的 fail-closed 后端不可达分支不清 cookie，保持既有“后端恢复后可继续会话”语义。
- 缓存用户仍可用于模块加载时的初始账号作用域键（设备本地缓存隔离），但不会让 `useSessionUser()` 或 `initializeSession()` 认为已登录。

## 验收标准

1. 残留 `leosa-user` 缓存 cookie 且无有效登录凭据访问 `/inspirations`：不发起 `GET /api/files/upload-limits`，开发控制台不再出现 `[upload] 拉取 upload-limits 失败`；客户端 `/me` 探测 401 静默清理展示缓存 cookie；访问 `/` 或受保护路由时 `proxy.ts` 在重定向前响应过期 `leosa-user`，刷新后浏览器不再携带该 cookie。
2. 登录成功或 `/me` 确认后：`useSessionUser()` 返回用户，`loadUploadFormats()` 预热一次；仅存在展示缓存占位时不触发。
3. `/me` 401、空响应，以及游客 / 公开页与已确认会话受保护页面的 401：本地 `user` / `storage` 清空、`sessionStatus = "guest"`、`leosa-user` cookie 被清除；游客 / 公开页不提示不跳转；已确认会话的过期提示与回公开首页登录见 [public-home-login-modal.md](public-home-login-modal.md) 规则 5「会话建立、过期与登出」。
4. `proxy.ts`（匹配的 `/` 与受保护路由）：无 token / 过期 token / 吊销均过期 `leosa-user`；吊销同时过期 token；fail-closed 后端不可达保持无 Set-Cookie。
5. 相关单元测试、架构边界测试、类型检查与 lint 串行通过。

## 待确认事项

无。2026-12-16 用户已确认按上述方向实现。

## 当前状态

已实现（2026-12-16，用户确认验收）。2026-12-24 按 [public-home-login-modal.md](public-home-login-modal.md) 规则 5「会话建立、过期与登出」修订 401 分流（不再按登录页 pathname 判断）与 proxy 匹配范围，详见该 Spec 当前状态。已按确认方案完成实现与回归测试：`sessionStatus` / `invalidateSession` / `useSessionUser` / `initializeSession`、登录页与受保护页 401 分流、`proxy.ts` 展示缓存清理、预热与设置弹窗身份来源均已落地；已通过 Spec 链接检查、类型检查、web 全量 ESLint（仅存量 9 条 warning）、模块边界测试、web 全量 Vitest（354 文件 / 3595 用例）及预览页 `/login` 残留 cookie 复验（无 `upload-limits` 请求、cookie 清除）。代码已提交。
