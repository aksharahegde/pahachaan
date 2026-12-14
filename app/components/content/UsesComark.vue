<script setup lang="ts">
import highlight from "@comark/nuxt/plugins/highlight";
import { defineMarkdownComponent } from "@comark/vue";
import Announcement from "~/components/content/Announcement.vue";

const highlightPlugin = highlight({ themes: { light: "monokai", dark: "monokai" } });
const UsesMarkdown = defineMarkdownComponent({
  name: "UsesMarkdown",
  plugins: [highlightPlugin],
  components: { announcement: Announcement },
});
</script>

<template>
  <UsesMarkdown v-bind="$attrs"><slot /></UsesMarkdown>
</template>
