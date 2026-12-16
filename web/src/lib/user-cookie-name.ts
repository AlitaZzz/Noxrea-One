/**
 * 用户展示缓存 cookie 名。
 * 无 "use client"、无业务依赖：entities/user、根布局与 proxy.ts 共用同一常量，
 * 避免服务端代理与客户端 store 各自维护字面量。
 */
export const USER_COOKIE = "noxrea-user";
