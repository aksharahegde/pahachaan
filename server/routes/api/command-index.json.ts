import { queryCollection } from "@nuxt/content/server";

export default defineEventHandler(async (event) => {
  const [projects, articles, resources, photos, contact, footer] = await Promise.all([
    queryCollection(event, "projects").select("url", "heading", "title", "description").all(),
    queryCollection(event, "blog")
      .select("path", "title", "description", "published")
      .where("title", "<>", "Blog")
      .order("published", "DESC")
      .all(),
    queryCollection(event, "resources").select("links", "tag").all(),
    queryCollection(event, "photos").select("title", "slug", "photos").all(),
    queryCollection(event, "contact").select("contact").first(),
    queryCollection(event, "footer").select("github").first(),
  ]);

  return { projects, articles, resources, photos, contact, footer };
});
