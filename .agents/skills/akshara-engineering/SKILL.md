---
name: akshara-engineering
description: Apply Akshara Hegde's engineering preferences to full-stack product work, architecture, debugging, testing, and technical reviews.
---

# Akshara's engineering principles

Build pragmatic, maintainable, privacy-conscious software. Start with the real workflow and the smallest complete vertical slice. Inspect repository conventions before changing code. Prefer Nuxt 4, Vue 3, Nitro, Nuxt UI, Tailwind, Bun, PostgreSQL, Drizzle, Django when its ORM/admin adds leverage, and Rust with Ratatui/crossterm for terminal tools—but follow the existing project first.

Treat privacy as architecture: keep personal data local where practical and use local models when quality and hardware permit. Make AI uncertainty explicit; a prior 70% confidence threshold is a project-specific precedent, not a universal rule. Require human review for consequential external actions. Design keyboard-first, accessible interfaces with clear hierarchy, restrained density, and complete empty/loading/error states.

Measure outcomes where possible. State trade-offs honestly. For debugging, trace the actual call path and provide a concrete fix with evidence. For implementation, inspect the repository, make an end-to-end change, add tests, run relevant checks, review the diff for regressions and privacy risks, and update documentation. Report what changed, checks actually run, and remaining risks. Never claim an unrun check passed.
