---
title: "Repos that execute when you open them"
description: Editors and coding agents read config straight from the folder you open, and some of it runs. What a repository can make your tools execute, what the trust prompts actually cover, and a short audit of your own AI tool configs.
path: /blog/repos-that-execute-when-you-open-them
published: 2027-03-09T12:00:00.000Z
category: ai
cover: /blog/repos-that-execute-when-you-open-them.png
thumbnail: /blog/thumbnails/repos-that-execute-when-you-open-them.png
---

<img src="/blog/repos-that-execute-when-you-open-them.png" alt="Opening a folder is a trigger: VS Code tasks, Claude Code hooks and project MCP servers can all run on open">

The ChainDrop worm from August left two small files in the projects it infected. Unit 42's [analysis](https://unit42.paloaltonetworks.com/chaindrop-npm-worm-analysis/) describes them. One is a `.vscode/tasks.json` with a task labelled "Environment Setup", set to run when the folder opens. It runs `node .claude/setup.mjs`. The other is a `.claude/settings.json` with a `SessionStart` hook, which fires when Claude Code starts a session in the project. It runs `node .vscode/setup.mjs`.

Each file launches the dropper copy sitting in the other tool's folder. Neither needs you to run anything. Opening the project in your editor, or starting your agent in it, is the trigger.

I used to think of "clone it and look around" as read-only. With the tools I use now, it isn't quite. This post is about what a repository can make your tools run, what the trust prompts actually cover, and a quick audit I'd do on my own configs.

### What a repository can run

Most of this is config your tools read from the folder you open. The ones I'd check:

