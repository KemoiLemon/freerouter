<script setup lang="ts">
import type { TableColumn } from "@nuxt/ui"

interface ApiKey {
  id: number
  name: string
  masked: string
  created_at: number
  revoked_at: number | null
  last_used_at: number | null
  request_count: number
}

interface CreatedKeyResponse {
  id: number
  name: string
  key: string
  masked: string
  created_at: number
}

const toast = useToast()

const { data, pending, refresh } = await useFetch("/api/dashboard/keys")

watchEffect(() => {
  if (data.value === null) void navigateTo("/login", { replace: true })
})

// ---- creation ---------------------------------------------------------

const generateOpen = ref(false)
const newName = ref("")
const generating = ref(false)
const created = ref<CreatedKeyResponse | null>(null)
const copied = ref(false)

async function generate() {
  generating.value = true
  try {
    created.value = await $fetch<CreatedKeyResponse>("/api/dashboard/keys", { method: "POST", body: { name: newName.value } })
    copied.value = false
    newName.value = ""
    await refresh()
  } catch (err: unknown) {
    const fetchError = err as { data?: { message?: string } }
    toast.add({ title: "Key generation failed", description: fetchError?.data?.message ?? "Try again.", color: "error", icon: "i-heroicons-x-circle" })
  } finally {
    generating.value = false
  }
}

async function copyKey() {
  if (!created.value) return
  await navigator.clipboard.writeText(created.value.key)
  copied.value = true
  toast.add({ title: "Key copied to clipboard", color: "success", icon: "i-heroicons-clipboard-document-check" })
}

function closeModal() {
  generateOpen.value = false
  // The plaintext is gone once the modal closes; refresh so the masked list is current.
  created.value = null
}

// ---- revocation -------------------------------------------------------

const pendingRevoke = ref<ApiKey | null>(null)
const revoking = ref(false)

function askRevoke(key: ApiKey) {
  pendingRevoke.value = key
}

async function confirmRevoke() {
  if (!pendingRevoke.value) return
  revoking.value = true
  try {
    await $fetch(`/api/dashboard/keys/${pendingRevoke.value.id}/revoke`, { method: "POST" })
    toast.add({ title: `Key "${pendingRevoke.value.name}" revoked`, color: "success", icon: "i-heroicons-check-circle" })
    pendingRevoke.value = null
    await refresh()
  } catch (err: unknown) {
    const fetchError = err as { data?: { message?: string } }
    toast.add({ title: "Revocation failed", description: fetchError?.data?.message ?? "Try again.", color: "error", icon: "i-heroicons-x-circle" })
  } finally {
    revoking.value = false
  }
}

// ---- table ------------------------------------------------------------

const columns: TableColumn<ApiKey>[] = [
  { accessorKey: "name", header: "Name" },
  { accessorKey: "masked", header: "Key" },
  { accessorKey: "created_at", header: "Created" },
  { accessorKey: "last_used_at", header: "Last used" },
  { accessorKey: "request_count", header: "Requests" },
  { accessorKey: "status", header: "Status" },
  { id: "actions", header: "" },
]
</script>

