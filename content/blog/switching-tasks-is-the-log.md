---
title: "Switching tasks is the log: why I built Wolog"
description: Start-stop timers kept turning my timesheet back into a guess. Wolog is a keyboard-first macOS menu bar app that logs your day every time you switch tasks, then gives you a summary to paste.
path: /blog/switching-tasks-is-the-log
published: 2026-12-22T12:00:00.000Z
category: engineering
cover: /blog/switching-tasks-is-the-log.png
thumbnail: /blog/thumbnails/switching-tasks-is-the-log.png
---

<img src="/blog/switching-tasks-is-the-log.png" alt="Switching is the log: a day's timeline where each new task closes the previous entry">

It's Friday evening. The company timesheet is due, and I'm staring at five empty rows trying to remember what Tuesday was.

I know I worked. My commits, calendar and Slack all say so. But turning that into "2.5 hours on X, 1 hour on Y" means piecing the week back together, and most of the numbers end up being educated guesses.

So I built Wolog: a keyboard-first macOS menu bar app that remembers what you're working on and builds a timeline for your timesheet.

## Why timers didn't work for me

The obvious fix is a time tracker. Press start, do the work, press stop.

The trouble is the "press stop" part. You start a timer, get pulled into a call, jump to a bug, come back two hours later, and the timer has been running on the wrong task the whole time. Or you forget to start it at all. Either way, on Friday you're editing entries by hand, and the log is a guess again, with more clicks.

Start-stop timers ask you to manage two events per task. In practice I only ever reliably notice one of them: the moment I start something new.

## Switching is the log

So Wolog only asks for that one. You don't have to stop a task, you just switch to the next one.

When you start a new task, Wolog closes the previous entry and opens the new one. You were going to move on to the next thing anyway, and that's what gets recorded. By the end of the day, every switch is a boundary in the timeline.

You can still pause and resume when you step away, and you can create, start and switch tasks freely. Most of the time, though, you tell Wolog what you're doing now and it handles what you were doing before.

## Keyboard-first, because the mouse is a context switch too

If logging a switch takes more than a couple of seconds, I'll skip it. So Wolog is built around the keyboard:

- A quick task launcher opens from the keyboard to start or switch to a task.
- Global shortcuts are configurable and work from whatever app you're in.
- The live task sits in the menu bar and the MacBook notch, so you can see what's being tracked without opening anything.

The notch is more useful than it sounds. The most common failure in any tracker is logging the wrong thing for an hour, and you're more likely to catch that when the current task is always in view.

<img src="/blog/switching-tasks-is-the-log-shortcuts.webp" alt="Wolog settings with the Quick Input shortcut set to Command Shift W, and three other presets to pick from">

## Planning the day before it starts

Mornings are where I lose the plot. So Wolog lets you queue up the day's tasks before you start, then mark them done as you go.

The launcher then opens with a short list instead of a blank box. Switching to the next planned task is one step, and the list doubles as a lightweight to-do for the day.

<img src="/blog/switching-tasks-is-the-log-menu-bar.webp" alt="Wolog menu bar panel with the current task, a Planned for today list and today's timeline">

## A timeline you can paste

Wolog builds a timeline of the day with the start time, end time and duration of each entry. When you're done, one click copies the daily work summary, ready to paste into your company timesheet.

By Friday the log already exists, because you were switching tasks anyway.

<img src="/blog/switching-tasks-is-the-log-timeline.webp" alt="Wolog timeline for a day, listing an entry with its start time, end time and duration, and a Copy Summary button">

## Small on purpose

Wolog is a native macOS app, and it's 75 KB. That number doesn't include the Glaze app, which you need to run it.

It saves on its own, so there's no save button to forget. If your Mac restarts mid-task, it picks up where you were.

You will still forget to switch sometimes. For those days you can search recent tasks and history, rename tasks and adjust time entries. Fixing a missed switch should take seconds, not a rebuild of the day.

## What it doesn't do

Wolog is Mac only, and it won't run without the Glaze app. If you don't already have Glaze, that's one more thing to install for a small utility.

## Who it's for

Wolog is for anyone who fills in a timesheet from memory and hates doing it: developers, designers, freelancers.

If that's you, install the Glaze app first, then get Wolog from [its Glaze page](https://www.glaze.app/app/wolog-bDdnf8) with the "Open in Glaze" button.

Wolog is one of three small Mac apps I built with Glaze. I wrote about the other two in [I built three Mac apps with Glaze](/blog/i-built-three-mac-apps-with-glaze).
