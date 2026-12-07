/** POST /api/auth — exchange the dashboard password for a session cookie. */

import { checkPassword, passwordConfigured, setSessionCookie } from "../../utils/session"

export default defineEventHandler(async (event) => {
  if (!passwordConfigured()) {
    throw createError({
      statusCode: 500,
      statusMessage: "Dashboard is not configured",
      data: { message: "Set DASHBOARD_PASSWORD in the environment and restart the server." },
    })
  }

  const body = await readBody<{ password?: unknown }>(event).catch(() => null)
  const password = typeof body?.password === "string" ? body.password : ""

  if (!checkPassword(password)) {
    throw createError({ statusCode: 401, statusMessage: "Invalid password", data: { message: "Wrong password." } })
  }

  setSessionCookie(event)
  return { ok: true }
})
