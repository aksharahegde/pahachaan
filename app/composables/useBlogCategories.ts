type BlogCategory = { slug: string; title: string; description: string; count: number };

// Categories that have at least one post, in categories.json order, with post counts.
export async function useBlogCategories() {
  const { data } = await useAsyncData("blog-categories", async () => {
    const [file, posts] = await Promise.all([
      queryCollection("categories").first(),
      queryCollection("blog").select("category").where("title", "<>", "Blog").all(),
    ]);
    const counts = new Map<string, number>();
    for (const p of posts) {
      if (p.category) counts.set(p.category, (counts.get(p.category) ?? 0) + 1);
    }
    return (file?.categories ?? [])
      .map((c) => ({ ...c, count: counts.get(c.slug) ?? 0 }))
      .filter((c) => c.count > 0);
  });
  return computed<BlogCategory[]>(() => data.value ?? []);
}
