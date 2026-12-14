---
title: "TypeScript 7 in a Vue/Nuxt repo: why you can't fully switch yet"
description: TypeScript 7 ships without a programmatic API, and Vue's type-checking tooling is built on that API. What breaks in a Nuxt project, the two-version setup Microsoft recommends, what the Go compiler can and can't check today, and the tsconfig errors to expect.
path: /blog/typescript-7-in-a-vue-nuxt-repo
published: 2026-12-05T12:00:00.000Z
category: engineering
cover: /blog/typescript-7-in-a-vue-nuxt-repo.png
thumbnail: /blog/thumbnails/typescript-7-in-a-vue-nuxt-repo.png
---

<img src="/blog/typescript-7-in-a-vue-nuxt-repo.png" alt="TypeScript 7 in a Nuxt repo: Go tsc for plain TypeScript, TypeScript 6 for Vue tooling">

Since July, `npm install -D typescript` gives you the Go compiler. [TypeScript 7.0](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/) is the native port that used to be called `tsgo`, and it's now just `tsc`. Microsoft reports typical full-build speedups of 8 to 12 times, with lower memory use.

In a Vue project, the first thing you're likely to see is this, from a [discussion on the Vue language tools repo](https://github.com/vuejs/language-tools/discussions/6121) two days after the release:

```text
Package subpath './lib/tsc' is not defined by "exports"
```

That's `vue-tsc` reaching into the `typescript` package for something that isn't there anymore. This site is a Nuxt app, so I went through what TypeScript 7 means for a repo like this one: why Vue can't move yet, the setup that works in the meantime, and what the new compiler can actually check.

### Why Vue can't move yet

TypeScript 7.0 doesn't ship a programmatic API. The announcement says a new one is coming in 7.1, and that tools which embed TypeScript in their own language services, like Volar-based tooling, can only use TypeScript 6.0 for now. Vue's tooling is Volar-based. `vue-tsc` and the Vue editor extension both wrap TypeScript's API to type-check `.vue` files.

So Microsoft's advice for Vue, along with MDX, Astro and Svelte, is to stay on 6.0 for now. typescript-eslint is in the same position, because it imports `typescript` programmatically too.

### Two compilers, side by side

The announcement suggests installing both and using npm aliases to choose which one each tool sees:

```json
{
  "devDependencies": {
    "typescript": "npm:@typescript/typescript6@^6.0.2",
    "@typescript/native": "npm:typescript@^7.0.2"
  }
}
```

The `typescript` name now points at the 6.0 compatibility package, so anything that imports `typescript` through a peer dependency gets the 6.0 API. That package ships a `tsc6` binary. The real TypeScript 7 package sits under `@typescript/native`, and its binary is `tsc`. So `npx tsc` runs 7.0 and `npx tsc6` runs 6.0.

Microsoft recommends aliases over installing a differently named package because tools like typescript-eslint resolve `typescript` by name. I haven't checked `vue-tsc` against this exact alias myself. It's the documented route, not one I've watched work.

<img src="/blog/typescript-7-in-a-vue-nuxt-repo-split.svg" alt="Diagram: the typescript package name is aliased to @typescript/typescript6, which serves vue-tsc, the Vue editor extension and typescript-eslint. @typescript/native is TypeScript 7, whose tsc checks plain .ts files such as server code. .vue files reach only the TypeScript 6 side">

*One package name, two compilers. The Vue side keeps the old API; plain TypeScript gets the new compiler.*

### What the Go compiler can check in a Nuxt repo

Here's the catch with "use `tsc` 7 in CI": it doesn't understand `.vue` files. In a Nuxt project, a lot of your code is `.vue` files.

Nuxt generates several tsconfigs under `.nuxt/`. The ones that matter here are `tsconfig.app.json` for the Vue app and `tsconfig.server.json` for Nitro server code. The server one is plain TypeScript. It includes `server/**/*` and some declaration files, and no `.vue` files. That's the part TypeScript 7 can check in full today.

I pointed TypeScript 7.0.2 at both of this site's generated configs, next to the 5.9 version the repo already had installed:

```bash
npx tsc --noEmit -p .nuxt/tsconfig.server.json
npx tsc --noEmit -p .nuxt/tsconfig.app.json
```

Two things came out of it.

**No config errors.** Neither config tripped any of the new hard errors described below. More on why in a moment.

