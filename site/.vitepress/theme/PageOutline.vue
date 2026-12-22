<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useData, useRoute } from 'vitepress'

const route = useRoute()
const { lang } = useData()
const en = ref(false)
watch(lang, (value) => { en.value = value.startsWith('en') }, { immediate: true })
const t = (zh: string, english: string) => en.value ? english : zh

interface OutlineHeader {
  level: number
  title: string
  slug: string
}

const headers = ref<OutlineHeader[]>([])
const open = ref(false)
const root = ref<HTMLElement | null>(null)

function collectHeaders() {
  headers.value = [...document.querySelectorAll<HTMLElement>('.VPDoc .vp-doc :where(h2, h3)')]
    .filter((el) => el.id)
    .map((el) => {
      const clone = el.cloneNode(true) as HTMLElement
      clone.querySelectorAll('.header-anchor, .VPBadge').forEach((node) => node.remove())
      return {
        level: Number(el.tagName.slice(1)),
        title: (clone.textContent ?? '').replace(/\u200b/g, '').trim(),
        slug: el.id,
      }
    })
    .filter((header) => header.title.length > 0)
}

function close() { open.value = false }

function onClickOutside(event: MouseEvent) {
  if (!open.value) return
  if (root.value && !root.value.contains(event.target as Node)) close()
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && open.value) {
    event.preventDefault()
    close()
    root.value?.querySelector<HTMLButtonElement>('.km-outline-toggle')?.focus()
  }
}

function onResize() { close() }

onMounted(() => {
  collectHeaders()
  document.addEventListener('click', onClickOutside)
  document.addEventListener('keydown', onKeydown)
  window.addEventListener('resize', onResize)
})

onBeforeUnmount(() => {
  document.removeEventListener('click', onClickOutside)
  document.removeEventListener('keydown', onKeydown)
  window.removeEventListener('resize', onResize)
})

watch(() => route.path, async () => {
  close()
  await nextTick()
  collectHeaders()
  window.requestAnimationFrame(collectHeaders)
})

watch(open, async (value) => {
  if (value && headers.value.length === 0) {
    await nextTick()
    collectHeaders()
  }
})
</script>

<template>
  <div v-if="headers.length > 0" ref="root" class="km-outline">
    <button
      type="button"
      class="km-outline-toggle"
      :aria-expanded="open"
      aria-controls="km-page-outline"
      :title="t('本页目录', 'On this page')"
      @click="open = !open"
    >
      <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
        <path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01" />
      </svg>
      <span class="km-outline-label">{{ t('本页目录', 'On this page') }}</span>
    </button>
    <Teleport to="body">
      <nav v-if="open" id="km-page-outline" class="km-outline-panel" :aria-label="t('本页目录', 'On this page')">
        <a
          v-for="header in headers"
          :key="header.slug"
          :href="`#${header.slug}`"
          :class="`level-${header.level}`"
          @click="close"
        >{{ header.title }}</a>
      </nav>
    </Teleport>
  </div>
</template>

<style scoped>
.km-outline { display: flex; align-items: center; margin-left: 8px; }
.km-outline-toggle { display: inline-flex; align-items: center; gap: 6px; height: 36px; padding: 0 11px; border: 1px solid var(--vp-c-divider); border-radius: 8px; background: transparent; color: var(--vp-c-text-2); font-size: 13px; font-weight: 550; white-space: nowrap; cursor: pointer; transition: color .15s ease, border-color .15s ease, background .15s ease; }
.km-outline-toggle:hover, .km-outline-toggle[aria-expanded="true"] { color: var(--vp-c-brand-1); border-color: var(--vp-c-brand-1); background: var(--vp-c-brand-soft); }
.km-outline-toggle:focus-visible { outline: 3px solid var(--vp-c-brand-1); outline-offset: 3px; }
.km-outline-panel { position: fixed; top: calc(var(--vp-nav-height) + 8px); right: 20px; z-index: 80; width: 280px; max-width: calc(100vw - 24px); max-height: min(70vh, 520px); overflow: auto; padding: 8px; border: 1px solid var(--vp-c-divider); border-radius: 12px; background: var(--vp-c-bg); box-shadow: 0 16px 44px #101a3633; }
.km-outline-panel a { display: block; padding: 6px 10px; border-radius: 6px; color: var(--vp-c-text-2); font-size: 13px; line-height: 1.5; text-decoration: none; overflow-wrap: anywhere; }
.km-outline-panel a.level-3 { padding-left: 22px; font-size: 12.5px; }
.km-outline-panel a:hover, .km-outline-panel a:focus-visible { color: var(--vp-c-brand-1); background: var(--vp-c-brand-soft); outline: none; }
@media (max-width: 1199px) {
  .km-outline-toggle { width: 36px; padding: 0; justify-content: center; }
  .km-outline-label { display: none; }
}
@media (max-width: 959px) {
  .km-outline, .km-outline-panel { display: none; }
}
@media print { .km-outline, .km-outline-panel { display: none; } }
</style>
