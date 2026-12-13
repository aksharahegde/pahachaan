---
title: "Parsing seven lockfile formats in one file"
description: ThreatPkg's dependency scanner reads package-lock, bun.lock, yarn.lock, pnpm-lock, poetry.lock, requirements.txt and package.json with one 470-line file. What each format makes hard, and the cases that file gets wrong, including its own repo's bun.lock.
path: /blog/parsing-seven-lockfile-formats
published: 2027-01-03T12:00:00.000Z
category: engineering
cover: /blog/parsing-seven-lockfile-formats.png
thumbnail: /blog/thumbnails/parsing-seven-lockfile-formats.png
---

<img src="/blog/parsing-seven-lockfile-formats.png" alt="Seven lockfiles: package-lock, bun.lock, yarn.lock, pnpm-lock, poetry.lock, requirements.txt and package.json parsed into one shape">

[ThreatPkg](https://github.com/aksharahegde/threatpkg) has a dependency scanner. You drop in a lockfile or manifest, it pulls out every package and version you've pinned, and checks them against known incidents. I wrote about the dashboard as a whole [when it launched](/blog/tracking-compromised-packages-threatpkg). This post is about the part that turned out to be the most format-specific code in the repo: getting a list of `name@version` pairs out of seven different files.

All of it lives in one file, `shared/utils/parse-dependency-files.ts`, 470 lines with no parsing dependencies. No YAML library, no TOML library. That choice explains most of what follows.

### One output shape

Every parser returns the same thing:

```ts
{ packageName: string, version: string, ecosystem: 'npm' | 'pypi' }
```

plus a list of human-readable warnings. Nothing throws. A file that can't be read becomes a warning like `bun.lock: invalid JSON` and an empty list, and the scan carries on with whatever else you uploaded (up to five files, 2 MB each, 10 MB total).

The file type comes from the filename alone. `detectFileKind()` lowercases it and checks for `package-lock.json`, `yarn.lock`, `bun.lock`, `pnpm-lock.yaml` (or `pnpm.lock`), `package.json`, `poetry.lock` and `requirements.txt`. No sniffing of contents.

<img src="/blog/parsing-seven-lockfile-formats-formats.svg" alt="Table of the seven formats: package-lock, bun.lock and package.json are read with JSON.parse; yarn.lock and pnpm-lock.yaml with line scanners; poetry.lock and requirements.txt with regular expressions; each with the place it breaks, such as trailing commas in bun.lock">

*Three strategies, seven formats. The right-hand column is what this post is about.*

### package-lock.json: two formats in one name

npm has changed its lockfile layout over the years. Version 1 nests dependencies inside dependencies. Versions 2 and 3 have a flat `packages` object keyed by install path:

```json
"packages": {
  "": { "name": "app", "version": "1.0.0" },
  "node_modules/a": { "version": "1.0.0" },
  "node_modules/a/node_modules/b": { "version": "2.0.0" }
}
```

The parser handles both. If `packages` exists, it takes each entry's `name`, or derives one from the path by stripping `node_modules/` from the front. Otherwise it walks the v1 tree recursively.

The path rule only strips the first prefix. Most entries don't carry a `name` field, so a nested install like `node_modules/a/node_modules/b` comes out named `a/node_modules/b`. That name will never match an incident for `b`. The fix is to take everything after the last `node_modules/`.

The root entry `""` also gets scanned, as your own project's name and version. If your app happens to share a name with a public package, it gets checked against that package's history.

### bun.lock: JSON that isn't

Bun's text lockfile, the default since Bun 1.2, looks like JSON, and the parser treats it as JSON. Each entry in `packages` is an array whose first element is `"name@version"`. Splitting on the last `@` handles scoped names like `@babel/core@7.29.7`.

The catch: Bun's own post introducing the format says ["the `bun.lock` file is JSONC (like tsconfig.json)"](https://bun.com/blog/bun-lock-text-lockfile). Real `bun.lock` files have trailing commas:

```json
        "shiki": "^4.6.1",
      },
```

`JSON.parse` rejects that. I ran the parser against two real lockfiles, ThreatPkg's own `bun.lock` and the one for this site. Both came back with zero packages and one warning: `bun.lock: invalid JSON`.

The tests didn't catch it because they build their fixture with `JSON.stringify`, which never emits a trailing comma. The fixture was valid JSON. Real files aren't. Stripping trailing commas before parsing, or using a JSONC parser, would fix it. That's the most useful thing I learned writing this.

### yarn.lock: two dialects

Classic Yarn (v1) writes its own format:

```
"@babel/core@^7.0.0", "@babel/core@^7.1.0":
  version "7.29.7"
```

Yarn Berry (v2 and later) writes YAML:

```yaml
"lodash@npm:^4.17.21":
  version: 4.17.21
```

The parser handles both with one line scanner. An unindented line ending in `:` is a header. An indented line matching either `version "x"` or `version: x` is the version for the current header. The package name is everything before the first `@` in the header, or before the second one for scoped packages, which also copes with headers that list several ranges.

Berry files start with a metadata block:

```yaml
__metadata:
  version: 8
```

That looks exactly like a package called `__metadata` at version `8`, and that's what the scanner reports. It's harmless for matching, but it's a phantom dependency in the results. Skipping that one header fixes it.

### pnpm-lock.yaml: YAML without a YAML parser

The pnpm parser looks only at lines under `packages:` that are indented exactly two spaces and end in `:`. That's one package key per line. It strips any peer suffix in parentheses, drops a leading `/`, and splits on the last `@`. That covers the two key styles the commit adding it names: v6 (`/lodash@4.17.21`) and v9 (`lodash@4.17.21`).

Older pnpm lockfiles (v5.x) wrote keys as paths: `/lodash/4.17.21`. There's no `@` between name and version, so every key is skipped and you get `pnpm-lock.yaml: no packages found`. At least it says so.

Reading YAML by indentation works as long as pnpm keeps writing it the same way. A real YAML parser wouldn't care about formatting. This one depends on it.

### poetry.lock and requirements.txt

`poetry.lock` is TOML, and the parser doesn't parse TOML. It splits the file on `[[package]]` and pulls the first `name = "..."` and `version = "..."` at the start of a line in each block. Every package block starts with those two keys, so this is the simplest of the seven.

`requirements.txt` isn't a lockfile, which is the problem. Only `==` and `===` pins count. Unpinned names get their own warning, and `-r`, `-e` and other directives are skipped with a warning each. Environment markers after `;` are fine. A few things that are pinned still get dropped:

- **Extras.** `requests[security]==2.31.0` doesn't match the name pattern, so it's skipped as an unrecognized line.
- **Hash lines.** A pip-tools file with `--hash=sha256:...` continuation lines produces one "skipped directive" warning per hash. The pin itself is read fine.

### package.json: only what's exact

A manifest says what you asked for, not what you got. So `package.json` only contributes exact versions. `^1.0.0` is skipped with a warning telling you to upload a lockfile.

"Exact" is decided by `isExactVersion()`, which has a strict semver pattern and then a looser fallback. The fallback lets `1` and `1.x` through. `1.x` is a range, and it gets scanned as if it were a version.

### Merging several files

You can upload several files at once, say a `package.json` and its lockfile, or lockfiles from two projects. `mergeDependencySets()` gives each kind a priority: 3 for lockfiles, 1 for `package.json` and `requirements.txt`. For each package name, only entries from the highest-priority file that mentions it survive. Within that, every distinct version is kept, so two projects pinning different versions of the same package are both scanned.

That rule is the right one. A lockfile is the truth about what's installed. The manifest only fills in packages no lockfile mentions.

### Reproducing this

None of this needs ThreatPkg running. Each parser is a pure function from a string to a list. To check one against your own files, copy the file next to a stub for its type import and run it with Bun:

```ts
import { readFileSync } from 'node:fs'
import { parseBunLock } from './shared/utils/parse-dependency-files'

const { dependencies, warnings } = parseBunLock(readFileSync('bun.lock', 'utf8'))
console.log(dependencies.length, warnings)
```

That's how I found the cases above: real lockfiles for bun, small hand-written inputs for the rest.

### What I never verified

- **Real npm, yarn, pnpm and poetry lockfiles at scale.** Only the bun case was a real file. The npm nested path, Berry metadata, pnpm v5 and requirements cases were small inputs written to match each format.
- **How often each case shows up in uploads.** I have no logs of what people scan.
- **What reaches OSV.** The scanner also queries OSV with these names. I didn't trace whether a wrong name like `a/node_modules/b` simply returns nothing or produces an error there.

None of this is fixed yet. Each item is a few lines, starting with the trailing commas.

Seven formats, and the one I use myself was the one that didn't work.
