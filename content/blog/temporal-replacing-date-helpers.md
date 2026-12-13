---
title: "Temporal is on by default: replacing date helpers"
description: Node 26 and Chrome 144 ship Temporal without a flag. Here are the Date and date-fns patterns I'd replace first, what each one turns into, and where support still has gaps.
path: /blog/temporal-replacing-date-helpers
published: 2027-03-16T12:00:00.000Z
category: engineering
cover: /blog/temporal-replacing-date-helpers.png
thumbnail: /blog/thumbnails/temporal-replacing-date-helpers.png
---

<img src="/blog/temporal-replacing-date-helpers.png" alt="Temporal replacing date helpers: pick the type, then replace Date patterns one by one">

Every post on this blog has a `published` field like `2027-03-16T12:00:00.000Z`. The page formats it with VueUse's `useDateFormat`, which uses the local time of whatever runs it. Noon UTC is the same calendar day from UTC−11 to UTC+11. In Auckland, which is UTC+12 or +13, it's already past midnight. So a reader in New Zealand gets told a post was published the day after I published it.

Nobody has complained. But it's a good example of the real problem with `Date`: it only has one idea, a moment in time, and we keep using it for things that aren't moments. A publish date is a calendar date. It doesn't have a time zone.

[Temporal](https://tc39.es/proposal-temporal/docs/) fixes that by giving each idea its own type. As of Node 26 it's on by default, so you can start replacing helpers without a dependency on the server. This is how I'd go about it.

### Where it runs now

The [Node 26.0.0 release](https://nodejs.org/en/blog/release/v26.0.0) says it plainly: "The Temporal API is now enabled by default in Node.js 26." Chrome shipped it in [Chrome 144](https://web.dev/blog/web-platform-01-2026), and Edge follows Chrome. Firefox got there first, in 139.

Safari is the gap. When I checked [caniuse](https://caniuse.com/temporal) in December 2026, desktop Safari had it from 27.3, and Safari on iOS had no supported version listed. For server code on Node 26 you can use it today. For browser code you still need a polyfill, such as [`temporal-polyfill`](https://www.npmjs.com/package/temporal-polyfill) or `@js-temporal/polyfill`, or a feature check, at least until iOS ships.

Every snippet below runs as-is on Node 26.15.

### Pick the type before you write code

Most of a Temporal refactor is deciding what a value actually is. Once you know, the method names mostly follow.

<img src="/blog/temporal-replacing-date-helpers-types.svg" alt="Choosing a Temporal type: an exact moment such as a log timestamp is a Temporal.Instant; a moment that a person experiences in a place, such as a meeting, is a Temporal.ZonedDateTime; a calendar date with no time, such as a birthday or publish date, is a Temporal.PlainDate; Date maps only to Instant">

*`Date` only ever meant the first box. Most bugs come from using it for the other two.*

- **`Temporal.Instant`**: an exact moment. Log timestamps, `created_at` columns, anything you'd store in UTC.
- **`Temporal.ZonedDateTime`**: a moment plus the place it's experienced. A meeting at 9am in Bengaluru. This is the one that knows about DST.
- **`Temporal.PlainDate`**: a date on a calendar, no time, no zone. Birthdays, due dates, and my `published` field.

There are more (`PlainTime`, `PlainDateTime`, `PlainYearMonth`, `Duration`), but those three cover most app code.

### Pattern 1: date-only strings

This is the one that bites first. A date-only ISO string is parsed as UTC midnight by `Date`, then shown in local time:

```js
// in New York
new Date("2026-03-15").toString();
// "Sat Mar 14 2026 20:00:00 GMT-0400"
```

In anything west of UTC, that's the day before. date-fns' `parseISO` reads the same string as local midnight instead, which is better but still turns a date into a moment.

```js
Temporal.PlainDate.from("2026-03-15").toString(); // "2026-03-15"
```

A `PlainDate` has no time and no zone, so there's nothing to shift.

### Pattern 2: adding months

`setMonth` lets the day overflow into the next month:

```js
const d = new Date(2026, 0, 31);
d.setMonth(d.getMonth() + 1);
d.toDateString(); // "Tue Mar 03 2026"
```

Temporal clamps by default, which is what date-fns' `addMonths` does too, and lets you ask for an error when clamping would be wrong, like billing on a fixed day:

```js
const jan31 = Temporal.PlainDate.from("2026-01-31");
jan31.add({ months: 1 }).toString(); // "2026-02-28"
jan31.add({ months: 1 }, { overflow: "reject" }); // throws RangeError
```

Every Temporal object is immutable, so there's no `setX` that changes the original. That alone removes a class of "who mutated my date" bugs.

### Pattern 3: days between, and why a day isn't 24 hours

The usual helper divides milliseconds by `86_400_000` and rounds. `until` gives you a `Duration` instead:

```js
const a = Temporal.PlainDate.from("2026-03-01");
const b = Temporal.PlainDate.from("2026-04-15");
a.until(b).days; // 45
a.until(b, { largestUnit: "months" }).toString(); // "P1M14D"
```

Where it really matters is around DST. In New York, clocks moved forward on March 8, 2026:

```js
const z = Temporal.ZonedDateTime.from("2026-03-07T12:00[America/New_York]");
z.add({ days: 1 }).toString();  // "2026-03-08T12:00:00-04:00[America/New_York]"
z.add({ hours: 24 }).toString(); // "2026-03-08T13:00:00-04:00[America/New_York]"
```

"Same time tomorrow" and "24 hours from now" are different questions, and only a zoned type can tell them apart. With `Date` you'd have to know that and do it by hand.

### Pattern 4: comparing and sorting

This is the change most likely to break working code. `Date` objects compare with `<` and `>` because `valueOf()` returns a number. Temporal objects refuse:

```js
const x = Temporal.PlainDate.from("2026-01-10");
const y = Temporal.PlainDate.from("2026-03-15");
x < y;
// TypeError: Do not use Temporal.PlainDate.prototype.valueOf;
// use Temporal.PlainDate.prototype.compare for comparison.
```

Use the static `compare`, which also drops straight into `sort`:

```js
dates.sort(Temporal.PlainDate.compare);
Temporal.PlainDate.compare(x, y) < 0; // true
```

This site has exactly this pattern. The sitemap handler finds the newest post per category with `d > newest.get(p.category)!`. With `Date` that works. Swap in Temporal objects without touching that line and it throws. That's good, since it fails loudly instead of quietly, but search for `<` and `>` on dates before you change types.

<img src="/blog/temporal-replacing-date-helpers-patterns.svg" alt="Before and after table: new Date with a date-only string becomes Temporal.PlainDate.from; setMonth becomes add months with clamping; millisecond division becomes until; comparison operators become the static compare; toLocaleDateString becomes toLocaleString; Date objects at boundaries convert with toTemporalInstant and epochMilliseconds">

*Six swaps that cover most date helpers. The comparison one is the only one that throws if you forget it.*

### Pattern 5: formatting and the edges

Formatting goes through `Intl`, like `Date`:

```js
Temporal.PlainDate.from("2026-03-15")
  .toLocaleString("en-IN", { dateStyle: "medium" }); // "15 Mar 2026"
```

For anything fancier, like VueUse's `"Do MMMM YYYY"` with its ordinal suffix, you'll still be writing a small formatter or keeping the library for that one job.

At the boundaries, where a library or a database driver hands you a `Date`, convert once and move on:

```js
const inst = new Date("2026-03-15T10:00:00Z").toTemporalInstant();
inst.toZonedDateTimeISO("Asia/Kolkata").toString();
// "2026-03-15T15:30:00+05:30[Asia/Kolkata]"

new Date(inst.epochMilliseconds); // back to Date for code that needs it
```

`JSON.stringify` writes Temporal values as ISO strings (`{"d":"2026-03-15"}`), but nothing parses them back automatically. You have to call `from` on the way in, which is honestly how it should be.

### Applying it here

If I did this refactor on this site, the change would be mostly about types, not methods. `published` is a calendar date, so it would be read as `Temporal.PlainDate.from(published.slice(0, 10))` and formatted without ever going through a time zone. That fixes the Auckland problem without touching the frontmatter. The RSS feed's `toUTCString()` and the sitemap's `lastmod` want real moments, so they would use `Temporal.Instant.from(published)`, and the sitemap comparison becomes `Temporal.Instant.compare`.

The server side runs where Temporal exists today. The page components render in the browser too, so that part waits on iOS or a polyfill.

### What I haven't done

I haven't made these changes to the site yet. The snippets are checked on Node 26.15, not in Safari. I also didn't verify TypeScript support in detail: this repo is on TypeScript 5.9, which doesn't ship Temporal types, and newer versions and the polyfills each have their own way of adding them, so check what your setup expects before relying on autocomplete.

`Date` was one type doing three jobs. Temporal makes you say which job you meant.
