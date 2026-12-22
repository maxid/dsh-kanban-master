<script setup lang="ts">
import VitePressTheme from 'vitepress/theme'
import ImageLightbox from './ImageLightbox.vue'

const DefaultLayout = VitePressTheme.Layout
</script>

<template>
  <DefaultLayout>
    <template #layout-bottom>
      <ImageLightbox />
    </template>
  </DefaultLayout>
</template>
