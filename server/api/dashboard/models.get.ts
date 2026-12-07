/** GET /api/dashboard/models — discovered FREE models merged with their prefs. */

import { getModelPrefs } from "../../utils/db"
import { getScanner } from "../../utils/scanner"

export interface RoutingModelRow {
  id: string
  name: string
  contextLength: number | null
  bias: number
  blacklisted: boolean
  /** false when the pref exists but the model is not in the current catalog snapshot. */
  inCatalog: boolean
}

export default defineEventHandler(() => {
  const snapshot = getScanner().current
  const prefs = getModelPrefs()
  const prefMap = new Map(prefs.map((p) => [p.model_id, p]))

  const rows: RoutingModelRow[] = []
  const seen = new Set<string>()

  for (const model of snapshot?.models ?? []) {
    seen.add(model.id)
    const pref = prefMap.get(model.id)
    rows.push({
      id: model.id,
      name: model.name,
      contextLength: model.contextLength,
      bias: pref?.bias ?? 0,
      blacklisted: pref?.blacklisted === 1,
      inCatalog: true,
    })
  }

  // Prefs for models that dropped out of the catalog (e.g. expired deals) stay visible.
  for (const pref of prefs) {
    if (!seen.has(pref.model_id)) {
      rows.push({
        id: pref.model_id,
        name: "—",
        contextLength: null,
        bias: pref.bias,
        blacklisted: pref.blacklisted === 1,
        inCatalog: false,
      })
    }
  }

  return {
    scannedAt: snapshot?.scannedAt ?? null,
    models: rows,
  }
})
