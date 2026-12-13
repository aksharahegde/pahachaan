<template>
  <nav aria-label="Blog categories" class="-mx-4 overflow-x-auto px-4 md:mx-0 md:px-0">
    <ul class="flex w-max gap-2 text-[12px]">
      <li v-for="item in items" :key="item.to">
        <NuxtLink
          :to="item.to"
          :aria-current="item.slug === active ? 'page' : undefined"
          :class="[
            'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1 transition',
            item.slug === active
              ? 'border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900'
              : 'border-zinc-200 text-zinc-700 hover:border-zinc-400 dark:border-zinc-800 dark:text-zinc-300 dark:hover:border-zinc-600',
          ]"
        >
          {{ item.title }}
          <span class="opacity-60">{{ item.count }}</span>
        </NuxtLink>
      </li>
    </ul>
  </nav>
</template>
<script setup lang="ts">
const props = defineProps<{ active?: string }>();
const categories = await useBlogCategories();

const items = computed(() => [
  {
    slug: undefined,
    title: "All",
    to: "/blog",
    count: categories.value.reduce((n, c) => n + c.count, 0),
  },
  ...categories.value.map((c) => ({ ...c, to: `/blog/category/${c.slug}` })),
]);
const active = computed(() => props.active);
</script>
