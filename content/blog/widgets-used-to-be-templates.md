---
title: "Widgets used to be templates. Now you describe them."
description: Forty years of widgets, from Mac desk accessories to WidgetKit timelines, and what changes now that Claude and Nothing let you build a Home Screen widget from a prompt.
path: /blog/widgets-used-to-be-templates
published: 2026-12-15T12:00:00.000Z
category: ai
cover: /blog/widgets-used-to-be-templates.png
thumbnail: /blog/thumbnails/widgets-used-to-be-templates.png
---

<img src="/blog/widgets-used-to-be-templates.png" alt="Describe a widget: from desk accessories to prompt-built Home Screen widgets">

### The widget you wanted never existed

For almost two decades, a widget was something a developer decided you needed. Someone anticipated what you would want to see, coded a fixed layout, and shipped it in an app update. If your need matched their guess, great. If it didn't, you were out of luck.

Think of the small, specific things nobody builds for you: a scoreboard for a niche hobby, a countdown tied to the three tasks left before your launch, or your next meeting with a short brief and a Join button sitting next to it. Each of those is trivial to describe and annoying to find. You browse an app store, install a single-purpose utility, and accept whatever layout it ships with.

That changed this week. On December 14, 2026, Anthropic launched custom Home Screen widgets in Claude, and Nothing has been building its own AI widget studio, Essential Apps, for Nothing OS. In both cases the widget stops being a pre-built template. It becomes a small, prompt-generated app shaped around one person's workflow. You describe the layout, connect a data source, and place it on your Home Screen.

To see why that is a bigger shift than it sounds, it helps to look at where widgets came from.

### Forty years of widgets, in eight steps

The idea of a widget is older than the smartphone by more than two decades. Here is how it moved from the desktop to the Home Screen, and now into a prompt.

#### 1984: Macintosh Desk Accessories

The original Mac OS shipped Desk Accessories (DAs): tiny helpers like a calculator, an alarm clock and a note pad that ran alongside your full application. They were the first taste of "a small tool that lives next to your real work."

<img src="/blog/widgets-used-to-be-templates-mac-desk-accessories.png" alt="Note Pad, Alarm Clock, Puzzle and Calculator desk accessories on the original Macintosh">

*Note Pad, Alarm Clock, Puzzle and Calculator desk accessories on the original Mac. Image: Macworld, January 1984, via GUIdebook.*

#### 2003: Konfabulator (later Yahoo! Widgets)

Konfabulator arrived in February 2003 with a JavaScript and XML runtime. It let Mac users, and later Windows users, float lightweight weather, clock and stock widgets directly on the desktop.

<img src="/blog/widgets-used-to-be-templates-konfabulator.jpg" alt="Konfabulator weather, moon and clock widgets floating on a Windows desktop">

*Konfabulator running on Windows. Image: Softpedia.*

#### 2005: Apple Dashboard in Mac OS X 10.4 Tiger

Apple formalised desktop widgets with Dashboard, an overlay of HTML, CSS and JavaScript mini-apps you summoned with a keystroke. If you were a web developer at the time, this was the moment widgets started to look like something you could build yourself.

<img src="/blog/widgets-used-to-be-templates-dashboard-tiger.jpg" alt="Mac OS X Tiger Dashboard overlay with calculator, clock, calendar and weather widgets">

*Mac OS X Tiger with Dashboard open. Image: 512 Pixels macOS Screenshot Library; software by Apple.*

#### 2009: Android 1.5 Cupcake

In April 2009, Android Cupcake put widgets on the mobile Home Screen for the first time. Calendar, music and third-party widgets showed live information without opening the app.

<img src="/blog/widgets-used-to-be-templates-android-cupcake.jpg" alt="Android 1.5 Home Screen with a Google Search bar and a Wiktionary word-of-the-day widget">

*The Wiktionary home screen widget on Android 1.5. Image: Google, from the Android Developers Blog post introducing home screen widgets.*

#### 2020: iOS 14 and WidgetKit

Apple kept widgets tucked inside the Today View from iOS 8 onwards. With iOS 14 it changed course: SwiftUI-based Home Screen widgets and Smart Stacks.

<img src="/blog/widgets-used-to-be-templates-ios-14.jpg" alt="iPhone running iOS 14 with clock, activity, photo and music widgets on the Home Screen">

*The new Home Screen and widgets in iOS 14. Image: Apple Newsroom.*

#### 2022–2023: Live Activities and interactive widgets

iOS 16 took widgets to the Lock Screen and Dynamic Island with Live Activities, which show real-time progress. iOS 17 added App Intent-powered buttons and toggles, so you could act on a widget without launching its app.

<img src="/blog/widgets-used-to-be-templates-live-activity.jpg" alt="iPhone Lock Screen with a Nike Run Club Live Activity showing distance and time">

