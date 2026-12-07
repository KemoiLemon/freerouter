/**
 * Dashboard authentication: one shared password -> signed session cookie.
 *
 * The cookie value is "<expiresAtMs>.<hmac>", HMAC-SHA256 over the expiry with
 * a secret derived from DASHBOARD_PASSWORD (or DASHBOARD_SECRET when set), so
 * changing the password invalidates outstanding sessions.
 */

import { createHmac, createHash } from "node:crypto"
import { setCookie, getCookie, deleteCookie } from "h3"
import type { H3Event } from "h3"
import { DASHBOARD_PASSWORD, DASHBOARD_SECRET } from "./config"
import { safeEqual } from "./keys"

export const SESSION_COOKIE = "freerouter_session"
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000 // 7 days

function sessionSecret(): string {
  if (DASHBOARD_SECRET !== "") return DASHBOARD_SECRET
  return createHash("sha256").update(`freerouter-session:${DASHBOARD_PASSWORD}`).digest("hex")
}

function sign(expiry: string): string {
  return createHmac("sha256", sessionSecret()).update(`session:${expiry}`).digest("base64url")
}

export function passwordConfigured(): boolean {
  return DASHBOARD_PASSWORD !== ""
}

/** Timing-safe password check; never matches when no password is configured. */
export function checkPassword(input: string): boolean {
  if (DASHBOARD_PASSWORD === "" || input === "") return false
  return safeEqual(input, DASHBOARD_PASSWORD)
}

export function issueSessionToken(): string {
  const expiry = String(Date.now() + SESSION_TTL_MS)
  return `${expiry}.${sign(expiry)}`
}

export function verifySessionToken(token: string | undefined): boolean {
  if (!token) return false
  const dot = token.indexOf(".")
  if (dot <= 0) return false
  const expiry = token.slice(0, dot)
  const signature = token.slice(dot + 1)
  if (!/^\d+$/.test(expiry)) return false
  if (Number(expiry) <= Date.now()) return false
  return safeEqual(signature, sign(expiry))
}

export function isAuthed(event: H3Event): boolean {
  return verifySessionToken(getCookie(event, SESSION_COOKIE))
}

export function setSessionCookie(event: H3Event): void {
  setCookie(event, SESSION_COOKIE, issueSessionToken(), {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  })
}

export function clearSessionCookie(event: H3Event): void {
  deleteCookie(event, SESSION_COOKIE, { path: "/" })
}
