---
title: "Bun rewrote itself in Rust: what changes for users"
description: Bun 1.4 is the first Rust release of a runtime that used to be Zig. For most projects the visible changes are on the install side, plus two new commands. Here's what I'd check before bumping the version.
path: /blog/bun-rewrote-itself-in-rust
published: 2026-11-20T12:00:00.000Z
category: engineering
cover: /blog/bun-rewrote-itself-in-rust.png
thumbnail: /blog/thumbnails/bun-rewrote-itself-in-rust.png
---

<img src="/blog/bun-rewrote-itself-in-rust.png" alt="Bun rewrote itself in Rust: the same JavaScript-facing runtime, with install, lockfile and tooling changes around it">

The `package.json` for this site has one line that pins the package manager: `"packageManager": "bun@1.3.6"`. That's a Zig build. Bun 1.3.14 was the last Zig release, and [Bun 1.4](https://bun.com/blog/bun-v1.4), out on August 20, 2026, is the first one written in Rust.

A rewrite of the runtime underneath your scripts sounds like it should come with a migration guide. It mostly doesn't, and that's the point. So this is my list of what actually changes for someone who uses Bun, as opposed to someone who works on it.

### What the rewrite was

Jarred Sumner's post, [Rewriting Bun in Rust](https://bun.com/blog/bun-in-rust), went up on July 8. The reason he gives is memory bugs. Many of the fixes in 1.3.14 were use-after-free, double-free and leak bugs, and he wanted a compiler to catch that class of mistake instead of fixing them one at a time. His line: "Compiler errors are a better feedback loop than a style guide."

The port was deliberately mechanical. It kept the existing architecture and translated it, with idiomatic Rust left for later. It was also done mostly by Claude. Sumner used a pre-release Claude model, ran about 50 Claude Code loops over 11 days with around 64 agents at peak, and had a second Claude review each diff in a separate context. The result was 6,502 commits and roughly a million added lines, merged into `main` on May 14 and shipped as 1.4 in August.

The gate was Bun's own test suite. It's written in TypeScript, so it doesn't care what language the runtime is in. The post reports about 60,624 tests on Linux x64, "0 tests skipped or deleted", CI green on all six platforms at merge, and 19 regressions from the port, all fixed since.

<img src="/blog/bun-rewrote-itself-in-rust-gate.svg" alt="How the Bun port was gated: the Zig codebase at v1.3.14, a mechanical port by Claude Code loops over 11 days, adversarial review by a second Claude per diff, the same language-independent test suite with about 60,624 tests and none skipped, then a canary period before shipping 1.4 on August 20">

*The process as Bun describes it. The test suite is the gate that matters, and it's the one piece that didn't change.*

All of those numbers are Bun's. I haven't reproduced any of them.

### What you'll notice: probably nothing

A faithful port should be invisible from JavaScript, and the release notes treat it that way. There's no breaking-changes section in the 1.4 post. Your `Bun.serve`, `bun test` and `bun run` calls are meant to behave as before.

The differences Bun does report are the kind you'd only see in aggregate. Compared with 1.3.14 it lists 128 fixed bugs, a Linux binary that drops from 88 MB to 70 MB, throughput 2 to 5% higher, and memory that levels off during repeated `Bun.build()` calls instead of growing. The 1.4 post also claims 1,517 newly passing Node.js tests and more than 2,900 fixed issues across the release, while still saying Bun is "not 100% compatible with Node.js yet".

If you were hitting a crash in 1.3, it may be gone. If you weren't, you probably won't feel the language change at all.

### What does change: the install side

The parts of 1.4 that touch an ordinary project are mostly in the package manager, not the runtime.

<img src="/blog/bun-rewrote-itself-in-rust-surface.svg" alt="What changes in Bun 1.4 for users: the runtime API stays the same; bun.lock gains SHA-512 hashes for git and tarball dependencies; trustedDependencies auto-trust is npm-registry only; the isolated linker is opt-in; production Bun.serve stops serving HTML sourcemaps; new commands bun check, bun fmt, bun audit fix and bun pm diff">

*The language underneath changed. What you'll actually see in a diff is around the edges.*

**Lockfile hashes.** `bun.lock` now records a SHA-512 hash for GitHub and tarball dependencies, the way it already did for npm packages. Existing lockfiles "pick up the hashes on the next install". So the first `bun install` on 1.4 can produce a lockfile diff even though you changed nothing. Commit it on purpose, in its own change, so it doesn't get mixed into a feature PR.

