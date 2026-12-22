import { queryCollection } from "@nuxt/content/server";

export default defineSitemapEventHandler(async (event) => {
  const posts = await queryCollection(event, "blog").select("path", "title", "published", "category").all();

  const postUrls = posts
    .filter(
      (entry) =>
        entry.title !== "Blog" &&
        typeof entry.path === "string" &&
        entry.path.startsWith("/blog/") &&
        entry.path !== "/blog"
    )
    .map((entry) => {
      const published =
        "published" in entry && typeof entry.published === "string"
          ? new Date(entry.published)
          : undefined;

      return {
        loc: entry.path as string,
        lastmod: published,
      };
    });

  // One URL per non-empty category; lastmod = newest post in it.
  const newest = new Map<string, Date>();
  for (const p of posts as any[]) {
    if (!p.category || typeof p.published !== "string") continue;
    const d = new Date(p.published);
    if (!newest.has(p.category) || d > newest.get(p.category)!) newest.set(p.category, d);
  }
  const categoryUrls = [...newest].map(([slug, lastmod]) => ({
    loc: `/blog/category/${slug}`,
    lastmod,
  }));

  const folders = await queryCollection(event, "resources").select("slug").all();
  const resourceUrls = folders.map(({ slug }) => ({ loc: `/resources/${slug}` }));

  return [...postUrls, ...categoryUrls, ...resourceUrls];
});
