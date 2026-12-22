<template>
  <main class="min-h-screen pb-12">
    <section class="space-y-8 pb-10 pt-6 md:pt-8">
      <nav aria-label="Breadcrumb" class="text-[11px] font-semibold uppercase tracking-[0.18em] text-zinc-600 dark:text-zinc-400">
        <NuxtLink to="/resources" class="transition hover:text-zinc-950 dark:hover:text-white">Resources</NuxtLink>
        <span class="mx-2">/</span>
        <span class="text-zinc-950 dark:text-zinc-50">{{ folder.tag }}</span>
      </nav>
      <div>
        <h1 class="font-serif text-3xl leading-none tracking-[-0.06em] text-zinc-950 dark:text-zinc-50 sm:text-4xl">
          {{ folder.tag }}
        </h1>
        <p class="mt-5 max-w-xl text-[15px] leading-7 text-zinc-700 dark:text-zinc-300">
          {{ folder.description }}
        </p>
        <p class="mt-3 text-[11px] font-semibold uppercase tracking-[0.16em] text-zinc-500 dark:text-zinc-400">
          {{ folder.links.length }} links
        </p>
      </div>
    </section>

    <div class="space-y-12">
      <section v-for="[group, links] in groups" :key="group">
        <h2 v-if="group" class="mb-4 font-serif text-2xl tracking-[-0.04em] text-zinc-950 dark:text-zinc-50">
          {{ group }}
        </h2>
        <NuxtLink
          v-for="link in links"
          :key="link.url"
          :to="link.url"
          target="_blank"
          external
          class="group grid grid-cols-[minmax(0,1fr)_20px] gap-4 border-t border-zinc-100 py-3 text-[12px] transition hover:bg-white/40 dark:border-zinc-900 dark:hover:bg-white/5"
        >
          <div>
            <p class="font-semibold text-zinc-950 dark:text-zinc-50 dark:group-hover:text-white">
              {{ link.title }}
            </p>
            <p class="mt-1 truncate text-zinc-500 dark:text-zinc-400">
              {{ getDisplayUrl(link.url) }}
            </p>
          </div>
          <UIcon
            name="i-solar-arrow-right-up-linear"
            class="size-4 justify-self-end text-zinc-400 transition group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-zinc-900 dark:group-hover:text-white"
          />
        </NuxtLink>
      </section>
    </div>
  </main>
</template>
<script setup lang="ts">
const route = useRoute();
const config = useRuntimeConfig();
const slug = String(route.params.slug);
const base = config.public.baseURL?.replace(/\/$/, "") ?? "";

const { data } = await useAsyncData(`resources-${slug}`, () =>
  queryCollection("resources").where("slug", "=", slug).first()
);

const folder = data.value!;
if (!folder) {
  throw createError({ statusCode: 404, statusMessage: "Resource folder not found", fatal: true });
}

const groups = new Map<string, typeof folder.links>();
for (const link of folder.links) {
  const key = link.group ?? "";
  groups.set(key, [...(groups.get(key) ?? []), link]);
}

const getDisplayUrl = (url: string) => {
  const { hostname, pathname } = new URL(url);
  return `${hostname.replace(/^www\./, "")}${pathname.replace(/\/$/, "")}`;
};

const title = `${folder.tag} resources`;
const pageUrl = `${base}/resources/${slug}`;

useSeoMeta({
  title,
  description: folder.description,
  ogTitle: title,
  ogDescription: folder.description,
  twitterTitle: title,
  twitterDescription: folder.description,
});

defineOgImage("MyOg", {
  headline: config.public.ownerName,
  title,
  description: folder.description,
  url: route.fullPath,
});

useSchemaOrg([
  defineWebPage({ "@type": "CollectionPage", name: title, description: folder.description, url: pageUrl }),
  defineBreadcrumb({
    itemListElement: [
      { name: "Home", item: `${base}/` },
      { name: "Resources", item: `${base}/resources` },
      { name: folder.tag, item: pageUrl },
    ],
  }),
]);
</script>
