---
title: "A reflected XSS through a theme preference"
description: CodeQL flagged a high-severity reflected XSS in Django JET Calm's new preferences endpoint. What the flow was, how exploitable it really was, and why the allowlist fixed it while the escape that closed the alert didn't.
path: /blog/reflected-xss-through-a-theme-preference
published: 2026-08-12T12:00:00.000Z
category: open-source
cover: /blog/reflected-xss-through-a-theme-preference.png
thumbnail: /blog/thumbnails/reflected-xss-through-a-theme-preference.png
---

<img src="/blog/reflected-xss-through-a-theme-preference.png" alt="Reflected XSS: a theme preference echoed back in a JSON response, fixed with a JET_THEMES allowlist">

On August 1, GitHub's code scanning opened alert 17 on [Django JET Calm](https://github.com/aksharahegde/django-jet-3-calm): `py/reflective-xss`, "Reflected server-side cross-site scripting", severity high. It pointed at line 222 of `jet/views.py`, the return statement of a view that saves a user's theme preference.

A theme name is about the least dangerous-sounding input in an admin panel. That's roughly why it got through. This post is what the flow was, how exploitable it was in practice, and the two fixes in 5.5.0 and 5.5.1, one of which mattered more than the other.

### The feature

In July I added a UX suite to the admin: a command palette, saved filters, sidebar pinning, and a preferences panel. The preferences part is small:

- a `UserPreferences` model with a `theme` CharField (max 50 characters) and two booleans
- `GET` and `POST` JSON endpoints, both staff-only
- a panel in the admin JavaScript that loads preferences, saves them, sets a `JET_THEME` cookie and reloads
- a template tag, `jet_get_current_theme`, that picks the stylesheet folder for the page

The save view, as first written, took the form's cleaned data and echoed it straight back:

```python
form = UserPreferencesForm(request, request.POST)
if form.is_valid():
    prefs = form.save()
    return JsonResponse({
        "error": False,
        "theme": prefs.theme,
        ...
    })
```

The form declared `theme = forms.CharField(required=False)` and nothing else. Any string up to the model's 50 characters went in, got stored, and came back out in the response. That's the flow CodeQL followed: `request.POST` into a form, into a model, into an HTTP response body.

<img src="/blog/reflected-xss-through-a-theme-preference-flow.svg" alt="Flow of the theme value: POST from the preferences panel into UserPreferencesForm, saved on the UserPreferences model, returned in the JsonResponse; read back by jQuery val(), written to the JET_THEME cookie, and used by the template tag to build a stylesheet URL">

*Where the theme value went. CodeQL flagged the echo in the response; the other sinks matter for how bad it was.*

### Was it exploitable

I want to be careful here, because "high severity" and "could anyone actually do this" are different questions. Reading the code as it stood, not from a test I ran against it:

- **Only staff can call it.** Both endpoints check `is_authenticated` and `is_staff` before anything else.
- **Saving is a CSRF-protected POST.** The view is `@require_POST` and the panel sends the CSRF token. Getting someone else's theme set means getting past Django's CSRF middleware first.
- **The response is JSON.** JET's `JsonResponse` sets `application/json`, so a browser won't render it as HTML.
- **The client sinks were safe.** The panel puts the value into a `<select>` with jQuery's `.val()`, and into a cookie. When the server later reads the `JET_THEME` cookie, it only accepts values listed in `JET_THEMES`.
- **The template path was autoescaped.** The stored theme ends up inside a stylesheet `href`, built in a Django template with autoescaping on.

So by my reading, the realistic worst case was a staff user setting their own theme to something odd and breaking their own stylesheet links. That's self-inflicted, not cross-site.

There's one more fact that limits it further. The preferences endpoint was merged to main on July 9, the same day 5.4.7 went to PyPI. But the 5.4.7 tag doesn't contain the endpoint, and 5.5.0, the first release that does, already has the fix. The unvalidated version lived on the main branch for about three weeks and was never in a published package.

None of that makes the code right. It was a user-controlled string flowing into a response with no validation at all, and the only reason it wasn't worse is that every other layer happened to be careful.

