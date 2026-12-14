<script setup lang="ts">
import { ProsePre as NuxtProsePre } from "@nuxt/ui/components/prose";

defineProps<{
  code?: string;
  language?: string;
  filename?: string;
  highlights?: number[];
  meta?: string;
}>();
</script>

<template>
  <NuxtProsePre
    :code="code"
    :language="language"
    :filename="filename"
    :highlights="highlights"
    :meta="meta"
    v-bind="$attrs"
  >
    <slot />
  </NuxtProsePre>
</template>
