---
title: "Next renewal date is harder than it looks"
description: The "renewing soon" banner in my subscription tracker was fifteen lines of date math, and three of its four branches were wrong. What went wrong, a version that rolls forward correctly, and a quieter bug in the spend totals.
path: /blog/next-renewal-date-is-harder-than-it-looks
published: 2027-02-04T12:00:00.000Z
category: engineering
cover: /blog/next-renewal-date-is-harder-than-it-looks.png
thumbnail: /blog/thumbnails/next-renewal-date-is-harder-than-it-looks.png
---

<img src="/blog/next-renewal-date-is-harder-than-it-looks.png" alt="Next renewal date: a subscription's first payment date rolled forward to the next occurrence, with month-end clamping">

A subscription tracker has one job that matters more than the rest: tell you what's about to charge you. Everything else, the categories, the payment methods, the spend chart, is nice to have. If the "renewing soon" list is wrong, the app is wrong.

In the autumn of 2024 I built [Subtrackfyi](https://github.com/aksharahegde/remindsub), a small Nuxt app on NuxtHub and Cloudflare D1 for tracking subscriptions. Rereading it now, the component that decides what's renewing soon is about fifteen lines, and most of them are wrong. Not in a subtle edge case either. For most subscriptions older than a month or two, it gives the wrong answer.

This post walks through what it does, why each branch fails, and a version that holds up. Along the way there's a second bug, in the spend totals, that only shows up when you run the query against a few rows by hand.

### What the alert does

Each subscription stores a `firstPaymentDate` and a `billingPeriod` of Weekly, Monthly or Yearly. There's no "next payment" column. The next date is derived on the client in `RenewalAlert.vue`, and anything due within three days shows up in a banner and a bottom sheet.

Here's the derivation:

```ts
const today = new Date();
const nextRenewalDate = new Date(subscription.firstPaymentDate);
switch (subscription.billingPeriod) {
  case "Weekly":
    nextRenewalDate.setDate(nextRenewalDate.getDate() + 7);
    break;
  case "Monthly":
    nextRenewalDate.setMonth(today.getMonth() + 1);
    break;
  case "Yearly":
    nextRenewalDate.setFullYear(today.getFullYear() + 1);
    nextRenewalDate.setMonth(today.getMonth() + 1);
    break;
}
const isRenewingSoon = nextRenewalDate <= threeDaysFromToday;
```

Storing the anchor date and deriving the next one is the right model. A stored "next date" has to be advanced by something every cycle, and a derived one can't go stale. The problem is entirely in how it's derived.

### Three bugs in one switch

**Weekly adds seven days once.** It takes the first payment date and adds a week. For a subscription that started last year, that lands last year too, which is always before "three days from now". So every weekly subscription older than a week is permanently renewing soon.

**Monthly keeps the original year.** `setMonth(today.getMonth() + 1)` changes the month and leaves the year where the first payment was. A plan that started in March 2023, checked in December 2026, becomes January 2024, because month 12 rolls over into the year after 2023, not the year after today. It's in the past, so it's always renewing soon. It's only right for subscriptions that started this year, and even then it picks next month whether or not this month's payment has happened yet.

**Yearly overshoots.** It sets the year to next year and then the month to next month. A plan that renews on December 16, checked on December 14, should be two days away. The code returns January 16, 2028. Yearly subscriptions never alert, which is the opposite failure, and the worse one for the most expensive plans.

Here's what the original code returns next to what it should, for a few dates. Each "today" is pinned so the table doesn't depend on when you read it:

| First payment | Period | Today | Original | Correct |
|---|---|---|---|---|
| 2023-03-10 | Monthly | 2026-12-14 | 2024-01-10 | 2027-01-10 |
| 2025-06-03 | Weekly | 2026-12-14 | 2025-06-10 | 2026-12-15 |
| 2025-12-16 | Yearly | 2026-12-14 | 2028-01-16 | 2026-12-16 |
| 2026-01-31 | Monthly | 2026-02-10 | 2026-03-31 | 2026-02-28 |

<img src="/blog/next-renewal-date-is-harder-than-it-looks-timeline.svg" alt="Timeline from 2023 to 2028 for a monthly plan started March 10, 2023 and a yearly plan renewing December 16, checked on December 14, 2026. The original monthly result lands in January 2024, far in the past, so it always alerts. The original yearly result lands in January 2028, so it never alerts. The correct dates sit just after today.">

*Two ways to miss "today": land in the past and alert forever, or overshoot and never alert.*

### Month overflow, the bug everyone writes

The last row of that table is a different problem. Even if the year were right, `setMonth` on the 31st doesn't do what you'd hope. JavaScript doesn't clamp, it overflows. January 31 with the month set to February becomes "February 31", which is March 3, or March 2 in a leap year.

The usual workaround makes it worse. If you advance a date by repeatedly adding a month to the previous result, the day drifts and never comes back: January 31, March 3, April 3, May 3. A subscription billed on the 31st needs every step computed from the original anchor, with the day clamped to the last day of the target month. That gives February 28 or 29, then March 31 again.

Yearly has the same issue once every four years. A plan started on February 29 renews on February 28 in non-leap years, at least by the rule I'd pick. Some billing systems use March 1. Either way it's a rule you have to choose, not something `Date` decides for you.

### A version that rolls forward

What the component needed is "the first occurrence of this schedule on or after today", computed from the anchor:

```ts
type Period = "Weekly" | "Monthly" | "Yearly";
const DAY = 86_400_000;
const utcDay = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());

function addMonthsClamped(anchor: Date, months: number): Date {
  const y = anchor.getFullYear();
  const m = anchor.getMonth() + months;
  const lastDay = new Date(y, m + 1, 0).getDate();
  return new Date(y, m, Math.min(anchor.getDate(), lastDay));
}

export function nextRenewal(first: Date, period: Period, today: Date): Date {
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  if (utcDay(first) >= utcDay(start)) return first;

  if (period === "Weekly") {
    const weeks = Math.ceil((utcDay(start) - utcDay(first)) / DAY / 7);
    return new Date(first.getFullYear(), first.getMonth(), first.getDate() + weeks * 7);
  }

  const step = period === "Monthly" ? 1 : 12;
  const monthsApart =
    (start.getFullYear() - first.getFullYear()) * 12 + start.getMonth() - first.getMonth();
  const n = Math.floor(monthsApart / step) * step;
  const next = addMonthsClamped(first, n);
  return utcDay(next) < utcDay(start) ? addMonthsClamped(first, n + step) : next;
}
```

A few decisions are baked in. Everything works on calendar days, not timestamps, so a 9 a.m. "today" doesn't skip a renewal that's due at midnight. Day counts go through `Date.UTC`, so a daylight-saving change can't make a week look an hour short. A first payment in the future is its own next renewal. Every month step comes from the anchor, so the 31st stays the 31st whenever the month has one.

The "renewing soon" check then becomes a day difference: `utcDay(next) - utcDay(start) <= 3 * DAY`.

The four rows in the table above, plus a leap-day yearly case, a same-day case and a future start date, are worth keeping as a test. I'd run them under two or three `TZ` values, since the original bug class is exactly the kind that passes in one timezone and fails in another.

### The totals had their own quiet bug

The monthly spend chart has its own query, and it has a subtler problem. It groups active subscriptions by the month of their first payment and computes a running total with a window function:

```sql
SUM(amount) OVER (
  ORDER BY strftime('%Y-%m', datetime(first_payment_date, 'unixepoch'))
  ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
)
-- ... GROUP BY strftime('%Y-%m', ...)
```

Window functions run after `GROUP BY`. By that point, `amount` isn't a column of individual rows anymore. It's a bare column in a grouped query, and SQLite fills it with a value from one arbitrary row in each group. So if two subscriptions started in the same month, the running total only counts one of them.

It's easy to see with three rows in an in-memory database: 100 and 200 in January, 50 in February. The query as written returns 100 for January and 150 for February. Wrapping the aggregate fixes it. `SUM(SUM(amount)) OVER (ORDER BY month)` sums each group first, then runs the window over the group totals, giving 300 and 350.

<img src="/blog/next-renewal-date-is-harder-than-it-looks-window.svg" alt="Three subscriptions, 100 and 200 starting in January and 50 in February. GROUP BY month leaves a bare amount column that takes one row's value per group, so SUM(amount) OVER gives 100 then 150. SUM(SUM(amount)) OVER sums each group first and gives 300 then 350.">

*A window over grouped rows sees groups, not the rows inside them.*

The chart never looked broken, which is the dangerous part. A line that goes up and to the right looks plausible whether it's counting every subscription or one per month.

### What I didn't solve

Even the fixed version leaves real gaps:

- **Which calendar day a timestamp means.** `firstPaymentDate` is stored as a Unix timestamp. Whether that's the 10th or the 11th depends on the timezone that created it and the one reading it. Storing a plain `YYYY-MM-DD` date would remove the question.
- **Cancellations and price changes.** There's a `subscription_history` table with a comment saying it's for the chart later. Nothing writes to it yet, so the spend total assumes every active plan has cost the same since day one.
- **Reminders only exist when the app is open.** The schema has a `notification_settings` table for Discord, Telegram and Slack webhooks, and the README lists those integrations as a TODO. No code sends anything.

The repo is public under MPL-2.0. The subtrak.fyi domain it points to no longer resolves, so these fixes are notes for whoever forks it, including a future me.

Dates in a calendar app are never "just add one month". They're a rule about which day you mean, and the code has to say it out loud.
