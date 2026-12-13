---
title: "Maintaining a 2015 admin theme in 2026 is mostly supply-chain work"
description: Most of what I committed to Django JET Calm this year was dependency work, not features. What the yarn resolutions actually do, which advisories never reached users, and one pin that would break the build if it ever ran.
path: /blog/maintaining-a-jquery-era-admin-theme
published: 2026-12-18T12:00:00.000Z
category: open-source
cover: /blog/maintaining-a-jquery-era-admin-theme.png
thumbnail: /blog/thumbnails/maintaining-a-jquery-era-admin-theme.png
---

<img src="/blog/maintaining-a-jquery-era-admin-theme.png" alt="Supply-chain work: keeping a 2015 jQuery-era Django admin theme alive with yarn resolutions and dependency bumps">

I went through this year's commit log for [Django JET Calm](https://github.com/aksharahegde/django-jet-3-calm), the Django admin theme I maintain. Leaving out merge commits and release bumps, there are 54 commits in 2026. Forty-five of them are dependency bumps, security pins, security patches or rebuilds of the compiled bundle. Twenty were opened by Dependabot. The rest of the year's work, everything a user would call a change, fits in nine commits, and one of those is the 5.5.0 UX release.

That ratio isn't a complaint. It's what keeping an old frontend alive looks like, and I think it's worth writing down what the work actually is, because some of it is less useful than it looks.

### What I'm maintaining

Django JET started in 2015. The original project froze when its authors moved on to a SaaS product, and I rebooted it in 2022 with current jQuery and Django 4 support. Today it targets Django 5.2 and ships on PyPI as `django-jet-calm`.

The frontend is from its era, on purpose. jQuery 3.7.1, jQuery UI 1.14.2 and select2 4.1, bundled with browserify and built by gulp with Sass and PostCSS. The output, `bundle.min.js` and nine theme stylesheets, is committed to the repo, because a Django app on PyPI can't ask its users to run a JavaScript build.

None of that is going to be rewritten in a modern framework. So the job is to keep a 2015-shaped toolchain installable without advisories piling up.

### Six resolutions

Most of that job ends up in one block of `package.json`:

```json
"resolutions": {
  "qs": "6.17.1",
  "glob": "^14.0.6",
  "elliptic": "npm:@mapped/elliptic@^6.6.5",
  "brace-expansion": "1.1.21",
  "decode-uri-component": "^0.5.0",
  "browserslist": "4.28.9"
}
```

Each one is a transitive dependency with an advisory, or a version conflict, where the package that pulls it in hasn't released a fix. `qs` comes in through browserify's `url` polyfill. `elliptic` comes through browserify's crypto polyfills, and since upstream had no patched release, it's aliased to a fork, `@mapped/elliptic`, for GHSA-848j-6mx2-7j84. `decode-uri-component` came in through `gulp-concat-css`, four levels down.

Yarn's `resolutions` field is the blunt tool for this. You name a package, and yarn installs that version for every package that depends on it, whatever range they asked for. That's the point. It's also the problem.

### Resolutions don't ask

"Every package that depends on it" includes packages that need a different major version.

Look at what the lockfile actually resolves today. browserify asks for `glob ^7.1.0`. The resolution gives it glob 14. glob 14 depends on minimatch 11, which asks for `brace-expansion ^5.0.12`. The `brace-expansion` resolution, added for a CVE in the 1.x line, gives it 1.1.21:

```text
brace-expansion@1.1.21, brace-expansion@^5.0.12:
  version "1.1.21"
```

Those two majors don't share an API. minimatch 11 calls a named `expand` export. brace-expansion 1.x exports a single function. You can reproduce it with just those two packages installed side by side, at the versions in the lockfile:

```js
const { minimatch } = require("minimatch"); // 11.0.10, with brace-expansion 1.1.21
minimatch("a.js", "*.js");        // true
minimatch("a.js", "*.{js,css}");  // TypeError: (0 , brace_expansion_1.expand) is not a function
```

So any glob pattern with braces would throw. The reason the build still works is luck of layout. Inside browserify, `glob` is only required by `bin/args.js`, the command-line entry point. The gulpfile calls browserify's API, which never loads it. The broken chain is installed and never executed.

