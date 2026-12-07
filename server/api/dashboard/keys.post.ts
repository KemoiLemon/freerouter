/** POST /api/dashboard/keys — mint a key; the plaintext is returned exactly once. */

import { createKey } from "../../utils/keys"

export default defineEventHandler(async (event) => {
  const body = await readBody<{ name?: unknown }>(event).catch(() => null)
  const name = typeof body?.name === "string" && body.name.trim() !== "" ? body.name.trim().slice(0, 100) : "untitled"
  return createKey(name)
})