```text
["pkg@github:user/repo#ref", {}, "resolved-commit"]
["pkg@github:user/repo#ref", {}, "resolved-commit", "sha512-..."]
```

**Trusted dependencies.** Bun's default list of packages allowed to run lifecycle scripts now applies only to packages from the npm registry. The release notes tag this change v1.3.5, so you may already have it. A `github:` or `file:` dependency named `esbuild` no longer inherits the trust the real `esbuild` gets. If you depend on a fork, you have to name it yourself:

```json
{
  "dependencies": {
    "esbuild": "github:some-fork/esbuild#main"
  },
  "trustedDependencies": ["esbuild"]
}
```

That's the right default. A name is not an identity, and the old behaviour treated it like one.

**Two smaller ones.** The isolated linker with a shared global store exists, but it's opt-in through `linker = "isolated"` under `[install]` in `bunfig.toml`, so nothing moves unless you ask. And in production, `Bun.serve` stops serving sourcemaps for HTML routes. If something relied on that, set `sourcemap = "linked"` under `[serve.static]`.

### New commands worth knowing

Two later point releases added tools that overlap with things most repos already install.

[`bun check`](https://bun.com/blog/bun-v1.4.3) arrived in 1.4.3. It's a type checker ported from typescript-go. It reads your `tsconfig.json` and doesn't need the `typescript` package. It also only checks: no emit, no `.d.ts`, no language server. Your editor still runs TypeScript, so you'll keep it installed anyway. Bun's own tests show mismatches against `tsc`, which it treats as bugs.

[`bun fmt`](https://bun.com/blog/bun-v1.4.4) arrived in 1.4.4. It reads your existing Prettier config, `.prettierignore` and `.editorconfig`, and `bun fmt --check` exits 1 when files need formatting, which is what CI wants. Prettier plugins it doesn't support make it skip those files and exit 2, and Bun's own run on 330 open-source repos matched Prettier exactly on 77% of them.

For package hygiene there's `bun audit fix`, which upgrades vulnerable packages and stops at a major version unless you pass `--latest`, and `bun pm diff`, which shows what changed between two versions of a package, including new install scripts and new imports of `child_process`, `fs`, `net` or `vm`. That second one is the one I'd actually use, before approving an upgrade.

### How I'd upgrade a repo

None of this needs a weekend. It needs one deliberate PR:

```bash
# 1. bump the pin in package.json to a current 1.4.x, e.g. "bun@1.4.5"
bun upgrade
bun install

# 2. see what the lockfile did, and commit it on its own
git diff --stat bun.lock

# 3. find dependencies that no longer get default script trust
grep -nE '"(github|git|file|link):' package.json
```

Then run the test suite in CI on 1.4 before anyone's laptop does. If you use a hosted builder that reads `packageManager`, the pin is what decides which Bun it runs. That makes rollback one revert, as long as the lockfile change was its own commit. I haven't checked whether 1.3 reads a lockfile that 1.4 has rewritten, so I'd revert both together.

I'd leave `bun check` and `bun fmt` for a separate change. Swapping the runtime and the type checker and the formatter in one PR makes every failure ambiguous.

### The governance part

Here's the bit that isn't in a changelog. Bun is owned by Anthropic, as Sumner discloses in the post, and the rewrite was carried out largely by Anthropic's model. A runtime that a lot of people depend on was translated in 11 days by AI agents, reviewed by other AI agents, and checked by a test suite the same team maintains.

I don't think that's disqualifying. The safeguards described are real ones: an unchanged, language-independent test suite with nothing skipped, adversarial review on every diff, a canary period before release, and continuous fuzzing where Claude drafts the fixes and humans review them. That's a more disciplined process than a lot of hand-written rewrites get.

But I can't check most of it. "0 tests skipped" depends on the suite covering what matters to my project, and the people who wrote the suite are the people reporting the result. A million lines is not something outside contributors reviewed in any meaningful sense before it shipped. So the rewrite asks for a specific kind of trust: in the test suite, and in one company's process, more than in code anyone outside read.

The practical answer is the same as for any single-vendor tool. Keep your project's own tests honest, pin the version, and make the upgrade a reviewable event instead of something that happens because CI pulled `latest`.

### What I haven't done

This site is still on `bun@1.3.6`. I haven't upgraded it, haven't run `bun check` or `bun fmt` against it, and every performance and compatibility number in this post comes from Bun's own blog. The upgrade steps above are what I'd do, not a report of having done them.

The runtime changed languages. What you'll actually review is a lockfile diff.
