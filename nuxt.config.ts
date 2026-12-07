export default defineNuxtConfig({
  compatibilityDate: "2026-12-06",

  modules: ["@nuxt/ui", "@nuxt/fonts"],

  css: ["~/assets/css/main.css"],

  devtools: { enabled: false },

  telemetry: false,

  nitro: {
    // Native module — never bundle it.
    externals: {
      external: ["better-sqlite3"],
    },
  },
})
