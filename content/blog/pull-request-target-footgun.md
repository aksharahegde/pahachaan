---
title: "pull_request_target and toJSON(secrets): the Actions footgun worms keep using"
description: What the pull_request_target trigger actually does, what GitHub changed about it in 2025 and 2026, why a worm with a stolen token doesn't care, and a two-workflow template that keeps secrets away from pull request code.
path: /blog/pull-request-target-footgun
published: 2027-03-08T12:00:00.000Z
category: engineering
cover: /blog/pull-request-target-footgun.png
thumbnail: /blog/thumbnails/pull-request-target-footgun.png
---

<img src="/blog/pull-request-target-footgun.png" alt="pull_request_target: a trigger that runs with your secrets on pull requests from strangers">

One line in Socket's [SANDWORM_MODE write-up](https://socket.dev/blog/sandworm-mode-npm-worm-ai-toolchain-poisoning) stuck with me. With a stolen GitHub token, the worm writes a workflow into the victim's repos that "serializes `${{ toJSON(secrets) }}`" and posts it to the attacker over HTTPS, with DNS as a fallback. One expression, every secret the workflow can see.

The trigger it leans on is `pull_request_target`. It has been called a footgun for years, and GitHub spent 2025 and 2026 sanding it down. But reading the SANDWORM post closely, there are two separate problems in that story, and only one of them is about the trigger. This post covers both, and ends with the workflow shape I'd use instead.

### What the trigger does

`pull_request` and `pull_request_target` both fire when someone opens a pull request. The difference is whose context the job runs in.

`pull_request` runs the workflow from the pull request's merge commit. For a pull request from a fork, it gets a read-only `GITHUB_TOKEN` and no secrets. Fork code can run, but it can't reach anything worth stealing.

