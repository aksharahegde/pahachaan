<script setup lang="ts">
defineProps<{
  folder: { tag: string; slug: string; links: { title: string; url: string }[] };
}>();
</script>

<template>
  <NuxtLink
    :to="`/resources/${folder.slug}`"
    :data-testid="`resource-folder-${folder.slug}`"
    class="group relative block aspect-[200/220] rounded-xl focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary-500"
  >
    <svg viewBox="0 0 200 220" aria-hidden="true" class="absolute inset-0 size-full fill-zinc-200 dark:fill-zinc-800">
      <path d="M0 12Q0 0 12 0H64C80 0 80 14 96 14H188Q200 14 200 26V208Q200 220 188 220H12Q0 220 0 208Z" />
    </svg>

    <div
      aria-hidden="true"
      class="absolute inset-x-[8%] bottom-[8%] top-[11%] transition-transform duration-200 ease-out motion-safe:group-hover:-translate-y-1.5 motion-safe:group-focus-visible:-translate-y-1.5"
    >
      <div class="absolute inset-0 rotate-3 rounded-md border border-zinc-200 bg-zinc-50 dark:border-zinc-600 dark:bg-zinc-700" />
      <div class="absolute inset-0 -rotate-2 rounded-md border border-zinc-200 bg-zinc-50 dark:border-zinc-600 dark:bg-zinc-700" />
      <div class="absolute inset-0 overflow-hidden rounded-md border border-zinc-200 bg-white px-3 py-2 dark:border-zinc-600 dark:bg-zinc-700">
        <p
          v-for="link in folder.links.slice(0, 4)"
          :key="link.url"
          class="truncate font-serif text-[12px] leading-5 text-zinc-700 dark:text-zinc-200"
        >
          {{ link.title }}
        </p>
      </div>
    </div>

    <svg
      viewBox="0 0 200 220"
      aria-hidden="true"
      class="absolute inset-0 size-full fill-zinc-50 stroke-zinc-200 dark:fill-zinc-900 dark:stroke-zinc-700"
    >
      <path d="M.5 120Q.5 108 12 108H64C80 108 80 120 96 120H188Q199.5 120 199.5 132V208Q199.5 219.5 188 219.5H12Q.5 219.5 .5 208Z" />
    </svg>

    <div class="absolute inset-x-0 bottom-0 px-3.5 pb-3">
      <h2 class="text-[14px] font-semibold leading-tight text-zinc-950 dark:text-zinc-50">
        {{ folder.tag }}
      </h2>
      <p class="mt-1 text-[12px] text-zinc-600 dark:text-zinc-400">
        {{ folder.links.length }} links
      </p>
    </div>
  </NuxtLink>
</template>
