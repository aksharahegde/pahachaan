---
title: "Django 6.1 fetch modes: kill N+1 with FETCH_PEERS, catch it with FETCH_RAISE"
description: Django 6.1 lets a queryset decide what happens when you touch a field it didn't load. Here's how I'd use FETCH_PEERS to fix N+1 queries, FETCH_RAISE to make tests fail on them, and the case neither one covers.
path: /blog/django-6-1-fetch-modes
published: 2026-12-03T12:00:00.000Z
category: engineering
cover: /blog/django-6-1-fetch-modes.png
thumbnail: /blog/thumbnails/django-6-1-fetch-modes.png
---

<img src="/blog/django-6-1-fetch-modes.png" alt="Django 6.1 fetch modes: FETCH_ONE, FETCH_PEERS and FETCH_RAISE applied to a loop over books and authors">

The most familiar performance bug in Django code is some version of this loop:

```python
def book_rows():
    return [(b.title, b.author.name) for b in Book.objects.all()]
```

One query for the books, then one more for each author. With five books it's six queries. With five hundred it's five hundred and one. It passes review because nothing about the line looks expensive, and it passes tests because the test database has five books.

The usual guard is `assertNumQueries`. That works until someone adds a field, the number changes, and the fix is to update the number. What I'd rather have is for the accidental query to fail on its own.

