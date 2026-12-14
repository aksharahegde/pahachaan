---
title: "When your dependency pins a vulnerable transitive"
description: Crawlboy's security CI went red twice for packages I never installed directly. I patched them after install, which fixed CI and the Docker image but not a plain pip install. Here's what that workaround covered, what it didn't, and how it went stale.
path: /blog/when-your-dependency-pins-a-vulnerable-transitive
published: 2026-11-30T12:00:00.000Z
category: open-source
cover: /blog/when-your-dependency-pins-a-vulnerable-transitive.png
thumbnail: /blog/thumbnails/when-your-dependency-pins-a-vulnerable-transitive.png
---

<img src="/blog/when-your-dependency-pins-a-vulnerable-transitive.png" alt="Pinned transitive: crawlboy depends on crawl4ai, which pins a vulnerable lxml, so the fix has to happen after install">

On May 29, I bumped Crawl4AI to 0.8.6 in [crawlboy](https://github.com/aksharahegde/crawlboy), my sitemap-to-markdown CLI. The tests passed. The security workflow didn't. `pip-audit` flagged lxml, a package crawlboy never imports and never lists as a dependency.

Crawl4AI does depend on it, and in 0.8.6 it declared `lxml~=5.3`. The advisory, [PYSEC-2026-87](https://osv.dev/vulnerability/PYSEC-2026-87), is fixed only in lxml 6.1.0. Five weeks later, on July 7, the same thing happened with nltk.

This is a small post about a common situation: the vulnerable package is two levels down, the package in between won't let you upgrade it, and you still want a green audit. What I did, what it actually protected, and how the workaround quietly outlived its reason.

### Why I couldn't just bump it

`~=5.3` is a compatible-release specifier. It means `>=5.3, <6`. Any 6.x is off the table as far as the resolver is concerned. If I'd added `lxml>=6.1` to crawlboy's own dependencies, pip would have had two requirements with no overlap and nothing to install.

The two advisories, as OSV describes them:

- **lxml, PYSEC-2026-87.** Before 6.1.0, both parsers in their default configuration (`resolve_entities=True`) let untrusted XML read local files. Fixed in 6.1.0.
- **nltk, PYSEC-2026-597.** In 3.9.4, the path-traversal check in `nltk/data.py` looked for literal `../` but not percent-encoded `..%2f`, so a controlled resource name passed to `nltk.data.load()` could read arbitrary files. Crawl4AI asks for `nltk>=3.9.1`, so the floor wasn't the problem. The problem was that on July 7 the fix existed only as a release candidate, and no fixed version was on PyPI yet.

Two different shapes of the same problem. One was blocked by an upstream pin. The other was blocked by nothing being released.

### The workaround

I installed the package normally, then installed the fixed version on top. In `.github/workflows/security.yml`:

```yaml
- name: Install
  run: |
    python -m pip install --upgrade pip
    pip install -e .[dev]
    # crawl4ai pins lxml~=5.3 (PYSEC-2026-87); upgrade after install until upstream allows >=6.1
    pip install 'lxml>=6.1.0'
    # crawl4ai pulls nltk>=3.9.1 (PYSEC-2026-597); upgrade after install until 3.10.0 is on PyPI
    pip install 'nltk @ git+https://github.com/nltk/nltk@v3.10.0-rc1'
```

The same two lines went into the `Dockerfile` after `pip install .`. `RELEASING.md` got them too, marked "optional", in the step where I verify a release installed from PyPI. The changelog entries say what each one is for and when it can go.

A second `pip install` doesn't go through the first one's resolution. pip installs what you asked for, prints a dependency-conflict error saying crawl4ai's requirement is no longer met, and leaves the new version in place anyway. The audit passes. `pip check` would not. That's the deal you're making.

### What it protected

Here's where the patched versions actually ended up:

<img src="/blog/when-your-dependency-pins-a-vulnerable-transitive-coverage.svg" alt="Four ways crawlboy gets installed: the security CI job and the Docker image run the post-install upgrade and end up patched; the regular CI test job and pip install crawlboy from PyPI do not, and get whatever the published metadata resolves to">

*The workaround lives in two install scripts. Everything else resolves from the published metadata.*

- **The security job.** Patched. This is the job that was red, and it's the only CI job with the extra installs.
- **The Docker image.** Patched, if you build it from the repo.
- **The regular CI job.** Not patched. `ci.yml` runs `pip install -e .[dev]` and then `pytest`, with no upgrade step. So the test suite and the security suite were running against different lxml versions.
- **`pip install crawlboy`.** Not patched. The README's install instructions are `pip install crawlboy` and `crawl4ai-setup`. The workaround isn't in `pyproject.toml`, because it can't be: putting `lxml>=6.1` there is exactly the conflict from earlier.

So the honest description is that I fixed my CI and my container. Anyone who installed from PyPI got whatever Crawl4AI's metadata allowed, which was the vulnerable lxml.

### What it doesn't do

A few things the post-install pattern can't give you:

- **It isn't in the published package.** Wheel metadata is the only thing pip reads on a user's machine. Workflow files and Dockerfiles don't ship.
- **It produces an environment the resolver considers broken.** Crawl4AI 0.8.6 says lxml must be below 6. If it actually relied on something that changed in 6.x, the security tests in that job wouldn't necessarily exercise it.
- **The nltk fix came from a git tag.** Installing a release candidate straight from GitHub is fine for a CI job. It's not something I'd ask users to do, which is why `RELEASING.md` calls it optional.

### It outlived its reason

This is the part I didn't plan for. Looking at PyPI's release history while writing this:

- Crawl4AI 0.9.1, uploaded July 8, changed its requirement to `lxml>=5.3,<7`.
- nltk 3.10.0 was uploaded to PyPI the same day, July 8.

My nltk workaround was committed on July 7. It was needed for about a day. Both lines are still in the workflow, the Dockerfile and `RELEASING.md` as I write this, installing an nltk release candidate from git when 3.10.4 is on PyPI.

The other thing I'd half-forgotten is that crawlboy only sets a floor: `crawl4ai>=0.8.6`. With no upper bound, a fresh install picks up the newest Crawl4AI, and the newest Crawl4AI allows the fixed lxml. You can check this without installing anything:

```bash
echo "crawlboy" > req.in
uv pip compile req.in --python-version 3.12 | grep -E '^(crawl4ai|lxml|nltk)=='
```

When I ran that, it resolved `crawl4ai==0.9.6`, `lxml==6.2.1` and `nltk==3.10.4`. Pin Crawl4AI back to 0.8.6 in the same file and lxml drops to `5.4.0`. So a new install today is fine, and an environment someone set up in June, then never upgraded, is still on the vulnerable lxml. Nothing in crawlboy forces it forward.

<img src="/blog/when-your-dependency-pins-a-vulnerable-transitive-timeline.svg" alt="Timeline: May 29 lxml workaround added after crawl4ai 0.8.6 bump; July 7 nltk workaround added; July 8 crawl4ai 0.9.1 relaxes lxml to under 7 and nltk 3.10.0 reaches PyPI; workarounds still in the repo afterwards">

*Both blockers cleared upstream on July 8. The workarounds didn't notice.*

### What I'd do differently

- **Raise the floor once upstream moves.** `crawl4ai>=0.9.1` and `nltk>=3.10.0` in `pyproject.toml` would fix it for users, not just CI, and would push old environments forward on their next upgrade. That's the change crawlboy needs now.
- **Give every workaround an exit condition you can check.** My comments say "until upstream allows >=6.1" and "until 3.10.0 is on PyPI". Both conditions came true and nothing told me. A nightly job that fails when the workaround stops being necessary, or even a tracking issue, would have caught it. The security workflow already runs nightly on a cron. It just checks for the wrong thing.
- **Run tests and audit against the same environment.** If the security job patches lxml, the test job should too, or neither should.

### What I never verified

Whether either advisory was reachable through crawlboy. Crawlboy parses sitemaps with `defusedxml`, not lxml directly, and it doesn't call `nltk.data.load()` anywhere. Crawl4AI uses both internally, and I didn't trace whether a crawled page could reach lxml's entity resolution or an nltk resource load with an attacker-chosen name. `pip-audit` reports that a vulnerable version is installed, not that it's exploitable, and I treated the first as reason enough to act.

I also don't know how many people installed crawlboy between May and July, or whether any of them use the Docker image instead of PyPI.

The audit went green on May 29. New installs got the fix on July 8, from someone else's release.
