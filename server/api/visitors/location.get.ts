import { getHeaders } from "h3";

import { readVisitorLocationFromHeaders } from "~~/app/utils/ablyVisitors";

export default defineEventHandler((event) => {
  // Cloudflare exposes geo on request.cf instead of x-vercel-ip-* headers.
  const cf = event.context.cloudflare?.request?.cf;
  const headers = cf
    ? { "x-vercel-ip-latitude": cf.latitude, "x-vercel-ip-longitude": cf.longitude }
    : getHeaders(event);

  return {
    location: readVisitorLocationFromHeaders(headers),
  };
});
