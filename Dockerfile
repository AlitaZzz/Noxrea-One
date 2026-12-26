# ============================================================
# Leosa - 三镜像构建（部署编排见 deploy/docker-compose.infra.yml 与 deploy/docker-compose.app.yml）
#   - gateway : Nginx 网关，唯一对外入口 3000 -> web:3000（页面）/ api:9211（API）
#   - web     : Next.js SSR（next start），容器内 3000（仅容器网络）
#   - api     : Hono HTTP + Worker，容器内 9211（仅容器网络）
# 构建目标：--target gateway / --target web / --target api
# ============================================================

# ------------------------------------------------------------
# 阶段 1：deps - 安装依赖（web / api 共用）
# ------------------------------------------------------------
FROM node:22-slim AS deps

WORKDIR /app

# 先复制全部源码：postinstall 的 prisma generate 需要 prisma/schema.prisma
COPY . .

# 安装依赖（postinstall 自动执行 prisma generate）
# 注意：本地 Windows 生成的 package-lock.json 缺少以下 Linux 原生包的实体
# （npm 生成 lockfile 时按当前平台 prune 了 optional deps），npm ci 后需按
# 主包版本显式补齐：lightningcss / @tailwindcss/oxide / rollup / unrs-resolver
RUN npm ci \
    && LIGHTCSS_VER=$(node -p "require('./node_modules/lightningcss/package.json').version") \
    && OXIDE_VER=$(node -p "require('./node_modules/@tailwindcss/oxide/package.json').version") \
    && ROLLUP_VER=$(node -p "require('./node_modules/rollup/package.json').version") \
    && UNRS_VER=$(node -p "require('./node_modules/unrs-resolver/package.json').version") \
    && npm install --no-save --ignore-scripts \
        "lightningcss-linux-x64-gnu@${LIGHTCSS_VER}" \
        "@tailwindcss/oxide-linux-x64-gnu@${OXIDE_VER}" \
        "@rollup/rollup-linux-x64-gnu@${ROLLUP_VER}" \
        "@unrs/resolver-binding-linux-x64-gnu@${UNRS_VER}"

# ------------------------------------------------------------
# 阶段 2：builder - 构建 Next.js 产物（web/.next）
# ------------------------------------------------------------
FROM deps AS builder

WORKDIR /app

# 应用名在构建期注入；WEB_API_ORIGIN 为 Next 内部 rewrite 目标（容器网络指向 api）。
# 生产 /api 由 Nginx 网关直连 api，Next 服务端路由门运行时同样读取 WEB_API_ORIGIN。
ARG WEB_API_ORIGIN=http://api:9211
ARG WEB_APP_NAME=Leosa

RUN printf 'WEB_APP_NAME=%s\n' "$WEB_APP_NAME" > .env \
    && if [ -n "$WEB_API_ORIGIN" ]; then printf 'WEB_API_ORIGIN=%s\n' "$WEB_API_ORIGIN" >> .env; fi

RUN npm run build

# ------------------------------------------------------------
# 阶段 3：api - Hono 后端与 Worker（Node + tsx + ffmpeg）
# ------------------------------------------------------------
FROM deps AS api

WORKDIR /app

ENV NODE_ENV=production

# ffmpeg 包含 ffprobe：媒体处理与帧探测；ca-certificates：出网访问上游 API
RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# 入口脚本（首次启动生成 /data/.env、等待依赖、执行迁移，仅启动 api 进程）
COPY docker-entrypoint.sh /app/docker-entrypoint.sh
RUN chmod +x /app/docker-entrypoint.sh

# 数据卷：上传文件与配置（数据库在 PostgreSQL 容器，不入此卷）
VOLUME ["/data"]

# 仅容器网络内暴露（由 Nginx 网关 /api 直连；不直接对外映射端口）
EXPOSE 9211

HEALTHCHECK --interval=10s --timeout=5s --start-period=60s --retries=12 \
    CMD node -e "fetch('http://127.0.0.1:9211/api/health/live').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

ENTRYPOINT ["/app/docker-entrypoint.sh"]

# ------------------------------------------------------------
# 阶段 4：web - Next.js SSR 服务（next start）
# ------------------------------------------------------------
FROM node:22-slim AS web

WORKDIR /app

ENV NODE_ENV=production

# 复制构建后的完整应用（依赖 + 源码 + web/.next + 构建期 .env）
COPY --from=builder /app /app

# 入口脚本：读取 /data/.env 的 WEB_AUTH_GATE_MODE 注入进程环境后启动 Next
COPY docker-web-entrypoint.sh /app/docker-web-entrypoint.sh
RUN chmod +x /app/docker-web-entrypoint.sh

# 仅容器网络内暴露（由 Nginx 网关转发页面与静态资源；不直接对外映射端口）
EXPOSE 3000

HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=12 \
    CMD node -e "fetch('http://127.0.0.1:3000/inspirations').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

ENTRYPOINT ["/app/docker-web-entrypoint.sh"]

# ------------------------------------------------------------
# 阶段 5：gateway - Nginx 网关（唯一对外入口）
# ------------------------------------------------------------
FROM nginx:1.29-alpine AS gateway

COPY nginx.conf /etc/nginx/conf.d/default.conf

# 唯一对外入口：页面/静态资源反代 web:3000，/api 反代 api:9211
EXPOSE 3000

HEALTHCHECK --interval=10s --timeout=5s --start-period=10s --retries=6 \
    CMD wget -q -O /dev/null http://127.0.0.1:3000/api/health/live || exit 1