[Django 6.1](https://docs.djangoproject.com/en/6.1/releases/6.1/), released on August 5, 2026, adds that. It's called fetch modes.

### The three modes

A fetch mode decides what happens when code touches a field that a model instance hasn't loaded yet. You set it per queryset with `QuerySet.fetch_mode()`:

```python
from django.db import models

Book.objects.fetch_mode(models.FETCH_PEERS)
```

There are three, and the [topic guide](https://docs.djangoproject.com/en/6.1/topics/db/fetch-modes/) describes them in terms of exactly the loop above:

- **`FETCH_ONE`** is the default and Django's existing behaviour. It fetches the missing field for that one instance. That's the N+1.
- **`FETCH_PEERS`** fetches the missing field for that instance and all its "peers", meaning every instance that came from the same queryset. The loop becomes two queries.
- **`FETCH_RAISE`** raises `django.core.exceptions.FieldFetchBlocked` instead of querying.

They apply to forward `ForeignKey` and `OneToOneField` access, reverse one-to-one accessors, fields left out with `defer()` or `only()`, and generic relations. Keep that list in mind. It matters later.

<img src="/blog/django-6-1-fetch-modes-modes.svg" alt="The three fetch modes for a loop over five books that reads book.author.name: FETCH_ONE runs one query for books plus one per author, six in total; FETCH_PEERS runs one for books and one for all their authors, two in total; FETCH_RAISE runs one for books and raises FieldFetchBlocked on the first author access">

*Same loop, three outcomes. The counts are from a five-book test on Django 6.1.4.*

### FETCH_PEERS as the fix

`FETCH_PEERS` is the one that changes the fix. Before, you fixed this loop with `select_related("author")`, and then you fixed the next one, and you kept a list of relations in sync with whatever the template happened to read. Peers works like an on-demand `prefetch_related()`. Whichever relation the code touches gets loaded for the whole batch, at the moment it's touched.

You can put it on one queryset, or make it the default for a model with a manager, which is the example the docs give:

```python
class BookManager(models.Manager):
    def get_queryset(self):
        return super().get_queryset().fetch_mode(models.FETCH_PEERS)
```

Two details from the docs worth knowing. Peers are tracked with weak references, so a discarded instance doesn't keep the batch alive. And the mode is copied to related objects Django fetches, so it applies down the whole tree, not just to the top-level queryset.

The release also deprecates calling `select_related()` with no arguments, the "follow every foreign key" form. The deprecation note suggests naming the fields or using `FETCH_PEERS` instead. That tells you how the Django team expects this to be used.

I'd still write `select_related()` for the relations I know a view needs. It's one query with a join instead of two, and it reads as intent. Peers is the net for the relations I didn't think of.

### FETCH_RAISE in tests

`FETCH_RAISE` is the one I actually wanted. The catch is that a test doesn't build the view's queryset. The view does. So the mode has to come from somewhere the test can switch on.

The simplest version I found is a manager that reads a setting:

```python
from django.conf import settings
from django.db import models


class StrictInTestsManager(models.Manager):
    def get_queryset(self):
        qs = super().get_queryset()
        if getattr(settings, "STRICT_FETCH", False):
            return qs.fetch_mode(models.FETCH_RAISE)
        return qs


class Book(models.Model):
    title = models.CharField(max_length=200)
    author = models.ForeignKey(Author, on_delete=models.CASCADE, related_name="books")

    objects = StrictInTestsManager()
```

Production never sets `STRICT_FETCH`, so it behaves as before. Tests turn it on with `override_settings`, and any lazy load in the code under test becomes an exception:

```python
from django.core.exceptions import FieldFetchBlocked
from django.test import TestCase, override_settings


@override_settings(STRICT_FETCH=True)
class BookRowsTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        for i in range(3):
            author = Author.objects.create(name=f"a{i}")
            Book.objects.create(title=f"b{i}", author=author)

    def test_book_rows_does_not_lazy_load(self):
        book_rows()  # fails until the view selects the author
```

Run against the loop at the top of this post, that test fails with:

```text
django.core.exceptions.FieldFetchBlocked: Fetching of Book.author blocked.
```

Change the view to `Book.objects.select_related("author")` and it passes. No query count to maintain. The test states the rule, "this view doesn't lazy-load", rather than a number that happens to be true today.

I built this in a throwaway project on Django 6.1.4 with SQLite to check it, and the setting check runs every time `get_queryset()` is called, so `override_settings` takes effect without any import-time tricks.

### What FETCH_RAISE doesn't catch

Here's the part I nearly missed. Fetch modes apply to forward relations and deferred fields. They don't apply to related managers. The docs say it directly: the mode is copied to related managers, "even though fetch modes don't affect such managers' queries".

In practice, this still runs one query per author, even with `FETCH_RAISE` on:

```python
for author in Author.objects.all():
    list(author.books.all())  # reverse ForeignKey: not blocked
```

So does `book.tags.all()` on a `ManyToManyField`. I checked both in the same test project, with `assertNumQueries`, and neither raised. That's the other half of the N+1 problem, and `prefetch_related()` is still how you fix it.

<img src="/blog/django-6-1-fetch-modes-coverage.svg" alt="What fetch modes cover: forward ForeignKey and OneToOne access, reverse one-to-one, deferred fields and generic relations are covered and raise under FETCH_RAISE; reverse ForeignKey managers such as author.books.all() and ManyToMany managers such as book.tags.all() still query and need prefetch_related and assertNumQueries">

*`FETCH_RAISE` guards attribute access. Anything that goes through `.all()` on a manager is outside it.*

So I wouldn't delete `assertNumQueries`. I'd keep it for views that walk reverse relations, and stop using it as the main guard for everything else.

### How I'd roll it out

On an existing codebase, in this order:

1. Add the strict manager to the handful of models that show up in list views, and turn it on for the whole test suite in test settings.
2. Fix each `FieldFetchBlocked` with an explicit `select_related()` or `only()`. Each one is an N+1 you already had.
3. Use `FETCH_PEERS` where you'd otherwise prefetch speculatively, like admin-style list pages or serializers that read whatever fields a client asks for.
4. Keep `assertNumQueries` around reverse relations and many-to-many fields.

Step 1 will be noisy the first time. That's the point of it.

### What I haven't verified

Everything above was checked in a small test project on Django 6.1.4 and SQLite, not on a production app. I have no numbers on how much `FETCH_PEERS` saves on a real workload, and I didn't test it with async querysets or multiple databases. The docs don't say anything about `ManyToManyField` either way. My statement that it isn't blocked comes from that one test project.

The N+1 loop will keep getting written. Now it can fail in a test instead of in a slow page.