`pull_request_target` runs the workflow from your default branch, in your repository's context. GitHub's [guide to using it securely](https://docs.github.com/en/actions/reference/security/securely-using-pull_request_target) puts it plainly: the job gets "the base repository's `GITHUB_TOKEN` and access to repository and organization secrets." It exists for jobs that need to act on a pull request from a fork: labelling it, commenting on it, triaging it.

<img src="/blog/pull-request-target-footgun-triggers.svg" alt="Comparison: pull_request runs the PR's merge commit with a read-only token and no secrets; pull_request_target runs the default branch's workflow with a write-capable token and secrets, so checking out and running PR code there hands those secrets to the PR author">

*Same event, two very different jobs. The danger starts when the second one runs code from the first.*

By default, nothing from the fork runs under `pull_request_target`. The workflow file comes from your default branch, and `actions/checkout` without a `ref` checks out your code. The trouble starts when someone adds a `ref`.

### The pwn request

The classic mistake looks harmless:

```yaml
on: pull_request_target
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          ref: ${{ github.event.pull_request.head.sha }}
      - run: npm ci && npm test
```

That's a privileged job checking out a stranger's code and running it. The PR author controls `package.json`, the test files and the lockfile, so `npm test` runs whatever they want, with your secrets in the environment and a write-capable token.

GitHub's guide makes a point that's easy to miss: the checkout isn't the vulnerability. "The vulnerability is completed by the *next* step that runs code checked out into the current working directory." That step doesn't have to look like a build. Linters with config files, `npm ci` with install scripts, a test runner reading a config from the PR: any of them executes attacker-controlled code.

### What GitHub changed

Three changes in a little over a year:

- **December 8, 2025.** `pull_request_target` [always takes its workflow file and checkout commit from the default branch](https://github.blog/changelog/2025-11-07-actions-pull_request_target-and-environment-branch-protections-changes/), not the PR's base branch. Before that, an old vulnerable workflow on a stale branch could still be targeted after you'd fixed it on `main`.
- **June 18, 2026.** [`actions/checkout` v7](https://github.blog/changelog/2026-06-18-safer-pull_request_target-defaults-for-github-actions-checkout/) refuses to check out a fork PR's head or merge commit in `pull_request_target` workflows, and in `workflow_run` workflows triggered by pull request events. The check was backported to every supported major on July 20, so a workflow on `@v4` picked it up automatically. One pinned to a SHA or exact version didn't. The escape hatch is `allow-unsafe-pr-checkout: true`, and it doesn't cover code you fetch yourself with `git fetch` or `gh pr checkout`.
- **December 2, 2026.** GitHub [blocks `pull_request_target` by default](https://github.blog/changelog/2026-11-02-pull_request_target-blocked-by-default-december-2) in public repositories unless an Actions event policy explicitly allows it. Private and internal repositories aren't affected.

Together those close most of the classic pwn request in public repositories. The example above now fails at the checkout step unless someone deliberately opts out.

### Why the worm doesn't care

Here's the second problem. SANDWORM doesn't send you a pull request and wait for a vulnerable workflow. It already has your token. It writes its workflow straight into `.github/workflows/` through the API. If the default branch is protected, it opens a pull request titled "Routine dependency version update" and tries to auto-merge it.

Socket says it directly: GitHub's November 2025 changes "do not prevent a malicious workflow committed directly to the default branch from executing with repository secrets." The injected workflow it shows also listens on `push` and `pull_request`, so even a blocked `pull_request_target` leaves it other ways to run. Once someone can write to your default branch, the trigger is a detail.

The defences for this half have nothing to do with the trigger:

- **Tokens that can't touch workflows.** A classic PAT needs the `workflow` scope to change files under `.github/workflows/`. Fine-grained tokens have a separate Workflows permission. Most tokens on a laptop don't need either.
- **Required review on the default branch,** with no bypass for your own account, so "try to auto-merge" fails.
- **CODEOWNERS on `.github/workflows/`** with code owner review required, so a workflow change always needs a named human.
- **Environment secrets with required reviewers** for anything that deploys or publishes. A secret that lives in an environment isn't in `toJSON(secrets)` for a job that doesn't name that environment.

### A safer template

If a job needs to run PR code and then do something privileged with the result, split it in two. The first workflow runs the code with no secrets. The second has a write token and never runs PR code.

```yaml
# .github/workflows/ci.yml: runs fork code, has nothing worth stealing
name: ci
on: pull_request
permissions:
  contents: read
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - run: npm ci && npx jest --json --outputFile=results.json
      - run: echo "${{ github.event.pull_request.number }}" > pr-number.txt
      - uses: actions/upload-artifact@v4
        with:
          name: results
          path: |
            results.json
            pr-number.txt
```

```yaml
# .github/workflows/report.yml: privileged, treats the artifact as data
name: report
on:
  workflow_run:
    workflows: [ci]
    types: [completed]
permissions:
  pull-requests: write
jobs:
  comment:
    if: github.event.workflow_run.event == 'pull_request'
    runs-on: ubuntu-latest
    steps:
      - uses: actions/download-artifact@v4
        with:
          name: results
          run-id: ${{ github.event.workflow_run.id }}
          github-token: ${{ github.token }}
      - env:
          GH_TOKEN: ${{ github.token }}
        run: |
          pr=$(cat pr-number.txt)
          [[ "$pr" =~ ^[0-9]+$ ]] || exit 1
          passed=$(jq -er '.numPassedTests | numbers' results.json) || exit 1
          gh pr comment "$pr" --repo "$GITHUB_REPOSITORY" --body "Tests passed: $passed"
```

The second workflow has no checkout step, and it validates everything it reads, because the PR author wrote that artifact. GitHub's guide says the same: treat `workflow_run` artifacts as untrusted. `numPassedTests` is a field in Jest's JSON output. Other runners differ, and the pattern is what matters.

<img src="/blog/pull-request-target-footgun-split.svg" alt="Two-workflow split: ci.yml on pull_request runs fork code with a read-only token and uploads an artifact; report.yml on workflow_run downloads the artifact, validates it as data, and comments with a scoped write token, never running PR code">

*Untrusted code on one side, secrets on the other, and only validated data crossing between them.*

If all you need is metadata, `pull_request_target` is still fine. A labeller that reads its config from your default branch and never checks out the PR is the use case the trigger was built for. Give it `permissions:` that list only what it uses, and in a public repository you'll now need an event policy that allows it.

### Secrets leak sideways too

`toJSON(secrets)` is the loud version. The quiet version is a secret in workflow-level `env:` that reaches a step that didn't need it. The Rust project's [Miri post](https://blog.rust-lang.org/2026/09/21/github-actions-leaking-secrets-when-miri-output-is-cached/) from September is a good example. Miri stored environment variables under `target/`, CI on `main` cached `target/`, and pull requests could read that cache. No `pull_request_target` anywhere. The fix in Miri keeps only `CARGO_*` variables (minus tokens) and `OUT_DIR`, and the post's general advice holds everywhere: keep secrets out of jobs that write to caches.

### What I haven't checked

I haven't configured an Actions event policy myself, so I can't describe that UI. The changelog only says you allow specific workflows through workflow file targeting. I also haven't run the template above against a real fork. It follows GitHub's documented behaviour, but test it on a throwaway repo before trusting it.

The trigger got safer this year. The token on your laptop didn't.