### Fix one: decide what a theme is

The fix in 5.5.0 starts from the fact that a theme isn't free text. It's the name of a folder under `jet/css/themes/`, and the site already lists the valid ones in the `JET_THEMES` setting.

So `jet/forms.py` got two checks, a shape and an allowlist:

```python
_THEME_PATTERN = re.compile(r"^[a-zA-Z0-9_-]+$")

def sanitize_theme(theme):
    theme = theme or ""
    if not theme or not _THEME_PATTERN.match(theme):
        return ""
    allowed = get_allowed_themes()  # the "theme" keys from JET_THEMES
    if allowed and theme not in allowed:
        return ""
    return theme
```

The form's new `clean_theme()` rejects anything that fails either check, so the save view returns `{"error": true}`. `save()` runs the value through `sanitize_theme()` again before storing it. And both views now build their response with `serialize_user_preferences()`, which sanitizes on the way out too. A value that somehow got into the database before the fix still can't come back out of the API.

The test is the whole bug in one request:

```python
response = self.admin.post(
    reverse("jet:save_preferences"),
    {"theme": "<script>alert(1)</script>", "side_menu_compact": "false", "sidebar_pinned": "false"},
)
self.assertTrue(json.loads(response.content.decode())["error"])
```

The regex is the part that holds if `JET_THEMES` is empty. When the setting isn't configured, the allowlist is skipped, and the pattern alone decides. Letters, digits, underscores and hyphens can't break out of anything.

### Fix two: the escape that closed the alert

The alert didn't close after 5.5.0. Its creation time is 13:16 UTC on August 1, a few minutes after I committed the allowlist, so by the timestamps CodeQL raised it on code that already had the fix. Its data-flow analysis didn't treat a custom regex check as a sanitizer.

What closed it was a GitHub Copilot Autofix suggestion, merged on August 10 as 5.5.1:

```python
"theme": escape(sanitize_theme(prefs.theme)),
```

I merged it, and I want to be straight about what it does. After `sanitize_theme()`, the value can only contain characters that `django.utils.html.escape` leaves alone. So today the escape is a no-op. It's also HTML escaping applied to a JSON field, which is the wrong layer. If a theme name ever could contain `&`, the client would receive `&amp;` and fail to match it.

It closed the alert, it costs nothing, and the CHANGELOG lists it honestly as "escape user preference theme in JSON API response". But the fix is the allowlist. The escape is there to satisfy the scanner.

<img src="/blog/reflected-xss-through-a-theme-preference-fixes.svg" alt="Timeline: July 9 preferences endpoint merged to main with no validation; August 1 allowlist and regex added, 5.5.0 published, CodeQL alert 17 opened minutes after the fix; August 10 Copilot Autofix escape merged, 5.5.1 published, alert closed">

*The fix that mattered came first. The one that closed the alert came nine days later.*

### What I found writing this

Going back through the code for this post, I found a leftover. The template tag that picks the theme for each page has a loop that looks like an allowlist check for stored preferences:

```python
if prefs.theme:  # isinstance checks trimmed
    for conf_theme in jet_themes:
        if conf_theme.get("theme") == prefs.theme:
            return prefs.theme
    return prefs.theme
```

Both branches return the same value, so the loop does nothing. The cookie branch underneath, which dates back to 2015, does it properly and falls back to the default. The preferences branch I added in July copied the shape and not the behaviour. It's harmless now, because everything stored since 5.5.0 has already passed `sanitize_theme()`, but it should call that function instead of pretending to.

### What I'd take from it

- **Define the input before you escape it.** A theme is a known, short list. The bug was treating it as a string.
- **Sanitize where the data enters and where it leaves.** The read path is what protects against values written before the fix.
- **Read the scanner's fix before merging it.** Autofix closed the alert with a change that doesn't do anything today. That was fine here. It won't always be.
- **Check what actually shipped.** Comparing the release tags told me more about real exposure than the severity label did.

Alert 17 is closed. The template tag is next, and it's a one-line change.
