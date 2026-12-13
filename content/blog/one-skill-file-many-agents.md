---
title: "One SKILL.md, many agents"
description: Agent Skills now sits in the Agentic AI Foundation next to AGENTS.md and MCP. What each of the three is for, where Claude Code, Codex and Cursor look for skills, and a minimal repo layout that works in all of them.
path: /blog/one-skill-file-many-agents
published: 2027-02-18T12:00:00.000Z
category: ai
cover: /blog/one-skill-file-many-agents.png
thumbnail: /blog/thumbnails/one-skill-file-many-agents.png
---

<img src="/blog/one-skill-file-many-agents.png" alt="One SKILL.md, many agents: a single skill folder read by Claude Code, Codex and Cursor">

The repository for this site has nine skills in `.agents/skills/`. It also has a `.claude/skills/` folder. Three of the entries there are symlinks back into `.agents/skills/`. Six are full copies, identical to the originals for now. One, a router skill, exists only on the Claude side.

That's what portability looks like in practice. The skill format is shared. The folder it lives in isn't, because Claude Code reads `.claude/skills/` and Codex reads `.agents/skills/`.

On October 22, Anthropic [donated Agent Skills](https://www.anthropic.com/news/donating-agent-skills-to-the-agentic-ai-foundation) to the Agentic AI Foundation (AAIF), a Linux Foundation fund that already holds MCP and AGENTS.md. So the three open pieces of agent configuration now share one home. This post is what each piece is for, where the main agents look for skills, and the smallest repo layout I'd use to make one skill work everywhere.

### Three files, three jobs

The three standards get mentioned together a lot, but they do different things:

- **`AGENTS.md`** is project instructions. The Linux Foundation's [AAIF announcement](https://www.linuxfoundation.org/press/linux-foundation-announces-the-formation-of-the-agentic-ai-foundation) calls it "a simple, universal standard that gives AI coding agents a consistent source of project-specific guidance". It's read at the start of a session. OpenAI contributed it.
- **`SKILL.md`** is a procedure the agent loads when a task calls for it. A skill is a folder with a `SKILL.md` and optional scripts, references and assets. Anthropic contributed it.
- **MCP** connects an agent to tools and data over a protocol. It's code you run, not text the model reads. Anthropic contributed it.

<img src="/blog/one-skill-file-many-agents-layers.svg" alt="Three layers of agent configuration under the Agentic AI Foundation. AGENTS.md holds project instructions and is loaded every session. SKILL.md folders hold procedures, with only the name and description loaded up front and the body loaded on demand. MCP servers provide tools and data over a protocol and run as code">

*Instructions are always in context, skills are loaded when needed, and MCP servers run as separate processes.*

The split I use: if every session needs it, it goes in `AGENTS.md`. If only some tasks need it and it's more than a few lines, it's a skill. If it needs to call an API or hold credentials, it's an MCP server, or a script inside a skill.

Anthropic's announcement gives the adoption numbers: "More than 70 agent platforms, including ChatGPT, Cursor, GitHub Copilot, and VS Code, have integrated Agent Skills", with "1 million skills" published and "nearly 280 million installed". Those are Anthropic's figures. The proposed roadmap includes versioned releases, a formal proposal process and security guidance, so the spec has no version numbers yet.

### What the spec actually requires

The [specification](https://agentskills.io/specification) is short. A `SKILL.md` has YAML frontmatter and a markdown body. Six frontmatter fields are defined:

| Field | Required | Notes |
| :- | :- | :- |
| `name` | Yes | 1 to 64 characters, lowercase letters, digits and hyphens, must match the folder name |
| `description` | Yes | Up to 1024 characters, what the skill does and when to use it |
| `license` | No | A license name or a bundled file |
| `compatibility` | No | Up to 500 characters of environment requirements |
| `metadata` | No | String keys to string values |
| `allowed-tools` | No | Pre-approved tools, marked experimental |

The part that matters most is progressive disclosure. Agents load the name and description for every skill at startup, around 100 tokens each. The body loads only when the skill is activated, and the spec recommends keeping it under 5000 tokens and "under 500 lines". Anything bigger goes in `references/`, loaded only when needed.

By that measure, the Comark skill in this repo is over budget: its `SKILL.md` is 530 lines, even though it already has six reference files.

### Where each agent looks

The spec says what goes inside a skill folder. It doesn't say where the folder lives. The [client implementation guide](https://agentskills.io/client-implementation/adding-skills-support) calls `.agents/skills/` "a widely-adopted convention for cross-client skill sharing" and suggests clients scan it alongside their own directory. Not all of them do.

<img src="/blog/one-skill-file-many-agents-dirs.svg" alt="Which skill directories each agent reads. Claude Code reads .claude/skills in the project and ~/.claude/skills for the user. Codex reads .agents/skills from the working directory up to the repository root, ~/.agents/skills and /etc/codex/skills. Cursor's Agents Window reads .agents/skills and .cursor/skills, and also loads .claude/skills and .codex/skills for compatibility. Only .agents/skills plus .claude/skills covers all three">

*Claude Code is the one that doesn't read `.agents/skills/`. A symlink closes the gap.*

- **Claude Code** reads `.claude/skills/<name>/SKILL.md` in the project, `~/.claude/skills/` for you personally, nested `.claude/skills/` folders in subdirectories, and an enterprise location. The [skills docs](https://code.claude.com/docs/en/skills) list no `.agents/skills/` path.
- **Codex** scans `.agents/skills` "in every directory from the current working directory up to the repository root", plus `$HOME/.agents/skills` and `/etc/codex/skills`, according to OpenAI's [skills docs](https://learn.chatgpt.com/docs/build-skills).
- **Cursor**'s skills docs now redirect to docs.grok.com, which fits the "Cursor is now Grok Build" banner on its changelog. The [current page](https://docs.grok.com/build/agents-window/skills) says the Agents Window reads `.agents/skills/` and `.cursor/skills/`, and "for compatibility" also loads `.claude/skills/` and `.codex/skills/`.

So `.agents/skills/` covers Codex and Cursor, and `.claude/skills/` covers Claude Code and Cursor. You need both paths. You don't need two copies.

### A minimal portable repo

Here's the layout I'd start a repo with:

```text
my-repo/
├── AGENTS.md
├── .agents/
│   └── skills/
│       └── release-notes/
│           ├── SKILL.md
│           └── references/
│               └── format.md
└── .claude/
    └── skills/
        └── release-notes -> ../../.agents/skills/release-notes
```

**No `CLAUDE.md`.** Claude Code's [memory docs](https://code.claude.com/docs/en/memory#agents-md) say it reads `AGENTS.md` as project instructions when there's no `CLAUDE.md` or `CLAUDE.local.md` in the working directory or above it (v2.1.277 or later). That's how this site's repo works: one `AGENTS.md` at the root, nothing else.

**One real skill folder, one symlink.** The canonical copy lives in `.agents/skills/`, and Claude Code gets a relative symlink:

```bash
mkdir -p .claude/skills
ln -s ../../.agents/skills/release-notes .claude/skills/release-notes
git add .agents/skills/release-notes .claude/skills/release-notes
```

Git stores the symlink as a link, not a copy. Claude Code follows it: the three symlinked skills in this repo show up in its skill list, and there's no other copy of them in the user-level skills folders on this machine.

**Frontmatter from the spec only:**

```markdown
---
name: release-notes
description: Drafts release notes from merged pull requests in the Highlights / Changes / Full Changelog format. Use when preparing a release or when asked to summarize what shipped.
---

1. List merged pull requests since the last tag.
2. Group them using the rules in references/format.md.
3. ...
```

**Validate it.** The spec ships a reference validator that checks the frontmatter and naming rules:

```bash
skills-ref validate .agents/skills/release-notes
```

### What breaks portability

Most of the trouble comes from fields one agent adds and others don't know.

- **Claude Code-only frontmatter.** Claude Code accepts fields like `disable-model-invocation`, `model` and `context`. Its docs are blunt about uploading such a skill to claude.ai or the Skills API: "packaging or upload fails with a hard error instead of ignoring the field." Other agents may ignore unknown fields, or may not. Sticking to the six spec fields avoids finding out.
- **Cursor-only frontmatter.** Cursor reads `paths` to scope a skill to matching files, plus `icon` and `color`. Same problem in reverse.
- **Side files are fine.** Codex puts its extras, like display names and `policy.allow_implicit_invocation`, in an optional `agents/openai.yaml` inside the skill folder. Agents that don't know it just see an extra file.
- **`allowed-tools` varies.** The spec marks it experimental and says support "may vary between agent implementations". Tool names differ between agents anyway.
- **A local file can hide `AGENTS.md`.** In Claude Code, adding a `CLAUDE.local.md` for personal notes stops it from reading `AGENTS.md` at all, unless you change the Project instructions setting to read both.

The fix for the copies in this repo is the same symlink. Six identical copies are fine until someone edits one side.

### What I haven't verified

Claude Code following the symlinks is the only part of this layout I've seen work. I haven't run Codex or Cursor against it, though with the real folder in `.agents/skills/` they never need to follow one. On Windows, git checks out symlinks as plain text files unless symlink support is turned on, so a team with Windows machines should test the layout before relying on it.

The adoption numbers are Anthropic's, and the directory lists come from each vendor's docs as of this writing. Directory conventions are exactly the kind of detail that changes between releases.

The format is settled. The folder is still a negotiation.
