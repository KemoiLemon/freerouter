/** GET /v1/models — model scan endpoint (sk-sub-* auth). */

import { VIRTUAL_IDS } from "../../utils/config"
import { findActiveKeyByHash, hashKey, presentedKey } from "../../utils/keys"
import { resolve } from "../../utils/router"
import { getScanner } from "../../utils/scanner"

function openaiError(status: number, message: string, code: string): never {
  throw createError({
    statusCode: status,
    statusMessage: message,
    data: { error: { message, type: status === 401 ? "authentication_error" : "invalid_request_error", code } },
  })
}

export default defineEventHandler((event) => {
  const key = presentedKey(getRequestHeaders(event) as { authorization?: string; "x-api-key"?: string })
  if (!key) {
    openaiError(401, "Missing subscriber key. Send 'Authorization: Bearer sk-sub-...' or 'x-api-key: sk-sub-...'.", "missing_subscriber_key")
  }
  if (!findActiveKeyByHash(hashKey(key))) {
    openaiError(401, "Invalid subscriber key.", "invalid_subscriber_key")
  }

  const snapshot = getScanner().current
  if (!snapshot || snapshot.models.length === 0) {
    const reason = !snapshot ? "model_catalog_scan_pending" : "no_free_models_available"
    openaiError(503, `Model catalog unavailable: ${reason}.`, reason)
  }

  const created = Math.floor(snapshot.scannedAt / 1000)
  const data = VIRTUAL_IDS.map((id) => {
    const decision = resolve(id, snapshot)!
    return {
      id,
      object: "model",
      created,
      owned_by: "freerouter",
      routing: {
        upstream_model: decision.upstreamModel,
        context_length: decision.contextLength,
        bias: decision.bias,
        min_context_tokens: decision.minContextTokens,
        fell_back: decision.fellBack,
      },
    }
  })
  return { object: "list", data }
})
