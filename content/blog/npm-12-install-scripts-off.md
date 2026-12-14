---
title: "npm 12 turned off install scripts: what breaks in a Nuxt project"
description: npm 12 no longer runs dependency install scripts unless you approve them. I went through the installed tree of this site's Nuxt app to see which packages actually depend on one, and what it costs when they're skipped.
path: /blog/npm-12-install-scripts-off
published: 2026-12-08T12:00:00.000Z
category: engineering
cover: /blog/npm-12-install-scripts-off.png
thumbnail: /blog/thumbnails/npm-12-install-scripts-off.png
---

<img src="/blog/npm-12-install-scripts-off.png" alt="npm 12 install scripts: dependency preinstall, install and postinstall scripts are skipped unless approved in allowScripts">

I install this site with Bun. But the repo, [pahachaan](https://github.com/aksharahegde/pahachaan), is also a template that other people clone, and plenty of them will type `npm install`. With npm 12, that command no longer runs any dependency's install scripts unless the project has approved them.

That sounds like it should break a Nuxt app, which pulls in esbuild, a SQLite driver, an image library and a Cloudflare runtime. So I went through the installed tree to see which packages actually have an install script, and what happens when each one doesn't run.

### What npm 12 changed

GitHub announced the change in its [breaking changes post for npm v12](https://github.blog/changelog/2026-06-24-upcoming-breaking-changes-for-npm-v12/), and [InfoQ covered the release](https://www.infoq.com/news/2026/08/npm-12-released/) in August. The parts that matter for installs:

- **`allowScripts` is off by default.** `preinstall`, `install` and `postinstall` scripts from dependencies don't run unless they're allowed.
- **Implicit `node-gyp` builds count too.** A package with a `binding.gyp` and no install script used to get an automatic `node-gyp rebuild`. That's blocked as well.
- **`prepare` from git, file and link dependencies is blocked.**
- **`--allow-git` and `--allow-remote` default to `none`.** Git dependencies and https tarball dependencies don't resolve unless you opt in.

Your own project's scripts are not affected. This repo's root `package.json` has `"postinstall": "nuxt prepare"`, and that still runs. The change is about code your dependencies bring along.

GitHub's advice was to move to npm 11.16.0 or later first, where the same checks show up as warnings, approve what you trust, and commit the result before upgrading.

### Counting the scripts in a real Nuxt tree

I expected a long list. I walked every `package.json` in the installed `node_modules` and looked for `preinstall`, `install` or `postinstall`. Three packages had one:

| Package | Script | What it does |
| --- | --- | --- |
| `esbuild@0.28.2` | `node install.js` | Checks the platform binary, works around a missing one, swaps in the native binary |
| `workerd@1.20261207.1` | `node install.js` | Same pattern, for the Cloudflare Workers runtime that wrangler uses |
| `vue-demi@0.14.10` | `postinstall.js` | Switches its build between Vue 2 and Vue 3 |

The packages I was most worried about weren't on it. `better-sqlite3` 13.2.0, which `@nuxt/content` uses locally, has no install script. It ships a `prebuilds/` folder with binaries for macOS, Linux (glibc and musl) and Windows on x64 and arm64, and its `package.json` sets `"gypfile": false`, which turns off the implicit `node-gyp` build even though a `binding.gyp` sits in the package. `sharp` 0.35.6 also has no install script. It gets its native code from platform packages like `@img/sharp-darwin-arm64` in `optionalDependencies`, and its `binding.gyp` is in `src/`, not the package root, so nothing triggers a build.

That's the real shift of the last few years. The heavy native packages moved to prebuilt binaries delivered through optional dependencies, so most of what npm 12 blocks is now a safety net, not the main install path.

<img src="/blog/npm-12-install-scripts-off-tree.svg" alt="Dependencies of a Nuxt app sorted by install-script status: esbuild, workerd and vue-demi have postinstall scripts that npm 12 skips; better-sqlite3 and sharp ship prebuilt binaries and need no script">

*Where the native code comes from in this tree. Only three packages have a script for npm 12 to skip.*

### What each skipped script costs

**vue-demi.** Its postinstall looks at your installed Vue and copies the matching build into place. On Vue 3, which is what Nuxt 4 uses, the files it ships by default already re-export Vue 3. Skipping it changes nothing here. It would matter on a Vue 2 project.

**esbuild.** Reading `install.js`, it does three things. It resolves the platform package (for example `@esbuild/darwin-arm64`). If that package is missing, which happens with `--no-optional` or a lockfile missing the right platform entry, it tries `npm install` for it and then a direct download from the registry, checked against hashes in esbuild's `package.json`. Finally it replaces the `bin/esbuild` JavaScript shim with a hard link to the native binary, so the CLI skips a Node startup.

Without the script, the normal case still works: the platform package is installed as an optional dependency and esbuild finds it at runtime. You lose the faster CLI path, and you lose the rescue when the platform package is missing. That's when you get esbuild's "installed for another platform" class of error at build time instead of a fix at install time.

**workerd.** Its `install.js` follows the same structure as esbuild's: resolve the platform package, fall back to installing or downloading it, optimize the binary path. The cost of skipping it is the same. Fine on a clean install, no safety net on a broken one.

So for this tree, npm 12 most likely means a quieter install and a less forgiving one, not a broken build. I say "most likely" because of the last section.

### Approving what you trust

The commands are in the [npm v12 docs](https://docs.npmjs.com/cli/v12/commands/npm-approve-scripts):

```bash
npm approve-scripts --allow-scripts-pending   # read-only: what would be blocked
npm approve-scripts esbuild workerd           # allow these
npm deny-scripts vue-demi                     # record an explicit "no"
npm install-scripts prune                     # drop entries that no longer match anything
```

The allowlist lands in `package.json` under `allowScripts`, and you commit it. Approvals are pinned to the installed version by default, and denials are name-only `false` entries:

```json
{
  "allowScripts": {
    "esbuild@0.28.2": true,
    "workerd@1.20261207.1": true,
    "vue-demi": false
  }
}
```

A `false` entry always wins, so a later `approve-scripts --all` won't quietly re-allow something you denied.

The pinning is the trade-off to plan for. workerd's version is a date, and it moves with almost every wrangler release. esbuild moves whenever Vite does. Each bump leaves the pin pointing at a version you no longer have, and the script is skipped until someone approves again. `--no-allow-scripts-pin` writes name-only entries instead, which is less churn and less review. I'd keep the pins for anything that downloads binaries and accept the extra commits.

Global installs and `npx` have no project `package.json` to write to. `approve-scripts -g` fails with `EGLOBAL`. For those, the docs point to config:

```bash
npm config set allow-scripts=canvas,sharp --location=user
```

### The traps people reported

Two gotchas came up in the InfoQ coverage, and I'd treat both as reported rather than confirmed:

- **`ignore-scripts=true` wins.** If an old `.npmrc` sets it, the allowlist reportedly does nothing, and you won't get an error. It also stops your own `postinstall` from running, which in a Nuxt project means no `nuxt prepare` and no generated types. That part is long-standing npm behaviour, not new.
- **`ENOMATCH` before install.** `approve-scripts` reads from `node_modules`, so approving a package you haven't installed yet fails. Install first, then approve.

The broader worry, raised by a security analyst in the same article, is fatigue. If every upgrade breaks something, "deny by default" turns into "approve all" muscle memory.

### Bun already worked this way

Bun has never run dependency lifecycle scripts by default. It runs them for an allowlist, and if you don't set one, it uses a curated default: [`default-trusted-dependencies.txt`](https://github.com/oven-sh/bun/blob/main/src/install/default-trusted-dependencies.txt) in the Bun repo, 366 lines when I checked. `esbuild`, `workerd`, `vue-demi`, `sharp` and `better-sqlite3` are all on it. That's why this repo's `package.json` has no `trustedDependencies` field and everything installs.

The [Bun docs](https://bun.com/docs/install/lifecycle) have one detail worth knowing before you add the field. Once `trustedDependencies` lists anything, it replaces the default list instead of extending it. Add one package and you have to list esbuild and the rest yourself. Since [Bun 1.4](https://bun.com/blog/bun-v1.4), the default list also only applies to packages from the npm registry, so a `git:` or `file:` dependency that reuses a trusted name doesn't get trusted for free.

<img src="/blog/npm-12-install-scripts-off-compare.svg" alt="Decision flow for a dependency with an install script: npm 12 checks allowScripts for a matching pinned or name entry and otherwise skips; Bun checks trustedDependencies if set, otherwise the default list for npm-registry packages, and otherwise skips">

*Both now default to "no". npm asks you to build the list. Bun ships one.*

The difference is who does the reviewing. Bun's maintainers decided esbuild is trusted. npm 12 makes you decide, per version, in a file your reviewers can see. For a template other people clone, npm's model leaves a better paper trail. For my own machine, Bun's default is the one I'll keep forgetting is there.

### What I haven't verified

I haven't run `npm install` with npm 12 on this repo. The tree above is what Bun installed, and npm's resolution could differ in places. My conclusions about esbuild and workerd come from reading their `install.js`, not from watching a skipped install fail. If you want to check your own project, it takes a minute:

```bash
npx npm@12 install
npx npm@12 approve-scripts --allow-scripts-pending
```

Then build once before committing an allowlist. If the build passes with nothing approved, you've learned how much of your install was safety net.

Three scripts in a whole Nuxt app is fewer than I expected. Approving them is the easy part. Remembering to re-approve them is the job.
