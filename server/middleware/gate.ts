/**
 * Route gate:
 *   /api/dashboard/**  -> JSON 401 without a valid session
 *   /api/auth/**       -> public
 *   /v1/**, /health    -> public (own sk-sub-* / no auth)
 *   HTML page requests -> redirect to /login without a valid session
 */

import { isAuthed, passwordConfigured } from "../utils/session"

export default defineEventHandler((event) => {
  const path = event.path

  if (path.startsWith("/api/auth") || path.startsWith("/v1/") || path === "/health") return

  if (path.startsWith("/api/dashboard")) {
    if (!isAuthed(event)) {
      throw createError({ statusCode: 401, statusMessage: "Unauthorized", data: { message: "Dashboard session expired. Sign in again." } })
    }
    return
  }

  // Static assets, payloads and dev endpoints never accept text/html.
  const acceptsHtml = (getRequestHeaders(event).accept ?? "").includes("text/html")
  if (!acceptsHtml) return

  if (path === "/login") return

  if (!passwordConfigured()) return // fail open for pages when misconfigured; login POST will explain

  if (!isAuthed(event)) {
    return sendRedirect(event, "/login", 302)
  }
})
