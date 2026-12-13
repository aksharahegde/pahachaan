---
title: "Threat-modelling a sitemap scraper"
description: crawlboy fetches whatever a sitemap lists, from your machine, and writes it to your disk. Its threat model has five risks. Here's each one mapped to the code that handles it, and where the code turned out weaker than the document.
path: /blog/threat-modelling-a-scraper
published: 2027-01-24T12:00:00.000Z
category: engineering
cover: /blog/threat-modelling-a-scraper.png
thumbnail: /blog/thumbnails/threat-modelling-a-scraper.png
---

<img src="/blog/threat-modelling-a-scraper.png" alt="Threat-modelling a sitemap scraper: five risks, R1 to R5, mapped to the code in crawlboy">

[crawlboy](https://github.com/aksharahegde/crawlboy) is a small Python CLI. You give it a site or a sitemap URL, it walks every URL in the sitemap with Crawl4AI and headless Chromium, and it writes one Markdown file per page to a folder on your disk.

Read that description again as an attacker. A sitemap is a list of URLs chosen by whoever runs the site. crawlboy fetches every one of them from your machine, on your network, and writes what comes back into your filesystem. The person who controls the input isn't you.

Four days after the first release, I added a threat model in `docs/security/threat-model.md`, a controls matrix next to it, and a security workflow in CI. This post goes through the five risks in that document, shows the code behind each one, and then covers what I found when I read the code again with the document next to it. The short version: every control exists, and most of them check the first request, not every request.

### Who the attacker is

The threat model names four actors, and the one that matters most is a malicious site owner who controls the sitemap and the pages. The trust boundary is one line: CLI arguments are trusted as intent, and everything that comes back over the network is untrusted. The risk register follows from that:

- **R1:** internal network reachability through sitemap or image URLs
- **R2:** XML abuse and deep sitemap recursion
- **R3:** sensitive data leaking into logs and `errors.jsonl`
- **R4:** unbounded media downloads
- **R5:** writes outside the output folder

<img src="/blog/threat-modelling-a-scraper-register.svg" alt="Risk register mapped to code: R1 network targets to validate_network_target, R2 XML and recursion to defusedxml plus depth, URL and byte caps, R3 log leakage to redact_url_for_logs, R4 media volume to per-file and total byte caps, R5 output location to safe_out_path. Each row lists the gap found on review: redirects and DNS rebinding, caps checked after the body is in memory, raw URLs in error messages, memory not bounded, and no gap for R5">

*The five risks, the code that handles each, and what a second read found.*

### R1: the internal network

This is the classic scraper problem. If a sitemap lists `http://169.254.169.254/latest/meta-data/` or `http://localhost:8080/admin`, a naive crawler fetches it and writes the response into a Markdown file for you.

Every outbound fetch goes through `validate_network_target` first:

```python
def validate_network_target(url: str, *, allow_unsafe_network_targets: bool) -> None:
    parsed = urlparse(url)
    if parsed.scheme not in {"http", "https"}:
        raise ValueError(f"Only http/https URLs are allowed: {url!r}")
    host = parsed.hostname
    if not host:
        raise ValueError(f"URL has no hostname: {url!r}")
    if allow_unsafe_network_targets:
        return
    if _host_is_denied_ip(host) or _resolved_ips_denied(host):
        raise ValueError(f"Blocked unsafe network target: {url!r}")
```

It allows only `http` and `https`. If the host is an IP literal, it's checked against Python's `ipaddress` flags: private, loopback, link-local, multicast, reserved, unspecified. If it's a name, it's resolved with `getaddrinfo` and every returned address is checked. One bad address is enough to block. If the name doesn't resolve at all, that's also a block. It fails closed. `--allow-unsafe-network-targets` turns all of it off, for people deliberately crawling an internal site.

Reading it again, there are four gaps.

**Redirects aren't checked.** All four httpx call sites use `follow_redirects=True`, and the client has no event hook. The validation looks at the URL you asked for. A public URL that answers with a `302` to `http://127.0.0.1/` gets followed, and nothing checks the second hop.

**The check and the connection resolve separately.** `getaddrinfo` runs in the check, then httpx resolves the name again when it connects. A DNS server that returns a public address the first time and a private one the second gets past it. That's DNS rebinding, and a check-then-fetch design can't rule it out.

**The browser is its own client.** Page URLs are validated before `crawler.arun()`, but after that Chromium follows its own redirects and loads whatever subresources the page asks for. None of that goes through the validator.

**One range isn't covered.** `100.64.0.0/10`, the shared address space carriers use for CGNAT, isn't private by Python's definition. I checked on Python 3.10, 3.12 and 3.13, and the deny check returns `False` for `100.64.0.1` on all three. You can reproduce it in one line:

```bash
python3 -c "import ipaddress as i; a=i.ip_address('100.64.0.1'); print(a.is_private, a.is_global)"
# False False
```

Checking `not ip.is_global` instead of the list of flags would cover it. For what it's worth, IPv4-mapped addresses like `::ffff:127.0.0.1` were denied on all three versions.

### R2: XML and recursion

A sitemap index can point at other sitemap indexes, and XML parsers have a long history of entity-expansion and external-entity bugs. crawlboy parses with `defusedxml`, which refuses those constructs, and caps three things:

- nesting depth: 32
- URLs collected: 50,000
- decoded sitemap size: 5,000,000 bytes

All three can be changed with flags, and the CLI refuses zero or negative values.

The gap is in the order of operations in `fetch_sitemap_bytes`. `client.get()` reads the whole body into memory, then the code checks `Content-Length`, then it gunzips with `gzip.decompress()`, then it checks the decoded size. So the 5 MB cap stops a big sitemap from being parsed, but not from being downloaded, and a small gzip file that expands to gigabytes is fully expanded before the size check runs.

There's also an amplification case the caps don't cover. The URL cap counts page URLs, not fetches. A sitemap index with tens of thousands of entries pointing at empty sitemaps makes crawlboy fetch every one of them without the URL count ever going up.

### R3: secrets in logs

URLs carry secrets: `?token=…`, `user:pass@`, signed query strings. The URLs crawlboy writes to its logs and `errors.jsonl` go through `redact_url_for_logs`, which rebuilds it from scheme, host, port and path, dropping userinfo, query and fragment. A test pins it: `https://user:pass@example.com/a/b?token=secret#frag` comes out as `https://example.com/a/b`.

The gap is one level down. When a page URL is blocked, the error record's `url` field is redacted, but its `error` field is `str(exc)`, and the exception message is `Blocked unsafe network target: '<the full URL>'`. The unredacted URL ends up in the same line of `errors.jsonl`, and in the log.

### R4: media volume

Image downloads are capped at 10 MB per file and 250 MB total. If `Content-Length` is over either limit, the file is skipped. If the body turns out bigger, it's discarded. There's a test that serves an oversized image through a mock transport and checks that nothing is saved.

That protects the disk. It doesn't protect memory, for the same reason as R2: `resp.content` is the whole body, read before the length is checked. A server that leaves out `Content-Length` and streams a few gigabytes gets all of it held in memory before crawlboy decides to throw it away.

### R5: the output folder

This is the one I'd leave alone. Paths are built from URL segments, and `sanitize_segment` reduces each segment to `[a-zA-Z0-9_-]`, so `..` can't survive. On top of that, every write to `md/`, `html/`, `media/` and `errors.jsonl` goes through `safe_out_path`:

```python
def safe_out_path(out_dir: Path, relative_path: Path) -> Path:
    target = (out_dir / relative_path).resolve()
    if not target.is_relative_to(out_dir):
        raise RuntimeError(f"Refusing to write outside out_dir: {relative_path!r}")
    return target
```

`out_dir` is resolved once at startup, and the target is resolved before the comparison, so a symlink inside the output folder that points elsewhere gets refused, not followed. Two independent layers, and the second one fails closed.

<img src="/blog/threat-modelling-a-scraper-path.svg" alt="The path of one sitemap fetch: the URL is validated by scheme, literal IP and getaddrinfo; httpx then resolves again and follows redirects with no check; the full body is read into memory; Content-Length is checked; gzip is fully decompressed; the decoded size is checked against 5 MB; defusedxml parses it. The checks sit before the request and after the bytes have arrived, with nothing in between">

*Where the checks sit on one fetch. The validator runs before the request, the caps run after the bytes are in memory, and nothing runs in between.*

### What the tests cover

`tests/security/test_security_controls.py` has nine tests: redaction, userinfo stripping, path escape, a private IP literal, the override flag, a hostname whose `getaddrinfo` is monkeypatched to return `192.168.1.1`, the URL cap, the depth cap and the media cap. The security workflow runs them on every push and pull request and nightly at 03:00 UTC, along with bandit and pip-audit.

They test the controls as written, which is exactly why none of the gaps above shows up. There's no test with a redirect, a gzip payload or a blocked URL that has a query string. The one property-based test generates path segments from `[a-zA-Z0-9/_-]`, characters that were already safe, so it can't find anything `sanitize_segment` misses.

### What I'd change

In order of how much each one buys:

- **Validate every hop.** Set `follow_redirects=False` and follow redirects manually, validating each `Location`, or use an httpx event hook that checks every outgoing request.
- **Pin the resolved address.** Resolve once, validate, and connect to that IP with the original `Host` header, so the check and the connection can't disagree.
- **Stream and cap.** Use `client.stream()` and stop reading at the limit. Decompress with `zlib.decompressobj` and a `max_length`, so a gzip bomb stops at 5 MB.
- **Use `is_global`.** Replace the flag list with `not ip.is_global`.
- **Redact the exception.** Build the error message from the redacted URL.
- **Write the missing tests first.** A redirect to loopback, a gzip bomb and a blocked URL with a token in its query, each of which should fail today.

Chromium's own requests are the hard one. Fixing that properly means a proxy or a network sandbox around the browser, not a check in Python.

### What I never verified

Everything above comes from reading the code and the one `ipaddress` check. I haven't built a redirecting server or a rebinding DNS setup to show these gaps end to end, or measured what a large body costs in memory. These are findings from a review, not from an exploit.

The threat model was the right exercise. Writing down R1 to R5 is what made each control exist. It just didn't ask the follow-up question for each one: does this check every request, or only the first?
