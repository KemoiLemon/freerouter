/**
 * Virtual model routing.
 *
 *   freerouter-1M    -> highest-bias FREE model with a >=1M token context window
 *   freerouter-272k  -> highest-bias FREE model with a >=272K token context window
 *
 * Ranking uses the per-model **bias index** set in the dashboard (default 0,
 * higher wins); detected intelligence plays no part. Blacklisted models are
 * excluded entirely. Ties break on the larger context window. When no allowed
 * model meets the context threshold, the router falls back to the allowed
 * model with the largest context window so requests always go through. When
 * every model is blacklisted, resolve() returns null -> 503.
 */

import { VIRTUAL_MODELS, type VirtualModelId } from "./config"
import { getModelPrefs } from "./db"
import type { FreeModel, Snapshot } from "./scanner"

export interface RoutingDecision {
  upstreamModel: string
  contextLength: number
  /** Bias index used for ranking (dashboard-adjustable, default 0). */
  bias: number
  minContextTokens: number
  /** true when no allowed model met the threshold and the largest-context one was used. */
  fellBack: boolean
}

export function isVirtualModel(model: string): model is VirtualModelId {
  return Object.hasOwn(VIRTUAL_MODELS, model)
}

export function biasFor(modelId: string, prefs: Map<string, { bias: number; blacklisted: number }>): number {
  return prefs.get(modelId)?.bias ?? 0
}

/** Pick the best allowed FREE model for a virtual model id, or null when none is allowed. */
export function resolve(virtualModel: VirtualModelId, snapshot: Snapshot): RoutingDecision | null {
  const { minContextTokens } = VIRTUAL_MODELS[virtualModel]
  const prefs = new Map(getModelPrefs().map((p) => [p.model_id, p]))
  const allowed = snapshot.models.filter((m: FreeModel) => prefs.get(m.id)?.blacklisted !== 1)
  if (allowed.length === 0) return null

  const ranked = [...allowed].sort((a, b) =>
    (biasFor(b.id, prefs) - biasFor(a.id, prefs))
    || (b.contextLength - a.contextLength)
    || a.id.localeCompare(b.id),
  )

  const qualified = ranked.find((m) => m.contextLength >= minContextTokens)
  if (qualified) {
    return {
      upstreamModel: qualified.id,
      contextLength: qualified.contextLength,
      bias: biasFor(qualified.id, prefs),
      minContextTokens,
      fellBack: false,
    }
  }

  // Fallback: largest context window among allowed models.
  const largest = [...allowed].sort((a, b) => b.contextLength - a.contextLength)[0]
  if (!largest) return null
  return {
    upstreamModel: largest.id,
    contextLength: largest.contextLength,
    bias: biasFor(largest.id, prefs),
    minContextTokens,
    fellBack: true,
  }
}
