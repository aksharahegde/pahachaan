<template>
  <main class="min-h-screen pb-12">
    <section class="pb-12 pt-6 md:pb-16 md:pt-8">
      <p class="text-[11px] font-semibold uppercase tracking-[0.18em] text-zinc-700 dark:text-zinc-300">
        Toolkit archive
      </p>
      <h1 class="mt-3 font-serif text-3xl leading-none tracking-[-0.06em] text-zinc-950 dark:text-zinc-50 sm:text-4xl md:text-4xl">
        {{ pageMeta.title }}
      </h1>
      <p class="mt-4 max-w-xl text-[15px] leading-7 text-zinc-700 dark:text-zinc-300">
        {{ pageMeta.description }}
      </p>
      <div class="mt-5 flex flex-col gap-2">
        <a
          href="/DESIGN.md"
          download="DESIGN.md"
          data-testid="resource-design-download-link"
          class="inline-flex items-center gap-2 text-[12px] font-semibold text-zinc-700 transition hover:text-zinc-950 dark:text-zinc-300 dark:hover:text-white"
        >
          <span>Download DESIGN.md</span>
          <span class="font-normal text-zinc-500 dark:text-zinc-400">— design tokens and UI guidelines</span>
        </a>
        <ResourcesBeLikeAksharaSkillLink />
      </div>
    </section>

    <section class="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 lg:grid-cols-5">
      <ResourcesResourceFolder v-for="folder in folders" :key="folder.slug" :folder="folder" />
    </section>
  </main>
</template>
<script setup>
const route = useRoute();
const config = useRuntimeConfig();

const { data: doc } = await useAsyncData("resources-doc", () =>
  queryCollection("content").where("title", "=", "Resources").first()
);

const { data: folders } = await useAsyncData("resources-list", () =>
  queryCollection("resources").order("stem", "ASC").all()
);

const pageMeta = computed(() => ({
  title: "Resources",
  description: "Useful links and resources.",
  icon: "solar:bookmark-linear",
  ...(doc.value || {}),
}));

defineOgImage("MyOg", {
  headline: config.public.ownerName,
  title: pageMeta.value.title,
  description: pageMeta.value.description,
  icon: pageMeta.value.icon,
  url: route.fullPath,
});

useSeoMeta({
  title: pageMeta.value.title,
  description: pageMeta.value.description,
  ogTitle: pageMeta.value.title,
  ogDescription: pageMeta.value.description,
  twitterTitle: pageMeta.value.title,
  twitterDescription: pageMeta.value.description,
  twitterImage: `${config.public.baseURL}/og_me.png`,
});
</script>
