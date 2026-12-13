<template>
  <main class="min-h-screen pb-12">
    <section class="space-y-8 pb-10 pt-6 md:pt-8">
      <nav aria-label="Breadcrumb" class="text-[11px] font-semibold uppercase tracking-[0.18em] text-zinc-600 dark:text-zinc-400">
        <NuxtLink to="/blog" class="transition hover:text-zinc-950 dark:hover:text-white">Writing</NuxtLink>
        <span class="mx-2">/</span>
        <span class="text-zinc-950 dark:text-zinc-50">{{ category.title }}</span>
      </nav>
      <div>
        <h1 class="font-serif text-3xl leading-none tracking-[-0.06em] text-zinc-950 dark:text-zinc-50 sm:text-4xl">
          {{ category.title }}
        </h1>
        <p class="mt-5 max-w-xl text-[15px] leading-7 text-zinc-700 dark:text-zinc-300">
          {{ category.description }}
        </p>
        <p class="mt-3 text-[11px] font-semibold uppercase tracking-[0.16em] text-zinc-500 dark:text-zinc-400">
          {{ posts.length }} {{ posts.length === 1 ? "post" : "posts" }}
        </p>
      </div>
      <BlogCategoryNav :active="category.slug" />
    </section>

    <section>
      <BlogCard
        v-for="article in posts"
        :key="article.path"
        :article="article"
        test-domain="portfolio-writing"
      />
    </section>
  </main>
</template>
<script setup lang="ts">
const route = useRoute();
const config = useRuntimeConfig();
const slug = String(route.params.category);
const base = config.public.baseURL?.replace(/\/$/, "") ?? "";

const categories = await useBlogCategories();
const { data: posts } = await useAsyncData(`blog-category-${slug}`, () =>
  queryCollection("blog")
    .select("path", "title", "description", "published", "thumbnail")
    .where("category", "=", slug)
    .order("published", "DESC")
    .all()
);

// Unknown or empty categories 404 instead of rendering thin pages.
const category = categories.value.find((c) => c.slug === slug);
if (!category || !posts.value?.length) {
  throw createError({ statusCode: 404, statusMessage: "Category not found", fatal: true });
}

const title = `${category.title} articles`;
const pageUrl = `${base}/blog/category/${slug}`;

useSeoMeta({
  title,
  description: category.description,
  ogTitle: title,
  ogDescription: category.description,
  twitterTitle: title,
  twitterDescription: category.description,
});

defineOgImage("MyOg", {
  headline: config.public.ownerName,
  title,
  description: category.description,
  url: route.fullPath,
});

useSchemaOrg([
  defineWebPage({ "@type": "CollectionPage", name: title, description: category.description, url: pageUrl }),
  defineBreadcrumb({
    itemListElement: [
      { name: "Home", item: `${base}/` },
      { name: "Blog", item: `${base}/blog` },
      { name: category.title, item: pageUrl },
    ],
  }),
  defineItemList({
    itemListElement: posts.value.map((p, i) => ({
      "@type": "ListItem",
      position: i + 1,
      url: `${base}${p.path}`,
      name: p.title,
    })),
  }),
]);
</script>
