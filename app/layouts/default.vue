<script setup lang="ts">
const route = useRoute()

const navigation = [
  { label: "History", icon: "i-heroicons-clock", to: "/history" },
  { label: "Routing", icon: "i-heroicons-funnel", to: "/routing" },
  { label: "API keys", icon: "i-heroicons-key", to: "/keys" },
]

async function logout() {
  await $fetch("/api/auth/logout", { method: "POST" })
  await navigateTo("/login", { replace: true })
}
</script>

<template>
  <UDashboardGroup unit="rem">
    <UDashboardSidebar
      id="freerouter"
      collapsible
      resizable
      :min-size="12"
      :default-size="14"
      :collapsed-size="3"
      :ui="{ footer: 'border-t border-muted' }"
    >
      <template #header="{ collapsed }">
        <div class="flex items-center gap-2.5 min-w-0">
          <span class="size-6 shrink-0 rounded-md bg-primary" />
          <span v-if="!collapsed" class="font-mono text-sm font-semibold tracking-tight text-highlighted truncate">
            freerouter
          </span>
        </div>
      </template>

      <template #default="{ collapsed }">
        <UNavigationMenu
          orientation="vertical"
          :items="navigation"
          :collapsed="collapsed"
          :ui="{ link: 'font-mono text-xs' }"
        />
      </template>

      <template #footer="{ collapsed }">
        <UButton
          icon="i-heroicons-arrow-right-on-rectangle"
          variant="ghost"
          color="neutral"
          size="xs"
          block
          :class="collapsed ? 'justify-center' : ''"
          class="font-mono text-xs"
          @click="logout"
        >
          <span v-if="!collapsed">Sign out</span>
        </UButton>
      </template>
    </UDashboardSidebar>

    <slot />
  </UDashboardGroup>
</template>
