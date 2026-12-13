---
title: I got tired of "fix ci" commits, so I built lci
description: Run GitHub Actions locally with act in Docker, keep a history of every run in SQLite, and see the failing step in a small local dashboard, or hand it to your coding agent over MCP.
path: /blog/i-got-tired-of-fix-ci-commits-so-i-built-lci
published: 2026-12-11T12:00:00.000Z
category: engineering
cover: /blog/i-got-tired-of-fix-ci-commits-so-i-built-lci.png
thumbnail: /blog/thumbnails/i-got-tired-of-fix-ci-commits-so-i-built-lci.png
---

<img src="/blog/i-got-tired-of-fix-ci-commits-so-i-built-lci.png" alt="lci: run GitHub Actions locally with act in Docker using an AI agent">

You know the loop. You change a workflow, push, wait for the runner, and find out a step broke. You fix one line and push again. Then again. By the end the branch history is a row of "fix ci" commits and you've spent more time waiting on GitHub than writing the change.

[act](https://github.com/nektos/act) already solves the core of this: it runs your GitHub Actions workflows locally in Docker. I've used it for a while. But a bare act install left me wanting a few things. The usual install is a `curl | bash`. Once a run scrolls past in the terminal, it's gone. And when a job fails, I still had to dig through the whole log to find the one step that broke.

So I built **local-ci-act**, `lci` on the command line. It wraps act, records every run, and points you at the failing step.

### What it does

- **Runs your workflows locally.** `lci run` starts act in Docker against the current repository. Arguments pass straight through, so `lci run push -j test` or `lci run -W .github/workflows/ci.yml` work the way you'd expect. The exit code is act's.
- **Remembers every run.** Jobs, steps, durations and logs are stored per run in SQLite. `lci runs` lists history, `lci show latest` gives you one run with its jobs and steps, and `lci logs latest --step job/step` slices out just the step you care about.
- **A small local dashboard.** `lci ui` opens a page with the run list, run detail, a live log tail, rerun and clear.
- **Lets your coding agent run CI.** An MCP server and agent setup for Claude Code, Codex, Cursor and Gemini CLI (plus a generic `AGENTS.md` block), so an agent can run a workflow and read the failing step without you copying logs back and forth.

<img src="/blog/lci-run-history.png" alt="The lci dashboard run list showing status, repository, branch, commit and command for each run">

*Run history in the dashboard: status, branch, commit and command for each run, filterable by repository, status or search text.*

### How it works

`lci run` builds a `docker run` command for a local act image and starts it as a child process. The recorder copies act's output to your terminal and to a log file, and feeds each line to a parser. The parser turns act's `[workflow/job]` message lines into job and step events, and the store writes them to SQLite. If recording fails for any reason, act's output and exit code are untouched. The recorder should never be the thing that breaks your run.

<img src="/blog/lci-failed-run.png" alt="A failed run in the lci dashboard with the failing integration tests step marked and the log tailing below">

*A failed run. Each job and step shows its duration, the failing step is marked, and the log tails below with search and per-job filtering.*

A few decisions worth calling out:

- **Step offsets instead of reparsing.** Each step stores where its section starts and ends in the log file, in bytes. That's how `lci logs --step` and the agent's "give me the failing step" call return just that slice without reparsing the whole log.
- **The repository is mounted at its own host path.** act creates sibling containers that mount the workspace by host path, so lci mounts your repo at the same path inside the container. It also mounts the Docker socket and a named volume for act's cache.
- **A pinned image, built on your machine.** `lci setup` builds the act image locally from a digest-pinned Alpine base and an act release tarball (act 0.2.99 in this release), checked against SHA-256 values pinned in the repo. No piping a script from the internet into your shell.
- **SQLite in WAL mode.** Two `lci run` processes starting at once used to trip over "database is locked" when they both created the database. That's fixed in 0.1.0, and runs whose process died are marked as failed when you next read them.
- **The dashboard is deliberately boring.** A threaded HTTP server bound to `127.0.0.1`, one static page that polls the run list and log tail. Rerun just calls `lci run` again with the recorded arguments in the recorded repo path.

<img src="/blog/lci-passing-run.png" alt="A passing run in the lci dashboard in dark mode">

*A passing run. The page follows your system color scheme.*

### Getting it running

You need Python 3.11 or newer and a running Docker daemon. It's tested on macOS and Linux with Docker Desktop, OrbStack or Colima.

```bash
uv tool install local-ci-act
lci setup   # checks the environment, builds the act image, writes a default config
lci run     # run workflows in the current repository
lci ui      # open the dashboard
```

`lci doctor` checks Python, Docker, the daemon, the socket, the image and your architecture if something looks off. `lci clear --days N` cleans out old runs.

### Letting an agent run your CI

This is the part I'm most curious to see people use. Install the MCP extra and print the setup for your agent:

```bash
uv tool install 'local-ci-act[mcp]'
lci setup --agent all            # print config for every supported agent
lci setup --agent claude --write # or write it for one
```

The agent gets six tools: `list_workflows`, `run_workflow`, `get_run`, `get_failing_step`, `get_log_tail` and `list_runs`. `get_failing_step` is the useful one: it returns the first failed job and step with the last 200 log lines of that step, secrets redacted. So the agent can run the workflow, read exactly what broke, fix it, and run it again, all before anything gets pushed.

I kept the tools narrow on purpose. The server is scoped to one repository root, only one run can be active per root, and inputs are validated: event and job must exist in your workflows, the workflow must be a plain `.yml` file name, and raw act flags or secret values can't be passed through. Keep `run_workflow` on "ask" in your agent's permissions, and treat log output as untrusted text, not instructions.

### Safe defaults

A tool that runs workflows and stores their logs touches secrets, so I spent a good part of the release on defaults:

- `.env` is never loaded, and inline `-s NAME=value` secrets are masked before they're stored.
- Values from `.secrets` are redacted everywhere lci serves logs: the dashboard, `lci logs` and MCP.
- The dashboard API needs a random token issued each time it starts. The link `lci ui` prints carries it.
- Repositories that ship their own `.actrc` are refused by the agent tools and dashboard rerun, because that file can add any act flag. `lci run` warns about it.
- The data directory and its files are private to your user, and lci refuses a data directory owned by someone else.

There's more to say about how I hardened it, and I'll write that up separately.

### What it doesn't do

lci inherits act's limits, and a few are worth knowing before you rely on it:

- **No macOS or Windows runners.** Jobs that target them won't run.
- **Some actions and service container setups don't work under act.**
- **`GITHUB_TOKEN` isn't the real one.** It has no repository scope unless you provide one.
- **The act container mounts the Docker socket**, which is root-equivalent on your machine. Only run workflows you trust.
- **Log files on disk are raw.** Redaction happens when logs are served, so anything act didn't mask is still in the file.
- **Podman and WSL2 are best effort and untested.** Set `DOCKER_HOST` for Podman.

The local run is a fast first check, not a replacement for the real runner. The goal is fewer surprise failures after you push, not zero pushes.

### What's next

lci 0.1.0 is on PyPI as `local-ci-act`, and the source is on GitHub at [aksharahegde/local-act-ci](https://github.com/aksharahegde/local-act-ci) under the MIT license. If you try it, I'd love to hear which workflows break under it, how it behaves on Podman or WSL2, and how your coding agent gets on with the MCP tools. Issues and PRs are welcome.
