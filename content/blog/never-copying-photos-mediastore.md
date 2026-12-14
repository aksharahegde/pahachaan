---
title: "A gallery app that never copies your photos"
description: Memory Wall reads Android's MediaStore live and keeps only its own metadata in Room, keyed by the photo's id. How that works, how deletes go through the system, the DataStore bug that re-showed onboarding on every launch, and where the id key leaks.
path: /blog/never-copying-photos-mediastore
published: 2026-08-04T12:00:00.000Z
category: engineering
cover: /blog/never-copying-photos-mediastore.png
thumbnail: /blog/thumbnails/never-copying-photos-mediastore.png
---

<img src="/blog/never-copying-photos-mediastore.png" alt="Never copying photos: the MediaStore library read live, merged with app-owned metadata in Room keyed by media id">

A gallery app that adds anything to your photos has to put that extra information somewhere. A favorite, a title, a note, "archived", "hidden". None of those exist in the image file or in Android's media database. The easy answer is to import the photos into the app's own storage, where it can attach whatever it likes. Then you have two copies of every photo, and the app's copy is out of date the moment you take a new one.

[Memory Wall](https://github.com/aksharahegde/memory-wall), the small Android gallery I built in August, has a rule against that at the top of its README:

> Photos stay on device. MediaStore is read live. Nothing is copied into app storage.

That rule decides most of the architecture. This post is about how the app reads photos it doesn't own, where it keeps what it adds, how it deletes, and the places where keying everything on a MediaStore id turns out to be leakier than it looks.

### Reading the library live

Every image on an Android device has a row in MediaStore, the system's media database. Memory Wall never stores that list. `MediaStorePhotoSource` queries it with a `ContentResolver` and turns each row into a `Photo`: id, content URI, display name, dates, MIME type, width, height, size and album name.

To stay live, it registers a `ContentObserver` on the images collection and wraps it in a `callbackFlow` that emits once immediately and again whenever the library changes:

```kotlin
private val photos: Flow<List<Photo>> =
    refreshTrigger
        .flatMapLatest { source.contentChanges() }
        .mapLatest { source.queryImages() }
        .flowOn(io)
```

`refreshTrigger` is a counter that pull-to-refresh bumps to force a re-query. `mapLatest` throws away a query that's still running if another change arrives. Take a photo with the camera, switch back, and the wall updates without the app doing anything special.

There's one detail in the query I'd point anyone to. Photos are sorted by `DATE_TAKEN`, which can be null, so the code falls back to `DATE_ADDED`. The two use different units. `DATE_TAKEN` is in milliseconds and `DATE_ADDED` is in seconds, so the fallback multiplies by 1000. Miss that and every photo without EXIF dates lands in January 1970.

### Metadata the app owns

Everything Memory Wall adds lives in Room, in a table called `photo_meta`:

```kotlin
@Entity(tableName = "photo_meta")
data class PhotoMetaEntity(
    @PrimaryKey val mediaId: Long,
    val favorite: Boolean = false,
    val archived: Boolean = false,
    val hidden: Boolean = false,
    val pinned: Boolean = false,
    val title: String? = null,
    val note: String? = null,
    val addedAt: Long = 0L,
    val viewedAt: Long = 0L,
)
```

The primary key is the MediaStore id. Collections and tags use the same id in their join tables.

The second rule in the README is "missing row = defaults". A photo with no row isn't favorite, pinned, hidden or archived, and has no title. So the app never has to seed the table or sync it with the library. When the UI asks for cards, `PhotoRepository` combines the live photo list with every metadata row and fills in the gaps:

```kotlin
combine(photos, metaDao.observeAll()) { list, metas ->
    val byId = metas.associateBy { it.mediaId }
    list.map { p -> WallCard(p, byId[p.id]?.toDomain() ?: PhotoMeta(p.id)) }
}
```

Writes go through one `edit()` helper in `MetadataRepository` that reads the row, creates a default one if there isn't one, applies the change and upserts. The first time you favorite a photo is the first time it gets a row.

<img src="/blog/never-copying-photos-mediastore-merge.svg" alt="Diagram: MediaStore, owned by the system, is queried live through a ContentResolver whenever a ContentObserver fires. Room's photo_meta table, owned by the app and keyed by mediaId, is observed as a flow. The two are combined by id into wall cards, and photos with no metadata row get defaults">

*Two sources, one key. The photo list comes from the system every time; only the app's own opinions about each photo are stored.*

### Deletes go through the system

The third rule is "delete is explicit". The app reads and never writes, with one exception: a delete you confirm. Even then the app doesn't delete files itself on modern Android. It asks the system to.

`requestDelete` branches on the API level:

- **Android 11 and up** uses `MediaStore.createDeleteRequest`, which returns a `PendingIntent`. The app launches it and the system shows its own confirmation dialog.
- **Android 10** tries a direct delete and catches `RecoverableSecurityException`, which carries the system's consent intent. That catch lives in its own method so the exception class is never referenced on older devices.
- **Android 9 and below** delete directly, using `WRITE_EXTERNAL_STORAGE`, declared with `maxSdkVersion="28"` so it's never requested anywhere else.

Either way the caller gets back `NeedsConsent` or `Done`. Only when the system reports `RESULT_OK`, or the legacy path finishes, does the app call `forgetMeta(ids)` to drop the matching `photo_meta` rows. If you cancel the system dialog, nothing changes in Room either.

<img src="/blog/never-copying-photos-mediastore-delete.svg" alt="Delete flow: the user confirms in the app, then requestDelete branches by API level. API 30 and up uses createDeleteRequest and API 29 catches RecoverableSecurityException, both returning NeedsConsent and showing the system dialog. API 28 and below deletes directly and returns Done. Only on RESULT_OK or Done does forgetMeta remove photo_meta rows; a cancel leaves everything unchanged">

*The app proposes, the system disposes. Room is only cleaned up after the system says the file is gone.*

### The onboarding bug

The one real bug in the commit history had nothing to do with photos. It was in settings, which live in DataStore, and it showed the onboarding screens on every launch, forever.

The splash screen waited 1.5 seconds and then routed to onboarding or the main screen based on `onboardingComplete`. The value came from a `StateFlow` built with `stateIn(initialValue = UserSettings())`, and the default `UserSettings` has `onboardingComplete = false`. DataStore reads from disk asynchronously, so the first composition always sees the default. The `LaunchedEffect(Unit)` captured that first value and never read it again. It always saw `false`.

The fix in [9cc29f5](https://github.com/aksharahegde/memory-wall/commit/9cc29f5) adds a second flow that only says whether DataStore has emitted anything yet:

```kotlin
val settingsLoaded: StateFlow<Boolean> = settingsRepository.settings
    .map { true }
    .stateIn(scope = viewModelScope, started = SharingStarted.WhileSubscribed(5_000), initialValue = false)
```

The splash screen reads both values through `rememberUpdatedState`, waits out the animation, then polls until `loaded` is true before deciding.

It works, but if I touched it again I'd collapse the two flows into one. `settings` and `settingsLoaded` are separate collectors of the same DataStore flow, so nothing guarantees they update in the same frame. A single `StateFlow<UserSettings?>` that starts as `null` makes "not loaded yet" and "loaded, onboarding not done" different values instead of two flows that have to agree. The general lesson is the useful part: an `initialValue` is a value your UI will act on, so don't let it look like a real answer.

### Where the id key leaks

Keying on the MediaStore id is what makes "nothing copied" possible. Reading the code again, it's also where the gaps are.

- **Photos deleted elsewhere leave orphan rows.** If you delete a favorite in another gallery app, its `photo_meta` row stays. The merge iterates the live photo list, so the orphan is never shown, but nothing ever removes it either.
- **`forgetMeta` only cleans one table.** It deletes from `photo_meta`, not from `collection_photo` or `photo_tag`. The collection summary query counts rows in `collection_photo` directly, so a collection that held a photo you deleted inside the app still counts it, and its "latest photo" can point at an id that no longer exists. The collection's detail screen filters against the live library, so the photo itself doesn't show up there.
- **"Missing row" isn't as sparse as it sounds.** Opening a photo calls `markViewed`, which goes through the same `edit()` and creates a row. Every photo you've ever opened has one.
- **Backups carry ids that only mean something on this phone.** The manifest has `allowBackup="true"`, and the backup rules include `memory_wall.db` in both cloud backup and device transfer. A MediaStore `_ID` is a row id in this device's media database, not a property of the image. Restore onto a new phone and the keys come along while the ids they refer to don't, so I'd expect favorites and titles to attach to the wrong photos or to nothing. I haven't tested a restore, so treat that as a reading of the code, not a result.
- **The whole library is re-queried on every change.** There's no paging. Every `ContentObserver` callback runs the full query and rebuilds the full list.

Most of these have small fixes: a cleanup pass that deletes rows whose ids aren't in the latest query, deleting cross-refs in `forgetMeta`, and either excluding the database from backup or storing something more portable alongside the id, like display name plus date taken, to re-match on restore.

### What I never verified

The repo has two unit test files, for card styling and month grouping. There are no instrumentation tests, so the MediaStore query, the delete branches on each API level and the onboarding fix are covered by nothing automated. The API 29 and legacy delete paths in particular follow the platform docs; I have no evidence they were run on those Android versions. Memory Wall isn't published anywhere, so none of this has been through anyone else's photo library.

### What I'd keep

The rule itself. Reading the library live means the app never disagrees with the system about what photos exist, and uninstalling it can never take a photo with it. Most of the gaps above come from the key being device-local. The idea of not copying is fine.

The source is on GitHub at [aksharahegde/memory-wall](https://github.com/aksharahegde/memory-wall).

Nothing is copied. A few things are just never cleaned up.
