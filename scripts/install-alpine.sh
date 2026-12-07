#!/usr/bin/env bash
#
# freerouter installer for Alpine Linux.
#
# Installs runtime dependencies via apk, deploys this checkout to /opt/freerouter,
# builds the Nuxt app, creates a dedicated service user, writes
# /etc/freerouter/freerouter.env, and registers an OpenRC service.
#
# Safe to re-run: redeploys and rebuilds, keeps the existing env file and database.
#
# Usage:
#   doas ./scripts/install-alpine.sh [--no-start] [--help]
#
# Flags:
#   --no-start   register the service but do not start it now
#   --help       show this help

set -Eeuo pipefail

# ----------------------------------------------------------------- config

APP_DIR="/opt/freerouter"
CONF_DIR="/etc/freerouter"
CONF_FILE="${CONF_DIR}/freerouter.env"
DATA_DIR="/var/lib/freerouter"
LOG_DIR="/var/log/freerouter"
SERVICE_NAME="freerouter"
SERVICE_USER="freerouter"
SERVICE_GROUP="freerouter"
REQUIRED_NODE_MAJOR=26

# ----------------------------------------------------------------- logging

log()  { printf '[freerouter] %s\n' "$*"; }
die()  { printf '[freerouter] ERROR: %s\n' "$*" >&2; exit 1; }
trap 'printf "[freerouter] failed at line %s\n" "$LINENO" >&2' ERR

usage() { sed -n '2,16p' "$0"; }

# ----------------------------------------------------------------- flags

START_SERVICE=1
while [ "$#" -gt 0 ]; do
  case "$1" in
    --no-start) START_SERVICE=0 ;;
    -h|--help) usage; exit 0 ;;
    *) die "unknown argument: $1 (see --help)" ;;
  esac
  shift
done

# ----------------------------------------------------------------- checks

[ "$(id -u)" -eq 0 ] || die "must run as root (try: doas $0)"
command -v apk >/dev/null 2>&1 || die "apk not found: this installer targets Alpine Linux"
[ -f "$(dirname "$0")/../package.json" ] || die "run this script from within the freerouter checkout"

log "installing dependencies via apk"

# Node 26 lives in nodejs-current (community repo); stable 'nodejs' is 22/24.
apk add --no-cache ca-certificates nodejs-current npm || \
  die "apk failed to install nodejs-current (community repo disabled? try: apk add --repository=https://dl-cdn.alpinelinux.org/alpine/edge/community nodejs-current npm)"

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [ "${NODE_MAJOR:-0}" -lt "$REQUIRED_NODE_MAJOR" ]; then
  log "node $(node -v) is older than v${REQUIRED_NODE_MAJOR}; trying edge community repo"
  apk add --no-cache --repository=https://dl-cdn.alpinelinux.org/alpine/edge/community nodejs-current npm || \
    die "could not install node >= ${REQUIRED_NODE_MAJOR}"
  NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
  [ "${NODE_MAJOR:-0}" -ge "$REQUIRED_NODE_MAJOR" ] || \
    die "node >= ${REQUIRED_NODE_MAJOR} is required (installed: $(node -v))"
fi
log "node $(node -v), npm $(npm -v)"

# pnpm: packaged in community on recent releases, npm as fallback.
if ! apk add --no-cache pnpm >/dev/null 2>&1; then
  npm install -g pnpm@12 >/dev/null
fi
log "pnpm $(pnpm -v)"

# ----------------------------------------------------------------- service user

if ! id "$SERVICE_USER" >/dev/null 2>&1; then
  addgroup -S "$SERVICE_GROUP"
  adduser -S -D -H -G "$SERVICE_GROUP" -s /sbin/nologin "$SERVICE_USER"
  log "created system user ${SERVICE_USER}"
fi

# ----------------------------------------------------------------- deploy + build

log "deploying to ${APP_DIR}"
mkdir -p "$APP_DIR"
tar -C "$(dirname "$0")/.." \
  --exclude=./node_modules --exclude=./.git --exclude=./.output \
  --exclude=./.nuxt --exclude=./data --exclude=./keys --exclude=./.env \
  -cf - . | tar -C "$APP_DIR" -xf -

