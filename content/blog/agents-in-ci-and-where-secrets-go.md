---
title: "Agents in CI, and where the secrets go"
description: Once a coding agent runs on pull requests and issues, strangers write part of its prompt. Where Claude Code's cloud tasks, Copilot cloud agent and a plain Actions step keep their secrets, and what 2026's CVEs say about it.
path: /blog/agents-in-ci-and-where-secrets-go
published: 2027-02-20T12:00:00.000Z
category: ai
cover: /blog/agents-in-ci-and-where-secrets-go.png
thumbnail: /blog/thumbnails/agents-in-ci-and-where-secrets-go.png
---

<img src="/blog/agents-in-ci-and-where-secrets-go.png" alt="Agents in CI: an issue or pull request title becomes part of the agent's prompt, and the agent runs next to the pipeline's secrets">

In April 2026, researchers published a pull request title that made Claude Code's security-review GitHub Action run `ps auxeww`, read `ANTHROPIC_API_KEY` and `GITHUB_TOKEN` out of the process environment, and post them in a public PR comment. The same research got Gemini CLI's action to post its own API key in an issue, and hid a payload in an HTML comment that Copilot's agent picked up once a maintainer assigned it the issue.

The [Cloud Security Alliance note](https://labs.cloudsecurityalliance.org/wp-content/uploads/2026/08/CSA_research_note_ai_coding_agent_ci_prompt_injection_20260807-csa-styled.pdf) that summarizes it calls the pattern "Comment and Control": the whole attack happens inside GitHub's own issue and comment fields, with no server of the attacker's own.

I like having an agent review PRs. But running one in CI changes who writes its prompt, and that changes where the secrets should live.

### What changes when the agent leaves your terminal

In an interactive session, I'm the main source of instructions. The agent reads files and web pages too, and those can carry injected text, but I'm watching and I approve the risky steps.

In CI, the input is whatever triggered the run: an issue body, a PR title, a review comment, the diff itself. On a public repo, anyone with an account can write those. And the run doesn't have my approvals. It has the pipeline's credentials: whatever environment variables, tokens and network access the job was given.

So the useful question isn't "can the model be tricked?" It can. The question is what a tricked agent can reach.

### Three ways to run an agent on your repo

<img src="/blog/agents-in-ci-and-where-secrets-go-setups.svg" alt="Three setups compared: an agent CLI as a GitHub Actions step keeps secrets as environment variables in the runner; Claude Code cloud scheduled tasks keep environment variables in the VM but inject network secrets at a proxy outside it; Copilot cloud agent exposes Agents secrets as environment variables and gives COPILOT_MCP_ secrets only to MCP servers">

*Where the credentials sit in each setup. Anything the agent's shell can read, an injected instruction can read too.*

**An agent CLI as a step in your own workflow.** This is the setup the research went after. The agent runs on the runner like any other step, and its API key and `GITHUB_TOKEN` are environment variables in the same process tree. Every guard between the model and those values is the agent's own command validation.

**Claude Code cloud scheduled tasks (formerly routines).** These [run on Anthropic's cloud](https://code.claude.com/docs/en/routines) on a schedule, an API call, or a GitHub event like `pull_request.opened`. A few details from the docs matter here:

- Runs start in auto mode, where a classifier approves or blocks actions instead of you.
- Environment variables are "visible to anyone who uses the environment". For API keys, the docs point to [network secrets](https://code.claude.com/docs/en/cloud-environments#add-network-secrets): the key "is stored outside the session's VM, and Anthropic's agent proxy adds it to requests for the hosts you list". The session can call the API, but the key never shows up in its environment.
- All of your connectors are included by default, including write access to them. You have to remove the ones a task doesn't need.
- Commits and PRs carry your GitHub user. Claude pushes to `claude/` branches by default, but the docs are explicit that GitHub applies branch rules to the access you connected, "so a rule that access can bypass doesn't block a run's push."

[Ultrareview](https://code.claude.com/docs/en/ultrareview) is a narrower case. It's a multi-agent review that runs in a cloud sandbox against your branch, and uncommitted files named like credentials, such as `.env`, follow the rules for uploading a local repo to a cloud session.

**GitHub Copilot cloud agent.** Copilot gets its own [Agents secrets and variables](https://docs.github.com/en/copilot/how-tos/copilot-on-github/customize-copilot/customize-cloud-agent/configure-secrets-and-variables), separate from Actions secrets. They're "exposed to the agent as environment variables" and masked in session logs. Secrets prefixed `COPILOT_MCP_` are only available to MCP servers. The [risks page](https://docs.github.com/en/copilot/concepts/agents/coding-agent/risks-and-mitigations) lists the input controls: only users with write access can trigger it, "comments from users without write access are never presented to the agent", hidden characters and HTML comments are filtered, it can push to a single branch, and Actions workflows on its PRs wait for approval from someone with write access.

The HTML comment filtering reads like a direct answer to the Comment and Control payload. That's my inference, not something GitHub says.

### The CVEs failed below the model

In August, Novee Security presented follow-up findings at Black Hat USA. Two of them got CVEs, and both are in the GitHub Advisory Database.

[CVE-2026-54316](https://github.com/advisories/GHSA-fg94-h982-f3mm), in Claude Code: `huggingface.co` was pre-approved as a bare hostname for WebFetch, so any path on it, including an attacker's model repo, was fetched without a prompt. Hugging Face counts those fetches as downloads, which turned a public download counter into an exfiltration channel. The CSA note says it leaked a key one character at a time across 64 repos. Fixed in 2.1.163.

[CVE-2026-12537](https://github.com/advisories/GHSA-wpqr-6v78-jr5g), in Gemini CLI and `run-gemini-cli`: in headless mode, the CLI "automatically trusted workspace folders for the purpose of loading configuration and environment variables". A PR carrying a crafted `.gemini/.env` could get commands run on the CI host. Fixed in Gemini CLI 0.39.1 and `run-gemini-cli` 0.1.22, with a breaking change to how headless mode handles folder trust.

A third finding, against Codex, has no CVE. As the CSA note describes it, a two-pass workflow let the first pass write issue content into `AGENTS.md`, which the second pass then loaded as instructions. OpenAI reportedly treated the sandbox behavior as working as designed.

<img src="/blog/agents-in-ci-and-where-secrets-go-path.svg" alt="Injection path: attacker-written issue or PR text is read by the agent, the model issues a plausible command, a validator or allowlist lets it through, the command reads a secret and sends it out through an allowed channel. Controls that held or failed sit at the trigger, the validator, the secret's location and network egress">

*The model doing what the text says is the expected part. Each CVE was a control further down that didn't hold.*

None of these needed a smarter model to fix. They were an allowlist that was too broad, a trust default that was too generous, and a writable file that a later step trusted. A better system prompt doesn't fix any of those.

### How I'd set it up

1. **Don't auto-run an agent with secrets on content from people without write access.** On a public repo, a PR from a fork or an issue from a stranger shouldn't start a run that can see a key. Copilot enforces this. For your own Actions workflows, you have to write the condition yourself.
2. **Keep keys out of the agent's environment where you can.** A secret injected at a proxy for one host, like Claude Code's network secrets, can't be read with `env` or `ps`. If it has to be an environment variable, treat it as readable by whoever wrote the input, and make it short-lived and narrowly scoped.
3. **Keep egress small.** Both exfiltration routes above used a domain that was allowed. A short allowlist doesn't remove the risk, but every domain you add is a channel someone can use.
4. **Split reading from writing.** If one job reads untrusted text, a different job with different credentials should do the pushing. And never let a pass write a file that a later pass loads as instructions.
5. **Put branch rules on the identity the agent uses.** If the agent pushes as you and you can bypass protection, so can it. A dedicated bot account or app with no bypass is cleaner.
6. **Prune connectors per task.** "All connectors by default" is convenient and is the opposite of least privilege.

### What I haven't verified

The CSA note is labeled as AI-assisted research that hasn't been through CSA's formal review. I only repeated details I could match to the two GitHub advisories, or attributed them to the note. The Codex finding and the "Comment and Control" chains come from the note and the research it cites, not from vendor advisories.

I haven't reproduced any of these attacks. Cloud scheduled tasks and ultrareview are both marked research preview, so the behavior described here could change. And I can't tell you how well auto mode's classifier stops an injected command in a CI run, because neither the docs nor anyone I've read has measured it.

The agent will read whatever's in the PR. Decide what it can reach before someone else writes the PR for it.
