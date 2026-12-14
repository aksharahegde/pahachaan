import ipxStatic from "@nuxt/image/runtime/providers/ipxStatic";
import { defineProvider } from "@nuxt/image/runtime";

// Same as the built-in ipxStatic provider, but joins modifiers with "," instead of "&".
// Cloudflare's asset server 307-redirects any path segment that isn't in
// encodeURIComponent form, so browsers must request "%2C". The prerender-time IPX
// server only splits on a literal "," though, so SSR emits "," and the
// prerender:generate hook in nuxt.config.ts rewrites it to "%2C" in the HTML.
const separator = import.meta.server ? "," : "%2C";

export default defineProvider({
  ...ipxStatic(),
  getImage(src, options, ctx) {
    const image = ipxStatic().getImage(src, options, ctx);
    return {
      ...image,
      url: image.url.replace(/^(\/_ipx\/)([^/]+)/, (_, base, params) => base + params.replaceAll("&", separator)),
    };
  },
});
