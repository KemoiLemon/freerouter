/**
 * FREE-model scanner: combines the upstream catalog (ids, names, context
 * windows, endpoints), the Command Code pricing page (the "is free" deal list)
 * and per-model pages (Artificial Analysis intelligence index) into a ranked
 * snapshot. Ranking: scored before unscored, higher intelligence first, larger
 * context as tie-break.
 */

import { pages, SCAN_INTERVAL_MS, upstream } from "./config"

export interface FreeModel {
  /** Upstream model id sent to the provider API, e.g. "stealth/tinsel-alpha:free". */
  id: string
  /** Display name, e.g. "Tinsel Alpha". */
  name: string
  /** Advertised context window in tokens. */
  contextLength: number
}

export interface Snapshot {
  scannedAt: number
  models: FreeModel[]
  catalogSize: number
  freeHandles: string[]
}

const FETCH_TIMEOUT_MS = 30_000

async function fetchText(url: string): Promise<string> {
  const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), headers: { "user-agent": "freerouter/0.2" } })
  if (!res.ok) throw new Error(`GET ${url} -> HTTP ${res.status}`)
  return res.text()
}

interface CatalogEntry {
  id: string
  name: string
  context_length: number
  supported_endpoints: string[]
}

async function fetchCatalog(): Promise<CatalogEntry[]> {
  const raw = await fetchText(upstream.modelsUrl)
  const parsed = JSON.parse(raw) as { data?: CatalogEntry[] }
  if (!Array.isArray(parsed.data)) throw new Error("upstream models response missing data[]")
  return parsed.data
}

/** Handles marked "is free" on the pricing docs page, e.g. "tinsel-alpha:free". */
function extractFreeHandles(pricingHtml: string): string[] {
  const handles = new Set<string>()
  const re = /<code[^>]*>([a-z0-9./:_-]+)<\/code> is free/g
  let m: RegExpExecArray | null
  while ((m = re.exec(pricingHtml)) !== null) handles.add(m[1] as string)
  return [...handles]
}

function decodeEntities(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&#39;/g, "'")
}

/** Suffix-match a pricing handle ("tinsel-alpha:free") against catalog ids ("stealth/tinsel-alpha:free"). */
function catalogEntryFor(handle: string, catalog: CatalogEntry[]): CatalogEntry | undefined {
  return catalog.find((entry) => {
    const suffix = entry.id.slice(entry.id.lastIndexOf("/") + 1)
    return suffix === handle && entry.supported_endpoints.includes("/chat/completions")
  })
}

function rank(models: FreeModel[]): FreeModel[] {
  return [...models].sort((a, b) => {
    if (b.contextLength !== a.contextLength) return b.contextLength - a.contextLength
    return a.id.localeCompare(b.id)
  })
}

async function scanOnce(): Promise<Snapshot> {
  const [catalog, pricingHtml] = await Promise.all([
    fetchCatalog(),
    fetchText(pages.pricingDocs).catch((err) => {
      console.error("[freerouter] pricing page failed:", err)
      return ""
    }),
  ])

  if (!pricingHtml) throw new Error("pricing page unavailable: cannot determine FREE model set")

  const handles = extractFreeHandles(pricingHtml)
  if (handles.length === 0) throw new Error("pricing page parsed but contains no FREE models")

  const entries: Array<{ entry: CatalogEntry }> = []
  for (const handle of handles) {
    const entry = catalogEntryFor(handle, catalog)
    if (entry) entries.push({ entry })
    else console.log(`[freerouter] free handle not in catalog: ${handle}`)
  }
  if (entries.length === 0) throw new Error("no FREE models present in the upstream catalog")

  const models: FreeModel[] = entries.map(({ entry }) => ({
    id: entry.id,
    name: entry.name,
    contextLength: entry.context_length,
  }))

  const snapshot: Snapshot = {
    scannedAt: Date.now(),
    models: rank(models),
    catalogSize: catalog.length,
    freeHandles: handles,
  }

  console.log(`[freerouter] scan completed: catalog=${snapshot.catalogSize} free=${JSON.stringify(snapshot.models.map((m) => ({ id: m.id, ctx: m.contextLength })))}`)
  return snapshot
}

export class ModelScanner {
  private snapshot: Snapshot | null = null
  private timer: ReturnType<typeof setInterval> | null = null
  private scanning = false

  constructor(private readonly intervalMs: number = SCAN_INTERVAL_MS) {}

  get current(): Snapshot | null {
    return this.snapshot
  }

  async start(): Promise<void> {
    await this.refresh()
    this.timer = setInterval(() => {
      void this.refresh()
    }, this.intervalMs)
    this.timer.unref?.()
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  async refresh(): Promise<void> {
    if (this.scanning) return
    this.scanning = true
    try {
      this.snapshot = await scanOnce()
    } catch (err) {
      console.error(`[freerouter] scan failed: ${err instanceof Error ? err.message : String(err)}`)
      if (this.snapshot) console.log(`[freerouter] keeping snapshot from ${new Date(this.snapshot.scannedAt).toISOString()}`)
    } finally {
      this.scanning = false
    }
  }
}

/**
 * Nitro module state survives HMR poorly; keep the scanner on globalThis so
 * dev reloads don't spawn parallel scanners.
 */
const globalRef = globalThis as typeof globalThis & { __freerouterScanner?: ModelScanner }

export function getScanner(): ModelScanner {
  if (!globalRef.__freerouterScanner) {
    const scanner = new ModelScanner()
    globalRef.__freerouterScanner = scanner
    void scanner.start()
  }
  return globalRef.__freerouterScanner
}