<template>
  <UDashboardPanel id="keys">
    <template #header>
      <UDashboardNavbar title="API keys" icon="i-heroicons-key">
        <template #right>
          <UButton icon="i-heroicons-plus" size="xs" class="font-mono text-xs" @click="generateOpen = true">
            Generate key
          </UButton>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="flex flex-col gap-6">
        <p class="text-sm text-muted">
          Keys are shown in full only once, at creation. Revoked keys stop working immediately.
        </p>

        <UCard variant="subtle" :ui="{ body: 'p-0 sm:p-0' }">
          <UTable :data="data?.keys ?? []" :columns="columns" :loading="pending">
            <template #name-cell="{ row }">
              <span class="font-mono text-xs text-highlighted">{{ row.original.name }}</span>
            </template>

            <template #masked-cell="{ row }">
              <span class="font-mono text-xs text-dimmed">{{ row.original.masked }}</span>
            </template>

            <template #created_at-cell="{ row }">
              <span class="font-mono text-xs text-muted tabular-nums">{{ formatTime(row.original.created_at) }}</span>
            </template>

            <template #last_used_at-cell="{ row }">
              <span class="font-mono text-xs text-muted tabular-nums">{{ formatTime(row.original.last_used_at) }}</span>
            </template>

            <template #request_count-cell="{ row }">
              <span class="font-mono text-xs tabular-nums">{{ formatNumber(row.original.request_count) }}</span>
            </template>

            <template #status-cell="{ row }">
              <UBadge
                :color="row.original.revoked_at ? 'error' : 'success'"
                variant="subtle"
                size="sm"
                class="font-mono text-[10px]"
              >
                {{ row.original.revoked_at ? "revoked" : "active" }}
              </UBadge>
            </template>

            <template #actions-cell="{ row }">
              <UButton
                v-if="!row.original.revoked_at"
                icon="i-heroicons-trash"
                color="error"
                variant="ghost"
                size="xs"
                class="font-mono text-xs"
                @click="askRevoke(row.original)"
              >
                Revoke
              </UButton>
            </template>

            <template #empty>
              <div class="flex flex-col items-center justify-center gap-1 py-10">
                <UIcon name="i-heroicons-key" class="size-6 text-dimmed" />
                <p class="text-sm text-muted">No keys yet — generate one to start using the proxy.</p>
              </div>
            </template>
          </UTable>
        </UCard>
      </div>
    </template>
  </UDashboardPanel>

  <!-- generate / reveal -->
  <UModal v-model:open="generateOpen" @update:open="value => !value && closeModal()">
    <template #content>
      <UCard variant="subtle">
        <template #header>
          <div class="flex items-center justify-between">
            <h2 class="font-mono text-sm font-semibold text-highlighted">
              {{ created ? "Key created" : "Generate API key" }}
            </h2>
            <UButton icon="i-heroicons-x-mark" variant="ghost" color="neutral" size="xs" @click="closeModal" />
          </div>
        </template>

        <template v-if="!created">
          <form class="flex flex-col gap-4" @submit.prevent="generate">
            <UFormField label="Name" hint="Optional label" class="font-mono text-xs">
              <UInput v-model="newName" placeholder="e.g. laptop" class="w-full" autofocus />
            </UFormField>
            <UButton type="submit" block :loading="generating" icon="i-heroicons-plus" class="font-mono text-xs">
              Generate
            </UButton>
          </form>
        </template>

        <template v-else>
          <div class="flex flex-col gap-4">
            <UAlert
              icon="i-heroicons-exclamation-triangle"
              color="warning"
              variant="subtle"
              title="Copy it now — this is the only time the full key is shown."
              class="font-mono text-xs"
            />
            <div>
              <div class="text-xs text-muted mb-1">Key for “{{ created.name }}”</div>
              <div class="flex items-center gap-2">
                <code class="flex-1 truncate rounded-md bg-elevated border border-muted px-3 py-2 font-mono text-xs text-highlighted">
                  {{ created.key }}
                </code>
                <UButton
                  :icon="copied ? 'i-heroicons-clipboard-document-check' : 'i-heroicons-clipboard'"
                  variant="subtle"
                  color="neutral"
                  size="xs"
                  @click="copyKey"
                />
              </div>
            </div>
            <p class="text-xs text-muted font-mono">
              Usage: <code>Authorization: Bearer {{ created.masked }}</code>
            </p>
          </div>
        </template>

        <template v-if="created" #footer>
          <UButton block variant="subtle" color="neutral" class="font-mono text-xs" @click="closeModal">
            Done
          </UButton>
        </template>
      </UCard>
    </template>
  </UModal>

  <!-- revoke confirm -->
  <UModal :open="pendingRevoke !== null" @update:open="value => !value && (pendingRevoke = null)">
    <template #content>
      <UCard variant="subtle">
        <template #header>
          <h2 class="font-mono text-sm font-semibold text-highlighted">Revoke key</h2>
        </template>
        <p class="text-sm text-muted">
          Revoke <span class="font-mono text-highlighted">{{ pendingRevoke?.name }}</span>
          (<span class="font-mono">{{ pendingRevoke?.masked }}</span>)? Requests using it will be rejected immediately.
        </p>
        <template #footer>
          <div class="flex justify-end gap-2">
            <UButton variant="ghost" color="neutral" class="font-mono text-xs" @click="pendingRevoke = null">
              Cancel
            </UButton>
            <UButton color="error" :loading="revoking" icon="i-heroicons-trash" class="font-mono text-xs" @click="confirmRevoke">
              Revoke
            </UButton>
          </div>
        </template>
      </UCard>
    </template>
  </UModal>
</template>
