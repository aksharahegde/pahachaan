---
title: "Writing agent permission rules that match tool parameters"
description: Claude Code deny and ask rules can match a tool's input parameters with Tool(param:value). What the syntax matches, what it deliberately refuses to match, and copy-paste rules for subagents, background commands and skills.
path: /blog/permission-rules-that-match-tool-parameters
published: 2027-02-15T12:00:00.000Z
category: ai
cover: /blog/permission-rules-that-match-tool-parameters.png
thumbnail: /blog/thumbnails/permission-rules-that-match-tool-parameters.png
---

<img src="/blog/permission-rules-that-match-tool-parameters.png" alt="Permission rules that match tool parameters: a deny rule Agent(model:opus) next to the tool call input it matches">

Here's a rule I'd want: subagents are fine, Opus subagents are not. A subagent on the biggest model tier, started in the background while I'm looking at something else, is the kind of cost I'd rather approve myself.

Until June, Claude Code couldn't express that. The only `Agent` rule was by subagent name, like `Agent(Explore)`. You could block a whole subagent type, but not "any subagent, as long as it isn't asking for Opus".

Version 2.1.178, released June 15, added the missing piece. The [changelog](https://code.claude.com/docs/en/changelog) entry reads: "Added `Tool(param:value)` syntax for permission rules to match a tool's input parameters (with `*` wildcard), e.g. `Agent(model:opus)` to block Opus subagents". This post is what that syntax matches, what it deliberately won't match, and the rules I'd actually write.

### What the syntax is

Claude Code permission rules have always been `Tool` or `Tool(specifier)`. The specifier depends on the tool: a command pattern for Bash, a path for Read and Edit, `domain:` for WebFetch. The new form adds one more kind of specifier, a parameter name and a value.

The [permissions docs](https://code.claude.com/docs/en/permissions#match-by-input-parameter) list three examples:

| Rule | Matches |
| :- | :- |
| `Agent(model:opus)` | Agent calls that request the Opus model tier |
| `Agent(isolation:worktree)` | Agent calls that request a git worktree |
| `Bash(run_in_background:true)` | Bash calls that run in the background |

It works on "a top-level input parameter on any built-in tool", for any scalar parameter. So the question you're answering when you write one of these is: what does the JSON look like when Claude calls this tool, and which field in it do I care about?

<img src="/blog/permission-rules-that-match-tool-parameters-match.svg" alt="The rule Agent(model:opus) compared against four Agent tool calls: model opus matches, model claude-opus-5-5 does not match because the value is compared literally, model sonnet does not match, and a call with no model field does not match because omitted parameters are never matched">

*One rule against four calls. Only the literal value `opus` matches. A full model ID and an omitted field both slip past.*

### The matching rules

The docs spell out how matching works, and every one of these rules changes what you should write:

- **Exact by default.** `Agent(model:opus)` matches the value `opus` and nothing else. A `*` matches any sequence of characters, so `Agent(isolation:*)` matches any explicit isolation value.
- **One parameter per rule.** You can't say "Opus and a worktree" in one rule. Write `Agent(model:opus)` and `Agent(isolation:worktree)` as two rules. Each one fires on its own.
- **Top-level fields only.** The parameter "must be a direct field of the tool's input". Anything nested inside an object or array can't be matched.
- **Omitted means unmatched.** "A parameter the model omits is never matched, so `Agent(model:*)` doesn't match a call that leaves `model` unset."
- **Literal comparison.** The value is compared "against the literal input Claude sends, before any normalization". `Agent(model:opus)` matches the alias `opus`, "but not a full model ID".
- Whitespace around the colon is ignored.

The last two are the ones that bite. A rule against `opus` doesn't know that `claude-opus-5-5` is also Opus. If you mean "any Opus", write the wildcard: `Agent(model:*opus*)`. That catches the alias and any full ID with `opus` in it. It's still a string match, not a policy about model tiers.

### Why only deny and ask

Parameter rules work in `deny` and `ask` lists. In `allow`, tools keep their own specifier syntax. The docs give the reason in one sentence: "An allow rule for one parameter value wouldn't establish that the call is safe overall."

That's the right call. Knowing that a Bash call has `run_in_background` set to `false` tells you nothing about the command it runs. A parameter can tell you a call is risky. It can't tell you a call is safe.

For the same reason, you can't match a tool's main content field this way. That means `command` for Bash and PowerShell, `file_path` for Read, Edit and Write, `path` for Grep and Glob, `notebook_path` for NotebookEdit, and `url` for WebFetch. The docs' example is `Bash(command:rm *)`, which "would be bypassable by a compound command", so Claude Code ignores it and warns at startup. Those fields already have their own matchers that understand compound commands, paths and hostnames. Use `Bash(rm *)`, `Read(./path)` and `WebFetch(domain:host)`.

<img src="/blog/permission-rules-that-match-tool-parameters-order.svg" alt="How a tool call is checked: deny rules first, then ask rules, then allow rules, then the permission mode's default. Parameter rules can sit in deny and ask. Allow rules use each tool's own specifier. A broad deny wins over a narrower allow">

*Rules are checked deny, then ask, then allow, and the first match wins. Parameter rules can only sit in the first two.*

The order matters here. The docs say rules are evaluated "deny, then ask, then allow", and "rule specificity doesn't change the order". So an ask rule on `Agent(isolation:worktree)` prompts even if some allow rule would otherwise have let that call through. That's what you want from a guard.

### Copy-paste rules

Here's a `settings.json` block with the rules I think are worth having. Put cost guards in your user settings (`~/.claude/settings.json`) so they follow you across projects:

```json
{
  "permissions": {
    "deny": [
      "Agent(model:*opus*)",
      "Skill(skill:deploy)"
    ],
    "ask": [
      "Agent(isolation:worktree)",
      "Bash(run_in_background:true)"
    ]
  }
}
```

What each one does:

- **`Agent(model:*opus*)`** refuses subagent calls that name an Opus model, by alias or full ID. The main session can still run on Opus.
- **`Skill(skill:deploy)`** is a special case. The [skills docs](https://code.claude.com/docs/en/skills#restrict-claudes-skill-access) say a deny rule in the parameter form blocks the skill "whichever of its names Claude calls it by, including its alias and display name". A plain `Skill(deploy)` matches by name, so the parameter form is the more thorough block.
- **`Agent(isolation:worktree)`** asks before a subagent works in its own git worktree. I'd rather know when a separate checkout appears.
- **`Bash(run_in_background:true)`** asks before a command starts as a background task. Dev servers and watchers are fine, but I want to see them start.

MCP tools are the exception. When Claude Code loads a settings file, "it skips any `mcp__` rule that has parentheses", and lists the skipped rule at startup and in `claude doctor`. To match a parameter on an MCP tool, pass a deny rule on the command line instead:

```bash
claude --disallowedTools "mcp__github__create_issue(repo:*/prod-*)"
```

The server, tool and `repo` field there are placeholders. Swap in whatever your server's tool actually takes, which is the next step.

### Find the parameter names first

A rule with the wrong field name doesn't error. It just never matches. So before writing one, look at what Claude actually sends. The docs suggest running `claude -p` with `stream-json` output and a prompt that will call the tool:

```bash
claude -p "Use a subagent on Opus to list the test files" \
  --output-format stream-json --verbose
```

Find the `tool_use` block for the tool you care about and read its `input`. If you have `jq`, this pulls out just the tool calls:

```bash
claude -p "Use a subagent on Opus to list the test files" \
  --output-format stream-json --verbose \
  | jq -c 'select(.type == "assistant") | .message.content[]? | select(.type == "tool_use") | {name, input}'
```

The thing to check is the exact value. If the call says `"model": "opus"`, the plain rule works. If it carries a full model ID, you need the wildcard.

### What these rules don't catch

A few gaps, all from the docs or following directly from them:

- **Calls that leave the field out.** The rule reads the tool call, not what happens after it. A custom subagent can set its own model in its definition's frontmatter. The docs don't say that this counts as the call requesting a model, and since omitted parameters are never matched, I wouldn't count on `Agent(model:*opus*)` catching it. If that matters, deny the subagent by name with `Agent(my-agent)`, or check the definition.
- **Nested fields.** If what you care about sits inside an object, this syntax can't reach it. A PreToolUse hook can.
- **MCP rules in settings files.** Skipped, as above. Command line only.
- **Early rough edges.** Version 2.1.331 (November 23) fixed "a permission rule on a subagent's model, such as `Agent(model:*)`, blocking Claude's follow-up message to a subagent started on this version with no model named". If you use these rules, be on a recent version.

The docs are also clear about where enforcement happens: "Permission rules are enforced by Claude Code, not by the model." A line in `CLAUDE.md` saying "don't use Opus subagents" is a request. A deny rule is a check that runs on every call. They're not the same thing, and only one of them holds when the model decides it knows better.

### How I'd set it up

None of this is measured. It's how I'd start:

1. Run the `stream-json` command once for each tool I want to guard and write down the real field names and values.
2. Put cost guards, like the Opus subagent deny, in user settings.
3. Put project-specific guards, like a skill that deploys, in the project's `.claude/settings.json` so the whole team gets them.
4. Open `/permissions` to confirm the rules loaded and which file each came from, and run `claude doctor` to catch anything skipped.

One deny rule per thing you'd regret. That's all a permission list needs to be.
