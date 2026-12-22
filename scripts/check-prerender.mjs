import { readdir, readFile, stat } from "node:fs/promises";
import { join, relative } from "node:path";

const publicDir = join(process.cwd(), ".output/public");
const blogDir = join(process.cwd(), "content/blog");
const blogFiles = (await readdir(blogDir)).filter((file) => file.endsWith(".md") && file !== "index.md");
const categoryConfig = JSON.parse(await readFile(join(process.cwd(), "content/categories.json"), "utf8"));
const postCategories = new Set();
const maxBlogHtmlBytes = 250 * 1024;
let htmlCount = 0;
let largestBlog = { path: "", bytes: 0 };
const ipxUrls = new Set();

for (const file of blogFiles) {
  const source = await readFile(join(blogDir, file), "utf8");
  const category = source.match(/^category:\s*["']?([^\s"']+)/m)?.[1];
  if (category) postCategories.add(category);

  const routeDir = join(publicDir, "blog", file.slice(0, -3));
  for (const artifact of ["index.html", "_payload.json"]) {
    try {
      await stat(join(routeDir, artifact));
    } catch {
      throw new Error(`Missing prerender artifact: ${relative(publicDir, join(routeDir, artifact))}`);
    }
  }
  const htmlPath = join(routeDir, "index.html");
  const bytes = (await stat(htmlPath)).size;
  if (bytes > largestBlog.bytes) largestBlog = { path: relative(publicDir, htmlPath), bytes };
  if (bytes > maxBlogHtmlBytes) {
    throw new Error(`${relative(publicDir, htmlPath)} is ${bytes} bytes (limit ${maxBlogHtmlBytes})`);
  }
}

for (const category of categoryConfig.categories.filter(({ slug }) => postCategories.has(slug))) {
  const routeDir = join(publicDir, "blog/category", category.slug);
  for (const artifact of ["index.html", "_payload.json"]) {
    try {
      await stat(join(routeDir, artifact));
    } catch {
      throw new Error(`Missing category artifact: ${relative(publicDir, join(routeDir, artifact))}`);
    }
  }
}

for (const file of await readdir(join(process.cwd(), "content/resources"))) {
  const { slug } = JSON.parse(await readFile(join(process.cwd(), "content/resources", file), "utf8"));
  const routeDir = join(publicDir, "resources", slug);
  for (const artifact of ["index.html", "_payload.json"]) {
    try {
      await stat(join(routeDir, artifact));
    } catch {
      throw new Error(`Missing resource artifact: ${relative(publicDir, join(routeDir, artifact))}`);
    }
  }
}

async function inspect(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      await inspect(path);
    } else if (entry.name.endsWith(".html")) {
      htmlCount++;
      const html = await readFile(path, "utf8");
      if (html.includes("sql_dump")) {
        throw new Error(`${relative(publicDir, path)} references sql_dump`);
      }
      for (const [url] of html.matchAll(/\/_ipx\/[^"'\s)]+/g)) ipxUrls.add(url);
    }
  }
}

await inspect(publicDir);

// ipxStatic only works for images generated at prerender time; a missing file is a broken image on Workers.
for (const url of ipxUrls) {
  try {
    await stat(join(publicDir, decodeURIComponent(url.replaceAll("&amp;", "&"))));
  } catch {
    throw new Error(`Referenced optimized image was not generated: ${url}`);
  }
}
console.log(`Checked ${blogFiles.length} blog routes, ${postCategories.size} categories, and ${htmlCount} prerendered HTML files.`);
console.log(`Verified ${ipxUrls.size} optimized image URLs exist.`);
console.log(`Largest blog HTML: ${largestBlog.path} (${largestBlog.bytes} bytes; limit ${maxBlogHtmlBytes}).`);
