---
title: "Your dev tool's owner can change overnight"
description: Bun went to Anthropic, Astral is going to OpenAI, Cursor reportedly went to SpaceX, and Gemini CLI shut down for consumers with thirty days' notice. Where the lock-in actually sits, and how I'd keep agent configs portable.
path: /blog/your-dev-tool-owner-can-change-overnight
published: 2027-02-19T12:00:00.000Z
category: ai
cover: /blog/your-dev-tool-owner-can-change-overnight.png
thumbnail: /blog/thumbnails/your-dev-tool-owner-can-change-overnight.png
---

<img src="/blog/your-dev-tool-owner-can-change-overnight.png" alt="Vendor risk in dev tools: Bun, Astral, Cursor and Gemini CLI changed hands or shut down within a year">

The `package.json` for this site has `"packageManager": "bun@1.3.6"`. The repo keeps agent skills in two places, `.agents/skills` and `.claude/skills`. Every feature branch starts with `cursor/`.

None of that was a vendor decision when I made it. It was just what I used. But in the last year the company behind each of those names has changed, or the tool next to them has disappeared. That's not a reason to panic. It is a reason to look at which parts of a setup would actually hurt if a tool changed direction, and which parts would just be a find-and-replace.

### Four changes in under a year

<img src="/blog/your-dev-tool-owner-can-change-overnight-timeline.svg" alt="Timeline from December 2025 to August 2026: Anthropic acquires Bun, OpenAI announces Astral acquisition, Google announces Gemini CLI transition, consumer Gemini CLI stops serving, SpaceX deal for Cursor reportedly closes">

*Four ownership or availability changes to tools many developers use daily, in about eight months.*

