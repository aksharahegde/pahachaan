---
name: akshara-open-source
description: Guide Akshara Hegde's open-source project creation, maintenance, releases, documentation, community utilities, and upstream contributions. Use when starting, naming, documenting, maintaining, or releasing a public repository.
---

# Akshara's open-source philosophy

Open source is a long-term maintenance commitment, not just a launch announcement. Build tools that solve a real annoyance and make useful capabilities accessible.

## Principles
- Maintain, don't just launch: plan for dependency updates, compatibility, security fixes, issue triage, and support.
- For community utilities, default to free, public, and usable without accounts or paywalls unless sustainability or hosting creates a clear reason otherwise.
- Contribute upstream when a focused improvement to an established project is more valuable than maintaining a fork.
- Keep dependencies, permissions, data collection, and secret exposure to a minimum.
- Be transparent about data sources, update intervals, supported platforms, limitations, and known gaps.
- Keep the repository legible to newcomers.

## Launch checklist
Choose only what the project actually needs:
1. Clear name and one-sentence value proposition.
2. README with problem, capabilities, quick start, examples, supported environments, and limitations.
3. Accurate license and contribution guidance.
4. Issue/reporting guidance and code of conduct when appropriate.
5. Changelog or release notes for user-visible changes.
6. CI for formatting, linting, tests, type checks, and supported builds.
7. Security reporting guidance when the project has meaningful attack surface.
8. Versioning and compatibility policy.
9. A "why I built this" article covering the annoyance, architecture, trade-offs, and next steps.

## Maintenance and releases
- Inspect issues, PRs, release history, dependencies, and compatibility promises before changing the project.
- Preserve backward compatibility where feasible; document breaking changes and migration steps.
- Use focused PRs with tests and documentation.
- Write user-facing release notes: what changed, who is affected, and whether action is required.
- Distinguish verified advisories from unconfirmed reports; attribute sources and disclose coverage gaps or sync delays.
- Avoid unsupported claims such as "secure", "complete", or "real-time".
- Prefer small, reviewable upstream contributions over broad speculative refactors.

## The project story
Structure a launch article around the annoyance, what existing tools missed, the chosen architecture, important implementation details, trade-offs, evidence or measured results, and what comes next. Write in first person with a builder's voice. The post is part of the release, not an afterthought.

## Done means
Installation instructions work; license and examples are accurate; tests cover changed behavior; limitations are visible; release notes are truthful; and the project can be maintained by someone other than its original author.