*A Lock Screen Live Activity showing Nike Run Club workout progress in iOS 16. Image: Apple Newsroom.*

#### 2023–2024: Nothing OS 2.0 and 3.0

Nothing made widgets part of its hardware and software identity: dot-matrix typography, placement on the Lock Screen and Always-On Display, and Shared Widgets between friends.

#### 2026: The generative widget era

Nothing rebuilt its AI widget builder, Essential Apps, for Nothing OS 5.0. On December 14, 2026, Anthropic launched Claude-generated custom Home Screen widgets for iOS and Android.

<img src="/blog/widgets-used-to-be-templates-claude-meeting.png" alt="A Claude-generated widget showing a budget review meeting in 24:56, a short brief and a Join button">

*A Claude "next meeting" widget with a Join button. Image: Anthropic, from Make your own phone widgets with Claude.*

<img src="/blog/widgets-used-to-be-templates-essential-apps.jpg" alt="Nothing Essential Apps banner showing a prompt box generating a widget">

*The Essential Apps banner. Image: Nothing, via the Nothing Community post.*

### Four architectural shifts

The timeline is more interesting when you read it as architecture. Each era fixed the previous one's biggest problem.

1. **Floating desktop toys (1984–2008).** Early widgets were miniature web pages or scripted overlays running in the background. Dashboard made them visually expressive, but they consumed a lot of RAM and battery. That made them a poor fit for early phones.
2. **Always-live mobile views (2009–2019).** Android's AppWidget model put glanceable information right on the Home Screen and started a golden age of weather, clock and toggle widgets. The cost was unrestricted background updates, which hurt battery life, and a fragmented look across third-party apps.
3. **Timeline-driven, interactive sandboxes (2020–2025).** Apple's WidgetKit solved the battery problem by banning continuous background execution. Instead, the app hands the OS archived SwiftUI timeline entries, and the OS swaps them in at scheduled intervals. AppIntents and ActivityKit later brought back interactivity (buttons and toggles) and real-time tracking (Live Activities) without giving up that efficiency.
4. **Prompt-generated, agentic surfaces (2026 onwards).** Instead of shipping fixed layouts, AI platforms now generate the widget UI from natural language. They wire it to personal connectors or native OS APIs, and let a model summarise or answer questions right on the Home Screen.

The first three shifts changed how widgets run. The fourth changes who designs them.

Today that leaves five broad kinds of widget:

| Type | What it's for | Interaction | How it updates | Examples |
| --- | --- | --- | --- | --- |
| Static / glanceable | One key metric or status | Tap to open the app | Periodic timeline or scheduled refresh | Weather, battery, step counter |
| Interactive | Quick actions without opening the app | Buttons, toggles, direct controls | Event-driven through OS intents | To-do check-offs, smart home switches, play/pause |
| Live / ephemeral | An active, time-bound event | Expandable views and action buttons | Push notifications or active session state | Ride ETA, food delivery, live scores, workouts |
| Contextual / smart | The right widget at the right time | Swipeable stack rotation | On-device ML or rotation heuristics | Smart Stack showing calendar at 9 AM, fitness at 6 PM |
| AI-generated / dynamic | Bespoke mini-apps built without code | Scrollable lists, typed questions, or custom buttons (varies by OS) | Background agent or connector sync, roughly every 15–60 min | Claude meeting-prep card, an F1 tracker in Nothing Essential Apps |

### How Claude's widgets work

The beta that shipped on December 14, 2026 lets Claude Pro, Max and Ultra subscribers generate personal Home Screen widgets straight from a conversation. It works on iOS and iPadOS 26.4 and later, and on Android 12 and later.

#### Creating one

You open the Claude app, either in a chat or from the widget templates in Settings, and describe two things: what data you want and how it should look. If the layout or styling is off on the first try, you keep talking until it's right, then pin it. The examples Anthropic shows:

- **Meeting prep:** your next calendar event, a short brief of what you need to know, and a Join button.
- **Launch countdown:** days left until a target date, plus a checklist of the remaining tasks.
- **Retro scoreboard:** wins and losses (pickleball, in their example) in a custom retro style.
- **Store orders (Android):** a scrollable list of orders from a connected spreadsheet, where you can type a question to Claude inside the widget.

#### What's under the hood

- **One connector per widget.** With your permission, each widget can use one linked app connector or approved websites, and Claude extracts or summarises what matters. Most health and finance connectors are excluded during the beta.
- **Background refresh on a budget.** Widgets update even when the app is closed, roughly every 15 to 60 minutes. If you don't open Claude for seven days, background updates pause until you do. Creating widgets and refreshing them both count toward your plan's usage limits.
- **Android gets more.** Android's widget architecture allows richer native controls, so Android users get scrollable lists, typing inside the widget and automatic wallpaper colour matching. On iOS, you add the widget the standard WidgetKit way (Edit > Add Widget > Claude) and interact through taps and buttons.