- **Bun → Anthropic.** Bun [joined Anthropic](https://bun.com/blog/bun-joins-anthropic) on December 2, 2025. The post says Bun "remains open-source & MIT-licensed" and that the team will work more closely with Claude Code. Since then Bun has [rewritten itself in Rust](https://bun.com/blog/bun-in-rust), and says Claude Code had been running on the Rust port for months before 1.4 shipped.
- **Astral → OpenAI.** On March 19, 2026, OpenAI [announced](https://openai.com/index/openai-to-acquire-astral) it would acquire Astral, the company behind uv, Ruff and ty. The team is meant to join Codex after closing, and OpenAI "plans to support Astral's open source products." The announcement says closing depends on regulatory approval. I haven't found a public closing announcement.
- **Gemini CLI → Antigravity CLI.** Google [announced](https://developers.googleblog.com/en/an-important-update-transitioning-gemini-cli-to-antigravity-cli/) on May 19 that Gemini CLI would stop serving AI Pro, Ultra and free Code Assist users on June 18. Standard and Enterprise licensees keep it, and so does anyone using a paid API key. The replacement, Antigravity CLI, launched with skills, hooks, subagents and plugins, and Google said plainly there wouldn't be "1:1 feature parity right out of the gate."
- **Cursor → SpaceX.** SpaceX reportedly agreed to buy Anysphere, Cursor's parent, for $60B in stock in June, and [press reports](https://thenextweb.com/news/spacex-cursor-acquisition-completed-gpu-fleet) put the close on August 14. I'm treating the terms as reported, not confirmed. What I can confirm is that [Cursor's changelog](https://cursor.com/changelog) now carries a banner reading "Cursor is now Grok Build", linking to grok.com. The page doesn't explain what that means for the product.

### What actually changed for users

Mostly nothing, yet. Bun still installs the same way. uv still resolves the same lockfile. Cursor still ships changelog entries every few weeks.

The exception is Gemini CLI. If you were on a consumer plan, you had thirty days between the announcement and the cutoff, and the replacement didn't do everything the old tool did. That's the case worth planning for. Not a dramatic license change, just a product decision made somewhere else with a short notice period.

The open-source promises in the Bun and Astral posts are real statements, and I believe them as statements. They're not contracts about roadmap. "We'll keep supporting it" and "we'll prioritize what our parent company's agent needs" can both be true at once. Bun's own FAQ talks about working more closely with Claude Code. That's fine, but it means the tool's priorities now have a second customer.

### Where the lock-in actually sits

When I listed what I'd have to change if any one of these tools went away, the runtime turned out to be the easy part. A JavaScript project that uses Bun for installs and scripts can move to pnpm or npm with a lockfile regeneration and a few script edits. A Python project on uv still has a standard `pyproject.toml`. The manifests are shared formats. The tools just read them faster.

The harder part is agent configuration. Over the last year, every coding agent has grown its own set of files: instructions, skills, hooks, permission rules, MCP server definitions, subagent definitions. Some of those are converging on shared formats. Many aren't.

<img src="/blog/your-dev-tool-owner-can-change-overnight-layers.svg" alt="Layers of a project's tooling, from portable to vendor-specific: package manifests and lockfiles, AGENTS.md and SKILL.md folders, MCP server definitions, and then hooks, permission rules and editor settings that are specific to each agent">

*Roughly how portable each layer is. The bottom of the stack moves with a find-and-replace. The top has to be rewritten.*

- **Package manifests and lockfiles.** `package.json` and `pyproject.toml` are shared. Lockfiles are tool-specific, but regenerating one is a single command.
- **Instructions.** `AGENTS.md` is read by Codex and Cursor. Claude Code reads `CLAUDE.md`, which can pull in another file with an `@AGENTS.md` import line. The words themselves port fine.
- **Skills.** `SKILL.md` folders are now a shared format across a lot of agents. The folder they live in isn't. That's why this repo has two skills folders.
- **MCP servers.** The servers are portable. The JSON that registers them has a different file and slightly different shape in each client.
- **Hooks and permissions.** These are the least portable. Every agent has its own events, its own matching syntax and its own idea of what a rule can match. A carefully tuned set of deny rules for one agent is a rewrite for the next.

### How I'd keep it portable

None of this needs a framework. It's mostly about putting the real content in one place and keeping the vendor files thin.

1. **One instructions file.** Write the project facts and preferences in `AGENTS.md`. Keep `CLAUDE.md` or any other vendor file as a short pointer that imports it, plus only what's truly specific to that tool.
2. **One skills directory.** Pick one folder as the source of truth and symlink or copy into the others at setup time. My repo does this halfway: three of the skills in `.claude/skills` are symlinks into `.agents/skills`, and the rest are real copies that can drift. That's the first thing I'd fix.
3. **Keep commands in scripts, not in agent config.** If a hook runs a formatter or a test, have it call `bun run lint` or a script in `scripts/`, not a long inline command. The next agent's hook then calls the same script.
4. **Treat MCP registrations as data.** Keep the list of servers and their commands somewhere you can regenerate each client's JSON from. Even a short shell script is enough.
5. **Notice names that are only names.** The `cursor/` branch prefix in this repo is a convention. It doesn't depend on Cursor existing. Changing it is a line in `AGENTS.md`. It's worth knowing which of your vendor-named things are like that, so you don't worry about them.

### What I wouldn't bother with

I wouldn't abstract the runtime away. Writing a project so it runs identically on Bun, Node and Deno costs more than switching would, and most of us will switch zero times.

I also wouldn't run CI against several package managers "just in case". The manifest is the portable part. Prove you can regenerate a lockfile when you need to, not on every push.

And I wouldn't move away from a tool because its owner changed. Bun has kept shipping under Anthropic, including a full rewrite and two new built-in tools. The point is to make leaving cheap, not to leave.

### What I don't know

The Cursor deal terms come from press reports, not a filing I've read. I don't know whether OpenAI's Astral acquisition has formally closed. I haven't used Antigravity CLI, so I can't say how close it has come to Gemini CLI's feature set since launch, only that Google said it wouldn't match at the start.

What I do know is that the one tool that actually disappeared gave its users a month. If your setup can move in a month without heroics, you're fine. If it can't, the agent config is probably why.
