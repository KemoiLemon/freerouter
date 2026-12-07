/**
 * Subscriber keys: minted in the dashboard, verified on /v1/* requests.
 *
 * Plaintext is shown exactly once at creation; the database stores only the
 * sha256 hash plus a prefix/suffix pair for the masked list display.
 */

import { createHash, randomBytes, timingSafeEqual } from "node:crypto"
import { db, type ApiKeyRow } from "./db"

export interface CreatedKey {
  id: number
  name: string
  /** Full plaintext key — returned only by the creation call. */
  key: string
  masked: string
  created_at: number
}

export interface ApiKeyPublic {
  id: number
  name: string
  masked: string
  created_at: number
  revoked_at: number | null
  last_used_at: number | null
  request_count: number
}

function maskKey(keyPrefix: string, keySuffix: string): string {
  return `${keyPrefix}…${keySuffix}`
}

export function hashKey(key: string): string {
  return createHash("sha256").update(key, "utf8").digest("hex")
}

const insertKeyStmt = db.prepare(`
  INSERT INTO api_keys (name, key_hash, key_prefix, key_suffix, created_at)
  VALUES (@name, @key_hash, @key_prefix, @key_suffix, @created_at)
`)

/** Mint a new key. The plaintext is returned once and never stored. */
export function createKey(name: string): CreatedKey {
  const randomPart = randomBytes(32).toString("base64url")
  const key = `sk-sub-${randomPart}`
  const keyPrefix = `sk-sub-${randomPart.slice(0, 6)}`
  const keySuffix = randomPart.slice(-4)
  const created_at = Date.now()

  const info = insertKeyStmt.run({ name, key_hash: hashKey(key), key_prefix: keyPrefix, key_suffix: keySuffix, created_at })
  return { id: Number(info.lastInsertRowid), name, key, masked: maskKey(keyPrefix, keySuffix), created_at }
}

export function listKeys(): ApiKeyPublic[] {
  const rows = db.prepare("SELECT * FROM api_keys ORDER BY created_at DESC, id DESC").all() as ApiKeyRow[]
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    masked: maskKey(row.key_prefix, row.key_suffix),
    created_at: row.created_at,
    revoked_at: row.revoked_at,
    last_used_at: row.last_used_at,
    request_count: row.request_count,
  }))
}

export function revokeKey(id: number): boolean {
  const info = db.prepare("UPDATE api_keys SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL").run(Date.now(), id)
  return info.changes > 0
}

const findKeyStmt = db.prepare("SELECT * FROM api_keys WHERE key_hash = ?")

/** Look up a non-revoked key by its sha256 hash. */
export function findActiveKeyByHash(hash: string): ApiKeyRow | null {
  const row = findKeyStmt.get(hash) as ApiKeyRow | undefined
  if (!row || row.revoked_at !== null) return null
  return row
}

const touchStmt = db.prepare("UPDATE api_keys SET last_used_at = ?, request_count = request_count + 1 WHERE id = ?")

/** Record one proxied request against the key (best effort). */
export function touchKey(id: number): void {
  try {
    touchStmt.run(Date.now(), id)
  } catch (err) {
    console.error("[freerouter] failed to touch api key:", err)
  }
}

/** Extract the sk-sub-* key from a request, or null when absent. */
export function presentedKey(headers: { authorization?: string; "x-api-key"?: string }): string | null {
  const auth = headers.authorization
  if (auth && /^Bearer\s+/i.test(auth)) {
    const key = auth.replace(/^Bearer\s+/i, "").trim()
    if (key.startsWith("sk-sub-")) return key
  }
  const xKey = headers["x-api-key"]
  if (xKey && xKey.trim().startsWith("sk-sub-")) return xKey.trim()
  return null
}

/** Constant-time equality helper. */
export function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8")
  const bufB = Buffer.from(b, "utf8")
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB)
}
