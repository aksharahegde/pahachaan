<template>
  <main class="min-h-screen pb-12">
    <article>
      <header class="pb-14 pt-6 md:pb-20 md:pt-8">
        <NuxtLink
          to="/blog"
          data-testid="portfolio-writing-back-link"
          class="no-print inline-flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-zinc-600 transition hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white"
        >
          <UIcon name="i-solar-alt-arrow-left-linear" class="size-4" />
          Writing
        </NuxtLink>

        <p class="mt-8 text-[10px] font-semibold uppercase tracking-[0.18em] text-zinc-500 dark:text-zinc-400">
          Published {{ publishedDate }}
          <template v-if="category">
            <span class="mx-1.5">·</span>
            <NuxtLink
              :to="`/blog/category/${category.slug}`"
              class="text-zinc-700 transition hover:text-zinc-950 dark:text-zinc-300 dark:hover:text-white"
            >
              {{ category.title }}
            </NuxtLink>
          </template>
        </p>
        <h1 class="mt-4 max-w-4xl font-serif text-4xl leading-none tracking-[-0.06em] text-zinc-950 dark:text-zinc-50 sm:text-5xl md:text-5xl">
          {{ doc.title }}
        </h1>
        <p class="mt-7 max-w-2xl text-[15px] leading-7 text-zinc-700 dark:text-zinc-300">
          {{ doc.description }}
        </p>

        <NuxtImg
          v-if="cover"
          :src="cover"
          :alt="doc.title"
          format="webp"
          sizes="sm:100vw md:768px"
          fetchpriority="high"
          class="mt-8 w-full rounded-lg lg:hidden"
        />

      </header>

      <div class="grid gap-10 lg:grid-cols-[minmax(0,1fr)_260px] lg:items-start">
        <aside class="no-print lg:order-2 lg:sticky lg:top-24">
          <ClientOnly>
            <LazyBlogToc :links="tree.meta?.toc?.links || []" hydrate-on-visible />
          </ClientOnly>
        </aside>

        <div class="prose prose-page dark:prose-invert min-w-0 max-w-none lg:order-1">
          <Suspense>
            <ArticleRenderer v-if="tree" :value="tree" />
          </Suspense>
          <LazyBlogPrintCredit
            :article-url="articleUrl"
            hydrate-on-visible
          />
        </div>
      </div>
    </article>

    <section v-if="category && related?.length" class="no-print mt-16">
      <h2 class="mb-4 font-serif text-2xl tracking-[-0.04em] text-zinc-950 dark:text-zinc-50">
        More in
        <NuxtLink :to="`/blog/category/${category.slug}`" class="underline-offset-4 hover:underline">
          {{ category.title }}
        </NuxtLink>
      </h2>
      <BlogCard
        v-for="article in related"
        :key="article.path"
        :article="article"
        test-domain="portfolio-writing-related"
      />
    </section>
  </main>
</template>
<script setup>
import { useDateFormat } from "@vueuse/core";
import { defineArticle } from "@unhead/schema-org/vue";
import { ArticleRenderer } from "~/composables/comark-renderer";

const route = useRoute();
const { slug } = route.params;
const config = useRuntimeConfig();

const { data: page } = await useAsyncData(route.path, async () => {
  const doc = await queryCollection("blog")
    .select("path", "title", "description", "published", "updated", "category", "cover", "rawbody")
    .where("path", "=", route.path)
    .first();
  if (!doc?.rawbody) return null;
  const [{ createMarkdownParser }, { articlePlugins }] = await Promise.all([
    import("comark"),
    import("~/composables/comark"),
  ]);
  const tree = await createMarkdownParser({ plugins: articlePlugins })(doc.rawbody);
  const { rawbody: _rawbody, ...metadata } = doc;
  return { doc: metadata, tree };
});

if (!page.value) {
  throw createError({ statusCode: 404, statusMessage: "Not found" });
}

const doc = page.value.doc;
const tree = page.value.tree;
const { title, description, published, cover } = doc;
const modified = doc.updated || published;

const categories = await useBlogCategories();
const category = categories.value.find((c) => c.slug === doc.category);

const { data: related } = await useAsyncData(`${route.path}-related`, () =>
  doc.category
    ? queryCollection("blog")
        .select("path", "title", "description", "published", "thumbnail")
        .where("category", "=", doc.category)
        .where("path", "<>", route.path)
        .order("published", "DESC")
        .limit(4)
        .all()
    : Promise.resolve([])
);
const base = config.public.baseURL?.replace(/\/$/, "") ?? "";
const articleUrl = `${base}${route.path}`;
const ogImage = `${base}/blog/${slug}.png`;
const imageUrl = cover.startsWith("http") ? cover : `${base}${cover}`;
const publishedDate = computed(() => useDateFormat(published, "Do MMMM YYYY").value);

useSeoMeta({
  title,
  description,
  ogTitle: title,
  ogDescription: description,
  ogImage,
  ogType: "article",
  twitterTitle: title,
  twitterDescription: description,
  twitterImage: ogImage,
  twitterCard: "summary_large_image",
  articleAuthor: config.public.ownerName,
  articlePublishedTime: published,
  articleModifiedTime: modified,
  articleSection: category?.title,
});

defineOgImage("BlogOgImage", {
  headline: config.public.ownerName,
  title,
  description,
  url: route.fullPath,
  coverImage: ogImage,
  colorMode: "light",
});

useSchemaOrg([
  defineArticle({
    headline: title,
    description,
    datePublished: published,
    dateModified: modified,
    ...(category ? { articleSection: category.title } : {}),
    author: {
      "@type": "Person",
      name: config.public.ownerName,
      url: base,
    },
    image: imageUrl,
    url: articleUrl,
  }),
  defineBreadcrumb({
    itemListElement: [
      { name: "Home", item: `${base}/` },
      { name: "Blog", item: `${base}/blog` },
      ...(category ? [{ name: category.title, item: `${base}/blog/category/${category.slug}` }] : []),
      { name: title, item: articleUrl },
    ],
  }),
]);
</script>
<style>
@reference "~/assets/css/main.css";

.prose h2 a,
.prose h3 a {
  @apply no-underline;
}

.prose-page img:first-of-type {
  @apply hidden lg:block;
}

</style>
