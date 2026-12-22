<script setup lang="ts">
import VitePressTheme from 'vitepress/theme'
import ImageLightbox from './ImageLightbox.vue'
import PageOutline from './PageOutline.vue'

const DefaultLayout = VitePressTheme.Layout
</script>

<template>
  <DefaultLayout>
    <template #nav-bar-content-after>
      <PageOutline />
    </template>
    <template #layout-bottom>
      <ImageLightbox />
    </template>
  </DefaultLayout>
</template>
