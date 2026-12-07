import { readdirSync } from 'node:fs'

const repo = 'onlineproxy-js-api'
const docsBase = process.env.NUXT_APP_BASE_URL || (process.env.NODE_ENV === 'production' ? `/${repo}/` : '/')

/** Every content page, so prerender does not depend on link crawling alone. */
const pageRoutes = readdirSync(new URL('./content', import.meta.url))
  .filter((file) => file.endsWith('.md'))
  .map((file) => (file === 'index.md' ? '/' : `/${file.slice(0, -'.md'.length)}`))

export default defineNuxtConfig({
  modules: ['@nuxt/ui', '@nuxt/content', 'nuxt-llms'],

  css: ['~/assets/css/main.css'],

  app: {
    baseURL: docsBase,
    head: {
      htmlAttrs: { lang: 'en' },
      link: [{ rel: 'icon', type: 'image/svg+xml', href: `${docsBase}favicon.svg` }],
    },
  },

  icon: {
    // Bundle every rendered icon: the static host never falls back to the Iconify API.
    clientBundle: {
      scan: true,
      icons: ['simple-icons:npm', 'simple-icons:typescript', 'simple-icons:javascript', 'lucide:terminal'],
      sizeLimitKb: 256,
    },
  },

  colorMode: {
    preference: 'system',
  },

  content: {
    build: {
      markdown: {
        toc: { searchDepth: 2 },
        highlight: { langs: ['ts', 'js', 'bash', 'json'] },
      },
    },
    experimental: {
      sqliteConnector: 'native',
    },
  },

  nitro: {
    prerender: {
      // `client.html`, not `client/index.html`: GitHub Pages serves `/client` without a redirect.
      autoSubfolderIndex: false,
      crawlLinks: true,
      failOnError: true,
      routes: pageRoutes,
    },
  },

  llms: {
    domain: `https://on-org.github.io/${repo}`,
    title: 'onlineproxy-js-api',
    description: 'Typed, zero-dependency JavaScript/TypeScript client for the OnlineProxy API.',
    sections: [
      {
        title: 'Documentation',
        contentCollection: 'docs',
        contentFilters: [{ field: 'extension', operator: '=', value: 'md' }],
      },
    ],
    full: {
      title: 'onlineproxy-js-api — full docs',
      description: 'Complete documentation of the onlineproxy-js-api SDK.',
    },
  },

  compatibilityDate: '2025-11-03',
})
