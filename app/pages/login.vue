<script setup lang="ts">
definePageMeta({ layout: false })

const loading = ref(false)
const error = ref<string | null>(null)

const { data: me } = await useFetch("/api/auth/me")

if (me.value?.authed) {
  await navigateTo("/history", { replace: true })
}

async function onSubmit(event: { data?: { password?: string } }) {
  error.value = null
  loading.value = true
  try {
    await $fetch("/api/auth/login", {
      method: "POST",
      body: { password: event.data?.password ?? "" },
    })
    await navigateTo("/history", { replace: true })
  } catch (err: unknown) {
    const fetchError = err as { data?: { message?: string }; message?: string }
    error.value = fetchError?.data?.message ?? fetchError?.message ?? "Sign in failed."
  } finally {
    loading.value = false
  }
}

const fields = [
  { name: "password", label: "Password", type: "password" as const, placeholder: "Dashboard password" },
]
</script>

<template>
  <div class="min-h-screen flex items-center justify-center bg-default text-default px-4">
    <UCard class="w-full max-w-sm" variant="subtle">
      <UAuthForm
        icon="i-heroicons-key"
        title="freerouter"
        description="Sign in to the dashboard with the configured password."
        :fields="fields"
        :submit="{ label: 'Sign in', block: true }"
        :loading="loading"
        @submit="onSubmit"
      >
        <template #validation>
          <UAlert
            v-if="error"
            icon="i-heroicons-exclamation-triangle"
            color="error"
            variant="subtle"
            :title="error"
            class="font-mono text-xs"
          />
        </template>
      </UAuthForm>
    </UCard>
  </div>
</template>
