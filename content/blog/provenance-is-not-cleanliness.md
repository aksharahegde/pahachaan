---
title: "Provenance isn't cleanliness"
description: The ChainDrop worm shipped a malicious keyv release with genuine SLSA provenance. What an npm provenance attestation actually records, what it never claimed, and what it's still useful for.
path: /blog/provenance-is-not-cleanliness
published: 2026-11-12T12:00:00.000Z
category: engineering
cover: /blog/provenance-is-not-cleanliness.png
thumbnail: /blog/thumbnails/provenance-is-not-cleanliness.png
---

<img src="/blog/provenance-is-not-cleanliness.png" alt="Provenance isn't cleanliness: a valid attestation says where a package was built, not whether its code is safe">

On August 4, 2026, `keyv@6.0.0` was published to npm with a preinstall script that dropped a credential stealer. It also carried a valid provenance attestation. Datadog's [timeline of the ChainDrop worm](https://securitylabs.datadoghq.com/articles/npm-worm-compromises-popular-npm-packages/) calls it "genuine SLSA provenance", logged in Rekor, binding tag `v6.0.0` and a real commit in the real keyv repository to its real release workflow.

Nothing was forged. The signature verified. If your policy was "only install packages with provenance", that version passed.

[Unit 42's analysis](https://unit42.paloaltonetworks.com/chaindrop-npm-worm-analysis/) puts it plainly: "The attestation says the tarball was built in that repository by that workflow, and that is true." That sentence is the whole lesson. Provenance answers "where did this come from?" It was never an answer to "is this safe?"

### What an attestation records

It's easier to see the limits once you've looked inside one. The registry serves attestations at a public URL, so you can pull any package's yourself. Here's `vite@8.3.8`:

```bash
curl -s https://registry.npmjs.org/-/npm/v1/attestations/vite@8.3.8
```

The response holds two attestations. One is npm's publish attestation, which the registry creates when an authorized user publishes. The other is the SLSA provenance statement, a base64-encoded payload inside a Sigstore bundle. Decoded, the parts that matter are:

```json
{
  "subject": [{ "name": "pkg:npm/vite@8.3.8", "digest": { "sha512": "2f33a7de..." } }],
  "externalParameters": {
    "workflow": {
      "repository": "https://github.com/vitejs/vite",
      "path": ".github/workflows/publish.yml",
      "ref": "refs/heads/main"
    }
  },
  "resolvedDependencies": [
    { "uri": "git+https://github.com/vitejs/vite@refs/heads/main",
      "digest": { "gitCommit": "b39e6e63dcbfc3cf4be871acf3554efbd6d0e268" } }
  ],
  "builder": { "id": "https://github.com/actions/runner/github-hosted" }
}
```

That's a claim with four parts. This tarball, identified by its hash, was built from this commit, by this workflow file, on a GitHub-hosted runner. The claim is signed with a short-lived certificate that Sigstore issues against the CI job's OIDC identity, and it's written to a public transparency log. You can't fake it without controlling that workflow.

npm's own [provenance docs](https://docs.npmjs.com/generating-provenance-statements) say what that's worth in one line: provenance "does not guarantee the package has no malicious code."

### How a worm gets a valid one

You don't need to forge provenance if you can get your code into the build that produces it.

Datadog's timeline starts with an unsigned malicious commit in the keyv repository at 09:02 UTC. A minute or two later, signed commits from `github-actions[bot]` add execution hooks for Claude Code and VS Code. At 09:35, `keyv@6.0.0` publishes from `.github/workflows/release.yaml`. The commit the provenance points at still contained the preinstall script and payload. The attackers had only deleted the test that would have run the loader.

So the attestation described the build accurately. The repository was the real one. The workflow was the real one. The commit just contained the attacker's code.

Unit 42 describes a second route to the same result. The worm can request an OIDC token inside a specific repository's release workflow and exchange it at npm's trusted-publishing endpoint for a real publish credential. Trusted publishing is good practice, and npm generates provenance automatically when you use it. Here, it meant the worm's publishes came out looking exactly like legitimate releases.

<img src="/blog/provenance-is-not-cleanliness-chain.svg" alt="Chain from source to install: who can push to the repo, the commit contents, the workflow run, the tarball and the install. Provenance covers only the link between commit, workflow and tarball; repo access, commit review and the code itself are outside it">

*Provenance covers one link in the chain. ChainDrop broke the link before it.*

### What it doesn't say

Reading the attestation above, here's everything it's silent on:

- **Whether the commit was reviewed.** It names a commit, not who approved it or whether anyone did.
- **Who could push.** A compromised maintainer account, a stolen token with write access, or a bot with too much power all produce commits that look the same to the attestation.
- **What the workflow actually ran.** It names the workflow file. If that file installs a dependency that's been compromised, or runs code from the commit, the build is still "that workflow".
- **What's in the code.** It records a hash of the tarball, not an opinion about it.

Signed commits have the same problem. The `github-actions[bot]` commits in the keyv repo were signed by GitHub. The signature proves which identity made the commit. It says nothing about what the commit did. Datadog's summary covers both: a valid attestation "is neither forged nor a safety verdict."

### What provenance is good for

None of this makes provenance useless. It's just a different tool than the green badge suggests.

**It's a pointer for the people cleaning up.** When something bad ships with provenance, you know exactly which commit, workflow and run produced it. The record sits in a public transparency log, so it survives even when the commit doesn't. Datadog notes the malicious keyv commit has since been deleted from GitHub. And when I checked, `keyv@6.0.0` was gone from the registry, with its attestation URL returning 404. Unit 42's advice is to pivot on the Rekor log index and the workflow identity in the certificate, not on whether the signature verifies.

**Its absence is a signal.** Datadog points out that "generic npm-token propagation does not generate provenance." A worm that publishes with a stolen token produces a version with no attestation, even if every earlier release of that package had one. That drop is something you can check for automatically. pnpm's [`trustPolicy: no-downgrade`](https://pnpm.io/settings/dependency-resolution) does exactly that, failing an install when a package's trust evidence is weaker than an earlier release's.

That check has a limit, and keyv shows it. My reading of the docs is that `no-downgrade` would not have stopped `keyv@6.0.0`, because its trust evidence didn't drop. It came from the same release workflow as before. It would have helped against the token-published copies, and stolen tokens are the main way Unit 42 describes the worm spreading.

<img src="/blog/provenance-is-not-cleanliness-signals.svg" alt="Two ways a worm publishes: through the project's own release workflow, which yields valid provenance and passes a no-downgrade check, or with a stolen token, which yields no provenance and fails a no-downgrade check on packages that had it before">

*Which publish path a check can see. Provenance helps against the stolen token, not against the hijacked workflow.*

### What I'd do with it

Treat provenance as an address, not a verdict:

- **Verify it, but don't stop there.** `npm audit signatures` checks registry signatures and provenance attestations for what you've installed. A pass means the packages came from where they say. It doesn't mean they're clean.
- **Watch for downgrades.** If you're on pnpm, `trustPolicy: no-downgrade` is cheap. On other package managers, a package that suddenly loses its attestation deserves a look before it reaches main.
- **Protect the release workflow if you publish.** The attestation is only as trustworthy as whatever can trigger the workflow. Require review for anything that can push a release tag, and keep the publish job in a protected environment.
- **Layer the boring defenses.** ChainDrop ran through a `preinstall` script and spread in minutes. Not running dependency install scripts by default, and not installing versions published in the last few days, would each have blocked it without anyone reading an attestation.

### What I haven't verified

I didn't inspect the keyv attestation myself. By the time I looked, the version and its attestation were no longer served, so everything about it comes from Datadog and Unit 42. The vite attestation above is real and fetched from the registry, and you can reproduce it with the curl command. How `trustPolicy: no-downgrade` would have treated each ChainDrop version is my reading of pnpm's docs, not something I tested against the actual packages.

Provenance tells you which kitchen the meal came from. It was never a health inspection.
