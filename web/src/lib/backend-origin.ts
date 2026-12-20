/**
 * 服务端访问 Hono 后端的内网源地址。
 *
 * Web 容器部署在 Nginx 网关之后，`/api` 由网关直连 api 容器、不经过 Next；
 * 服务端发起的后端请求（路由门校验、流式上传转发）必须直接使用内部地址，
 * 不能使用请求的公开 origin，否则会经公网入口绕行甚至不可达。
 *
 * `WEB_API_ORIGIN` 由部署环境在运行期注入（compose 指向 `http://api:9211`）；
 * 本地开发缺省回落 `http://localhost:${API_PORT}`（`API_PORT` 缺省 9211）。
 */
export function backendOrigin(): string {
  const configured = process.env.WEB_API_ORIGIN?.trim();
  if (configured) return configured.replace(/\/$/, "");
  return `http://localhost:${process.env.API_PORT?.trim() || "9211"}`;
}