That last point is the part I find most telling as a developer. The same prompt produces a different widget depending on what the host OS lets it do. The model designs the interface, but the platform still sets the ceiling.

### How iOS and Nothing got here

Claude isn't building on a blank slate. The two platforms it shares the stage with took very different routes.

#### iPhone: glanceable, relevant, personalisable

Apple's WidgetKit rests on three design pillars: glanceable, relevant and personalisable. Widgets don't run freely in the background. iOS archives SwiftUI views ahead of time and manages reload budgets to protect battery life.

- **One extension, many surfaces.** A single WidgetKit extension adapts across the Home Screen, the Lock Screen (monochrome accessory widgets), StandBy while charging, Smart Stacks that rotate by time and location, CarPlay, Apple Watch complications, the macOS desktop (including remote iPhone widgets) and visionOS spatial frames.
- **Adaptive styling.** Clear and Tinted Home Screen modes swap widget backgrounds for translucent Liquid Glass materials so they blend into your wallpaper.
- **Live Activities.** Built on ActivityKit rather than timelines, they stay on the Lock Screen and Dynamic Island for up to eight hours and stream progress for deliveries, rides or workouts via push updates.
- **Interactive controls.** Since iOS 17, buttons and toggles run lightweight AppIntent actions, so you can tick off a task or switch a light without opening the app.

#### Nothing: widgets as identity

Android had widgets first, but most phone makers treated them as an afterthought. The result was a patchwork of clashing third-party styles. Nothing turned widgets into the centrepiece of its software.

- **One visual language.** From Nothing OS 1.0 onwards, clocks, weather, pedometers, compasses and quick-look cards share monochrome palettes, red accents and dot-matrix type. Many support swipeable layers and run on the Home Screen, Lock Screen and Always-On Display.
- **Shared Widgets (Nothing OS 3.0).** In late 2024, two Nothing Phone users could link a square Photo Widget across their screens and send live sticker reactions, without opening a messaging app.
- **Essential Apps.** A no-code AI widget studio. You type or speak a prompt, optionally with reference images, and get a 2×2, 2×4 or 2×5 widget that can use Calendar, Contacts, Camera and Gallery or pull live web data like sports scores. It's in closed beta, with a full Nothing OS 5.0 rollout targeted for Q1 2027 alongside a relaunched Playground marketplace. Early testers report hardware-tier limits, such as a two-widget cap on devices other than the Phone (3).

### The trade-offs

Generated widgets are not free, and the constraints are worth knowing before you fill a Home Screen with them.

- **Refresh costs usage.** Every background refresh counts toward your plan's limits, as does creating the widget. A widget that updates every 15 minutes is a small, recurring spend you don't see.
- **Freshness is approximate.** A 15 to 60 minute refresh window is fine for a meeting brief or a countdown. It is not a live score, which is still Live Activities territory.
- **It goes stale if you go quiet.** Skip the Claude app for seven days and background updates pause.
- **One source per widget.** A single connector keeps things simple, but it rules out the "combine three apps into one card" widget that would be the most useful.
- **Some data is off limits.** Most health and finance connectors are excluded in the beta.
- **The platform still decides.** iOS users get taps and buttons; Android users get scrolling and typing. On Nothing, the hardware tier caps how many generated widgets you get.

None of these are deal-breakers. They are the same story the timeline tells: every widget era has been a negotiation between what users want on screen and what the battery, the OS and now the usage budget will allow.

### Where this is heading

Four directions look likely from here.

1. **Just-in-time widgets.** Instead of 20 permanent widgets cluttering your screen, the OS spawns temporary ones when you need them. A boarding pass and a local transit widget appear on the morning of your flight and disappear once you check into your hotel.
2. **Agentic Home Screens.** Claude's Android order widget, where you type a question inside the widget, already blurs the line between a widget and a chat. Widgets become small, specialised agent endpoints where you ask a follow-up or approve an action without opening an app.
3. **Pressure on utility apps.** Paid widget packs and single-purpose trackers (countdowns, habit trackers, simple scoreboards) are hard to justify when you can prompt an ad-free equivalent in about 30 seconds.
4. **OS-native builders versus cross-platform AI.** The real fight is over who owns this layer. Hardware makers can build it natively, as Nothing is doing with Essential Apps and Apple or Google may do with their own system tools. Or a cross-platform assistant like Claude becomes the widget engine that follows you across every device you own.

For forty years, a widget was a small window into an app somebody else built. It's turning into a small app you build yourself, just by describing it. I'm curious which of these four plays out first. If you've made a widget you actually kept on your Home Screen, I'd like to see it.
