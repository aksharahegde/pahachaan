---
title: Five ADEs Tested Against a 16 GB Mac Setup and a Single Claude Subscription
description: Zeron, T3 Code, bb, Capy, and Amp compared for a MacBook Pro + Mac mini workflow on one Claude subscription — RAM footprint, remote access, 1M context, and pricing.
path: /blog/five-ades-tested-on-a-16gb-mac-with-one-claude-subscription
published: 2026-12-06T12:00:00.000Z
category: ai
cover: /blog/five-ades-tested-on-a-16gb-mac-with-one-claude-subscription.png
thumbnail: /blog/thumbnails/five-ades-tested-on-a-16gb-mac-with-one-claude-subscription.png
---

<img src="/blog/five-ades-tested-on-a-16gb-mac-with-one-claude-subscription.png" alt="Five ADEs tested against a 16 GB Mac setup: Zeron, T3 Code, bb, Capy, and Amp">

Running coding agents across a 16 GB MacBook Pro and a 16 GB Mac mini gets annoying fast. You start a Claude Code session on your laptop, close the lid, wish it had kept running on the Mac mini, and end up babysitting SSH tunnels or burning RAM on another Electron wrapper while your local inference server is already fighting for unified memory.

Agentic Development Environments (ADEs) promise to fix that by giving your agents one control plane across desktop, server, and phone. I dug into five of them: **[Zeron](https://zeron.sh)**, **[T3 Code](https://t3.codes)**, **[bb](https://getbb.app)**, **[Capy](https://capy.ai)**, and **[Amp](https://ampcode.com)**. My constraints are simple: my main workload is coding locally on macOS (MacBook Pro + Mac mini), I prefer standard Git branching over forced worktrees, and I only pay for a single Claude subscription.

## Comparison Table

| ADE | Stack & License | Execution & Mobile | Claude Sub & Context Notes | Pricing |
| :--- | :--- | :--- | :--- | :--- |
| **[Zeron](https://zeron.sh)** | Native Rust (`zgx` / `wgpu`), MIT | Local-first, Linux daemon, Zeron Cloud; iOS & Android | Runs native `claude` CLI; preserves full 1M context | $0 local/server (Cloud unlisted) |
| **[T3 Code](https://t3.codes)** | Electron + Web + CLI, MIT | Local or remote host via LAN, Tailscale, T3 Connect; iOS & Android | Runs `claude` CLI; watch `#45263` & `#48668` compaction edge cases | $0 (BYO sub/keys) |
| **[bb](https://getbb.app)** | Desktop + Web + CLI/SDK, MIT | Local, remote servers, Tailscale Serve; iOS (TestFlight) & Android (Alpha) | Runs `claude` CLI; **disable Account Pooler** or 1M drops to 200k (`#4352`) | $0 (BYO sub/keys) |
| **[Capy](https://capy.ai)** | Desktop + Web, Proprietary (SOC 2) | Cloud microVMs + local desktop; cloud phones for QA | Own harness + BYO sub/keys; 3 free models (2 ad-supported) | Free local; $20–$200/mo org ($0/seat) |
| **[Amp](https://ampcode.com)** | Native Desktop + Mobile + CLI, Proprietary | Cloud Orbs + free self-hosted runners; Mac, iOS, Android | Own harness + linked Claude sub; web/voice tools need Amp Credits | $0 Hobby; $20–$200/mo paid |

## 1. [Zeron](https://zeron.sh)

<img src="/blog/five-ades-tested-on-a-16gb-mac-with-one-claude-subscription-zeron.png" alt="Zeron agent workspace running Claude Code">

Zeron is a local-first, MIT-licensed ADE built on **[zgx](https://zgx.zeron.sh/rust)**, a custom retained-mode Rust GUI framework rendering over `wgpu` (Metal on macOS). It requires no account or network connection by default, switches cleanly between local and remote machines in one sidebar, and extends via hot-reloading Luau plugins and imported VS Code themes.

- **Pros:**
  - **Lightest footprint on 16 GB Apple Silicon:** Idle windows do zero work and only damaged regions repaint. It leaves unified memory free for builds, Docker, and local LLM servers.
  - **Zero proxy interference with Claude:** Runs your local `claude auth login` directly, keeping Claude's 1M context window and prompt caching intact.
  - **Built-in device switching + mobile:** Treats your MacBook and Mac mini as switchable targets and ships native iOS and Android apps for monitoring runs.
  - **No major token-burn bugs:** The only notable quota issue in the tracker ([Issue #1227](https://github.com/zeronsh/zeron/issues/1227)) was Codex parked-runtime identity leakage across multi-account switches, which does not touch a single-Claude setup. Autonomous `/goal` mode also explicitly enforces a 25-round cap and token budgets ([Issue #1300](https://github.com/zeronsh/zeron/issues/1300)).
- **Cons:**
  - **Young codebase:** Zeron is at `0.3.24` (`zgx` is `0.1`), so plugin APIs and edge cases are still settling.
  - **Linux-only headless daemon:** The background server installer (`zeron.sh/install.sh`) targets Linux; on a macOS Mac mini you keep the desktop app running.
  - **Minimal historical token analytics:** Intentionally excludes per-message token tables and lifetime heatmaps from multi-device sync, showing only live context-window usage and rate-limit meters.

## 2. [T3 Code](https://t3.codes)

<img src="/blog/five-ades-tested-on-a-16gb-mac-with-one-claude-subscription-t3-code.jpg" alt="T3 Code, the open-source control plane for coding agents">

Created by T3 Tools Inc. (`pingdotgg/t3code`, MIT license, 90k+ GitHub stars), T3 Code is an Electron-based control plane built to be forked (`gh repo fork pingdotgg/t3code`). It wraps Claude Code, Codex, OpenCode, and other harnesses in a single fast UI with one-click GitHub PRs and zero-config remote access via **T3 Connect**.

- **Pros:**
  - **Effortless remote access:** **T3 Connect** lets your laptop browser or iOS/Android app drive your Mac mini without configuring Tailscale.
  - **Single-checkout friendly:** Supports isolated worktrees when you want them, or running threads directly in your main Git checkout ([T3 Code Docs](https://t3.codes/docs)).
  - **Best built-in usage visibility:** The Usage view (`mod+u`) tracks 92 days of token history, cache hit rates, and Claude 5h/7d quota limits.
- **Cons:**
  - **Compaction edge cases with Claude:** If Claude's native `autoCompactEnabled` is `false` and a thread hits the 1M limit, scheduled wakes keep failing with `"Prompt is too long"` instead of compacting ([Issue #48668](https://github.com/pingdotgg/t3code/issues/48668)). And if you set a custom `autoCompactWindow` below `200,000`, T3's "Compact idle threads" never triggers, costing 6% to 8% more in read/write tokens ([Issue #45263](https://github.com/pingdotgg/t3code/issues/45263)). *(With Claude only, you at least dodge the `258k` Codex subagent compaction loop in [Issue #33701](https://github.com/pingdotgg/t3code/issues/33701).)*
  - **Electron memory tax:** Well-tuned for Electron, but still heavier than a native Rust binary on a 16 GB machine.
  - **Fork-to-customize:** No plugin marketplace; custom panels or workflows mean maintaining your own fork.

## 3. [bb](https://getbb.app)

<img src="/blog/five-ades-tested-on-a-16gb-mac-with-one-claude-subscription-bb.png" alt="bb, the IDE that builds itself">

Built by Terragon Labs (MIT license), bb calls itself "the IDE that builds itself." Instead of forking the app, you install or prompt agents to build extensions from a **[400+ plugin marketplace](https://getbb.app/marketplace)** that can modify side panels, message cards, editors, background jobs, and CLI commands.

- **Pros:**
  - **First-class Mac mini host model:** Explicitly supports an always-on home Mac mini connected via **bb Connect** or one-click Tailscale Serve ([bb vs. T3 Code](https://getbb.app/compare/t3-code-alternatives)).
  - **Mid-run multi-agent messaging & auto-resume:** Agents can spawn child threads you can inspect and message mid-run, and threads auto-resume after hitting a 5-hour rate limit reset.
  - **Full CLI and SDK:** Everything the UI does is scriptable via the `bb` CLI, alongside scheduled Automations.
- **Cons:**
  - **Account Pooler breaks 1M Claude context:** Turning on bb's Account Pooler routes requests through `ANTHROPIC_BASE_URL`, which drops Claude Opus from 1M down to 200k context ([Issue #4352](https://github.com/get-bb/bb/issues/4352)). Disabling it mid-session can trigger ~3 minutes of `503` retries due to rotated OAuth refresh tokens.
  - **Overkill for a single subscription:** Multi-account pooling and cross-provider handoffs (Claude to Cursor to Codex) sit unused if you only pay for Claude.
  - **Plugin security surface & early mobile:** Plugins run as full-access code (like npm packages), and mobile clients are still in TestFlight beta / Android alpha.

## 4. [Capy](https://capy.ai)

<img src="/blog/five-ades-tested-on-a-16gb-mac-with-one-claude-subscription-capy.jpg" alt="Capy, agent swarms for engineering teams">

Built by Scrapybara, Capy is a proprietary, cloud-first platform designed around **Captains** (long-lived orchestrators that split Linear/Slack/GitHub issues across parallel cloud microVMs) and automated PR reviews.

- **Pros:**
  - **Zero per-seat team pricing:** Paid plans ($20/mo Lite, $100/mo Pro, $200/mo Max) cover unlimited org members with list-price tokens (0% markup) and SOC 2 Type II ([Capy Pricing](https://capy.ai/pricing)).
  - **End-to-end cloud QA:** Pro and Max plans spin up XFCE/Chrome desktops and **[cloud phones](https://capy.ai/blog/cloud-phones)** (iPhone, iPad, Android) so agents can click through and record mobile/web flows before opening a PR.
  - **Free local tier + 3 free models:** Runs on your own Mac for $0 with your subscriptions/keys, plus 100 review credits/month.
- **Cons:**
  - **Closed source:** You cannot inspect, self-host, or fork the platform.
  - **Free-model caveats:** Two of the three free models (DeepSeek V4.1 Flash and GLM-5.3-Flash) are ad-supported in select regions and lack Zero Data Retention.
  - **Wrong gravity for local-first devs:** Capy's value lives in its paid cloud VMs and team swarms, not in driving a local MacBook and Mac mini setup.

## 5. [Amp](https://ampcode.com)

<img src="/blog/five-ades-tested-on-a-16gb-mac-with-one-claude-subscription-amp.jpg" alt="Amp, the agent for companies of the future">

Evolved from Sourcegraph's Amp (`@ampcode/cli`), Amp is a proprietary, cloud-first ADE built around **Orbs** (isolated cloud computers per thread), **Portals** (live preview URLs for whatever runs inside an Orb), **Spaces**, and **Boxes** for always-on internal tools.

- **Pros:**
  - **Free Hobby tier with Claude linking:** Costs $0/mo, includes **unlimited free self-hosted orbs and runners** on your own Macs, and links your Claude subscription with zero Amp token fees ([Free Agent announcement](https://ampcode.com/news/free-agent)).
  - **Polished native clients everywhere:** Ships native apps for Mac, Windows, Linux, iOS, iPad, and Android, plus **Portals** for testing web changes straight from your phone.
  - **Strong privacy baseline:** Zero/minimal data retention applies to all tiers, not just Enterprise.
- **Cons:**
  - **Replaces the Claude Code harness:** Unlike Zeron, T3 Code, and bb, Amp runs its own agent harness over your Claude tokens. Your `claude` CLI habits, slash commands, and `CLAUDE.md` behavior will not map 1:1.
  - **Hidden credit dependency:** Your Claude subscription only covers Claude inference. Web search, reading web pages, image generation, dictation, and Puck voice calls still require paid **Amp Credits** ([Model Selector Docs](https://ampcode.com/docs/model-selector)).
  - **Closed source & opinionated:** Amp dropped its VS Code/Cursor extensions and TUI sidebar in 2026 to push an Orb-centric, "no mandatory PRs" workflow.

## Conclusion

If you are shipping on a **16 GB MacBook Pro and a 16 GB Mac mini** with **one Claude subscription**, pick **[Zeron](https://zeron.sh)** first and **[T3 Code](https://t3.codes)** second.

- **Go with [Zeron](https://zeron.sh)** if you care about RAM headroom, local-first privacy, and running native Claude Code without an Electron or proxy layer getting between your prompt and the 1M context window.
- **Go with [T3 Code](https://t3.codes)** if you value zero-config remote access (`T3 Connect`), built-in 92-day quota tracking, and one-button PRs enough to trade some Electron memory (just keep Claude's native `autoCompactEnabled` turned on and avoid sub-200k `autoCompactWindow` caps).
- **Skip [bb](https://getbb.app), [Capy](https://capy.ai), and [Amp](https://ampcode.com)** unless you specifically need bb's 400+ plugin ecosystem (with Account Pooler turned off), Capy's cloud phone QA for a team, or Amp's Portals and native mobile apps enough to leave the raw `claude` CLI behind.
