---
title: "Mass assignment in a Nuxt server route over Supabase"
description: An old journaling side project scoped every read to the signed-in user, then spread the raw request body into its insert. What that one spread lets a client set, and why the server route isn't the real boundary anyway.
path: /blog/mass-assignment-in-nuxt-server-routes
published: 2027-02-07T12:00:00.000Z
category: engineering
cover: /blog/mass-assignment-in-nuxt-server-routes.png
thumbnail: /blog/thumbnails/mass-assignment-in-nuxt-server-routes.png
---

<img src="/blog/mass-assignment-in-nuxt-server-routes.png" alt="Mass assignment: a Nuxt server route spreads readBody into a Supabase insert, so every field in the request body reaches the notes table">

This is the whole create route from an old project of mine:

```ts
const body = await readBody(event);
const payload = {
  ...body,
  user_id: user.id,
};
const { data, error } = await client.from("notes").insert([payload]).select();
```

It looks careful. It checks the user, and it sets `user_id` from the session instead of trusting the client. But the order of those two lines is the only thing holding it together, and everything else in the request body goes straight into the table.

The name for this is mass assignment. OWASP folded it into [API3:2023, Broken Object Property Level Authorization](https://api-security.owasp.org/editions/2023/en/0xa3-broken-object-property-level-authorization), and the advice there is short: "avoid using functions that automatically bind a client's input into code variables". An object spread is exactly that kind of function, just with fewer characters.

### The app

[mymemoirs](https://github.com/aksharahegde/mymemoirs) was a journaling app: Nuxt 3, `@nuxtjs/supabase` for auth and data, daisyUI, and an Editor.js block editor. It lived for five days, from August 11 to August 16, 2023, across five commits. The README is still the default Nuxt starter.

It has four server routes. `GET /api/note` lists your notes, `GET /api/note/:id` fetches one, `POST /api/note` creates one, and `/api/me` logs the user and returns an empty object. The notes pages call the two GET routes. Nothing in the UI calls the POST route yet, because the editor never got a save button.

That doesn't make the route harmless. A Nitro server route is a public HTTP endpoint the moment it's deployed. Anyone with a session cookie can call it with `curl`, whether or not a button exists.

### What the read routes get right

The read side is better than I expected from a five-day project. Each route resolves the user with `serverSupabaseUser(event)`, refuses if there isn't one, and filters by owner:

```ts
const { data, error } = await client
  .from("notes")
  .select()
  .eq("user_id", user?.id)
  .eq("id", id);
```

Asking for someone else's note id returns `null`, not their note. The single-note route also validates the id before touching the database:

```ts
const id = parseInt(event?.context?.params?.id) as number;
if (!Number.isInteger(id)) {
  throw createError({ statusCode: 400, statusMessage: "ID should be an integer" });
}
```

One small catch: `parseInt` is lenient. `parseInt("12abc")` is `12`, and `Number.isInteger(12)` is true, so `/api/note/12abc` quietly becomes note 12. It's harmless here because the result is still an integer and still scoped to the user, but `Number(id)` would reject it.

### What the spread lets through

Here is what the create route does with a body that has extra fields. I ran this in Node, with the same object shape:

```js
const user = { id: "u-me" };
const body = {
  title: "t",
  content: "c",
  id: 1,
  created_at: "2001-01-01",
  user_id: "u-other",
};
console.log({ ...body, user_id: user.id });
// { title: 't', content: 'c', id: 1, created_at: '2001-01-01', user_id: 'u-me' }
```

`user_id` is overwritten because it comes after the spread. Swap those two lines in a refactor and a client can write notes as anyone. Everything else survives as sent.

<img src="/blog/mass-assignment-in-nuxt-server-routes-spread.svg" alt="The request body fields title, content, id, created_at and user_id flow through the object spread. user_id is replaced by the session user id; title, content, id and created_at pass through unchanged into the notes insert">

*The spread forwards every key. Only the one written after it is controlled by the server.*

### What a client can actually set

I don't have the schema. The `notes` table was created in the Supabase dashboard and never made it into the repo. From the pages I know it has at least `id`, `user_id`, `title`, `content`, `category` and `created_at`. So these are the effects I'd expect, not ones I've observed:

- **`created_at`.** A client can backdate or future-date its own entries. For a journal, the date is half the point. The list route orders by it, and the note page displays it.
- **`id`.** This depends on how the column was defined. Postgres' [CREATE TABLE docs](https://www.postgresql.org/docs/current/sql-createtable.html) say that for `GENERATED BY DEFAULT AS IDENTITY`, "the user-specified value takes precedence". An explicit id doesn't advance the sequence, so a client that inserts id 500 leaves a trap: when the sequence reaches 500 on its own, the next normal insert fails with a duplicate key error, for whichever user happens to hit it. `GENERATED ALWAYS` rejects the explicit value instead.
- **Any column added later.** This is the one that matters most. If I'd added an `is_public` flag for sharing, or a `deleted_at` for soft deletes, the create route would have accepted it from the client on the same day, without a single line changing.

You can check the `id` behaviour yourself in any Postgres:

```sql
create table t (id int generated by default as identity primary key, v text);
insert into t (id, v) values (1, 'explicit');  -- accepted
insert into t (v) values ('default');          -- sequence hands out 1: duplicate key error
```

### The route isn't the only door

There's a bigger problem with treating the server route as the security boundary. With `@nuxtjs/supabase`, the Supabase URL and anon key are shipped to the browser. They have to be, because the login page calls `supabase.auth.signInWithOtp()` from the client. Anyone signed in can take that key and their session token and talk to the `notes` table directly through Supabase's REST API, skipping my routes entirely.

What stops them is row-level security, not my `.eq("user_id", user?.id)`. `serverSupabaseClient` runs queries as the signed-in user, so RLS applies to the server routes too. The module's docs contrast it with [`serverSupabaseServiceRole`](https://supabase.nuxtjs.org/services/serversupabaseservicerole), which they describe as having "super admin rights that can bypass your Row Level Security". mymemoirs never uses the service role, which is the right call.

<img src="/blog/mass-assignment-in-nuxt-server-routes-doors.svg" alt="Two paths to the notes table. One goes from the browser through the Nuxt server route, which filters by user_id. The other goes from the browser straight to the Supabase REST API with the public anon key. Both pass through row-level security, which is the only check on both paths">

*Two ways in. Only RLS sits on both.*

Whether `notes` actually has RLS enabled, I can't tell. The policies, like the schema, only existed in a dashboard. If it didn't, the careful filtering in the read routes was decoration, and any signed-in user could read every note through the REST API.

### The fix

In the route, name the fields you accept. h3 added `readValidatedBody` in [v1.8.0](https://github.com/h3js/h3/releases/tag/v1.8.0), released August 15, 2023, the same week as this project. A schema makes the allowlist explicit:

```ts
import { z } from "zod";

const NoteInput = z.object({
  title: z.string().min(1).max(200),
  content: z.string().max(100_000),
  category: z.string().max(50).optional(),
});

export default defineEventHandler(async (event) => {
  const user = await serverSupabaseUser(event);
  if (!user) throw createError({ statusCode: 401, statusMessage: "Unauthenticated" });

  const input = await readValidatedBody(event, NoteInput.parse);
  const client = await serverSupabaseClient(event);
  const { data, error } = await client
    .from("notes")
    .insert({ ...input, user_id: user.id })
    .select();
  // ...
});
```

The spread is still there, but now it spreads an object whose keys I chose. Zod strips unknown keys by default, so `id` and `created_at` never reach the insert.

In the database, enable RLS and add an insert policy with `with check (auth.uid() = user_id)`, so the ownership rule holds even for requests that never touch the route. If a column must never be client-writable, Postgres column privileges can enforce that too. Supabase's [column-level security guide](https://supabase.com/docs/guides/database/postgres/column-level-security) shows the pattern, but also says plainly that they "do not recommend using column-level privileges for most users", because restricted roles can no longer use `select *`. I'd reach for a default value plus RLS first.

### Smaller things in the same files

- **Wrong status codes.** `createError({ statusMessage: "Unauthenticated" })` has no `statusCode`, so h3 sends it as a 500. A client can't tell "log in again" from "the server broke".
- **Database errors go to the client.** Each route throws `error.message` straight from Supabase as the status message. That can include table and constraint names.
- **Logging user data.** The list route does `console.log("data", data)`, so every note body lands in server logs. `/api/me` logs the whole user object.

### What I never verified

- **RLS and the schema.** Neither is in the repo, and I don't have the old Supabase project, so the `id` and RLS consequences above are conditional.
- **A deployment.** The repo has no live URL, so I didn't send real requests to it. The spread behaviour comes from running the same object shape in Node.
- **That anyone hit this.** Nothing called the POST route from the UI. As far as I know, the bug was never exercised.

Five days, one spread, and the user id was safe only because I happened to type it second.
