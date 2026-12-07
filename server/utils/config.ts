/**
 * Runtime configuration, read from the environment at call time where it can
 * change between boot and build (Nuxt loads .env for `nuxt dev`; production
 * reads process.env via `node --env-file-if-exists=.env .output/server/index.mjs`).
 */

export const DASHBOARD_PASSWORD = process.env.DASHBOARD_PASSWORD ?? ""

/** HMAC secret for the dashboard session cookie; derives from the password when unset. */
export const DASHBOARD_SECRET = process.env.DASHBOARD_SECRET ?? ""

export const UPSTREAM_BASE_URL = (process.env.UPSTREAM_BASE_URL ?? "https://api.commandcode.ai/provider/v1").replace(/\/+$/, "")

export const UPSTREAM_API_KEY = process.env.UPSTREAM_API_KEY ?? ""

export const SCAN_INTERVAL_MS = Math.max(30_000, Math.trunc(Number(process.env.SCAN_INTERVAL_MS ?? 600_000)) || 600_000)

/**
 * Enforce the resolved model's context window locally: when the request is
 * (very roughly) estimated to exceed the window, return a canonical
 * `context_length_exceeded` error before calling upstream, so harnesses like
 * OpenCode trigger compaction immediately instead of paying the upstream
 * round-trip. Off by default; the upstream's own overflow error is forwarded
 * verbatim either way.
 */
export const ENFORCE_WINDOW = ["1", "true"].includes((process.env.FREEROUTER_ENFORCE_WINDOW ?? "").toLowerCase())

/** Max request body bytes forwarded to the upstream (same cap as Anthropic's API). */
export const MAX_BODY_BYTES = 33_554_432

export const upstream = {
  modelsUrl: `${UPSTREAM_BASE_URL}/models`,
  chatCompletionsUrl: `${UPSTREAM_BASE_URL}/chat/completions`,
} as const

/** Public Command Code pages the scanner scrapes for the FREE deal list. */
export const pages = {
  pricingDocs: "https://commandcode.ai/docs/resources/pricing-limits",
} as const

/** Virtual models exposed by this proxy. */
export const VIRTUAL_MODELS = {
  "freerouter-1M": { minContextTokens: 1_000_000, description: "Routes to the most intelligent FREE model with a >=1M token context window." },
  "freerouter-272k": { minContextTokens: 272_000, description: "Routes to the most intelligent FREE model with a >=272K token context window." },
} as const

export type VirtualModelId = keyof typeof VIRTUAL_MODELS

export const VIRTUAL_IDS = Object.keys(VIRTUAL_MODELS) as VirtualModelId[]
