/** POST /api/auth/logout — clear the dashboard session cookie. */

import { clearSessionCookie } from "../../utils/session"

export default defineEventHandler((event) => {
  clearSessionCookie(event)
  return { ok: true }
})
