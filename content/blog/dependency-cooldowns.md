---
title: "Dependency cooldowns would have dodged most of 2026's worms"
description: The malicious package versions of 2026 were mostly caught within hours. A package manager that refuses anything younger than a few days never installs them. Here's the setting in each tool, and what a cooldown doesn't cover.
path: /blog/dependency-cooldowns
published: 2027-03-04T12:00:00.000Z
category: engineering
cover: /blog/dependency-cooldowns.png
thumbnail: /blog/thumbnails/dependency-cooldowns.png
---

<img src="/blog/dependency-cooldowns.png" alt="Dependency cooldowns: skip package versions published in the last few days, across Cargo, npm, pnpm, Yarn, Bun, uv and pip">

PyPI's [incident report on the LiteLLM and Telnyx compromises](https://blog.pypi.org/posts/2026-04-02-incident-report-litellm-telnyx-supply-chain-attack/) has a small table I keep thinking about. The malicious LiteLLM versions were on PyPI for 2 hours and 32 minutes before they were quarantined. Telnyx lasted 3 hours and 42 minutes. In that window, the LiteLLM versions were downloaded more than 119,000 times.

Nobody needed a smarter scanner to avoid those installs. They needed to be a few hours late.

That's the whole idea behind a dependency cooldown: tell your package manager to ignore any version published in the last few days. By the end of 2026, every package manager I use had a setting for it. They all picked a different name and a different unit.

### The window is short

The pattern repeats across the year's incidents. An attacker gets a publish credential, pushes a malicious version, and someone notices within hours.

