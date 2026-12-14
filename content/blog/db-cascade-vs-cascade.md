---
title: "DB_CASCADE vs CASCADE in Django: when to push deletes into Postgres"
description: Django 6.1 can hand cascading deletes to the database with DB_CASCADE. It's cheaper, and it stops pre_delete and post_delete for every child row. Here's what changes and a checklist before you switch.
path: /blog/db-cascade-vs-cascade
published: 2026-08-06T12:00:00.000Z
category: engineering
cover: /blog/db-cascade-vs-cascade.png
thumbnail: /blog/thumbnails/db-cascade-vs-cascade.png
---

<img src="/blog/db-cascade-vs-cascade.png" alt="DB_CASCADE vs CASCADE: Django's collector loads and signals every child row, while the database version deletes them with ON DELETE CASCADE and sends no child signals">

Delete one `Author` with `on_delete=models.CASCADE` and Django doesn't just send one `DELETE`. It finds every `Book` pointing at that author, loads them, finds everything pointing at those books, and works down the tree before it deletes anything. For an author with a handful of books, nobody notices. For a customer with years of events, you notice.

[Django 6.1](https://docs.djangoproject.com/en/6.1/releases/6.1/) added a way out: `DB_CASCADE`, `DB_SET_NULL` and `DB_SET_DEFAULT`, which put the delete behaviour into the SQL `ON DELETE` clause and let the database do the work. The release notes are upfront about the price: `DB_CASCADE` "does not trigger the `pre_delete` or `post_delete` signals."

That one sentence is the whole decision. This post is about what it means in practice and what I'd check before switching a single foreign key.

### What CASCADE actually does

`CASCADE` has always been an emulation. The [field reference](https://docs.djangoproject.com/en/6.1/ref/models/fields/#django.db.models.CASCADE) says Django "emulates the behavior of the SQL constraint `ON DELETE CASCADE`". The foreign key in your database has no cascade on it at all. Django's deletion collector does the walking in Python.

It does that walking so it can keep a promise: `Model.delete()` isn't called on related models, but `pre_delete` and `post_delete` "are sent for all deleted objects". To send a signal for a row, Django needs that row as an object. So it loads it.

That's the cost. It isn't one `DELETE`, it's one query per relation to find the children, then deletes in the right order, with every collected instance held in memory long enough to signal it.

### What DB_CASCADE changes

With `DB_CASCADE`, the foreign key itself carries `ON DELETE CASCADE`. Django deletes the row you asked for, and the database removes the rows that point at it. Django never sees them.

```python
class Book(models.Model):
    author = models.ForeignKey(Author, on_delete=models.DB_CASCADE)
```

The docs give the trade in two lines: the database variants "are more efficient because they avoid fetching related objects, but `pre_delete` and `post_delete` signals won't be sent when `DB_CASCADE` is used."

<img src="/blog/db-cascade-vs-cascade-flow.svg" alt="Two flows side by side. CASCADE: delete author, the collector queries and loads books and their notes, sends pre_delete and post_delete for each, then issues deletes. DB_CASCADE: delete author, one DELETE, the database removes books and notes through ON DELETE CASCADE, and only the author's signals fire">

*Same delete, two owners. With CASCADE the work happens in Python where signals can see it. With DB_CASCADE it happens in the database where they can't.*

The other two are the database versions of what you'd expect. `DB_SET_NULL` needs `null=True`. `DB_SET_DEFAULT` needs a `db_default` on the field, and the docs say it isn't supported on MySQL or MariaDB.

### What you lose, in a test

"No signals" is easy to read and easy to underestimate, so here's a test that pins down exactly what goes quiet. Models: `Author`, and `Book` with a `DB_CASCADE` foreign key to it.

```python
from django.db.models.signals import post_delete
from django.test import TestCase

from app.models import Author, Book


class DbCascadeTests(TestCase):
    def test_children_are_deleted_without_signals(self):
        seen = []

        def record(sender, **kwargs):
            seen.append(sender.__name__)

        post_delete.connect(record)
        try:
            author = Author.objects.create(name="a")
            Book.objects.create(author=author, title="x")
            _, per_model = author.delete()
        finally:
            post_delete.disconnect(record)

        self.assertFalse(Book.objects.exists())  # the database removed it
        self.assertEqual(seen, ["Author"])  # only the parent sent a signal
        self.assertEqual(per_model, {"app.Author": 1})  # only the parent was counted
```

This passes on Django 6.1 against SQLite. Two things in it surprised me more than the signals.

The parent still gets its signals. `DB_CASCADE` only silences the rows the database deletes on your behalf. A receiver on `Author` keeps working, which makes a missing `Book` receiver easier to miss.

And the return value changes. `delete()` returns a count and a per-model breakdown, and with `DB_CASCADE` the breakdown only knows about the parent. If anything logs or displays "deleted 1 author and 412 events", it will now say "deleted 1 author".

### You can't mix them down a chain

Say `Book` uses `DB_CASCADE` to `Author`, and `Note` uses plain `CASCADE` to `Book`. When the database deletes a book, Django isn't there to collect its notes in Python. The docs say the two kinds "cannot be mixed with Python variants (other than `DO_NOTHING`) in the same model and in models related to each other", and the system check enforces it:

```text
app.Note.book: (fields.E323) Field specifies Python-level on_delete variant,
but referenced model uses database-level variant.
	HINT: Use either database or Python on_delete variants uniformly in the references chain.
```

So switching one foreign key can mean switching every foreign key below it, and every signal receiver on those models goes quiet at once. That's the real blast radius.

### Switching is a schema migration

`CASCADE` lives in Python. Change a foreign key from `CASCADE` to `PROTECT` and `makemigrations` finds nothing to do. `DB_CASCADE` lives in the constraint. Changing `CASCADE` to `DB_CASCADE` makes `makemigrations` emit an `AlterField` that actually rebuilds the foreign key.

Before applying it, read what it will run:

```bash
python manage.py sqlmigrate app 0002
```

On SQLite that's a full table rebuild. On Postgres, look at whether it drops and re-adds the constraint, because re-adding a foreign key on a big table has to check the existing rows. I haven't measured that on a large table, so treat it like any other constraint change: run it against a copy of production data first.

### A checklist before you switch

<img src="/blog/db-cascade-vs-cascade-checklist.svg" alt="Checklist: find receivers on every model in the chain, look for code that reads delete() counts, check file and storage cleanup, audit logs and history tables, cache and search index invalidation, overridden Model.delete, the admin delete confirmation page, then run manage.py check and sqlmigrate">

*Everything that used to happen because Django loaded the child rows.*

1. **Find receivers on every model in the chain**, not just the one you're changing. `grep -rn "pre_delete\|post_delete" .` is a start. Include third-party apps, which often connect receivers you never wrote.
2. **Look for code that reads `delete()` counts**, in logs, API responses or admin messages.
3. **File cleanup.** If a `FileField` gets removed from storage by a `post_delete` receiver, child rows deleted by the database will leave their files behind.
4. **Audit and history.** Anything that writes a "this row was deleted" record from a signal will stop recording child deletes.
5. **Caches and search indexes** invalidated on delete will keep serving rows that no longer exist.
6. **Overridden `Model.delete()`** on children never ran under `CASCADE` either, so nothing changes there. Worth confirming nobody thinks it does.
7. **The admin delete page** lists related objects before you confirm. Check what it shows for a `DB_CASCADE` chain before an editor relies on it.
8. **Run `manage.py check`** for E323, then `sqlmigrate` for the migration.

If any of 1, 3, 4 or 5 turns something up, you either keep `CASCADE` on that chain or move the work into the database too, for example a trigger that writes the audit row.

### When I'd use it

I'd reach for `DB_CASCADE` on child tables that are pure data: events, line items, join rows, anything nobody hangs behaviour off. Tables that are big, deleted in bulk, and boring.

I'd keep `CASCADE` anywhere a delete has side effects, especially when those side effects live in someone else's package. The win from `DB_CASCADE` is speed you can measure. The loss is behaviour you only notice when a file bucket keeps growing.

There's also a quieter benefit. With the cascade in the constraint, a raw SQL `DELETE` or a script that skips the ORM gets the same behaviour as Django does. Under `CASCADE`, those paths hit a foreign key error instead.

### What I haven't measured

I have no benchmark numbers here. "More efficient" is the docs' claim, and it follows from skipping the fetch, but how much it matters depends entirely on how wide your tree is.

The test above ran on SQLite. The signal and count behaviour come from Django, not the database, so I'd expect the same on Postgres, but the migration SQL and its locking are Postgres-specific, and I haven't run them there.

Django moved the cascade to where it always pretended to be. Your receivers just have to agree to stay home.
