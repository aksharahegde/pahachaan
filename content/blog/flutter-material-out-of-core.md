---
title: "Flutter 3.50 moves Material out of core"
description: Flutter 3.50 deprecates the Material and Cupertino libraries inside the SDK in favour of the material_ui and cupertino_ui packages. What dart fix does, what the compatibility bridge can't do, and how I'd migrate a small app.
path: /blog/flutter-material-out-of-core
published: 2026-12-05T12:00:00.000Z
category: engineering
cover: /blog/flutter-material-out-of-core.png
thumbnail: /blog/thumbnails/flutter-material-out-of-core.png
---

<img src="/blog/flutter-material-out-of-core.png" alt="Flutter 3.50 moves Material out of core: package:flutter/material.dart becomes package:material_ui">

The first line of most Flutter UI files is `import 'package:flutter/material.dart';`. As of Flutter 3.50, that line points at a deprecated library.

[CUA Companion](https://github.com/aksharahegde/browser-agent-companion), my Flutter menu-bar app for a remote browser agent, has 53 Dart files across `lib` and `test`. 21 of them import `package:flutter/material.dart`. None of them have been touched since June. So this is a post about a migration I haven't done yet, written from the [official guide](https://docs.flutter.dev/release/breaking-changes/material-ui-and-cupertino-ui) and the app's own code, with the parts I'd expect to bite marked as such.

### What changed

The short version, from the migration guide:

- **Flutter 3.44** froze contributions to Material and Cupertino inside the SDK.
- **Flutter 3.47** published `material_ui` and `cupertino_ui` 1.0 on pub.dev, matching the frozen framework code, so you could opt in early.
- **Flutter 3.50** formally deprecated the in-framework libraries.

The reason given is release cadence. Widget fixes were tied to quarterly SDK releases, and the packages are planned to ship weekly, with semver. It also moves the core toward a style-neutral widget set, which matters if you build your own design system.

The guide doesn't give a removal date. Deprecated means warnings for now, not a broken build.

<img src="/blog/flutter-material-out-of-core-timeline.svg" alt="Timeline: Flutter 3.44 freezes Material and Cupertino in the SDK, 3.47 publishes material_ui and cupertino_ui 1.0, 3.50 deprecates the in-framework libraries, and 3.50.2 fixes gen-l10n to use the new packages. No removal date announced">

*The 1.0 packages match the frozen SDK code, so the first migration is a rename, not a redesign.*

### The dart fix path

For an app, the migration is mostly mechanical:

```bash
dart fix --apply --code=migrate_design_widgets
flutter pub add material_ui   # if dart fix didn't add it
dart fix --apply              # second pass: import sorting and other fixes
```

The fix rewrites `package:flutter/material.dart` to `package:material_ui/material_ui.dart` and the Cupertino import to `package:cupertino_ui/cupertino_ui.dart`. Class names don't change. `Scaffold` is still `Scaffold`.

Except it isn't the same `Scaffold`. Dart treats the two libraries' classes as distinct types, even with identical names. That has one practical consequence for a small app: migrate every file in one go. CUA Companion keeps a `GlobalKey<ScaffoldMessengerState>` in one file and hands it to `MaterialApp` in another. If one file moves and the other doesn't, those are two different `ScaffoldMessengerState` types and the build fails. Running `dart fix` over the whole project avoids that by default.

### The compatibility bridge

The bridge exists for the case where your app has migrated but a dependency still imports the old library. You wrap your app in `MaterialUiCompatibilityBridge` inside `MaterialApp.builder`, and it injects theme and localization data into the tree so that legacy widgets calling `Theme.of(context)` or `MaterialLocalizations.of(context)` still find something.

CUA Companion already uses `builder`. It wraps every route in a transparent `Scaffold`, because the app draws its own glass panels. So the bridge would go around that:

```dart
return MaterialApp(
  title: 'CUA Companion',
  navigatorKey: appNavigatorKey,
  scaffoldMessengerKey: appScaffoldMessengerKey,
  theme: AppTheme.dark(),
  builder: (context, child) {
    // ignore: deprecated_member_use
    return MaterialUiCompatibilityBridge(
      child: Scaffold(
        backgroundColor: Colors.transparent,
        body: child,
      ),
    );
  },
  home: const MenuBarController(),
);
```

The bridge is deprecated on purpose. It's a migration tool, so it warns, and the guide tells you to silence the warning while you need it and delete it afterwards.

### What the bridge can't do

This is the section of the guide I'd read twice. The bridge only passes data down through context. It can't fix two things.

**Types in public APIs.** If a dependency's function takes or returns a `ColorScheme`, a `TextTheme` or a `FloatingActionButtonLocation` from the old library, you can't pass it the new one. Dart's type system won't let you, and no wrapper changes that. That dependency has to migrate first.

**Ancestor lookups.** Your `Material`, `Scaffold` and `ScaffoldMessenger` now come from `material_ui`. A legacy `InkWell`, `ListTile` or `TextField` inside a dependency looks for a legacy `Material` ancestor and doesn't find one. Legacy code calling `Scaffold.of` or `ScaffoldMessenger.of` fails the same way. The guide's workaround for `Material` is to wrap each legacy widget in a transparent legacy `Material`. For `Scaffold.of` and `ScaffoldMessenger.of` there's no workaround. You upgrade the dependency.

<img src="/blog/flutter-material-out-of-core-bridge.svg" alt="What the compatibility bridge covers. Covered: legacy widgets reading Theme.of and MaterialLocalizations.of from context. Not covered: legacy types in a dependency's public API, legacy InkWell or ListTile needing a legacy Material ancestor, and legacy Scaffold.of or ScaffoldMessenger.of calls. Release builds skip the debug assertions and fail on tap">

*The bridge passes data down. It can't make two different classes the same class.*

The warning in the guide that worries me most: these missing-ancestor checks are debug assertions. Release builds skip them. A broken widget often works until someone taps it, then throws "Null check operator used on a null value". So test migrated screens in debug mode, and tap things.

### The other direction

There's a mirror case the bridge doesn't help with at all. If your app is still on `package:flutter/material.dart` and you upgrade a dependency to a version that uses `material_ui`, that dependency's widgets can't see your theme or your localizations. Per the guide, they fall back to the default light Material 3 theme with no error, and anything calling `MaterialLocalizations.of` crashes.

This one is real for CUA Companion. It pins `hotkey_manager: ^0.2.3`. On pub.dev, `hotkey_manager` 0.4.1 lists `material_ui: ^1.11.0` as a dependency. The caret on a 0.x version keeps the app on 0.2, so nothing breaks today. But "bump the hotkey package" and "migrate the app" now have an order. The app only uses `hotkey_manager` to register shortcuts, not its widgets, so the risk is probably small. I'd still migrate the app first.

### Localizations

`flutter_localizations` no longer carries the Material and Cupertino delegates. They live in the packages, and one list covers all three:

```dart
MaterialApp(
  localizationsDelegates: GlobalMaterialLocalizations.delegates,
  // ...
);
```

If you use `flutter gen-l10n`, 3.50.0 and 3.50.1 still generate code against the deprecated delegates, and non-English locales can fail at runtime. The guide says 3.50.2 fixes it. If you localize, upgrade to at least 3.50.2 before migrating. CUA Companion doesn't use `flutter_localizations`, so this one skips it.

### Finding legacy imports in your dependencies

The question that decides whether you need the bridge is which packages in your tree still import the old libraries. After `flutter pub get`, the resolved package paths are in `.dart_tool/package_config.json`. A rough check:

```bash
jq -r '.packages[].rootUri' .dart_tool/package_config.json \
  | grep '^file://' | sed 's|^file://||' \
  | while read -r dir; do
      grep -rqE "package:flutter/(material|cupertino)\.dart" "$dir/lib" 2>/dev/null && echo "$dir"
    done
```

Ignore the Flutter SDK's own packages in the output. Anything else that shows up is a package to upgrade, or a reason to keep the bridge for now. I haven't run this on CUA Companion yet, so treat it as a sketch.

### My plan for CUA Companion

1. Upgrade Flutter to 3.50.2 or later.
2. Run the dependency check above. If nothing legacy shows up, skip the bridge.
3. `dart fix --apply --code=migrate_design_widgets`, then the second `dart fix` pass.
4. Run the existing tests, then click through every screen in a debug build: the overlay, sessions, workflows and settings, plus the snack bar path that goes through `appScaffoldMessengerKey`.
5. Only after that, bump `hotkey_manager` and the other leanflutter packages.

### What I haven't verified

I haven't run any of this. Everything about `dart fix`, the bridge and its limits comes from Flutter's migration guide. The 21-file count and the builder are from the repo. The `hotkey_manager` dependency is from pub.dev's metadata for 0.4.1, and I didn't check whether its widgets would actually misbehave in an unmigrated app.

The import line changes. The widgets don't. The hard part is everything that assumed they were the same class.
