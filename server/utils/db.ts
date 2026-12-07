/**
 * SQLite storage (better-sqlite3, WAL mode).
 *
 *   api_keys      dashboard-minted subscriber keys (hash + mask only, no plaintext)
 *   request_logs  every proxied chat completion attempt, success or failure
 */

import Database from "better-sqlite3"
import { mkdirSync } from "node:fs"
import { dirname, resolve } from "node:path"

export const DATABASE_PATH = resolve(process.env.DATABASE_PATH ?? "./data/freerouter.db")

mkdirSync(dirname(DATABASE_PATH), { recursive: true })

export const db = new Database(DATABASE_PATH)
db.pragma("journal_mode = WAL")
db.pragma("foreign_keys = ON")

db.exec(`
  CREATE TABLE IF NOT EXISTS api_keys (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    name           TEXT    NOT NULL,
    key_hash       TEXT    NOT NULL UNIQUE,
    key_prefix     TEXT    NOT NULL,
    key_suffix     TEXT    NOT NULL,
    created_at     INTEGER NOT NULL,
    revoked_at     INTEGER,
    last_used_at   INTEGER,
    request_count  INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS request_logs (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at        INTEGER NOT NULL,
    api_key_id        INTEGER REFERENCES api_keys(id) ON DELETE SET NULL,
    virtual_model     TEXT    NOT NULL,
    upstream_model    TEXT,
    status            TEXT    NOT NULL CHECK (status IN ('success', 'failed')),
    status_code       INTEGER,
    stream            INTEGER NOT NULL DEFAULT 0,
    prompt_tokens     INTEGER,
    completion_tokens INTEGER,
    total_tokens      INTEGER,
    latency_ms        INTEGER,
    fell_back         INTEGER NOT NULL DEFAULT 0,
    error_message     TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_request_logs_created_at ON request_logs (created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_request_logs_status     ON request_logs (status);

  CREATE TABLE IF NOT EXISTS model_prefs (
    model_id    TEXT    PRIMARY KEY,
    bias        REAL    NOT NULL DEFAULT 0,
    blacklisted INTEGER NOT NULL DEFAULT 0,
    updated_at  INTEGER NOT NULL
  );
`)

export interface ApiKeyRow {
  id: number
  name: string
  key_hash: string
  key_prefix: string
  key_suffix: string
  created_at: number
  revoked_at: number | null
  last_used_at: number | null
  request_count: number
}

export interface RequestLogRow {
  id: number
  created_at: number
  api_key_id: number | null
  virtual_model: string
  upstream_model: string | null
  status: "success" | "failed"
  status_code: number | null
  stream: number
  prompt_tokens: number | null
  completion_tokens: number | null
  total_tokens: number | null
  latency_ms: number | null
  fell_back: number
  error_message: string | null
}

export interface RequestLogInput {
  created_at: number
  api_key_id: number | null
  virtual_model: string
  upstream_model: string | null
  status: "success" | "failed"
  status_code: number | null
  stream: boolean
  prompt_tokens: number | null
  completion_tokens: number | null
  total_tokens: number | null
  latency_ms: number | null
  fell_back: boolean
  error_message: string | null
}

const insertLogStmt = db.prepare(`
  INSERT INTO request_logs
    (created_at, api_key_id, virtual_model, upstream_model, status, status_code,
     stream, prompt_tokens, completion_tokens, total_tokens, latency_ms, fell_back, error_message)
  VALUES
    (@created_at, @api_key_id, @virtual_model, @upstream_model, @status, @status_code,
     @stream, @prompt_tokens, @completion_tokens, @total_tokens, @latency_ms, @fell_back, @error_message)
`)

export function insertRequestLog(input: RequestLogInput): void {
  try {
    insertLogStmt.run({
      ...input,
      stream: input.stream ? 1 : 0,
      fell_back: input.fell_back ? 1 : 0,
      api_key_id: input.api_key_id ?? null,
      upstream_model: input.upstream_model ?? null,
      status_code: input.status_code ?? null,
      prompt_tokens: input.prompt_tokens ?? null,
      completion_tokens: input.completion_tokens ?? null,
      total_tokens: input.total_tokens ?? null,
      latency_ms: input.latency_ms ?? null,
      error_message: input.error_message ?? null,
    })
  } catch (err) {
    console.error("[freerouter] failed to persist request log:", err)
  }
}

export interface HistoryPage {
  logs: Array<RequestLogRow & { api_key_name: string | null }>
  total: number
  succeeded: number
  failed: number
  prompt_tokens: number
  completion_tokens: number
}

/** Recent logs plus lifetime aggregates for the dashboard. */
export function getHistory(limit: number): HistoryPage {
  const cappedLimit = Math.min(Math.max(1, limit), 500)

  const logs = db
    .prepare(`
      SELECT l.*, k.name AS api_key_name
      FROM request_logs l
      LEFT JOIN api_keys k ON k.id = l.api_key_id
      ORDER BY l.created_at DESC, l.id DESC
      LIMIT ?
    `)
    .all(cappedLimit) as Array<RequestLogRow & { api_key_name: string | null }>

  const totals = db
    .prepare(`
      SELECT
        COUNT(*)                                AS total,
        COALESCE(SUM(status = 'success'), 0)    AS succeeded,
        COALESCE(SUM(status = 'failed'), 0)     AS failed,
        COALESCE(SUM(prompt_tokens), 0)         AS prompt_tokens,
        COALESCE(SUM(completion_tokens), 0)     AS completion_tokens
      FROM request_logs
    `)
    .get() as { total: number; succeeded: number; failed: number; prompt_tokens: number; completion_tokens: number }

  return { logs, ...totals }
}

// ---------------------------------------------------------------- model prefs

export interface ModelPrefRow {
  model_id: string
  bias: number
  blacklisted: number
  updated_at: number
}

export interface ModelPrefPatch {
  bias?: number
  blacklisted?: boolean
}

export function getModelPrefs(): ModelPrefRow[] {
  return db.prepare("SELECT * FROM model_prefs").all() as ModelPrefRow[]
}

const upsertPrefStmt = db.prepare(`
  INSERT INTO model_prefs (model_id, bias, blacklisted, updated_at)
  VALUES (@model_id, @bias, @blacklisted, @updated_at)
  ON CONFLICT(model_id) DO UPDATE SET
    bias        = excluded.bias,
    blacklisted = excluded.blacklisted,
    updated_at  = excluded.updated_at
`)

/** Create or update a model preference, merging the patch with the stored row. */
export function setModelPref(modelId: string, patch: ModelPrefPatch): ModelPrefRow {
  const existing = db.prepare("SELECT * FROM model_prefs WHERE model_id = ?").get(modelId) as ModelPrefRow | undefined
  const bias = patch.bias ?? existing?.bias ?? 0
  const blacklisted = patch.blacklisted ?? (existing ? existing.blacklisted === 1 : false)
  const updated_at = Date.now()
  upsertPrefStmt.run({ model_id: modelId, bias, blacklisted: blacklisted ? 1 : 0, updated_at })
  return { model_id: modelId, bias, blacklisted: blacklisted ? 1 : 0, updated_at }
}
