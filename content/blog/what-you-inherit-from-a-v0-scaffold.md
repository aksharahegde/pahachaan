---
title: "What you inherit from an AI-generated scaffold"
description: My feed reader started as a Vercel v0 project and shipped as 1.0.0 with the scaffold's name, 38 dependencies nobody imports, build checks switched off, and a license that contradicts itself. Here's what I found and the checklist I'd run on the next one.
path: /blog/what-you-inherit-from-a-v0-scaffold
published: 2026-06-10T12:00:00.000Z
category: ai
cover: /blog/what-you-inherit-from-a-v0-scaffold.png
thumbnail: /blog/thumbnails/what-you-inherit-from-a-v0-scaffold.png
---

<img src="/blog/what-you-inherit-from-a-v0-scaffold.png" alt="What you inherit: a generated Next.js app with an unchanged package name, unused dependencies and build checks turned off">

The `package.json` for [rss-herald](https://github.com/aksharahegde/rss-herald), my newspaper-style feed reader, starts like this:

```json
{
  "name": "my-v0-project",
  "version": "1.0.0",
```

The commit that tagged the release, "Bump version to 1.0.0 for initial release", changed line three. The name is on line two. I edited the file and never read the line above.

That's a fair summary of what happens when you start from a generated app. The parts you work on get attention. Everything else ships as it arrived. I built rss-herald in a day, starting from Vercel's v0, and went back through it to list what came along for the ride. Last post covered [the parser and the proxy](/blog/why-regex-rss-parsing-breaks). This one is about the scaffold around them.

### What the history shows

The commit log tells the story in three steps, all on June 8:

1. **"Initial commit from v0".** 88 files, including 57 components under `components/ui/`, two hooks, placeholder images, and a full set of dependencies for all of them.
2. **"Add new files".** 54 files removed, which took `components/ui/` down to the five the app actually uses: button, card, input, select and slider. `package.json` wasn't touched.
3. A merged PR from a `v0/aksharahegde-…` branch, then README, version bump and LICENSE.

So the generator gave me a kitchen-sink starter, I deleted most of the components, and the dependency list stayed sized for the kitchen.

<img src="/blog/what-you-inherit-from-a-v0-scaffold-deps.svg" alt="Bar comparison: 50 runtime dependencies in package.json, 11 referenced in code or config; 27 Radix UI packages listed, 3 imported; 57 UI components generated, 5 kept">

*What the scaffold declared vs what the app uses.*

### Dependencies nobody imports

There are 50 runtime dependencies. 27 of them are `@radix-ui/*` packages. The app imports three: `react-slot`, `react-slider` and `react-select`, through the five remaining components.

I checked the rest with a dumb script: for each dependency name, search every `.ts`, `.tsx`, `.mjs` and `.css` file for an import of it.

```python
import json, re, pathlib
deps = json.load(open("package.json"))["dependencies"]
src = "".join(p.read_text() for p in pathlib.Path(".").rglob("*")
              if p.is_file() and "node_modules" not in p.parts
              and p.suffix in (".ts", ".tsx", ".mjs", ".css"))
print([d for d in deps if not re.search(r"['\"]" + re.escape(d) + r"['\"/]", src)])
```

It flags 39 packages. One is `react-dom`, which Next.js needs without you importing it, so call it 38. The rest include 24 Radix packages, `react-hook-form` with `@hookform/resolvers` and `zod`, `recharts`, `cmdk`, `date-fns`, `embla-carousel-react`, `input-otp`, `react-day-picker`, `react-resizable-panels`, `sonner` and `vaul`. None of that is a feed reader.

`autoprefixer` is on the list too. The PostCSS config only loads `tailwindcss`.

Then there's `@vercel/analytics`. It's a dependency, but nothing imports it and no `<Analytics />` is mounted in the layout. If I ever looked at an analytics dashboard for this app expecting numbers, there wouldn't have been any.

A regex scan is crude. It can miss dynamic imports or config-only usage. For a real cleanup I'd use a tool like [knip](https://knip.dev), which understands entry points and framework conventions. But the crude version was enough to see the shape.

Unused packages mostly don't reach the browser, since the bundler only includes what's imported. The cost is elsewhere: install time, a bigger lockfile, and every one of them shows up in `npm audit` and Dependabot alerts. You end up reviewing security advisories for a date picker you don't have.

### Checks that are switched off

`next.config.mjs`:

```js
typescript: { ignoreBuildErrors: true },
eslint: { ignoreDuringBuilds: true },
```

With both set, `next build` succeeds whether the code type-checks or not.

I expected this to be hiding a pile of errors. It isn't, at least today. I installed dependencies and ran `tsc --noEmit` against the project's own `tsconfig.json`, with `strict: true`, and it exited cleanly with no errors. So for now the flag hides nothing. It just guarantees that the first type error anyone introduces will ship.

ESLint is a different story. The `lint` script is `eslint .`, but ESLint isn't in `devDependencies` and there's no ESLint config in the repo. Running it:

```text
$ eslint .
/bin/bash: eslint: command not found
error: script "lint" exited with code 127
```

`ignoreDuringBuilds` is suppressing a linter that doesn't exist.

### Two of everything

A few places where the scaffold's version and mine sit side by side:

- **Two theme systems.** `components/theme-provider.tsx` wraps `next-themes`. The layout doesn't use it. It uses my own `contexts/theme-context.tsx`, which handles six themes: light, dark, sepia, high-contrast, reader and e-ink. The `next-themes` wrapper is dead code, and it's the only reason `next-themes` counts as imported in the scan above.
- **Two global stylesheets.** `app/globals.css` is imported by the layout. `styles/globals.css` came with the scaffold and nothing imports it.
- **Two Tailwind stories.** `components.json`, the shadcn config, says `"config": ""`, which is how it describes Tailwind v4 projects without a config file. The project actually runs Tailwind 3.4 with a `tailwind.config.ts`. So the shadcn CLI is being told the wrong thing about the project. I haven't run it to see what it does with that.
- **Placeholder images.** `public/` still has `placeholder.jpg`, `placeholder.svg`, `placeholder-logo.png`, `placeholder-logo.svg` and `placeholder-user.jpg`. Nothing references them, but they're served.

### Words that contradict each other

The repo has an MIT `LICENSE` file, added as the last commit of the day. The README's License section, expanded a couple of minutes earlier, says:

> Private project. All rights reserved.

GitHub shows MIT in the sidebar. Anyone reading the README sees the opposite. The LICENSE file is what counts legally, but the README is what people read, and a contradiction makes a careful person not use the code at all. That one's entirely mine, not the generator's. It's the same failure, though: a section written on autopilot that I didn't revisit after changing my mind.

<img src="/blog/what-you-inherit-from-a-v0-scaffold-checklist.svg" alt="A cleanup checklist for generated apps grouped as identity, dependencies, checks, duplicates and claims, each with the concrete command or file to look at">

*The pass I'd run on a generated app before calling it 1.0.*

### A checklist for the next generated app

What I'd do before tagging anything, in roughly this order:

1. **Identity.** Rename the package. Search for the generator's name across the repo.
2. **Dependencies.** Run an unused-dependency check (knip, or the script above) and remove what isn't imported. Re-run after you delete components, because deleting a file never removes its package.
3. **Checks.** Remove `ignoreBuildErrors` and `ignoreDuringBuilds`. Run `tsc --noEmit`. If there's a `lint` script, make sure the linter is actually installed and configured, then run it in CI.
4. **Duplicates.** Look for two of anything: providers, global CSS, config files, icon sets. Keep yours, delete theirs.
5. **Claims.** Read the README as a stranger. License, stack list, features. Delete anything that describes the template instead of the app.
6. **Then security.** Generated code tends to have the happy path only. In this app, that meant [a regex parser and an open proxy](/blog/why-regex-rss-parsing-breaks).

None of this is hard. It just doesn't happen by itself, because none of it is the feature you were excited to build.

### What I never verified

- **Whether this is v0's default behavior.** I have one project. I can say what this scaffold contained, not what every v0 export looks like, and the generator may have changed since this one was made.
- **The exact dependency tree.** I installed with Bun for the type check, which resolves fresh versions. The repo has a `pnpm-lock.yaml`, and I didn't install from it. Most versions are pinned exactly in `package.json`, so I don't expect a difference, but it isn't the same install.
- **The size cost.** I didn't measure install time or `node_modules` size with and without the 38 packages.

The app was the part I wrote. The other 38 packages came with it.
