#!/bin/sh
set -eu

# ------------------------------------------------------------
# Leosa web 容器入口（Next.js SSR）：
# 读取 /data/.env（由 api 容器首次启动生成并写入，web 容器只读挂载）中的
# WEB_AUTH_GATE_MODE，导出到进程环境供 Next 路由门（proxy.ts）读取，然后启动
# Next 生产服务。修改 /data/.env 后重启 web 容器即可生效。
# 优先级：/data/.env 中的值 > 容器环境变量 WEB_AUTH_GATE_MODE > 默认 fail-open。
# 仅接受 fail-closed，其他值一律按 fail-open（与 web/next.config.ts 一致）。
# DB / Redis / 上传目录等其余配置只由 api 容器读取，web 不依赖。
# ------------------------------------------------------------
ENV_FILE="${LEOSA_WEB_ENV_FILE:-/data/.env}"

read_env_value() {
  name="$1"
  [ -f "$ENV_FILE" ] || return 0
  tr -d '\r' < "$ENV_FILE" \
    | sed -n "s/^[[:space:]]*${name}[[:space:]]*=[[:space:]]*//p" \
    | tail -n 1 \
    | sed -e 's/^["'"'"']//' -e 's/["'"'"'].*$//'
}

mode_candidate="$(read_env_value WEB_AUTH_GATE_MODE)"
if [ -z "$mode_candidate" ]; then
  mode_candidate="${WEB_AUTH_GATE_MODE:-}"
fi
mode_candidate="$(printf '%s' "$mode_candidate" | tr -d '[:space:]')"
if [ "$mode_candidate" = "fail-closed" ]; then
  auth_gate_mode="fail-closed"
else
  auth_gate_mode="fail-open"
fi
export WEB_AUTH_GATE_MODE="$auth_gate_mode"
# 服务端路由门（proxy.ts）与内部 rewrite 的后端目标默认指向 compose 服务名；
# 其它编排可在容器环境显式覆盖。
export WEB_API_ORIGIN="${WEB_API_ORIGIN:-http://api:4000}"
echo "== Leosa web (Next.js): WEB_AUTH_GATE_MODE=${auth_gate_mode}, api=${WEB_API_ORIGIN} =="

exec npm -w web run start -- -H 0.0.0.0 -p 3000
