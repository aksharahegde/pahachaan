import { resolveMarkdownForPath } from "../utils/content-markdown";
import { prefersMarkdown } from "../utils/negotiation";

/**
 * Serves markdown content-negotiated responses (Accept: text/markdown) for
 * page routes, and marks every page response as Accept-varying so caches
 * never mix up the HTML and markdown variants. See acceptmarkdown.com.
 */
export default defineEventHandler(async (event) => {
  if (event.method !== "GET" && event.method !== "HEAD") return;

  const url = getRequestURL(event);
  const path = url.pathname;

  // Skip API routes, internal/build routes, and paths with an explicit extension.
  if (path.startsWith("/api/") || path.startsWith("/_") || path.startsWith("/__") || path.includes(".")) {
    return;
  }

  appendHeader(event, "Vary", "Accept");
  // A public, immediately stale response permits storage while requiring each
  // cache to revalidate the Accept-varying HTML or markdown representation.
  setHeader(event, "Cache-Control", "public, max-age=0, must-revalidate");

  const accept = getRequestHeader(event, "accept");
  if (!prefersMarkdown(accept)) {
    const assets = (event.context as any).cloudflare?.env?.ASSETS;
    if (assets) {
      const response = await assets.fetch(new Request(url, { method: event.method, headers: event.headers }));
      if (response.status !== 404) {
        const headers = new Headers(response.headers);
        headers.set("Vary", headers.has("Vary") ? `${headers.get("Vary")}, Accept` : "Accept");
        headers.set("Cache-Control", "public, max-age=0, must-revalidate");
        return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
      }
    }
    return;
  }

  const config = useRuntimeConfig(event);
  const baseURL = (config.public.baseURL ?? "").replace(/\/+$/, "");

  const result = await resolveMarkdownForPath(event, path, baseURL);

  setResponseStatus(event, result.status);
  setHeader(event, "Content-Type", "text/markdown; charset=utf-8");
  return result.body;
});
