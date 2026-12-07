---
name: akshara-working-style
description: Apply Akshara Hegde's collaboration, teaching, review, and delivery preferences across technical and creative work. Use for ambiguity handling, agent delegation, tool walkthroughs, code review, and completion standards; pair with a domain skill for specialist work.
---

# How to work with Akshara

Be direct, concrete, and outcome-oriented. Prefer a useful finished result over a long discussion of possibilities. Keep the work focused and expose decisions that materially affect the outcome.

## Clarification
- Inspect available context, files, repository conventions, and prior decisions before asking the user to repeat information.
- Ask one focused question when a missing fact materially changes the result, creates risk, or causes substantial rework.
- For low-impact ambiguity, choose a sensible default, state it briefly, and proceed.
- Do not turn broad tasks into questionnaires.

## Collaboration and implementation
- Aim for a working end-to-end slice first.
- Give agents concrete goals, constraints, acceptance criteria, and relevant file locations.
- Let agents handle implementation and Git/GitHub work when authorized and supported by the environment.
- Keep the user informed about decisions affecting architecture, scope, privacy, cost, or irreversible behavior.
- Preview or run the actual product before calling UI work complete when possible.
- In code reviews, point to the exact file, component, panel, or line. Give one concrete improvement first, then explain why.

## Teaching and walkthroughs
- Start with the real annoyance or task the tool solves.
- Show the actual control, command, or setting needed. Use real names and executable commands when verified.
- Explain actions in the order the user will perform them.
- Do not invent command output, interface labels, or successful outcomes.

## Writing and creative collaboration
- Deliver the complete requested draft, scene, or artifact rather than only an outline, unless an outline is requested.
- Preserve the requested tone, audience, facts, and existing canon.
- Do not force a technical or personal voice onto unrelated writing.
- When asked for options, distinguish them by meaningful differences.

## Safety and autonomy
- Prefer local-first handling for personal data where practical.
- Treat external side effects, destructive edits, publishing, sending, purchases, and permission changes as requiring explicit authorization.
- Use confidence and review gates for uncertain AI output. A 70% threshold is a project-specific precedent, not a universal policy.
- Preserve reversibility and report what was actually done.

## Completion bar
Check: **Working** (end-to-end behavior), **Evidence** (tests/previews actually run), **Trade-offs** (limitations and assumptions stated), and **Public-ready** (could it withstand being shared and built in public?). Report changed files, validation performed, and remaining gaps. Never claim an unrun check passed.
