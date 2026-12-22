<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useData, useRoute } from 'vitepress'

interface LightboxImage {
  src: string
  alt: string
}

const route = useRoute()
const { lang } = useData()
const en = computed(() => lang.value.startsWith('en'))
const t = (zh: string, english: string) => en.value ? english : zh

const images = ref<LightboxImage[]>([])
const index = ref(0)
const open = ref(false)
const closeButton = ref<HTMLButtonElement | null>(null)
let previousFocus: HTMLElement | null = null

const current = computed(() => open.value ? images.value[index.value] : null)
const hasMany = computed(() => images.value.length > 1)

function visibleImages(): HTMLImageElement[] {
  return [...document.querySelectorAll<HTMLImageElement>('.vp-doc img, .km-home .frame img')]
    .filter((img) => img.getClientRects().length > 0 && (img.currentSrc || img.src))
}

function show(source: HTMLImageElement) {
  const list = visibleImages()
  const selected = list.indexOf(source)
  if (selected < 0) return
  images.value = list.map((img) => ({ src: img.currentSrc || img.src, alt: img.alt || '' }))
  index.value = selected
  previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
  open.value = true
  void nextTick(() => closeButton.value?.focus())
}

function close() {
  if (!open.value) return
  open.value = false
  previousFocus?.focus?.()
  previousFocus = null
}

function step(delta: number) {
  if (!hasMany.value) return
  index.value = (index.value + delta + images.value.length) % images.value.length
}

function openImageFor(target: EventTarget | null): HTMLImageElement | null {
  if (!(target instanceof Element)) return null
  if (target instanceof HTMLImageElement) {
    return target.matches('.vp-doc img, .km-home .frame img') ? target : null
  }
  const homeFrame = target.closest('.km-home .frame a')
  return homeFrame?.querySelector('img') ?? null
}

function onClick(event: MouseEvent) {
  if (open.value) return
  const img = openImageFor(event.target)
  if (!img) return
  // Content links keep their own behavior; the home preview link opens in place.
  const link = img.closest('a')
  if (link && !img.closest('.km-home .frame')) return
  event.preventDefault()
  event.stopPropagation()
  show(img)
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && open.value) {
    event.preventDefault()
    close()
    return
  }
  if (open.value && hasMany.value) {
    if (event.key === 'ArrowLeft') { event.preventDefault(); step(-1); return }
    if (event.key === 'ArrowRight') { event.preventDefault(); step(1); return }
  }
  if ((event.key === 'Enter' || event.key === ' ') && !open.value) {
    const img = openImageFor(event.target)
    if (img && (!img.closest('a') || img.closest('.km-home .frame'))) {
      event.preventDefault()
      show(img)
    }
  }
}

function prepareImages() {
  for (const img of document.querySelectorAll<HTMLImageElement>('.vp-doc img')) {
    if (img.closest('a')) continue
    img.tabIndex = 0
    if (!img.hasAttribute('role')) img.setAttribute('role', 'button')
    if (!img.hasAttribute('aria-label')) img.setAttribute('aria-label', t('放大图片', 'Enlarge image') + (img.alt ? `：${img.alt}` : ''))
  }
}

function onPopState() { close() }

onMounted(() => {
  prepareImages()
  document.addEventListener('click', onClick, true)
  document.addEventListener('keydown', onKeydown)
  window.addEventListener('popstate', onPopState)
})

onBeforeUnmount(() => {
  document.removeEventListener('click', onClick, true)
  document.removeEventListener('keydown', onKeydown)
  window.removeEventListener('popstate', onPopState)
  document.documentElement.classList.remove('km-lightbox-open')
})

watch(() => route.path, async () => {
  close()
  await nextTick()
  prepareImages()
})

watch(open, (value) => {
  document.documentElement.classList.toggle('km-lightbox-open', value)
})
</script>

<template>
  <Teleport to="body">
    <div v-if="current" class="km-lightbox" role="dialog" aria-modal="true" :aria-label="t('图片放大预览', 'Image preview')" @click.self="close">
      <button ref="closeButton" type="button" class="km-lightbox-close" :aria-label="t('关闭图片预览', 'Close image preview')" @click="close">
        <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="m5 5 14 14M5 19 19 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" /></svg>
      </button>
      <button v-if="hasMany" type="button" class="km-lightbox-nav km-lightbox-prev" :aria-label="t('上一张图片', 'Previous image')" @click="step(-1)">‹</button>
      <figure class="km-lightbox-figure" @click.self="close">
        <img :src="current.src" :alt="current.alt">
        <figcaption v-if="current.alt || hasMany">
          <span v-if="current.alt">{{ current.alt }}</span>
          <span v-if="hasMany" class="km-lightbox-count">{{ index + 1 }} / {{ images.length }}</span>
        </figcaption>
      </figure>
      <button v-if="hasMany" type="button" class="km-lightbox-nav km-lightbox-next" :aria-label="t('下一张图片', 'Next image')" @click="step(1)">›</button>
    </div>
  </Teleport>
</template>