log "installing packages and building (this takes a minute)"
(
  cd "$APP_DIR"
  pnpm install --frozen-lockfile
  pnpm build
) || {
  # better-sqlite3 has no musl prebuild for this arch -> compile from source.
  log "build failed; installing toolchain (python3, make, g++) and retrying"
  apk add --no-cache python3 make g++
  (
    cd "$APP_DIR"
    pnpm install --frozen-lockfile
    pnpm build
  )
}
[ -f "${APP_DIR}/.output/server/index.mjs" ] || die "build did not produce .output/server/index.mjs"

# ----------------------------------------------------------------- config + state

mkdir -p "$CONF_DIR" "$DATA_DIR" "$LOG_DIR"
chown -R "$SERVICE_USER":"$SERVICE_GROUP" "$APP_DIR" "$DATA_DIR" "$LOG_DIR"

if [ ! -f "$CONF_FILE" ]; then
  DASHBOARD_PASSWORD="$(node -p 'require("crypto").randomBytes(18).toString("base64url")')"
  cat > "$CONF_FILE" <<EOF
# freerouter configuration. Loaded via node --env-file at service start.

HOST=0.0.0.0
PORT=3000
DATABASE_PATH=${DATA_DIR}/freerouter.db

# Command Code API key (https://commandcode.ai/settings/keys) - required
# for chat completions; without it the endpoint returns 500.
UPSTREAM_API_KEY=

# Dashboard login password (generated; change it here if you like).
DASHBOARD_PASSWORD=${DASHBOARD_PASSWORD}

# Optional
#SCAN_INTERVAL_MS=600000
#FREEROUTER_ENFORCE_WINDOW=1
EOF
  chown root:"$SERVICE_GROUP" "$CONF_FILE"
  chmod 640 "$CONF_FILE"
  log "wrote $CONF_FILE"
  PASSWORD_GENERATED=1
else
  log "keeping existing $CONF_FILE"
  PASSWORD_GENERATED=0
fi

# ----------------------------------------------------------------- openrc service

cat > "/etc/init.d/${SERVICE_NAME}" <<EOF
#!/sbin/openrc-run

name="${SERVICE_NAME}"
description="OpenAI-compatible proxy to the most intelligent FREE model"

command="/usr/bin/node"
command_args="--env-file=${CONF_FILE} ${APP_DIR}/.output/server/index.mjs"
command_user="${SERVICE_USER}:${SERVICE_GROUP}"
directory="${APP_DIR}"
command_background="yes"
pidfile="/run/\${RC_SVC_NAME}.pid"
output_log="${LOG_DIR}/output.log"
error_log="${LOG_DIR}/error.log"
umask=077

depend() {
  need net
  use logger
}
EOF
chmod 755 "/etc/init.d/${SERVICE_NAME}"

if ! rc-update show default 2>/dev/null | grep -q "^.*[[:space:]]${SERVICE_NAME}\$"; then
  rc-update add "$SERVICE_NAME" default
  log "added ${SERVICE_NAME} to the default runlevel"
fi

# ----------------------------------------------------------------- start

if [ "$START_SERVICE" -eq 1 ]; then
  if rc-service "$SERVICE_NAME" status >/dev/null 2>&1; then
    log "restarting ${SERVICE_NAME} to pick up the new build"
    rc-service "$SERVICE_NAME" restart
  else
    log "starting ${SERVICE_NAME}"
    rc-service "$SERVICE_NAME" start
  fi
  rc-service "$SERVICE_NAME" status || die "service did not come up (see ${LOG_DIR}/error.log)"
else
  log "service registered; start it with: rc-service ${SERVICE_NAME} start"
fi

# ----------------------------------------------------------------- summary

PORT="$(grep -E '^PORT=' "$CONF_FILE" | tail -1 | cut -d= -f2- || echo 3000)"
log "install complete"
log "  dashboard:  http://127.0.0.1:${PORT}  (sign in with DASHBOARD_PASSWORD)"
if [ "$PASSWORD_GENERATED" -eq 1 ]; then
  log "  dashboard password: ${DASHBOARD_PASSWORD}"
fi
log "  config:     ${CONF_FILE}  (set UPSTREAM_API_KEY, then: rc-service ${SERVICE_NAME} restart)"
log "  database:   ${DATA_DIR}/freerouter.db"
log "  logs:       ${LOG_DIR}/output.log, ${LOG_DIR}/error.log"
