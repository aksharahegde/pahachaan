<template>
  <!-- SVGs gain nothing from raster optimization; serve them as-is. -->
  <img v-if="isSvg" :src="src" :alt="alt" loading="lazy">
  <NuxtImg
    v-else
    :src="src"
    :alt="alt"
    format="webp"
    sizes="sm:100vw md:720px"
    densities="x1 x2"
    loading="lazy"
  />
</template>

<script setup lang="ts">
const props = defineProps<{ src: string; alt?: string }>();
const isSvg = computed(() => props.src.toLowerCase().endsWith(".svg"));
</script>
