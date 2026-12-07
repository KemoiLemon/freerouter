/** GET /api/dashboard/keys — list existing subscriber keys (masked). */

import { listKeys } from "../../utils/keys"

export default defineEventHandler(() => {
  return { keys: listKeys() }
})
