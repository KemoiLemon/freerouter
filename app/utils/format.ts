/** Shared dashboard formatting helpers (auto-imported into pages). */

export function formatTime(epochMs: number | null | undefined): string {
  if (!epochMs) return "—"
  const date = new Date(epochMs)
  return `${date.toLocaleDateString(undefined, { month: "short", day: "numeric" })} ${date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" })}`
}

export function formatNumber(value: number | null | undefined): string {
  return typeof value === "number" ? value.toLocaleString() : "—"
}

export function formatLatency(ms: number | null | undefined): string {
  if (typeof ms !== "number") return "—"
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`
}
