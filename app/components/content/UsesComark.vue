<script setup lang="ts">
import { defineMarkdownComponent } from "@comark/vue";
import { shikiPlugin } from "~/composables/comark";
import Announcement from "~/components/content/Announcement.vue";

const UsesMarkdown = defineMarkdownComponent({
  name: "UsesMarkdown",
  plugins: [shikiPlugin],
  components: { announcement: Announcement },
});
</script>

<template>
  <UsesMarkdown v-bind="$attrs"><slot /></UsesMarkdown>
</template>
