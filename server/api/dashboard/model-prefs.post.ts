/**
 * POST /api/dashboard/model-prefs
 * Body: { modelId: string, bias?: number, blacklisted?: boolean }
 * At least one of bias / blacklisted is required.
 */

import { setModelPref } from "../../utils/db"

export default defineEventHandler(async (event) => {
  const body = await readBody<{ modelId?: unknown; bias?: unknown; blacklisted?: unknown }>(event).catch(() => null)

  const modelId = typeof body?.modelId === "string" ? body.modelId.trim() : ""
  if (modelId === "" || modelId.length > 200) {
    throw createError({ statusCode: 400, statusMessage: "Invalid modelId" })
  }

  const hasBias = body?.bias !== undefined
  const hasBlacklisted = body?.blacklisted !== undefined
  if (!hasBias && !hasBlacklisted) {
    throw createError({ statusCode: 400, statusMessage: "Nothing to update: pass bias or blacklisted" })
  }

  let bias: number | undefined
  if (hasBias) {
    if (body?.bias === null) {
      bias = 0 // clearing the override returns the model to the default index
    } else if (typeof body?.bias === "number" && Number.isFinite(body.bias)) {
      bias = Math.max(-1000, Math.min(1000, body.bias))
    } else {
      throw createError({ statusCode: 400, statusMessage: "bias must be a finite number or null" })
    }
  }

  let blacklisted: boolean | undefined
  if (hasBlacklisted) {
    if (typeof body?.blacklisted !== "boolean") {
      throw createError({ statusCode: 400, statusMessage: "blacklisted must be a boolean" })
    }
    blacklisted = body.blacklisted
  }

  const pref = setModelPref(modelId, { bias, blacklisted })
  return { ok: true, pref }
})