- **LiteLLM and Telnyx (March).** 2h 32m and 3h 42m from upload to quarantine, according to PyPI.
- **ChainDrop (August).** Datadog's [timeline](https://securitylabs.datadoghq.com/articles/npm-worm-compromises-popular-npm-packages/) puts the first confirmed malicious publish, `keyv@6.0.0`, at 09:35 UTC on August 4, and the last one it lists at 10:28. Zscaler reports more than 400 packages infected in under four hours. [Unit 42](https://unit42.paloaltonetworks.com/chaindrop-npm-worm-analysis/) says it had found the worm's exfiltration repositories by about 12:20 UTC the same day.
- **Microsoft `agent-framework` (November).** Versions 1.26.1 and 1.26.2 on PyPI were reportedly live for under an hour. That figure comes from press coverage like [BleepingComputer's](https://www.bleepingcomputer.com/news/security/microsofts-agent-framework-pypi-package-compromised-to-steal-credentials/), not from an official incident report.

For ChainDrop, nobody I found published when each version was finally pulled from npm, so I can't give an exposure window. But detection happened the same day.

<img src="/blog/dependency-cooldowns-windows.svg" alt="Timeline from 0 to 72 hours: LiteLLM exposed for 2.5 hours, Telnyx for 3.7 hours, ChainDrop publishes within one hour and detected the same day, agent-framework reportedly under one hour; a three-day cooldown line sits far to the right of all of them">

*Documented exposure windows against a three-day cooldown. Every one of them ends before the cooldown does.*

### Why waiting works

A malicious release only pays off if someone installs it before it's caught. Detection is now fast because a lot of people are watching new releases: registry scanners, security vendors, and maintainers who get an email saying a version they didn't publish just went out.

A cooldown moves you out of the group that resolves dependencies in the first hours. Your resolver still picks the newest version that satisfies your ranges. It just treats anything younger than the cooldown as if it didn't exist yet. If that version turns out to be malicious, it gets pulled before you would ever have seen it.

The [Rust 1.100 release post](https://blog.rust-lang.org/2026/11/12/Rust-1.100.0/) gives the reasoning in one line: "Malicious versions of packages are often caught within hours or days after being published." And then the caveat in the next breath: cooldowns "are not a complete defense on their own."

### Every tool has one now, in a different unit

This is the part that annoyed me. Here's three days in each tool, checked against each project's docs:

<img src="/blog/dependency-cooldowns-settings.svg" alt="Table of cooldown settings: Cargo global-min-publish-age in duration strings, npm min-release-age in days, pnpm minimumReleaseAge in minutes with a one-day default, Yarn npmMinimalAgeGate in duration strings, Bun minimumReleaseAge in seconds, uv exclude-newer in friendly or ISO durations, pip uploaded-prior-to in ISO days">

*Same idea, seven spellings, four units.*

```toml
# Cargo: .cargo/config.toml
[registry]
global-min-publish-age = "3 days"
```

```ini
# npm: .npmrc (days)
min-release-age=3
```

```yaml
# pnpm: pnpm-workspace.yaml (minutes)
minimumReleaseAge: 4320
```

```yaml
# Yarn: .yarnrc.yml
npmMinimalAgeGate: "3d"
```

```toml
# Bun: bunfig.toml (seconds)
[install]
minimumReleaseAge = 259200
```

```toml
# uv: pyproject.toml or uv.toml
[tool.uv]
exclude-newer = "3 days"
```

```ini
# pip 26.1+: pip.conf
[install]
uploaded-prior-to = P3D
```

A few details worth knowing:

- **pnpm already has one on.** The [pnpm docs](https://pnpm.io/settings/dependency-resolution) list a default of 1440 minutes, one day. That built-in default is non-strict: if no version is old enough, pnpm falls back to a newer one. Set `minimumReleaseAge` yourself and `minimumReleaseAgeStrict` becomes true, so resolution fails instead.
- **Cargo skips `cargo install`.** The release post says `cargo install` ignores the minimum age for the crate and its dependencies. Versions with no `pubtime` in the index are never held back either.
- **uv's setting started as a date.** `exclude-newer` takes an RFC 3339 timestamp, a friendly duration like `"3 days"`, or an ISO 8601 duration like `"P3D"`, according to the [uv settings reference](https://docs.astral.sh/uv/reference/settings/). Months and years aren't allowed.
- **Yarn's docs only show `"1w"`.** The [yarnrc reference](https://yarnpkg.com/configuration/yarnrc) uses that as its example and doesn't list the other units, so `"3d"` is my reading of the format. Check it with your Yarn version.

Each tool also has an escape hatch for packages you trust or urgently need: `min-release-age-exclude` in npm, `minimumReleaseAgeExclude` in pnpm, `npmPreapprovedPackages` in Yarn, `minimumReleaseAgeExcludes` in Bun and `exclude-newer-package` in uv. Cargo lets you override a single update:

```bash
CARGO_RESOLVER_INCOMPATIBLE_PUBLISH_AGE=allow cargo update clap --precise 4.6.9
```

### What a cooldown doesn't do

It filters version selection. That's all it does, and it leaves real gaps:

- **Your lockfile already has the bad version.** A cooldown decides what gets picked when resolving. If you resolved during the window, the bad version is pinned, and later installs reuse it. Unit 42 makes the same point about ChainDrop: lockfiles keep the compromised version until you clear them.
- **Slow attacks.** A maintainer who plants something and waits, or a payload that sits quietly for weeks, walks straight past a three-day gate. The xz backdoor was years in the making. No cooldown catches that.
- **Security fixes wait too.** When a real patch ships, your cooldown holds it back like any other release. PyPI's report recommends pairing cooldowns with vulnerability scanning and notes that Dependabot and Renovate skip cooldowns for security updates by default.
- **Somebody still has to go first.** If everyone waits three days, the early installs that sometimes surface a compromise happen later. Most detection now comes from scanners rather than users hitting errors, so I don't think this undoes the benefit. It is the reason I wouldn't push the cooldown to a month.

### How I'd set it up

- **Three days for applications.** Long enough to clear every exposure window above several times over, short enough that you're rarely more than a few days behind.
- **Exclude your own scope.** If you publish `@yourorg/*` and consume it elsewhere, waiting three days on your own release is just friction.
- **Bypass per package, not globally.** When a fix has to land today, use the single-package override and leave the setting on.
- **Keep scanning.** A cooldown cuts down what reaches you. It tells you nothing about what's already in your lockfile.

### What I haven't verified

I haven't tested the configs above against every tool's current release. They come from each project's documentation, and the Yarn duration format is an inference. The ChainDrop timings come from Datadog and Unit 42, and neither says when npm removed each version, so "detected the same day" is as precise as I can be. The `agent-framework` window comes from press reports.

So "would have dodged most of 2026's worms" means this: every incident I could find a timeline for was caught within a day, and a three-day cooldown would have kept those versions out of a fresh resolve. A lockfile written during the window gets no help from it.

The cheapest security control of the year was a number in a config file. You just have to look up its unit first.
