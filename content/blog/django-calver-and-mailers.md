---
title: "Django's move to CalVer and MAILERS: clearing deprecation warnings now"
description: Django 6.1 deprecates every EMAIL_* setting in favour of MAILERS, and the warnings it raises are the kind your CI probably hides. How to surface them, what to change, and what the switch to calendar versions means for upgrade planning.
path: /blog/django-calver-and-mailers
published: 2026-08-07T12:00:00.000Z
category: engineering
cover: /blog/django-calver-and-mailers.png
thumbnail: /blog/thumbnails/django-calver-and-mailers.png
---

<img src="/blog/django-calver-and-mailers.png" alt="Django CalVer and MAILERS: EMAIL_* settings move into a MAILERS dict, and the new warnings are PendingDeprecationWarning">

Django 6.1 deprecates every `EMAIL_*` setting. If your settings file has `EMAIL_HOST` in it, Django warns about it on every startup. And if your CI runs tests with `-W error::DeprecationWarning`, which is the usual way to make deprecations fail the build, you still won't see it.

That's because the new warning isn't a `DeprecationWarning`. This post covers why, how to surface it, what the migration to `MAILERS` looks like, and what Django's switch to calendar versions means for when you have to finish.

### What 6.1 changed

Two things from the [6.1 release notes](https://docs.djangoproject.com/en/6.1/releases/6.1/) matter here.

**`MAILERS`** is a new dict setting for email backends, shaped like `CACHES`, `DATABASES` and `STORAGES`. Each entry has a `BACKEND` and `OPTIONS`, and you pick one with a new `using` argument on the sending functions:

```python
MAILERS = {
    "default": {
        "BACKEND": "django.core.mail.backends.smtp.EmailBackend",
        "OPTIONS": {"host": "smtp.example.com", "use_tls": True},
    },
    "marketing": {
        "BACKEND": "example.third.party.EmailBackend",
        "OPTIONS": {"region": "africa-1"},
    },
}
```

`EMAIL_BACKEND`, `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_HOST_USER`, `EMAIL_HOST_PASSWORD`, `EMAIL_USE_TLS`, `EMAIL_USE_SSL`, `EMAIL_SSL_CERTFILE`, `EMAIL_SSL_KEYFILE`, `EMAIL_TIMEOUT` and `EMAIL_FILE_PATH` are all deprecated.

**Calendar versioning.** Under [DEP 20](https://github.com/django/deps/blob/main/accepted/0020-annual-release-cycle.rst), the release that would have been Django 7.0 is now Django 2028, and 7.1 becomes 2029. The warning class was renamed to match: `RemovedInDjango70Warning` is now `RemovedInDjango2028Warning`. The old name still exists as an alias, so code that imports it keeps working.

### The warning your CI won't show

In 6.1's `django/utils/deprecation.py` the two classes look like this:

```python
class RemovedInNextVersionWarning(DeprecationWarning):
    pass


class RemovedInDjango2028Warning(PendingDeprecationWarning):
    pass
```

That's Django's normal pattern. Things removed in the next feature release warn with `DeprecationWarning`. Things removed in the release after that warn with `PendingDeprecationWarning`. The email settings are removed in 2028, two releases out, so they get the pending class.

`PendingDeprecationWarning` isn't a subclass of `DeprecationWarning`. Both inherit directly from `Warning`. A filter on one never matches the other.

You can see the difference in a throwaway venv with Django 6.1 and a settings file that only sets `SECRET_KEY` and `EMAIL_HOST`:

```bash
export DJANGO_SETTINGS_MODULE=settings PYTHONPATH=.
python -c "import django; django.setup(); print('ok')"
python -W error::DeprecationWarning -c "import django; django.setup(); print('ok')"
python -W error::PendingDeprecationWarning -c "import django; django.setup(); print('ok')"
```

The first two print `ok`. Only the third fails:

```text
django.utils.deprecation.RemovedInDjango2028Warning: The EMAIL_HOST setting is deprecated. Migrate to MAILERS before Django 2028.
```

<img src="/blog/django-calver-and-mailers-filters.svg" alt="Warning class hierarchy: RemovedInNextVersionWarning subclasses DeprecationWarning, RemovedInDjango2028Warning subclasses PendingDeprecationWarning; a -W error::DeprecationWarning filter only catches the first branch">

*The email deprecations live on the pending branch. A filter on `DeprecationWarning` never reaches them.*

The obvious fix is to name the class directly, `-W error::django.utils.deprecation.RemovedInDjango2028Warning`. On Python 3.14 that prints `Invalid -W option ignored: invalid module name` and carries on as if you'd passed nothing. Do it in code instead, before Django sets up:

```python
import warnings
from django.utils.deprecation import RemovedInDjango2028Warning

warnings.filterwarnings("error", category=RemovedInDjango2028Warning)
```

That turns only Django's own 2028 deprecations into errors. A blanket `error::PendingDeprecationWarning` also catches whatever your other dependencies have marked pending, which might be what you want, or might be a lot of noise on day one.

### Moving the settings

Django's [migration guide](https://docs.djangoproject.com/en/6.1/howto/mailers-migration/) maps each old setting to an `OPTIONS` key. Most are the obvious lowercase name. One isn't: `EMAIL_HOST_USER` becomes `username`, not `host_user`.

```python
# Before
EMAIL_BACKEND = "django.core.mail.backends.smtp.EmailBackend"
EMAIL_HOST = "mail.example.net"
EMAIL_USE_TLS = True
EMAIL_PORT = 587
EMAIL_HOST_USER = "user@example.net"
EMAIL_HOST_PASSWORD = "password"

# After
MAILERS = {
    "default": {
        "BACKEND": "django.core.mail.backends.smtp.EmailBackend",
        "OPTIONS": {
            "host": "mail.example.net",
            "use_tls": True,
            "username": "user@example.net",
            "password": "password",
        },
    },
}
```

`port` can be dropped when it's the default for the security mode: 465 for SSL, 587 for TLS, 25 for neither. If you never set `EMAIL_HOST`, the guide says to set `host` to `"localhost"`, because the SMTP backend now requires it.

The part that shapes how you roll this out: you can't have both. Define `MAILERS` and leave `EMAIL_HOST` behind, and Django refuses to start:

```text
django.core.exceptions.ImproperlyConfigured: Deprecated email settings are not allowed when MAILERS is defined: EMAIL_HOST.
```

So this is a cut-over per settings file, not a gradual move. If your settings read `EMAIL_*` values from environment variables, the env names can stay the same. Only the Python that reads them has to change, in one commit.

### The call sites

Settings are the loud part. Code that calls the mail API also warns, and these come from `django/core/mail/deprecation.py`:

- **`get_connection()`** is deprecated outright. Without arguments, replace it with `mail.mailers.default`. With a backend path or options, define a named entry in `MAILERS` and use `mail.mailers["name"]`. Passing a backend path while `MAILERS` is defined raises `RuntimeError`.
- **`connection=`** on `send_mail()` and friends: "Switch to the 'using' argument with a MAILERS alias."
- **`auth_user` and `auth_password`**: "Set 'username' and 'password' OPTIONS in MAILERS instead."
- **`fail_silently`** is deprecated too, even as a keyword. This is the one I'd expect to find most often in real code, in signup flows and contact forms.

Mixing old and new raises a `TypeError`, for example `connection=` together with `using=`.

For logging, `AdminEmailHandler` takes a `"using"` alias (the guide uses `"admin-logging"`) instead of `"email_backend"`.

<img src="/blog/django-calver-and-mailers-migration.svg" alt="Migration checklist: check third-party email packages, replace EMAIL_* settings with MAILERS in one commit, update get_connection, connection, auth and fail_silently call sites, then run with RemovedInDjango2028Warning as an error in CI and logged in production">

*The order the migration guide suggests, with the warning filter at the end as the safety net.*

### Why tests alone miss some of it

Django's test runner swaps in the in-memory email backend. The migration guide points out the consequence: warnings that only fire from your production email configuration may never fire in tests. Its advice is to run with deprecation warnings enabled in production too.

I'd do both. In CI, the `filterwarnings("error", ...)` line goes at the top of a test settings module, or in `conftest.py` for pytest. In production, log them instead of raising, so a forgotten `fail_silently=True` in a cron job shows up in your logs before it shows up as an exception in 2028.

The startup warning for settings fires regardless of backend, so that part your tests will catch once the filter is on. The call-site ones need the code path to run.

### What CalVer means for planning

DEP 20 changes the release train, not just the names:

- **One feature release a year**, around the second week of January. Django 2028.0 lands in January 2028. Patch releases bump the second number: `2028.1`, `2028.2`.
- **No more LTS split.** Every release gets three years: one of mainstream support, two of security and data-loss fixes only.
- **Deprecations last two releases.** Deprecated in X, warns in X and X+1, removed in X+2. DEP 20 puts that at roughly 24 months, against about 16 today.
- **6.2 is still an LTS** on the old schedule, due April 2027, with support until April 2030.

<img src="/blog/django-calver-and-mailers-timeline.svg" alt="Timeline: Django 6.1 August 2026 deprecates EMAIL settings, 6.2 LTS April 2027 still accepts them with warnings, Django 2028.0 January 2028 removes them; 6.2 support runs to April 2030">

*`EMAIL_*` works through 6.2 and disappears in 2028.0.*

So the deadline for `MAILERS` is whenever you move off 6.2. If you sit on 6.2 LTS until 2030, that's a long runway. If you track feature releases, it's January 2028, and 6.1's own extended support ends December 2027.

I'd still do it now. The migration is small while the email code is fresh in someone's head, and every later deprecation will arrive as a `RemovedInDjango20XXWarning` you'll want the same filter for.

### What I haven't checked

- **Third-party backends.** The guide says most packages keep working with `MAILERS`, but packages that read `settings.EMAIL_*` directly will raise `AttributeError` once `MAILERS` is defined. I haven't checked popular ones like django-anymail. Check yours first, which is also the guide's first step.
- **What replaces `fail_silently`.** The warning points to the migration guide, and the release notes say backends must now handle `fail_silently` themselves. I haven't traced which `OPTIONS` key each built-in backend accepts for it.
- **The `-W` behaviour on older Pythons.** The `invalid module name` result above is from Python 3.14. The code-based filter works regardless, so I'd use that and not dig further.

The warning was always there. It just wasn't the kind anyone was listening for.
