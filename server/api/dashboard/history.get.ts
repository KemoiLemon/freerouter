/** GET /api/dashboard/history?limit=N — recent request logs + aggregates. */

import { getHistory } from "../../utils/db"

export default defineEventHandler((event) => {
  const query = getQuery(event)
  const rawLimit = Number(query.limit)
  const limit = Number.isFinite(rawLimit) ? Math.trunc(rawLimit) : 100
  return getHistory(limit)
})
