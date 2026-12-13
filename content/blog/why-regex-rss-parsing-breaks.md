---
title: "Why regex RSS parsing breaks, and why a feed proxy is an SSRF"
description: My newspaper-style feed reader parses XML with regular expressions and fetches any URL you give it. I ran its parser against four tiny feeds and read the proxy line by line. Here's what breaks, and what I'd validate instead.
path: /blog/why-regex-rss-parsing-breaks
published: 2027-01-27T12:00:00.000Z
category: engineering
cover: /blog/why-regex-rss-parsing-breaks.png
thumbnail: /blog/thumbnails/why-regex-rss-parsing-breaks.png
---

<img src="/blog/why-regex-rss-parsing-breaks.png" alt="Regex RSS: a feed proxy that parses XML with regular expressions and fetches any URL it is given">

[rss-herald](https://github.com/aksharahegde/rss-herald) is a feed reader that lays out headlines like an old newspaper. Paste a feed URL, get a front page, open an article in a reader view with themes and text-to-speech. I built it in a day, on June 8, starting from a Vercel v0 scaffold.

All the feed handling lives in one file, `app/api/rss/route.ts`, 145 lines long. The XML parser inside it opens with this comment:

```ts
// Simple XML parsing - in production, you'd want to use a proper XML parser
```

It shipped like that. This post is me finally taking that comment seriously. I pulled the two parse functions out of the route, ran them against a handful of tiny feeds, and read the fetch path with an attacker's eyes. The parsing bugs are annoying. The fetch is the real problem.

### What the route does

Browsers can't fetch most feeds directly because of CORS, so the reader asks its own server: `GET /api/rss?url=<feed>`. The route fetches that URL, then decides what it got. If the body starts with `{`, it's treated as a JSON Feed. Anything else goes to `parseXmlFeed`, which is a set of regular expressions. The result comes back as normalized JSON, and the article page renders the item's HTML.

<img src="/blog/why-regex-rss-parsing-breaks-flow.svg" alt="rss-herald request flow: the browser calls /api/rss with a url parameter, the route fetches any URL with no checks, branches on whether the body starts with a brace into a JSON Feed parser or a regex XML parser, returns normalized JSON, and the article page inserts the content with dangerouslySetInnerHTML">

*One route, two parsers, and no checks on either end.*

### Four tiny feeds, four failures

You can reproduce all of these. Copy the interfaces and the three helper functions from `route.ts` into a file, append the test inputs, and run it with `bun`. These are the outputs I got.

**An Atom feed returns zero items.** The item regex is `/<item[^>]*>[\s\S]*?<\/item>/gi`. Atom calls them `<entry>`. A valid Atom feed with one entry parses to:

```json
{"title":"Atom Blog","description":"","items":[]}
```

The feed title still comes through, because Atom also uses `<title>`, so the page loads and looks empty instead of broken. That's worse than an error.

**Numeric entities pass through.** `decodeHtmlEntities` knows seven: `&amp; &lt; &gt; &quot; &#39; &apos; &nbsp;`. Everything else is left alone. A title of `It&#8217;s &mdash; fine` stays exactly that, and WordPress feeds are full of `&#8217;`. The reader shows the raw entity in the headline.

**A channel title on its own lines becomes "Untitled Feed".** Item-level lookups use the `s` flag so `.` matches newlines. The channel-level title regex doesn't. Pretty-printed XML like this:

```xml
<title>
  Multi-line title
</title>
```

parses to `"Untitled Feed"`.

**A JSON Feed item without an id gets a new random id on every request.** The fallback is `item.id || item.url || Math.random().toString()`. Two calls to the parser on the same item gave me `0.8752…` and `0.7907…`. That matters because the article page doesn't receive the item. It receives `?url=…&guid=…`, fetches the whole feed again, and looks the item up by guid or link. With no `url` and a fresh random guid, it never finds it. The XML side has a softer version of this: with no `<guid>` and no `<link>`, the fallback is `item-${index}`, so when a new post lands at the top, every index shifts and old links open the wrong article.

None of these are exotic. They're what happens when you match a tree-shaped format with flat patterns. XML has namespaces, CDATA, comments, attributes in any order, and two widely used feed dialects. A regex covers the examples you looked at while writing it.

### Decoding CDATA is a different kind of bug

One more test input showed something worse. CDATA exists so a feed can carry HTML without escaping it. Inside CDATA, `&lt;script&gt;` is literal text meant to display as `<script>`, the way a code tutorial would show it.

The parser pulls the CDATA content out and then runs `decodeHtmlEntities` over it anyway:

```text
input:   <![CDATA[<p>Use &lt;script&gt; tags &amp; such</p>]]>
content: <p>Use <script> tags & such</p>
```

Escaped text has become markup. Then the article page renders it:

```tsx
dangerouslySetInnerHTML={{ __html: article.content || article.description }}
```

There's no sanitizer anywhere in the path. A `<script>` inserted through `innerHTML` doesn't execute, but an `<img onerror>` does, and a hostile feed doesn't need the decoding trick to deliver one. It can just put it in its content. Anyone who opens `/article?url=<their-feed>&guid=…` runs that feed's markup on the reader's origin. The app only keeps theme settings in localStorage, so there isn't much to steal, but it's still someone else's code running on my domain.

### The proxy fetches anything

Here's the whole fetch:

```ts
const feedUrl = searchParams.get("url")
// ...
const response = await fetch(feedUrl, {
  headers: { "User-Agent": "RSS-Reader/1.0" },
})
```

No scheme check. No host check. Redirects are followed, because that's what `fetch` does by default. No timeout and no size limit, so `response.text()` will read as much as the other end sends.

That makes `/api/rss` a server-side request forgery endpoint. Whoever calls it chooses where my server sends a request, from inside whatever network the server runs in. On a cloud VM, that can include the instance metadata service. On any host, it includes `localhost` and anything else reachable from there but not from the internet.

It's not a perfect mirror. The attacker doesn't get the raw response back. But they get more than nothing:

- **For HTML or XML**, the first `<title>` and `<description>`, plus anything shaped like an `<item>`.
- **For anything starting with `{`**, the `title`, `description` and `items` fields of the JSON.
- **For everything**, whether the request succeeded. A `200` with "Untitled Feed" means something answered. A `500` means it didn't, or answered with an error. That's enough to scan.

I've written this check before. In [crawlboy](https://github.com/aksharahegde/crawlboy), every URL goes through `validate_network_target`, which only allows http and https and denies private, loopback, link-local and reserved addresses, including after DNS resolution. A feed reader needs the same thing, and needed it more, because crawlboy runs on your own machine and this ran on a public URL.

### What I'd validate

For the fetch, roughly in order:

1. **Parse the URL and allow only `http:` and `https:`.**
2. **Resolve the hostname and reject private, loopback, link-local and reserved ranges**, for IPv4 and IPv6, including IPv4-mapped IPv6.
3. **Follow redirects manually** with `redirect: "manual"`, and run the same checks on every `Location`. Otherwise a public URL can bounce you to `127.0.0.1`.
4. **Set a timeout and a byte cap.** An `AbortSignal.timeout()` and a reader that stops after a couple of megabytes.
5. **Check the content type** before parsing, and fail with a clear error for HTML.

<img src="/blog/why-regex-rss-parsing-breaks-checks.svg" alt="The validation chain for a feed proxy: parse the URL and allow only http and https, resolve DNS and deny private ranges, fetch with redirect manual and re-check every hop, enforce a timeout and byte cap, check the content type, then parse with a real XML parser and sanitize HTML before rendering">

*Each step closes a different hole. Skipping the redirect check undoes the first two.*

For parsing: use a real XML parser and handle both `<item>` and `<entry>`. Let the parser decode entities, so CDATA stays literal and numeric references work. Derive a stable id from the content, like a hash of link plus title, instead of `Math.random()`. And sanitize item HTML before it goes anywhere near `dangerouslySetInnerHTML`, with an allowlist of tags and no event-handler attributes.

### What I never verified

- **I didn't build an exploit.** The XSS reasoning comes from reading the render path, not from a test page with a hostile feed.
- **I don't know what the server could reach.** The repo doesn't include deployment config. The live URL, herald.akshara.dev, currently answers with Vercel's `402 DEPLOYMENT_DISABLED`, so as far as I can tell, nothing is serving this route right now. The code is still public, and the pattern is common.
- **DNS rebinding.** Even with the checks above, resolving the name, checking it, and then letting `fetch` resolve it again leaves a gap. Closing it means connecting to the IP you checked. Crawlboy has the same gap: it checks the resolved addresses, then the browser resolves the name again. I haven't closed it there either.

The comment was right. I just read it as a note about XML.
