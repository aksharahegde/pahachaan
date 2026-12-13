---
title: "Three years of keeping a small side project alive"
description: easynpm started in 2023 on SvelteKit 1 and now runs on Svelte 5, Kit 3, Vite 8 and Tailwind 4. Most of the commits since launch are upgrades. Here's what each round cost, from a Node version flip-flop to an upgrade that had to land as one commit.
path: /blog/three-years-of-upgrading-a-side-project
published: 2027-01-08T12:00:00.000Z
category: open-source
cover: /blog/three-years-of-upgrading-a-side-project.png
thumbnail: /blog/thumbnails/three-years-of-upgrading-a-side-project.png
---

<img src="/blog/three-years-of-upgrading-a-side-project.png" alt="Keeping easynpm alive: SvelteKit 1 in 2023 to Svelte 5, Kit 3, Vite 8 and Tailwind 4 in 2026">

I built [easynpm](https://github.com/aksharahegde/easynpm) in July 2023. The first app commit is dated July 20, and within about ten days it had a homepage, analytics, a Product Hunt badge and a few bug fixes. Then the feature work mostly stopped.

The repo has 54 commits today. If you read the log from the bottom up, the story after that first fortnight is almost entirely upgrades. Not features. Upgrades, in bursts, with long silences between them. This post is about those bursts: what changed, what broke, and what I'd tell anyone keeping a small project on a fast-moving frontend stack.

### What it is

easynpm is a small web UI for searching npm. You type a package name, it queries the public npm registry from the browser, and you get results with a details drawer showing the README. One click copies an install command for npm, yarn, pnpm or bun, and a "bag" collects several packages into a single command. There's no backend. It's live at [easynpm.netlify.app](https://easynpm.netlify.app).

The original stack, from the first commit's `package.json`:

- SvelteKit `^1.20.4` with Svelte `^4.0.5`
- Vite `^4.4.2`
- Tailwind `^3.3.3`, with Flowbite `^1.7.0` and flowbite-svelte `^0.40.1`
- ESLint `^8.28.0`, TypeScript `^5.0.0`

### The quiet years

There were two upgrade commits in 2024. On January 1: "upgraded packages, added bun to package manager list, option to add dev flag to command". On April 1: "build(app): upgraded packages".

Neither changed a single dependency range. The January commit touched `yarn.lock` and a few components. The April one bumped the app's own version to 1.2.0 and refreshed the lockfile. Both were in-range updates: everything stayed on the same major versions, under the same carets, and the lockfile moved forward underneath.

Then nothing for more than two years. No commits between April 2024 and May 2026. The site kept running, because a static Svelte app talking to a public API doesn't need much. But everything it was built on kept moving.

<img src="/blog/three-years-of-upgrading-a-side-project-timeline.svg" alt="Timeline of easynpm: built July 2023 on Kit 1, lockfile-only upgrades in January and April 2024, a two-year gap, Kit 2 and the Node flip-flop in May 2026, Svelte 5, Kit 3, Vite 8 and Tailwind 4 in October 2026, and a dependency refresh in December 2026">

*Five bursts in three and a half years. The gap in the middle is where the upgrade debt piled up.*

### SvelteKit 2, and the Node flip-flop

On May 23, 2026, I did the first real upgrade: SvelteKit 2, Vite 5, ESLint 9 with the new flat config, and Prettier 3. The commit message is explicit about what it didn't do: "while staying on Svelte 4 and Flowbite 0.40." One major framework jump at a time.

The ESLint move meant deleting `.eslintrc.cjs` and `.eslintignore` and writing an `eslint.config.js`. The old lint script used `prettier --plugin-search-dir .`, which Prettier 3 no longer needs, so that went too.

Then the deploy. Two minutes after the upgrade commit came this one:

> fix: pin Node 20 for Netlify and ESLint 9 toolchain
>
> eslint-visitor-keys requires Node 20.19+; Netlify was using Node 18.

Netlify was building the site on Node 18, and nothing in the repo had ever said otherwise: there was no `.nvmrc` and no `netlify.toml` until this commit. So the fix added three things: an `.nvmrc` with `20`, a `netlify.toml` with `NODE_VERSION = "20"`, and an `engines` field requiring `>=20.19.0`.

Eight minutes later, the next commit changed all three to 22: "align Node version with Netlify 22.x". The commit doesn't record what prompted it beyond that. The PR was merged a minute after.

What I'd take from it isn't the version numbers. It's that one fact, "which Node does this build on", now lives in three files. Netlify's [build docs](https://docs.netlify.com/build/configure-builds/available-software-at-build-time/) give `.nvmrc` precedence over the `NODE_VERSION` environment variable, so `netlify.toml` is effectively a backup and `engines` is a separate check entirely. Both commits changed all three together, which is the right habit. It's also three chances to forget one next time.

### An in-range bump that broke lint

The October round started small. At 14:42 on October 24, a commit took every dependency to the latest version its existing range allowed, plus a few majors that didn't touch the framework: date-fns 4, globals 17, svelte-check 4.

One minute later: "fix: resolve eslint errors surfaced by upgraded typescript-eslint".

`typescript-eslint` was `^8.26.1` before that commit and `^8.26.1` after it. The range never changed. But `^8.26.1` means "any 8.x from 8.26.1 up", and the in-range refresh pulled a newer 8.x with stricter results. The fix was three one-line changes. Two loading skeletons used a throwaway variable:

```svelte
<!-- before -->
{#each Array(4) as _}

<!-- after -->
{#each [0, 1, 2, 3] as i (i)}
```

And a store destructured an `update` function it never used. Small, but it's a good reminder that a caret range is a promise about APIs, not about what your linter will accept.

### The upgrade that had to be one commit

Then the big one: Svelte 5, Kit 3, Vite 8, Tailwind 4 and Flowbite 4, released as easynpm 2.0.0. I'd have liked to do these one at a time, like in May. The commit message explains why that wasn't possible:

> Steps 1-3 are combined because flowbite-svelte 0.40 does not build on Svelte 5, and flowbite-svelte 1.x / flowbite 4 require Tailwind 4.

That's the trap with a UI component library on a framework that's changing underneath it. The old flowbite-svelte pins you to Svelte 4. The new one requires Tailwind 4. So Svelte, the component library and the CSS framework have to move together, and Kit 3 wanted TypeScript 6 as a peer, so that came along too.

<img src="/blog/three-years-of-upgrading-a-side-project-lockstep.svg" alt="Dependency chain: Svelte 5 breaks flowbite-svelte 0.40, flowbite-svelte 1 requires Tailwind 4, and Kit 3 requires TypeScript 6, so all of them had to move in one commit">

*Each arrow is a constraint from the commit message. Pull one and the rest come with it.*

The list of changes in that one commit:

- Components migrated to runes.
- Kit 3 moved config from `svelte.config.js` into `vite.config.ts`. `$lib` became `#lib` through Node subpath imports in `package.json`, `$app/stores` became `$app/state`, and `$app/environment` became `$app/env`.
- Tailwind 4 through `@tailwindcss/vite`. The 168-line `tailwind.config.js` moved into `@theme` blocks in CSS, and PostCSS and autoprefixer were removed.
- flowbite-svelte component API changes for Drawer, Toast and Accordion.

It touched 37 files. A side project with a couple of dozen components still produced a diff that size, because almost every component imported something that had moved.

### Holding things back on purpose

The last two upgrade commits are mostly about what didn't move.

TypeScript stays on 6. The October commit says typescript-eslint, svelte-check and SvelteKit 3 don't support TypeScript 7 yet, and the December refresh says svelte-check still doesn't. prettier-plugin-svelte is pinned to `~4.1.1` because 4.2.0 "reflows inline text and adds whitespace inside spans". And Flowbite 4 to 5 went in with a note that the built CSS was identical, which is the kind of check I'd want before any CSS framework major.

That's where the project sits today: version 2.0.1, Svelte `^5`, Kit `^3`, Vite `^8`, Tailwind `^4`, Node `>=22.13.0`.

### What's still stale

Being honest about the state of it:

- **The README still says `yarn install`.** That's accurate, since the repo still uses `yarn.lock`, but it says nothing about needing Node 22.13 or newer. Someone cloning it on an older Node finds out from the engines check.
- **There are no tests and no CI workflow.** The checks are `svelte-check`, Prettier and ESLint, run by hand. For upgrades this size, that's thin. The 37-file commit was verified by whatever I ran locally, and nothing in the repo records what that was.
- **The two big upgrades were done with coding agents.** The May commits carry a Cursor co-author trailer and the October ones a Claude trailer. The whole October round, from the in-range refresh to the 2.0.0 release commit, landed within about half an hour of commit timestamps. It also means the commit messages, which are good, are the main record of why things changed.

If I were setting this up again, I'd pin Node in one place from day one, add a CI job that runs the build and `svelte-check` on every dependency PR, and upgrade a little every few months instead of in two-year jumps. Smaller, regular upgrades wouldn't have avoided the Svelte 5 lockstep, since flowbite-svelte forced that either way. They would have made it the only big change in its commit, instead of one of five.

Small projects don't rot because they break. They rot because nothing tells you they're about to.
