<script setup lang="ts">
import type { TableColumn } from "@nuxt/ui"

interface RoutingModel {
  id: string
  name: string
  contextLength: number | null
  bias: number
  blacklisted: boolean
  inCatalog: boolean
}

interface ModelsResponse {
  scannedAt: number | null
  models: RoutingModel[]
}

const toast = useToast()

const { data, pending, refresh } = await useFetch<ModelsResponse>("/api/dashboard/models")

// Keep local drafts for the inline bias inputs so typing doesn't fight the server.
const biasDrafts = reactive(new Map<string, string>())

watch(data, (value) => {
  for (const row of value?.models ?? []) {
    if (!biasDrafts.has(row.id)) biasDrafts.set(row.id, formatBias(row.bias))
  }
}, { immediate: true })

function formatBias(bias: number): string {
  return Number.isInteger(bias) ? String(bias) : String(bias)
}

function draftFor(row: RoutingModel): string {
  return biasDrafts.get(row.id) ?? formatBias(row.bias)
}

function setDraft(row: RoutingModel, value: string) {
  biasDrafts.set(row.id, value)
}

async function save(modelId: string, patch: { bias?: number | null; blacklisted?: boolean }, successTitle: string) {
  try {
    await $fetch("/api/dashboard/model-prefs", { method: "POST", body: { modelId, ...patch } })
    toast.add({ title: successTitle, color: "success", icon: "i-heroicons-check-circle" })
    await refresh()
  } catch (err: unknown) {
    const fetchError = err as { data?: { message?: string } }
    toast.add({ title: "Update failed", description: fetchError?.data?.message ?? "Try again.", color: "error", icon: "i-heroicons-x-circle" })
    await refresh()
  }
}

async function commitBias(row: RoutingModel) {
  const raw = draftFor(row).trim()
  const parsed = Number(raw)
  if (raw === "" || !Number.isFinite(parsed) || parsed === row.bias) {
    biasDrafts.set(row.id, formatBias(row.bias)) // reset invalid/unchanged input
    return
  }
  await save(row.id, { bias: parsed }, `Bias for ${row.id} set to ${parsed}`)
}

async function setBlacklisted(row: RoutingModel, blacklisted: boolean) {
  await save(row.id, { blacklisted }, blacklisted ? `Blocked ${row.id}` : `Allowed ${row.id}`)
}

const allBlacklisted = computed(() => {
  const rows = data.value?.models ?? []
  return rows.length > 0 && rows.every((row) => row.blacklisted || !row.inCatalog)
})

const scannedLabel = computed(() => {
  const scannedAt = data.value?.scannedAt
  return scannedAt ? formatTime(scannedAt) : "catalog scan pending"
})

// Auto-refresh alongside the scanner (10 min default) so new FREE deals show up.
let timer: ReturnType<typeof setInterval> | null = null
onMounted(() => {
  timer = setInterval(() => void refresh(), 60_000)
})
onUnmounted(() => {
  if (timer) clearInterval(timer)
})

const columns: TableColumn<RoutingModel>[] = [
  { accessorKey: "id", header: "Model" },
  { accessorKey: "contextLength", header: "Context" },
  { accessorKey: "bias", header: "Bias index" },
  { accessorKey: "blacklisted", header: "Allowed" },
]
</script>

<template>
  <UDashboardPanel id="routing">
    <template #header>
      <UDashboardNavbar title="Model routing" icon="i-heroicons-funnel">
        <template #right>
          <UButton icon="i-heroicons-arrow-path" variant="subtle" color="neutral" size="xs" :loading="pending" class="font-mono text-xs" @click="() => refresh()">
            Refresh
          </UButton>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="flex flex-col gap-6">
        <p class="text-sm text-muted">
          Discovered FREE models and how they route. <span class="text-highlighted">Bias index</span> (default 0) decides
          priority — higher wins. Blocked models are excluded from routing; if every model is blocked, chat completions
          return a 503. Last scan: <span class="font-mono text-xs">{{ scannedLabel }}</span>
        </p>

        <UAlert
          v-if="allBlacklisted"
          icon="i-heroicons-exclamation-triangle"
          color="error"
          variant="subtle"
          title="Every model is blocked — chat completions will fail with 503 until you allow one."
          class="font-mono text-xs"
        />

        <UCard variant="subtle" :ui="{ body: 'p-0 sm:p-0' }">
          <UTable :data="data?.models ?? []" :columns="columns" :loading="pending">
            <template #id-cell="{ row }">
              <div class="flex flex-col gap-0.5">
                <span class="font-mono text-xs text-highlighted">{{ row.original.id }}</span>
                <span class="text-xs text-muted">{{ row.original.inCatalog ? row.original.name : "not in current catalog" }}</span>
              </div>
            </template>

            <template #contextLength-cell="{ row }">
              <span class="font-mono text-xs tabular-nums">{{ formatNumber(row.original.contextLength) }}</span>
            </template>

            <template #bias-cell="{ row }">
              <UInput
                :model-value="draftFor(row.original)"
                type="number"
                step="any"
                size="xs"
                class="w-24 font-mono text-xs"
                :disabled="!row.original.inCatalog"
                @update:model-value="value => setDraft(row.original, String(value ?? ''))"
                @blur="commitBias(row.original)"
                @keydown.enter="($event.target as HTMLInputElement).blur()"
              />
            </template>

            <template #blacklisted-cell="{ row }">
              <USwitch
                :model-value="!row.original.blacklisted"
                size="xs"
                :disabled="!row.original.inCatalog"
                @update:model-value="value => setBlacklisted(row.original, !value)"
              />
            </template>

            <template #empty>
              <div class="flex flex-col items-center justify-center gap-1 py-10">
                <UIcon name="i-heroicons-magnifying-glass" class="size-6 text-dimmed" />
                <p class="text-sm text-muted">No FREE models discovered yet — the scanner may still be running.</p>
              </div>
            </template>
          </UTable>
        </UCard>
      </div>
    </template>
  </UDashboardPanel>
</template>
