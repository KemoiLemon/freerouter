<img src="assets/icon.svg" width="64" height="64" alt="">

# freerouter

An OpenAI-compatible proxy to the **most intelligent FREE model** on the Command
Code Provider API — with a password-protected Nuxt UI dashboard.

| Virtual model | Resolves to |
| --- | --- |
| `freerouter-1M` | The most intelligent FREE model with a **>= 1M token** context window |
| `freerouter-272k` | The most intelligent FREE model with a **>= 272K token** context window |

Requests to `POST /v1/chat/completions` are forwarded to
`https://api.commandcode.ai/provider/v1/chat/completions` with the virtual
model rewritten to the winning upstream model (e.g. `stealth/tinsel-alpha:free`).

Created in [T3 Code](https://t3.codes).

## What's inside

One Nuxt 4 app serves everything (dashboard UI + `/v1` API on one port):

- **Dashboard** ([Nuxt UI v4](https://ui.nuxt.com), mono theme, heroicons):
  - login behind a password from `.env` (signed HttpOnly session cookie)
  - **Request history** — every proxied chat completion, success or failure,
    with key name, virtual + upstream model, HTTP status, tokens in/out,
    latency and error messages. Auto-refreshes.
  - **API keys** — generate `sk-sub-*` keys (full plaintext shown exactly once,
    then only a masked `sk-sub-abcd…wxyz`), see past keys with usage stats,
    revoke instantly.
- **Storage** — SQLite (better-sqlite3, WAL) at `DATABASE_PATH`; tables
  `api_keys` (hash + mask, never plaintext) and `request_logs`.
- **FREE-model scanner** — every `SCAN_INTERVAL_MS`, the upstream catalog
  (context windows) and the Command Code pricing page (the "is free" deal list)
  are combined into the FREE pool.
- **Model routing page** — per-model **bias index** (default 0; higher wins,
  ties break on larger context) and whitelist/blacklist switch. Blocked models
  are excluded from routing; blocking everything makes chat completions return
  503. If no allowed model meets a virtual model's context threshold, the
  router falls back to the allowed model with the largest context window
  (`x-freerouter-fell-back` header, `fallback` badge). Prefs persist in the
  `model_prefs` table.

## Installing on Alpine Linux (OpenRC)

```sh
doas ./scripts/install-alpine.sh
```

The script installs Node 26 (`nodejs-current`, community repo), npm, pnpm and a
build toolchain fallback for better-sqlite3 via `apk`, deploys the checkout to
`/opt/freerouter`, creates a `freerouter` system user, writes
`/etc/freerouter/freerouter.env` (generating a dashboard password) and a
`/etc/init.d/freerouter` OpenRC service, enables it in the default runlevel and
starts it. Re-running it redeploys and rebuilds while keeping your env file and
database. Flags: `--no-start`, `--help`.

Afterwards set `UPSTREAM_API_KEY` in `/etc/freerouter/freerouter.env` and run
`rc-service freerouter restart`. Logs land in `/var/log/freerouter/`.

## Requirements

- Node.js **>= 26**
- [pnpm](https://pnpm.io)
- A Command Code API key with Provider API access (`UPSTREAM_API_KEY`)

## Quickstart

```sh
pnpm install
cp .env.example .env   # set DASHBOARD_PASSWORD and UPSTREAM_API_KEY

pnpm dev               # development (auto-loads .env)
# or
pnpm build && pnpm start
```

Open `http://localhost:3000`, sign in with `DASHBOARD_PASSWORD`, generate an
API key, and point any OpenAI-compatible client at:

```
http://localhost:3000/v1
```

## Environment variables

Values live in `.env` (copy [.env.example](.env.example)) or the process env.

| Variable | Default | Meaning |
| --- | --- | --- |
| `DASHBOARD_PASSWORD` | — | Dashboard login password (required for the dashboard) |
| `DASHBOARD_SECRET` | derived | HMAC secret for session cookies; derived from the password when unset |
| `HOST` | `127.0.0.1` | Bind address |
| `PORT` | `3000` | Bind port |
| `UPSTREAM_API_KEY` | — | Bearer key sent to the upstream Provider API (required for chat completions) |
| `UPSTREAM_BASE_URL` | `https://api.commandcode.ai/provider/v1` | Upstream OpenAI-compatible base URL |
| `DATABASE_PATH` | `./data/freerouter.db` | SQLite database file |
| `SCAN_INTERVAL_MS` | `600000` | FREE-model re-scan interval (min 30 s) |

## Endpoints

| Route | Auth | Meaning |
| --- | --- | --- |
| `/login`, `/history`, `/keys` | dashboard password | Dashboard UI (unauthenticated requests redirect to `/login`) |
| `/api/auth/*`, `/api/dashboard/*` | session cookie | Dashboard API (history, keys, model prefs) |
| `GET /health` | none | Liveness + current routing decisions |
| `GET /v1/models` | `Bearer sk-sub-*` | Model scan endpoint: the two virtual models + routing metadata |
| `POST /v1/chat/completions` | `Bearer sk-sub-*` | OpenAI Chat Completions proxy (`stream: true` pipes SSE through) |

Every `/v1/chat/completions` attempt — success or failure — is recorded in
`request_logs` with tokens parsed from the upstream usage (buffered responses
and the final SSE usage chunk both).

## Using it from OpenCode

See [opencode.jsonc.example](opencode.jsonc.example) — a custom
OpenAI-compatible provider pointing at the proxy with the `sk-sub-*` key.

**Dynamic context windows.** Routing is dynamic, so the real upstream window
behind `freerouter-1M` can change between scans (fallback to a smaller model,
new deals), while OpenCode's `limit.context` in config is static. Two layers
keep this safe:

1. **Overflow pass-through (always on).** When the resolved FREE model rejects
   an oversized request, freerouter forwards the upstream error verbatim — the
   canonical `context_length_exceeded` shape — and OpenCode automatically
   compacts once and retries ([compaction → Recovery](https://opencode.ai/docs/compaction)).
2. **Local enforcement (opt-in, `FREEROUTER_ENFORCE_WINDOW=1`).** freerouter
   knows the resolved model's window and returns that same canonical 400
   *before* calling upstream when a request is estimated to exceed it — so
   compaction triggers immediately, without paying the failed round-trip.
   Requests with image/base64 content skip the heuristic and rely on the
   upstream's verdict.

Tune `limit.context` in the config to the smallest window you expect FREE
routing to resolve (freerouter's routing page shows each model's context), and
enlarges it automatically as routing picks bigger models — OpenCode's
proactive compaction uses the static value; enforcement covers the gaps.

## Project layout

```
app/                    dashboard (Nuxt UI, mono theme)
  pages/login.vue       password sign-in (UAuthForm)
  pages/history.vue     request history table + stats
  pages/routing.vue     per-model bias index + blacklist switches
  pages/keys.vue        key generation / revocation
  assets/css/main.css   mono theme (--ui-radius, Geist fonts)
server/
  middleware/gate.ts    session gate for pages + dashboard API
  api/                  auth + dashboard endpoints
  routes/v1/            health, models scan, chat completions proxy
  utils/                db (SQLite), keys, session, scanner, router, config
```
