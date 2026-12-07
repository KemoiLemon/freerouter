/** GET /health — liveness + current routing decisions (no auth). */

import { VIRTUAL_IDS } from "../utils/config"
import { resolve } from "../utils/router"
import { getScanner } from "../utils/scanner"

export default defineEventHandler(() => {
  const snapshot = getScanner().current
  const routing: Record<string, unknown> = {}
  for (const id of VIRTUAL_IDS) {
    if (snapshot) {
      const decision = resolve(id, snapshot)
      if (decision) {
        routing[id] = {
          upstream_model: decision.upstreamModel,
          context_length: decision.contextLength,
          bias: decision.bias,
          min_context_tokens: decision.minContextTokens,
          fell_back: decision.fellBack,
        }
      }
    }
  }
  return {
    ok: true,
    catalog: snapshot
      ? { scanned_at: new Date(snapshot.scannedAt).toISOString(), catalog_size: snapshot.catalogSize, free_models: snapshot.models.length }
      : null,
    routing,
  }
})
