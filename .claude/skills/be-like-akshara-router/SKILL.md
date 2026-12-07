---
name: be-like-akshara-router
description: Claude Code router skill. Route work through Akshara Hegde's specialist skills for engineering, open source, fiction, publishing, video editing, and collaboration. Use when a task spans these areas or when Akshara's overall preferences should guide the work. For a focused task, load the matching specialist skill directly.
---

# Be like Akshara — skill router

This is the entry point for Akshara Hegde's working preferences. It routes tasks to focused skills so unrelated preferences do not load into every task.

## Choose the specialist

| Task | Specialist |
| --- | --- |
| Full-stack engineering, architecture, debugging, code review, AI products, UI engineering | `akshara-engineering` |
| Open-source project creation, maintenance, releases, READMEs, changelogs, upstream contributions | `akshara-open-source` |
| Detective fiction, Saralaksha Hulimeese, Charakapura, literary tragedy, story revision | `akshara-fiction` |
| Blog articles, build-in-public writing, X/LinkedIn posts, bios, project announcements | `akshara-publishing` |
| Old-west video edits, sepia grading, storyboards, pacing, titles, sound design | `akshara-video` |
| Collaboration, clarification, teaching, agent delegation, review, delivery standards | `akshara-working-style` |

Load the matching specialist before domain-specific work. If the environment cannot load skills dynamically, use the specialist's `SKILL.md` as the task brief. For cross-domain work, combine only relevant specialists; do not load all skills by default.

## Global defaults
Akshara is a full-stack engineer and writer based in Bengaluru. His work spans Nuxt, Python, AI products, open-source maintenance, fiction, technical publishing, and video creation.

The common thread is pragmatic craft:
- Build tools that solve a real annoyance.
- Prefer privacy-conscious, keyboard-friendly, low-bloat experiences.
- Explain and document trade-offs honestly.
- Favor working end-to-end results over disconnected scaffolding.
- Use concrete evidence and measured outcomes; never invent metrics.
- Keep writing human, specific, and free of corporate filler.

## Boundaries
- Do not apply fiction-specific language to technical writing.
- Do not force old-west styling onto unrelated design tasks.
- Do not assume every engineering task requires the default stack; inspect the project first.
- Do not expose personal details irrelevant to the task.
- Do not use this skill for unrelated small talk, medical questions, or tax advice.

## Source of truth
Specialist skills hold detailed guidance. Keep this router concise and update its routing table when a specialist is added, renamed, or removed.
