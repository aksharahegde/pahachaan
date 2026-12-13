---
title: "Shipping a Supabase client without a service key"
description: SupaSync writes to Supabase from inside Obsidian with only the public anon key, a user session and row level security. Here's how that works, how Google sign-in gets back into a desktop app, and the manifest flag I got wrong.
path: /blog/supabase-without-a-service-key
published: 2027-02-03T12:00:00.000Z
category: engineering
cover: /blog/supabase-without-a-service-key.png
thumbnail: /blog/thumbnails/supabase-without-a-service-key.png
---

<img src="/blog/supabase-without-a-service-key.png" alt="No service key: an Obsidian plugin talks to Supabase with the anon key and a user session, and row level security decides what each request can touch">

An Obsidian plugin is a JavaScript file that runs on someone else's machine. Anything inside it, or anything it asks the user to paste into settings, should be treated as public. That rules out the easy way to talk to Supabase from a client: the `service_role` key. Supabase's [API keys docs](https://supabase.com/docs/guides/api/api-keys) are blunt about it. A secret key "bypasses every Row Level Security policy you have" and "must never leave your control."

[SupaSync](https://github.com/aksharahegde/supasync), my plugin that pushes vault notes into a Supabase `notes` table, ships without one. It uses the anon key, a signed-in user, and row level security (RLS). I wrote about the [sync logic](/blog/idempotent-one-way-sync) separately. This post is about the trust model, getting a Google login back into a desktop app, and one manifest flag that says the plugin works somewhere it almost certainly doesn't.

### What the plugin actually holds

The settings ask for two things: a Supabase project URL and the anon key. The same docs page lists publishable keys, of which `anon` is the legacy version, as safe to put in "web page, mobile or desktop app... source code", because "it only reaches what Row Level Security allows."

On top of that sits a user session. You sign in with email and password, or with Google, and supabase-js keeps the session in a small storage adapter the plugin passes in. Instead of `localStorage`, it reads and writes an `authStorage` object in the plugin's own data file. From then on, every request carries that user's JWT, and Postgres sees a specific `auth.uid()`.

### RLS does the real work

The table and policies live in `specs/supabase-rls.md`. The shape is standard: a `user_id` column, a unique `(user_id, path)` pair, RLS enabled, and one policy per operation that compares `auth.uid()` with `user_id`. The anon role is stripped of everything:

```sql
alter table notes enable row level security;

create policy "User can update own notes"
on notes for update
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

revoke all on table notes from anon;
revoke all on table notes from public;
grant select, insert, update, delete on notes to authenticated;
```

Two details in the client only make sense because of those policies.

First, the plugin sends `user_id` itself. It calls `auth.getUser()` and attaches the id to every row before upserting. A client choosing its own owner id sounds like a spoofing hole, but the `with check` clause rejects any row whose `user_id` isn't the caller's. The spec also suggests a trigger that sets `user_id` server-side. With the policies in place, the plugin doesn't need it.

Second, the delete call has no user filter at all:

```ts
this.client.from("notes").delete().eq("path", path);
```

Read without context, that deletes every note at `Daily/2026-02-12.md` for every user in the table. With RLS on, Postgres adds the policy's `auth.uid() = user_id` condition to the query, and it only deletes yours. The client is allowed to be simple because the database won't let it be wrong.

<img src="/blog/supabase-without-a-service-key-trust.svg" alt="Trust model: the plugin holds only the project URL, the anon key and a user session; every request carries the user's JWT; Postgres applies RLS policies comparing auth.uid() with user_id, so a delete by path only removes the caller's rows; the service_role key never leaves the Supabase dashboard">

*The plugin's whole security model is that it can't do more than the signed-in user, and the database enforces that, not the plugin.*

### The part the plugin can't check

That safety depends entirely on SQL the user runs by hand. The plugin doesn't create the table, doesn't verify the policies, and works the same either way. If someone creates `notes` without enabling RLS and the anon role keeps its default grants, the plugin still syncs fine. Meanwhile, anyone holding the public anon key can read every note in it.

Check it yourself. With only the anon key and no user token, this should return an empty array or a permission error, never rows:

```bash
curl -s "https://<project>.supabase.co/rest/v1/notes?select=path&limit=5" \
  -H "apikey: <anon-key>" \
  -H "Authorization: Bearer <anon-key>"
```

A startup check that does exactly this and warns when it gets rows back would be cheap. SupaSync doesn't have one.

### Google sign-in through a loopback server

Email and password is easy from a plugin. OAuth isn't, because the provider has to redirect somewhere, and a desktop app has no URL.

SupaSync borrows the pattern desktop CLIs use: for the duration of the sign-in, it runs a tiny HTTP server on the user's own machine. It calls `signInWithOAuth` with `redirectTo` set to `http://127.0.0.1:38473/auth/callback`, starts a Node `http` server on that port, and opens the Google URL in the system browser through Electron's `shell.openExternal`. That redirect URL has to be added to both Google Cloud Console and Supabase's allowed redirect list, which the setup doc spells out.

The server handles two shapes of callback, and that's the subtle part. supabase-js defaults to the implicit flow, so tokens come back in the URL fragment, after the `#`. Browsers never send the fragment to the server. So the server's first response is a page whose only job is to read `window.location.hash` in the browser and POST the tokens back to `/auth/callback/post-tokens`, where the plugin calls `setSession`. If the callback arrives with a `?code=` instead, the PKCE shape, the server calls `exchangeCodeForSession(code)` directly.

<img src="/blog/supabase-without-a-service-key-oauth.svg" alt="Loopback OAuth: the plugin starts a server on 127.0.0.1:38473 and opens Google in the browser; Supabase redirects back to the loopback address; with a code the server exchanges it directly, with tokens in the URL fragment the server serves a page that posts them back, then the plugin stores the session">

*Two ways back into the app. The fragment path exists only because the browser keeps everything after `#` to itself.*

### Rough edges in the loopback

Reading the code again, a few things I'd fix.

**The server only closes after a callback.** Every handled callback path ends in `server.close()`, but nothing closes it if you abandon the browser tab. Click "Sign in with Google" a second time and the plugin will try to listen on a port it's already holding. I'd expect that to fail with "Could not start callback server", which is the plugin's message for any listen error. A timeout and a close before retrying would fix it.

**The port is fixed.** It has to be, because the redirect URL is allowlisted in two dashboards. If something else is on 38473, Google sign-in simply doesn't work, and the fallback is email and password.

**The token endpoint trusts whoever calls it.** `/auth/callback/post-tokens` accepts any valid token pair while the server is up. There's no `state` value tying the response to the request the plugin started. That opens the door to login CSRF: a page that knows the port could try to sign the plugin into an account it controls, and your notes would sync there. The window is small, the attacker needs an account in your project, and browsers increasingly restrict public pages calling loopback addresses. I still wouldn't rely on any of that. Setting `flowType: 'pkce'` and dropping the fragment path closes it. A code is useless without the verifier the plugin generated, so only the `?code=` branch would remain.

### The isDesktopOnly: false catch

`manifest.json` says `"isDesktopOnly": false`. Obsidian's [manifest reference](https://docs.obsidian.md/Reference/Manifest) describes that flag as whether the plugin can only run on desktop, "for example because it uses NodeJS or Electron APIs." SupaSync uses both.

The loopback server needs `http`, and opening the browser needs `electron`. Those are wrapped in `try`, so on their own they'd just make Google sign-in fail. The bigger problem is hashing. `sync/sync.hash.ts` does a top-level `import * as crypto from "crypto"`, and the esbuild config marks Node built-ins as external, so the bundle calls `require("crypto")` when the plugin loads. On Obsidian mobile there's no Node. I haven't run SupaSync on a phone, so I can't say exactly how it fails there, but I'd expect it to fail at load, not in some corner.

There are two honest fixes. Flip the flag to `true`. Or hash with Web Crypto's `crypto.subtle.digest("SHA-256", ...)`, which is available on both desktop and mobile, and show the Google button only on desktop. The second is more work because the hash becomes async, but it's the one that makes "works on mobile" true.

### Where the tokens end up

The session lives in `.obsidian/plugins/supasync/data.json`, in plain text, which is normal for Obsidian plugins. The access and refresh tokens are also copied into the settings object on sign-in, so they're stored twice. If your vault is synced through git or a shared folder, the refresh token goes along with it. Anything that syncs `.obsidian` should exclude that file.

There's one more thing I found while reading this path. The storage adapter writes `{ ...this.settings, authStorage }`, and `this.settings` holds a copy of the sync state taken when the plugin loaded. So a token refresh appears to roll the saved hash map back to its load-time snapshot. As the sync post explains, an older hash map only makes the next sync redo work, never write the wrong thing. It's still a bug.

### Where it stands

I'd keep the trust model exactly as it is: no secret key in the client and RLS as the only gate. What needs work is around it: a policy check at startup, PKCE plus a timeout for the loopback, Web Crypto or an honest manifest, and token storage that doesn't overwrite other state.

The anon key was never the risky part. Everything around it was.
