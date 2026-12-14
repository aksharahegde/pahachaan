---
title: "Deterministic randomness: tilted polaroids that never jump"
description: Memory Wall shows your photos as tilted polaroids. The tilt has to look random and never change, so it comes from the photo's MediaStore id and a fixed table of eight angles, not from Random.
path: /blog/deterministic-randomness-in-ui
published: 2026-08-03T12:00:00.000Z
category: engineering
cover: /blog/deterministic-randomness-in-ui.png
thumbnail: /blog/thumbnails/deterministic-randomness-in-ui.png
---

<img src="/blog/deterministic-randomness-in-ui.png" alt="Deterministic randomness: a polaroid's tilt derived from its MediaStore id through a fixed angle table">

The roadmap for [Memory Wall](https://github.com/aksharahegde/memory-wall) has a line under Phase 2 that says "Random card rotation". The code that implements it has a comment that says the opposite:

```kotlin
/**
 * Deterministic per-photo styling for the analog wall. Derived purely from the MediaStore id
 * so a card's tilt and tape never change across recomposition, scroll, or process death.
 * No [kotlin.random.Random] — that would make cards jump.
 */
```

Memory Wall is a small Android gallery I built over two days in August: Kotlin, Jetpack Compose, no backend. Your device photos show up as polaroid cards on a paper wall, grouped by month, each one slightly tilted, some with a strip of tape on top. The tilt is the whole look. It has to feel scattered, as if someone pinned the prints up by hand. And it has to be exactly the same every time you look at a card.

Those two requirements pull in different directions. This post is about how the app satisfies both with about fifteen lines of code.

### What "jump" means

A tilt that changes while you're looking at it is worse than no tilt. In Compose there are a few places an angle can quietly get re-rolled, depending on where you keep it.

**`Random` in the composable body.** Every recomposition picks a new angle. Long-pressing a card to select it recomposes it, so the card you just touched would twitch to a new angle.

**`remember { Random.nextFloat() }`.** That survives recomposition. But the wall is a `LazyVerticalStaggeredGrid`, and lazy layouts dispose items that scroll off screen. Scroll down and back up, and the card comes back with a different tilt.

**`rememberSaveable`.** Lazy layouts keep saveable state for items keyed by id, so this survives scrolling, rotation and process death. It still stores a value per card, and it's per screen. The same photo also appears in Search and inside collections, and each of those would roll its own angle.

<img src="/blog/deterministic-randomness-in-ui-strategies.svg" alt="Table comparing where a card's angle comes from against four events: recomposition, scrolling off and back, process death, and the same photo on another screen. Random in the body changes on all four, remember survives only recomposition, rememberSaveable survives three but differs on another screen, and an angle derived from the id survives all four">

*Where the angle lives decides when it changes. Only a pure function of the id never does.*

The last row is the one I wanted. If the angle is a function of something that never changes about the photo, there's no state to lose. Nothing to remember, nothing to save, nothing to restore.

### Deriving it from the id

Every image in Android's MediaStore has a numeric `_ID`. Memory Wall already uses it as the key for everything else, from the grid item key (`c_${id}`) to the app's own metadata table. So the tilt comes from the id too. This is the whole of `CardStyle.kt`:

```kotlin
object CardStyle {
    private val ANGLES = floatArrayOf(-3.5f, 2.4f, -1.6f, 3.2f, -2.7f, 1.8f, -3.0f, 2.9f)

    /** Stable rotation in degrees, within roughly [-4, +4]. */
    fun rotationFor(id: Long): Float = ANGLES[mod(id, ANGLES.size)]

    /** Stable tape placement; a portion of cards get no tape for variety. */
    fun tapeFor(id: Long): TapeStyle = TapeStyle.entries[mod(id / 3 + 1, TapeStyle.entries.size)]

    private fun mod(value: Long, modulus: Int): Int {
        val r = (value % modulus).toInt()
        return if (r < 0) r + modulus else r
    }
}
```

Rotation is the id modulo 8, used as an index into a table of eight angles. Tape is the id divided by three, plus one, modulo 4, used as an index into `TapeStyle`, which is `NONE`, `CENTER`, `LEFT` and `RIGHT`. So roughly a quarter of the cards have no tape, and the rest have a strip in the middle or at one corner.

`PolaroidCard` applies both in a `graphicsLayer`:

```kotlin
val rotation = remember(card.id, style.tiltFactor) { CardStyle.rotationFor(card.id) * style.tiltFactor }
```

The `remember` here isn't holding state. It just skips a multiplication on recomposition. If it were dropped, the answer would be the same.

<img src="/blog/deterministic-randomness-in-ui-pipeline.svg" alt="Pipeline: a MediaStore id goes through id mod 8 into a table of eight angles, is multiplied by the user's tilt factor of 0, 0.45 or 1, and becomes rotationZ in a graphicsLayer. In parallel, id divided by 3 plus 1, mod 4, picks the tape style: none, center, left or right">

*Two pure functions of one id. The only input that can change the result is the user's tilt setting.*

### Why a table and not a hash

`Random(seed = id).nextFloat()` would also be deterministic. I'd still pick the table, because it lets you choose the angles instead of accepting whatever comes out.

Look at what's in it. The signs alternate: minus, plus, minus, plus. The smallest magnitude is 1.6 degrees and the largest is 3.5. A seeded random number can land on 0.1 degrees, and a card that's almost straight next to cards that are clearly tilted looks like a mistake, not a choice. It can also land on 3.9 three times in a row. The table rules both out by construction, and whenever consecutive ids end up next to each other, their tilts lean in opposite directions.

It's also eight numbers you can read. If the wall ever looks too wild, you change the table, not a distribution.

### The negative modulo

The one line that isn't obvious is the `mod` helper. In Kotlin, as in Java, `%` keeps the sign of the left operand, so `-7 % 8` is `-7`, and `ANGLES[-7]` throws. MediaStore ids aren't negative in practice, but the function takes a `Long`, and a crash in a card renderer takes the whole wall down with it. The helper folds negative remainders back into range.

`CardStyleTest.kt` pins that down along with the rest:

- the same id always gets the same rotation
- every id from 0 to 999 stays within -4 to +4 degrees
- `rotationFor(-7)` doesn't throw and stays in range
- tape for ids -50 to 50 is deterministic and always a defined style

They're cheap tests, and they're the right ones. The property that matters is "same input, same output", and that's easy to test once there's no state involved.

### The setting multiplies, it doesn't re-roll

Settings has a Card Styles screen with a tilt option: Off, Subtle or Lively. It doesn't pick new angles. It scales the base angle: `OFF` multiplies it by 0, `SUBTLE` by 0.45 and `LIVELY`, the default, by 1.

The config reaches every card through a `staticCompositionLocalOf` called `LocalCardStyle`, so `PolaroidCard` reads it without every call site passing it down. Switching from Lively to Subtle makes every card lean the same way it did before, just less. The wall keeps its arrangement and only the intensity changes. That only works because the base angle is fixed.

The same id gives the same tilt on the wall, in search results and inside a collection, because all three render the same `PolaroidCard`. Nobody had to coordinate that.

### What it doesn't do

The trade-offs are all on the side of "not actually random":

- **The pattern repeats every eight ids.** If you knew where to look, you could find two cards with the same angle at the same position in the cycle. On a wall of tilted photos I don't think anyone looks that hard, but it's a cycle, not noise.
- **Tape comes in runs of three.** Because of the `id / 3`, three consecutive ids share a tape style. A burst of photos taken together will probably all get the same strip.
- **The id belongs to the device, not the photo.** A MediaStore `_ID` is a row id in the phone's media database, not a property of the image file. Move your photos to a new phone and they get new ids, so they get new tilts. The tilt is stable for as long as that library is, not forever.
- **The tests check the math, not the look.** Nothing verifies that the wall looks good, or how the cycle reads on a library of tens of thousands of photos. That part is taste, and no test covers it.

None of these is worth fixing for a gallery. If one ever were, a hash of the id into the same eight-angle table would break up the cycle and keep everything else.

### The general version

Strip out the polaroids and the idea is simple: when a UI needs something to look random but stay put, derive it from an identity you already have. Don't generate it and then try to keep it. No state means no state to lose, and you can test it with a for-loop.

Memory Wall's source is on GitHub at [aksharahegde/memory-wall](https://github.com/aksharahegde/memory-wall). `CardStyle.kt` is the smallest file in the wall package, and it's the one that makes it look handmade.

The roadmap asked for random. The cards are better off with eight numbers.
