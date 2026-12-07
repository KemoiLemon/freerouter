/** GET /api/auth/me — whether the current request carries a valid session. */

import { isAuthed, passwordConfigured } from "../../utils/session"

export default defineEventHandler((event) => {
  return { authed: isAuthed(event), passwordConfigured: passwordConfigured() }
})
