You are helping me add to LAIOWallpaper, a Windows app (C# .NET 9 + WebView2) that draws Spotify lyrics on the desktop wallpaper. The lyrics are drawn on a 2D canvas by one JavaScript file, `src/LAIOWallpaper.Host/web/lyricsengine.js`, and documented in `docs/lyrics-styles.md`. I'll attach both. Read them before writing anything. They are the source of truth, and the summary below is only a map.

## What I want from you

Design and write one of these (I'll say which, or you can propose):

1. **A new lyrics style**: a look for the words and how they come in, move, hold and leave. One object added to `styles` in lyricsengine.js.
2. **A new move on the music**: something the line does on a moment in the sound (a beat, a hard hit, a cut-out, a louder part landing), for every song. This goes in the renderer next to the existing ones in `liveMove`.

There are no per-song maps any more. Everything has to work on any song, from the words' timing and the live sound alone. A style can still be *inspired* by a kind of song (punk, ballad, trap, J-pop…), but it can't know which song is playing.

## How a style works (short version, details in docs: "Writing a style")

The engine handles timing, colours, fitting the line on screen, placement, keywords and held words. A style supplies:

- `layout(L)` → `{ items, tilt?, zoom? }`. `L` has `words` (capitals), `times` (each word's start, ms), `t0`/`t1` (block start, next block), `W`/`H`, `base` (px), seeded `rnd()`/`pick()`, `width(text, px, font?, weight?)`, `rowsOf(...)` and `placeRows(rows, base, align)`. Each item is `{ text, word, cx, cy, px, rot?, color? }`, where `color` is `"main"` (white), `"accent"` (the song's tint), `"flash"` (a lighter tint) or a CSS colour.
- `animate(item, ms, st)` → `null` (not drawn) or a look `{ sc, dx, dy, rot, alpha, color, pad, padX, … }`.
- `paint(ctx, item, look, color, st)`, optional: draws the word at the origin, centred on the middle baseline. If it fills text, call `heavy(ctx, look, color, text)` first.
- Optional: `hold(look, item, ms)` (a held word), `block(prog, ms, st)` → `{ zoom, dx, dy, rot, shake }` (the whole line), `font`, `keepFont`, `weight`, `energy` (`"calm"|"mid"|"loud"`), `kind`, `most`, `slow`, `leave` (how its words leave: a kind from `leaveLook`), `leaveRows`, `beatHollow: false`.

Copy the patterns of existing styles (`classic`, `oneword`, `neon`, `cinema`, `typewriter` are good references).

## What the app hears (for moves on the music)

`listenerOf` turns the host's 64 sound bands (about 30 sets a second, 0–1 over 60 dB) into this, read each frame as `snd`:

- `per`, `ph`, `n`: the beat once it is found (period ms, folded into 500–1000 ms; a beat's `performance.now()` time as shown; a beat count). `half`: the half beats hit nearly as hard, so the real beat is `per / 2`.
- `drive` (0–1): how driving the music is. Under 0.15 is a ballad, under 0.5 is calm.
- `loud`: loudness, eased over seconds. `beat`: a pulse 0–1 on each beat.
- `cut`: a cut-out going on (the music stopped dead; the time it was seen, or 0). `back`: when the sound came back after one.
- `lift`: when a louder part last landed.
- `hitN`, `hitAt`, `rate`: hard hits (a count, the last one's time, hits a second lately).
- `ear.hit(a, b)`: how hard the music hit between two `performance.now()` times, compared with the usual.

The sound reaches the page about 70 ms late. Moves react to it and can't see ahead. A build-up can't be told until it has landed.

## Rules

- **Make every move fit its moment.** Beat moves land on the beat (the grid, not every bass hit). Respect `drive`: none in ballads, softer in calm music. A whole-line kick on every hit was tried and removed as too much. Keep kicks within the room the fit leaves for the beat (`beatMost`, 8% at most), or the words clip.
- **Stay deterministic.** Use the seeded `L.rnd()`/`hash(...)`, never `Math.random()`. A drawn moment (`msOverride`) must not change live state.
- **Keep it cheap.** It runs every frame on several monitors. No per-frame allocations you can avoid, and no DOM work.
- **Keep lyrics safe.** Never put real lyrics or song titles in code, comments, tests or docs. Use made-up lines only.
- **Change nothing else.** With the Beat off or no sound, every existing style must draw exactly as before.
- **Match the house style.** Plain, precise comments in full sentences that explain *why*, the way the file already reads. Update `docs/lyrics-styles.md` in the same change: what it does, its numbers, and what it was checked on.

## Testing

- `node tools/lyrics-shape-check.mjs` and `node tools/lyrics-sound-check.mjs` must still pass. Add checks for what you add to the right one, on made-up sounds and made-up lines. One check should fail without your change.
- `tools/lyrics-preview.html` previews styles in a browser (`?audio=fake` gives a fake sound). Look at your style at several line lengths: 1 word, 4 words, a 12-word block, a held word, and a Japanese line if it's for CJK.

## What to give me

1. Before any code, a short design: what it looks like, which moments it moves on, and why it suits them.
2. The code as exact edits to lyricsengine.js (and the test file), plus the docs text.
3. What you checked, and what you couldn't check.