<img src="/blog/maintaining-a-jquery-era-admin-theme-resolutions.svg" alt="Dependency chain: browserify asks for glob ^7 and gets 14 via a resolution; glob 14 pulls minimatch 11, which asks for brace-expansion ^5 and gets 1.1.21 via another resolution; brace patterns throw a TypeError, but only browserify's CLI loads glob and the gulp build uses the API">

*Two resolutions that are each reasonable on their own, and wrong together. Only the CLI path would ever hit it.*

That's the trade with resolutions. An audit tool sees a patched version and goes quiet. Nothing checks that the package receiving it can still use it.

### Most of it never ships

The other question worth asking about each advisory is whether it reaches anyone.

What users get is `bundle.min.js` and the compiled CSS. I searched the current bundle. There's no `elliptic` in it, because the admin JavaScript never touches crypto, so browserify never pulled the polyfill in. `decode-uri-component` and `brace-expansion` live entirely inside build tooling. The same goes for most of the year's bumps, including `qs`, `glob`, `postcss` and `shell-quote`.

What does ship is a much shorter list: jQuery, jQuery UI, select2, js-cookie and DOMPurify, which is in the bundle and was bumped five times this year. On the Python side it's Django itself, which got seven patch bumps in 2026, ending at 5.2.18.

<img src="/blog/maintaining-a-jquery-era-admin-theme-ships.svg" alt="Two columns: what ships to admin users (jQuery, jQuery UI, select2, js-cookie, DOMPurify, Django) versus what only lives on the build machine and CI (elliptic, qs, glob, brace-expansion, decode-uri-component, postcss, shell-quote, browserslist)">

*Most of the year's advisories were on the right-hand side.*

I'm not saying build-time advisories don't matter. A compromised build dependency runs on my machine and in CI. But "fixes CVE" in a commit message for a library like this usually means "keeps the audit clean for whoever installs the dev dependencies", not "protects admin users". It helps to know which one you're doing.

### Removing beats pinning

The best supply-chain commit this year deleted a dependency. [#96](https://github.com/aksharahegde/django-jet-3-calm/pull/96) replaced `gulp-concat-css` with plain `gulp-concat`. The swap removed about 350 lines from `yarn.lock`, including the vulnerable `url-regex` the commit was about.

It wasn't free of side effects. The regenerated jQuery UI stylesheet came out almost 2,000 lines shorter, mostly because plain concat keeps clean-css's minified output instead of reformatting it. With whitespace stripped, the old and new files are still a few hundred characters apart, and I haven't diffed them rule by rule.

It also orphaned a pin. `decode-uri-component` was only in the tree because of `gulp-concat-css`. After #96 nothing depends on it, but it's still in `resolutions`, and it's also listed as a direct runtime dependency, which it never was. That one's on me. Pins get added under pressure and removed by nobody.

### The committed-bundle tax

Because the build output is committed, a dependency upgrade isn't just a lockfile change. The October upgrade before 5.5.4 touched 80 files: `package.json`, `requirements.txt`, `yarn.lock`, and then all nine theme stylesheets, the vendor CSS, the bundle and the select2 translation files, because every one of them is regenerated.

That makes reviews noisy and makes it easy to forget the rebuild. The bundle has its own commits in the history, "refresh bundle.min.js after dependency merges" and "rebuild bundle.min.js with updated dependencies", which exist because Dependabot can bump `dompurify` in `yarn.lock` but can't rebuild what users actually load.

### What I haven't done

- **I haven't triaged reachability per advisory.** The "never ships" section comes from searching the bundle and reading the dependency tree, not from a tool.
- **I haven't revisited old resolutions.** The brace-expansion and glob conflict has been sitting there since December 6, when the glob override landed. I found it while writing this.
- **I haven't tested the gulp build against a brace pattern.** It works because nothing calls glob. I'd rather it worked because the versions fit.

### What I'd do next

Drop the `decode-uri-component` pin and its fake dependency. Scope the `brace-expansion` fix to the 1.x consumers only, or drop it if nothing on 1.x remains. Add a release checklist step that re-reads `resolutions` and asks of each line whether its parent still exists. And at some point, replace browserify and gulp with a single bundler that has fewer polyfills to drag in.

Keeping a 2015 frontend alive is mostly saying no to its dependencies, one pin at a time. The trick is remembering to take the pins out.
