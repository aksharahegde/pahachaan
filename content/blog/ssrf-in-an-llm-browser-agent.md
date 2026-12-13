---
title: "SSRF in an LLM-driven browser: four rounds, and still not closed"
description: My browser agent lets a model choose which URLs a real Chrome visits. Closing the SSRF hole took four rounds of commits in one day, and reading the code again for this post, it still lets bracketed IPv6 literals through.
path: /blog/ssrf-in-an-llm-browser-agent
published: 2026-12-28T12:00:00.000Z
category: ai
cover: /blog/ssrf-in-an-llm-browser-agent.png
thumbnail: /blog/thumbnails/ssrf-in-an-llm-browser-agent.png
---

<img src="/blog/ssrf-in-an-llm-browser-agent.png" alt="SSRF in an LLM browser: a model picks the URL, a real browser fetches it, and four rounds of URL checks sit in between">

[stateful-browser-agent](https://github.com/aksharahegde/stateful-browser-agent) is a Cloudflare Worker that drives a real Chrome from Cloudflare Browser Rendering. Llama 3.3 70B on Workers AI reads a snapshot of the page and answers with one tool call per turn: `navigate`, `click`, `fill`, `submit` and so on. Puppeteer carries it out.

That makes it a server that fetches whatever URL a language model asks for. The model's input includes the text of every page it visits, and any of those pages can contain instructions. If the agent can be talked into visiting `http://169.254.169.254/` or `https://localhost:8080/admin`, that's server-side request forgery with an LLM as the confused deputy.

I built the whole thing on June 13, and the URL check went through four rounds that day. This post walks through each one, because every round fixed a real hole and left another one open. And the last section is about what still gets through.

### Round 1: a regex on the hostname

The first fix was `isSafeUrl()` in `agent.ts`. Parse the URL, require `https:`, and reject the hostname if it matches a list of private patterns:

```ts
const privatePatterns = [
  /^localhost$/, /^127\./, /^10\./,
  /^172\.(1[6-9]|2\d|3[01])\./, /^192\.168\./,
  /^169\.254\./,   // link-local / cloud metadata
  /^::1$/, /^fc00:/, /^fd/,
];
```

The commit calls this an "SSRF URL allowlist". It isn't one. It's a denylist: everything is allowed unless it matches. That naming slip matters, because a denylist is only as good as your imagination of what a private address looks like.

It also only checked `next_url`, the URL the model chose to go to next. The start URL wasn't checked at all, because at that point it was hardcoded.

### Round 2: patching the list

The next commit added what the first list forgot: `0.0.0.0`, `::`, the expanded loopback `0:0:0:0:0:0:0:1`, and `::ffff:` for IPv4-mapped IPv6. It also left a note in the code that turned out to be the honest summary of the whole approach:

> hostname-regex checks can be bypassed via DNS rebinding or redirect chains. In production, resolve the hostname via DoH and validate every returned IP.

Later that afternoon, a follow-up fixed a false positive. `/^fd/` was meant to catch IPv6 unique local addresses, and it also matched `fda.gov`. It became `/^fd[0-9a-f]{2}:/i`. The same commit started checking the start URL too, since by then the agent guessed one from the goal with `inferStartUrl()`.

### Round 3: redirects

A hostname check only sees the URL you asked for. Chrome follows redirects. So `https://some-public-host.example/` can answer with a 302 to an internal address, and the check never sees it.

Two commits handled that. After `navigate`, `click` and `submit`, the tool now reads `page.url()` and runs the check again on wherever the browser actually ended up. If that fails, the model gets an error instead of a snapshot. The initial `page.goto()` got the same check later, with the message "Blocked URL after redirect".

### Round 4: resolve the name

The last round did what the comment in round 2 asked for. The checks moved into `src/urlSafety.ts`, and `validateSafeUrl()` now:

- runs the synchronous checks first, plus a blocklist for `metadata.google.internal`, `metadata.goog` and anything ending in `.internal`
- rejects a hostname that is all digits, aimed at `http://2130706433/`
- enforces `AGENT_ALLOWED_HOST_SUFFIXES` if you set it, which is the first real allowlist in the history
- resolves the hostname over DNS-over-HTTPS, asking Cloudflare for both A and AAAA records
- refuses if there are no answers, and refuses unless every returned IP is public

```ts
const ips = await resolveHostIps(host, dohFetch);
if (ips.length === 0) return false;
return ips.every((ip) => !isPrivateIp(ip));
```

`isPrivateIp()` also unwraps `::ffff:10.0.0.1` and checks the IPv4 part. That same commit added per-session Durable Objects and a run cooldown, but those are a different post.

<img src="/blog/ssrf-in-an-llm-browser-agent-rounds.svg" alt="Four rounds of SSRF fixes: round 1 regex denylist on next_url, round 2 more patterns and the start URL, round 3 checking page.url after navigation, round 4 DoH resolution of A and AAAA records with an optional host allowlist">

*Each round closed the hole the previous one left. None of them closed the last one.*

### What still gets through

Going back through `urlSafety.ts` for this post, one thing stood out. Every IPv6 pattern in the list is written as a bare address: `/^::1$/`, `/^::ffff:/`, `/^fd[0-9a-f]{2}:/i`. But the WHATWG URL parser keeps the brackets in `hostname`:

```js
new URL("https://[::1]/").hostname       // "[::1]"
```

So none of those patterns can ever match a URL. And `isIpLiteral()` treats any hostname containing a colon as an IP literal, which means the DNS step is skipped and the URL is allowed. You can reproduce it against the current source with no network access:

```ts
import { validateSafeUrl } from "./src/urlSafety.ts";
const noDns = (async () => { throw new Error("dns called"); }) as any;
for (const u of ["https://[::1]/", "https://[::ffff:127.0.0.1]/", "https://[fd00::1]/"])
  console.log(u, await validateSafeUrl(u, { dohFetch: noDns }));
// all three print true
```

The tests didn't catch it because `isPrivateIp()` is tested with bare addresses like `::ffff:127.0.0.1`, and the URL-level tests only use IPv4 and hostnames. The round 2 fix for `::` and IPv4-mapped IPv6 has never worked for a URL.

The same parser also explains a check that does nothing. `new URL("https://2130706433/").hostname` is already `"127.0.0.1"`, and so is `0x7f.1` and `127.1`. The parser normalizes those before `isSafeUrl()` sees them, so `/^127\./` catches them and the all-digits check never fires. It's harmless, but it's a defense written for a bypass the platform had already closed.

The list is also missing ranges a more careful denylist would have, like `100.64.0.0/10` and IPv6 link-local `fe80::/10`. A literal `https://100.64.0.1/` passes today.

### Checks that run after the request

The redirect checks from round 3 have a quieter problem. `page.url()` tells you where the browser ended up. By then, the browser has already sent the request. Checking afterwards stops the response from reaching the model, which matters because that's how data would leak back to the attacker. It doesn't stop the request itself, and for SSRF against something that acts on GET, the request is the attack.

<img src="/blog/ssrf-in-an-llm-browser-agent-timing.svg" alt="Where the checks sit: the model's URL is validated before page.goto, but redirects, subresources and iframes are requested by the browser before page.url is checked, and subresources are never checked at all">

*Only the first URL is checked before anything leaves the browser.*

Pages also load things the agent never looks at: images, scripts, iframes, `fetch()` calls. None of those go through `validateSafeUrl()`. And the DoH lookup is a separate resolution from the one Chrome does a moment later, so a hostname with a very short TTL could answer one way to the validator and another way to the browser. That's DNS rebinding, and the code comment in round 2 already named it.

### What I'd do next

In order:

- **Strip the brackets and parse IPs properly.** `host.replace(/^\[|\]$/g, "")` before matching fixes the immediate bug. Better still, parse the address into bytes and compare against CIDR ranges, instead of matching strings with regexes.
- **Check every request, before it's sent.** Puppeteer has request interception (`page.setRequestInterception(true)` and a `request` handler that can abort). That covers redirects, subresources and iframes at the point where blocking still matters. I haven't tried it on Cloudflare's Puppeteer fork, so that's the first thing to confirm.
- **Default to the allowlist.** `AGENT_ALLOWED_HOST_SUFFIXES` is opt-in. For an agent that only needs a few sites, it should be the default, and the denylist should be the backup.

### What I never verified

I don't know what a Browser Rendering instance can actually reach. Chrome runs on Cloudflare's network, not on my machine, so `[::1]` there is Cloudflare's loopback, not mine. Whether anything answers on it is a question about their sandbox, and I haven't tested it. The bypass is real in the code. How much it exposes in production is unknown.

I also don't know whether anyone has a public deployment of this. The README's example URL is a placeholder.

Four rounds taught me that a URL check is a parser problem before it's a security problem. The fifth round starts with the brackets.
