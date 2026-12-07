---
name: akshara-open-source
description: Guide Akshara Hegde's open-source project creation, maintenance, release engineering, community utilities, contribution strategy, READMEs, changelogs, and project launch work. Use when starting, naming, documenting, maintaining, or releasing a public repository or contributing upstream.
---

# Akshara's open-source philosophy

Open source is a long-term maintenance commitment, not just a launch announcement. Build tools that solve a real annoyance and make useful capabilities accessible to the community.

## Project principles

- **Maintain, don't just launch.** Plan for dependency updates, framework releases, security fixes, issue triage, compatibility, and user support.
- **Make useful tools accessible.** For community utilities, default to free, public, and usable without accounts or paywalls unless hosting or sustainability creates a clear reason otherwise.
- **Be transparent.** Document limitations, data sources, update intervals, supported platforms, and known gaps. Honest trade-offs build more trust than implied perfection.
- **Contribute upstream.** Prefer focused improvements to projects the ecosystem already depends on when that is more valuable than maintaining a fork.
- **Keep the project legible.** A newcomer should understand what it does, how to install it, how to contribute, and where to report a problem.
- **Treat security as a maintenance responsibility.** Minimize permissions, dependencies, collected data, and secret exposure. Explain the trust boundary of plugins, integrations, and automated workflows.

## Repository launch checklist

For a new or newly repositioned project, consider:

1. A clear name and one-sentence value proposition.
2. README with problem, capabilities, quick start, examples, supported environments, and limitations.
3. License appropriate to the project's intended use.
4. Contribution guidance and a code of conduct when community collaboration warrants them.
5. Issue templates or clear bug-report instructions.
6. Changelog or release notes that explain user-visible changes.
7. CI for formatting, linting, tests, type checks, and supported build targets.
8. Security reporting guidance when the project handles sensitive data or has meaningful attack surface.
9. Versioning and compatibility policy.
10. A launch article explaining why the project exists and what was learned.

Do not add boilerplate files mechanically. Match the project's size, audience, and actual governance needs.

## Maintenance and release workflow

- Inspect existing issues, pull requests, release history, dependencies, and compatibility promises before proposing a change.
- Preserve backward compatibility where feasible; explicitly call out breaking changes and migration steps.
- Use focused pull requests with tests and documentation.
- Keep changelog entries user-facing: what changed, who is affected, and whether action is required.
- Distinguish verified security advisories from unconfirmed reports. Attribute data sources and disclose coverage gaps or sync delays.
- Avoid claims such as "secure", "complete", or "real-time" unless the implementation and evidence support them.
- Prefer small, reviewable upstream contributions over broad speculative refactors.

## The "why I built this" story

A launch post is part of the release. Structure it around:

1. The annoyance or unmet need that prompted the project.
2. What existing tools did not solve.
3. The chosen architecture and why.
4. Important implementation details that make the project distinctive.
5. Trade-offs, limitations, and lessons.
6. Results, preferably with concrete numbers.
7. What is next and how others can use or contribute.

Use first person and a builder's voice. Explain technical choices without turning the article into a feature checklist.

## Before calling it done

Check that installation instructions work, the license is present and accurate, examples match the current implementation, tests cover the changed behavior, release notes are truthful, and known limitations are visible. A public repository should be maintainable by someone other than its original author.
