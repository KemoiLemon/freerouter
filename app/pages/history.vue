<script setup lang="ts">
import type { TableColumn } from "@nuxt/ui"

interface HistoryLog {
  id: number
  created_at: number
  api_key_name: string | null
  virtual_model: string
  upstream_model: string | null
  status: "success" | "failed"
  status_code: number | null
  stream: number
  prompt_tokens: number | null
  completion_tokens: number | null
  total_tokens: number | null
  latency_ms: number | null
  fell_back: number
  error_message: string | null
}

interface HistoryResponse {
  logs: HistoryLog[]
  total: number
  succeeded: number
  failed: number
  prompt_tokens: number
  completion_tokens: number
}

const REFRESH_MS = 10_000

const { data, pending, refresh, error } = await useFetch<HistoryResponse>("/api/dashboard/history", {
  query: { limit: 200 },
})

let timer: ReturnType<typeof setInterval> | null = null
onMounted(() => {
  timer = setInterval(() => void refresh(), REFRESH_MS)
})
onUnmounted(() => {
  if (timer) clearInterval(timer)
})

watch(error, (value) => {
  // Session expired while the tab sat open — bounce back to the login page.
  if (value) void navigateTo("/login", { replace: true })
})

const stats = computed(() => {
  const value = data.value
  return [
    { label: "Requests", value: formatNumber(value?.total ?? 0), icon: "i-heroicons-arrow-path" },
    { label: "Succeeded", value: formatNumber(value?.succeeded ?? 0), icon: "i-heroicons-check-circle" },
    { label: "Failed", value: formatNumber(value?.failed ?? 0), icon: "i-heroicons-x-circle" },
    { label: "Tokens in", value: formatNumber(value?.prompt_tokens ?? 0), icon: "i-heroicons-arrow-up-tray" },
    { label: "Tokens out", value: formatNumber(value?.completion_tokens ?? 0), icon: "i-heroicons-arrow-down-tray" },
  ]
})

const columns: TableColumn<HistoryLog>[] = [
  { accessorKey: "created_at", header: "Time" },
  { accessorKey: "api_key_name", header: "Key" },
  { accessorKey: "virtual_model", header: "Requested model" },
  { accessorKey: "upstream_model", header: "Upstream model" },
  { accessorKey: "status", header: "Status" },
  { accessorKey: "total_tokens", header: "Tokens (in / out)" },
  { accessorKey: "latency_ms", header: "Latency" },
  { accessorKey: "error_message", header: "Error" },
]
</script>

<template>
  <UDashboardPanel id="history">
    <template #header>
      <UDashboardNavbar title="Request history" icon="i-heroicons-clock">
        <template #right>
          <UButton
            icon="i-heroicons-arrow-path"
            variant="subtle"
            color="neutral"
            size="xs"
            :loading="pending"
            class="font-mono text-xs"
            @click="() => refresh()"
          >
            Refresh
          </UButton>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="flex flex-col gap-6">
        <p class="text-sm text-muted">
          Every proxied chat completion, success or failure. Auto-refreshes every 10s.
        </p>

        <div class="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <UCard v-for="stat in stats" :key="stat.label" variant="subtle" class="py-1">
            <div class="flex items-center gap-3">
              <UIcon :name="stat.icon" class="size-5 text-dimmed" />
              <div>
                <div class="text-xs text-muted">{{ stat.label }}</div>
                <div class="font-mono text-sm font-semibold text-highlighted tabular-nums">{{ stat.value }}</div>
              </div>
            </div>
          </UCard>
        </div>

        <UCard variant="subtle" :ui="{ body: 'p-0 sm:p-0' }">
          <UTable :data="data?.logs ?? []" :columns="columns" :loading="pending">
            <template #created_at-cell="{ row }">
              <span class="font-mono text-xs text-muted tabular-nums">{{ formatTime(row.original.created_at) }}</span>
            </template>

            <template #api_key_name-cell="{ row }">
              <span class="font-mono text-xs">{{ row.original.api_key_name ?? "—" }}</span>
            </template>

            <template #virtual_model-cell="{ row }">
              <span class="font-mono text-xs text-highlighted">{{ row.original.virtual_model }}</span>
            </template>

            <template #upstream_model-cell="{ row }">
              <span class="font-mono text-xs text-dimmed">{{ row.original.upstream_model ?? "—" }}</span>
              <UBadge v-if="row.original.fell_back" color="warning" variant="subtle" size="sm" class="ml-1.5 font-mono text-[10px]">fallback</UBadge>
            </template>

            <template #status-cell="{ row }">
              <UBadge
                :color="row.original.status === 'success' ? 'success' : 'error'"
                variant="subtle"
                size="sm"
                class="font-mono text-[10px]"
              >
                {{ row.original.status }}{{ row.original.status_code ? ` ${row.original.status_code}` : "" }}
              </UBadge>
              <UBadge v-if="row.original.stream" color="neutral" variant="subtle" size="sm" class="ml-1.5 font-mono text-[10px]">stream</UBadge>
            </template>

            <template #total_tokens-cell="{ row }">
              <span class="font-mono text-xs tabular-nums">
                {{ formatNumber(row.original.prompt_tokens) }} / {{ formatNumber(row.original.completion_tokens) }}
              </span>
            </template>

            <template #latency_ms-cell="{ row }">
              <span class="font-mono text-xs tabular-nums">{{ formatLatency(row.original.latency_ms) }}</span>
            </template>

            <template #error_message-cell="{ row }">
              <span class="block max-w-72 truncate font-mono text-xs text-error" :title="row.original.error_message ?? undefined">
                {{ row.original.error_message ?? "—" }}
              </span>
            </template>

            <template #empty>
              <div class="flex flex-col items-center justify-center gap-1 py-10">
                <UIcon name="i-heroicons-inbox" class="size-6 text-dimmed" />
                <p class="text-sm text-muted">No requests yet.</p>
              </div>
            </template>
          </UTable>
        </UCard>
      </div>
    </template>
  </UDashboardPanel>
</template>