**The same type errors in both versions.** On the server config, both 5.9 and 7.0 reported the same ten errors: nine in a test file that reads properties off a value typed `{}`, and one possibly-`undefined` in the `Accept` header parser. On the app config, both reported the same four. One of those is worth calling out. A `.ts` composable imports a `.vue` component, and both compilers fail with `Cannot find module '~/components/content/Announcement.vue'`. Plain `tsc`, old or new, doesn't know what a `.vue` file is.

The app config also showed how little plain `tsc` sees. It checked 14 `.ts` files under `app/`. There are 50 `.vue` files next to them that it never opened.

<img src="/blog/typescript-7-in-a-vue-nuxt-repo-coverage.svg" alt="Bar showing 14 .ts files checked and 50 .vue files skipped under app/, and a table: the server config gives 10 errors on both TypeScript 5.9.3 and 7.0.2, the app config gives 4 on both, and TypeScript 7 reports no new tsconfig hard errors">

*One run against this site's generated configs. Same errors on both versions, and most of the app invisible to either.*

Those errors were already there with 5.9, which says something else: this site doesn't run a type-check in CI at all. That's my own gap, not TypeScript 7's.

So for a Nuxt repo, the realistic split is:

- `tsc` 7 on `.nuxt/tsconfig.server.json`, and on any standalone scripts or packages.
- `nuxt typecheck`, which runs `vue-tsc`, on top of TypeScript 6 for everything with a template in it.

That's two type-check passes instead of one. Whether the faster one earns its place depends on how much of your code lives in `server/`.

### The tsconfig errors you'll hit

TypeScript 7 turns several deprecations into hard errors. The fixes from the announcement are short:

| You have | TypeScript 7 says | Fix |
| :- | :- | :- |
| `baseUrl` | error | Delete it and write `paths` relative to the project root |
| `moduleResolution: "node"` or `"node10"` | error | `"bundler"` for Vite and Nuxt, `"nodenext"` for Node |
| `module: "amd"`, `"umd"` or `"system"` | error | `"esnext"` or `"preserve"` |
| `target: "es5"` | error | Remove it or pick a newer target |
| `esModuleInterop: false` | error | Delete the line |
| Relying on all `@types/*` loading | `types` now defaults to `[]` | List them, like `["node"]`, or use `["*"]` |
| Emitting from `src/` | `rootDir` now defaults to `./` | Set `"rootDir": "./src"` |

`strict` is also on by default now, and `noUncheckedSideEffectImports` is too.

This is why the generated configs came through clean. Nuxt 4.6's generated configs already use `moduleResolution: "Bundler"`, `module: "preserve"`, `types: []` and `strict: true`, and there's no `baseUrl` in them. In a Nuxt repo, the errors will come from the configs you wrote yourself: a `tsconfig` for a scripts folder, a local module or an older layer.

### Tuning for CI runners

TypeScript 7 runs four type-checker workers by default. `--checkers` changes that. The announcement suggests lower values for CI runners with fewer cores, and notes that results can be order-dependent in rare cases, so it recommends using the same value everywhere. `--singleThreaded` turns parallelism off entirely, which is handy when you're comparing outputs.

On a tree the size of this site's server code, the run takes a fraction of a second either way. I wouldn't put a speedup number on it. If you want one for your repo, time both compilers on your own runner.

### When this goes away

The fix is already in progress. [TypeScript 7.1 RC](https://devblogs.microsoft.com/typescript/announcing-typescript-7-1-rc/) landed on December 4 with a new API and a feature called content mappers. A content mapper lets a package give TypeScript a virtual view of a file type like `.vue`, with errors mapped back to the original lines. You add a `contentMappers` entry to `tsconfig.json` and run `tsc --runExternalCode`. That flag is required because the mapper is external code TypeScript has to run. In VS Code, the RC post says mappers work with workspace trust and their own permission prompt.

The RC post calls 7.1 feature-complete and expects a stable release within about two weeks. It also says a Vue content mapper is prototyped in the Vue language tools repo, and that the example package, `@vue/content-mapper`, isn't on npm yet. Once both ship, one `tsc` should be able to check `.vue` files and the alias setup can go.

### What I haven't verified

I haven't run `vue-tsc` against the `@typescript/typescript6` alias, or tried the 7.1 RC with a Vue mapper. The type-check results above come from one run against this site's generated configs, and I haven't fixed those errors yet. Everything about 7.1 comes from Microsoft's posts.

For now, a Nuxt repo gets the new compiler for its server code, and waits for Vue to catch up on everything else.