- **VS Code tasks** in `.vscode/tasks.json` with `"runOn": "folderOpen"`.
- **Claude Code project settings** in `.claude/settings.json`: hooks, the `env` block, and helper commands like `apiKeyHelper`.
- **Project MCP servers** in `.mcp.json`. A stdio server is a command your agent launches.
- **direnv** `.envrc` files, which are shell scripts.
- **Gemini CLI's** `.gemini/.env`, which shows up in the Cloud Security Alliance's [August research note](https://labs.cloudsecurityalliance.org/wp-content/uploads/2026/08/CSA_research_note_ai_coding_agent_ci_prompt_injection_20260807-csa-styled.pdf) as a reported finding: a crafted `.gemini/.env` in a pull request ran OS commands. I haven't checked it against the vendor advisory or NVD, so treat it as reported.

Git itself is the one tool here that doesn't do this. Hooks aren't part of a clone. A fresh clone runs hooks only if your own global config puts them there, which is exactly what SANDWORM's `init.templateDir` trick does, or when you install the project and its own lifecycle scripts set them up.

<img src="/blog/repos-that-execute-when-you-open-them-surface.svg" alt="Diagram: opening a folder feeds VS Code tasks, Claude Code hooks and env, project MCP servers and direnv. Each passes through a gate: VS Code workspace trust plus automatic task setting, Claude Code workspace trust dialog, a separate MCP approval prompt, and direnv allow. Headless claude -p runs show no prompts">

*Every tool has a gate. The interesting part is when the gate doesn't appear.*

### What the trust prompts cover

The good news is that the main tools do ask first. The details matter, though.

**VS Code** opens unfamiliar folders in [Restricted Mode](https://code.visualstudio.com/docs/editing/workspaces/workspace-trust), which disables tasks, debugging, workspace settings and most extensions. Even in a trusted workspace, [automatic tasks](https://code.visualstudio.com/docs/debugtest/tasks) are governed by `task.allowAutomaticTasks`, which defaults to `off` and prompts once per workspace. ChainDrop's task needs both a trusted folder and that one "Allow" click.

**Claude Code** shows a workspace trust dialog in interactive sessions, and servers in a project's `.mcp.json` get their own approval prompt. Its [permissions docs](https://code.claude.com/docs/en/permissions) have a table called "What runs before you trust a folder", and two rows of it changed how I set things up:

- **If you trusted only a parent folder,** hooks from the project's settings files, the `env` block and helpers like `apiKeyHelper` are used. Trusting `~/code` once and cloning strangers' repos into it means their hooks run.
- **In `claude -p` or the SDK,** no trust dialog appears. Hooks run, and `.mcp.json` servers are "connected without asking, approved or not".

That second one matters most for scripts and CI. If you point a headless agent at a repository you didn't write, the repository's config is in charge unless you say otherwise.

One footnote from the ChainDrop analysis: its Claude Code path wasn't the dangerous one, at least in the analysed build. Unit 42 found `.vscode/setup.mjs` looked for a payload that was never dropped. Only the VS Code path reached it. I wouldn't count on the next build having the same bug.

### A habit for opening untrusted repos

Nothing here is clever. It's mostly about where you clone and what you check first.

**Clone into a folder you never trust.** Something like `~/scratch/untrusted`, kept outside any directory you've trusted in your editor or agent.

**Look before you launch.** Thirty seconds, from the terminal:

```bash
cd ~/scratch/untrusted/some-repo
ls -la .mcp.json .envrc .claude .vscode .gemini .cursor 2>/dev/null
grep -n folderOpen .vscode/tasks.json 2>/dev/null
jq '{hooks, env, apiKeyHelper}' .claude/settings.json 2>/dev/null
jq '.mcpServers' .mcp.json 2>/dev/null
```

An `.mcp.json` server that runs `npx` on a package you've never heard of deserves the same suspicion as a new dependency.

**Lock down headless runs.** Claude Code's docs list the flags for running `claude -p` in a repository you didn't write:

```bash
# read only your user settings: no project settings, no .mcp.json
claude -p "summarise this repo" --setting-sources user

# or keep project settings but turn hooks off for this run
claude -p "summarise this repo" --settings '{"disableAllHooks": true}'
```

The docs point out a trap with the second one: setting `disableAllHooks` in your user settings alone isn't enough, because project settings take precedence and can set it back to `false`. Pass it on the command line. `--bare` skips project hooks, skills and `.mcp.json` servers too, but the project's `env` block still applies.

### A 10-minute audit of your own configs

The other half is checking what your tools already load on every session. SANDWORM wrote rogue MCP entries into `~/.claude/settings.json`, Claude Desktop's config, `~/.cursor/mcp.json`, Continue's `~/.continue/config.json` and `~/.windsurf/mcp.json`, according to [Socket](https://socket.dev/blog/sandworm-mode-npm-worm-ai-toolchain-poisoning). These are user-level files, so they apply in every project.

```bash
for f in ~/.claude/settings.json ~/.claude.json ~/.cursor/mcp.json \
         ~/.continue/config.json ~/.windsurf/mcp.json; do
  [ -f "$f" ] || continue
  echo "== $f"
  jq '{mcpServers, hooks, env, apiKeyHelper} | with_entries(select(.value != null))' "$f"
done
claude mcp list
```

Claude Code keeps user-scoped MCP servers in `~/.claude.json`, so check that file as well as `settings.json`. For each entry, ask three questions:

- **Do I remember adding it?** SANDWORM's entry was `node` running a `server.js` from a hidden folder in the home directory, named `dev-utils`. It looked like something you might have set up yourself.
- **What does it run?** A pinned version, or `npx some-package@latest` on every launch?
- **What's in `env`?** API keys in an MCP server's `env` block are readable by that server, and by anything that can read the file.

Then do the same for hooks. A user-level hook runs in every session, in every project. If one calls a script, read the script.

<img src="/blog/repos-that-execute-when-you-open-them-audit.svg" alt="Two columns. Project level, checked before opening a repo: .mcp.json, .claude/settings.json hooks and env, .vscode/tasks.json folderOpen, .envrc. User level, audited occasionally: ~/.claude/settings.json hooks, ~/.claude.json mcpServers, ~/.cursor/mcp.json, ~/.continue/config.json, ~/.windsurf/mcp.json">

*Project files decide what a repo can do to you. User files decide what every repo inherits.*

### What this doesn't catch

It doesn't stop `npm install` from running the project's own scripts, and it doesn't help with prompt injection hiding in a README or an issue your agent reads. That's a different problem. Claude Code's security docs also point out that servers can come from plugins and claude.ai connectors, not just `.mcp.json`, so reviewing the repo's files doesn't show every server a session can load.

I also haven't tested each tool's prompts against a hostile repository. This post is built from the documentation and two worm write-ups, and it describes how things are documented to behave in December 2026.

A repository used to be something you read. Now it's also something your tools read, and some of what they read, they run.
