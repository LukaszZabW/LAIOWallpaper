# Moving lyrics: engine and styles

The "lyricsPop" scene widget draws the line playing as moving lettering. The code is in
`src/LAIOWallpaper.Host/web/lyricsengine.js` (the engine and the styles) and `web/scenewidgets.js` (the widget,
which hands the engine a scene layer to draw into).

## Using it

In `sceneWidgets` (see `config.example.json`), a `lyricsPop` widget takes:

| field | meaning |
|---|---|
| `styles` | names to mix, e.g. `["classic", "glitch"]`; all of them when left out |
| `mix` | `"shape"` (default, "Follow the song" in the menu): the song's shape decides (see The song's shape); `"line"`: a style per line, never the same twice in a row, each to lines it suits (see Picking a style); `"song"`: one style per song |
| `size` | base point size (a point is about 3.4 scene px); styles make words bigger or smaller from it |
| `font` | an installed font (`"Impact"`) or a scene font file (`"fonts/Lazer84.ttf"`); each style's own when left out |
| `colors` | tints (hex): the text is white and each song takes one of these (white ones are left out), the one nearest its cover's colour when the cover has one (`cover`); default soft blue, pink, lavender, mint and amber |
| `cover` | `false`: the song's cover doesn't choose the tint. By default a colourful cover picks the area's colour nearest its own; with no `colors` set, the cover's colours are the tints (see Colours below) |
| `lead` | ms to show lyrics early, for the delay from Spotify (default 250) |

Each line's choices (style, layout, tilt, colours) come from a seed of the song title, artist and line number, so the
same song always looks the same. A chorus that comes back takes the style it had (and the same layout when the whole
block is the same), so it is recognisable.

## The song's shape

With `mix: "shape"` (the default) the song decides how it looks, not the dice. When a song starts, the engine reads
the whole lyric once (`shapeOf`) and gives the song a cast of its own (`castOf`), so each song has a look of its own and
a build, rather than every song being the same medley of all the styles.

- **Parts.** The chorus is the lines (2+ words) sung again away from where they were (more than 3 lines on), in runs
  of 2+ lines (a line sung once between two of them belongs too: a chorus changed a little). With two choruses or
  more, the last is the **peak**, the words after it the **outro**, and anything between the second chorus and the last
  the **bridge**; the rest are **verses**. A song without a chorus (most lines sung once, or nearly every line sung
  again, a chant) is verses, turning to bridge and back at each pause in the singing (4 s or more after a line's words)
  or after 16 lines without one, and its blocks with the hook stand in for a chorus (when they are under half of them).
- **Texture.** How fast it is sung (the median ms a word), how much it shouts (lines with `!`) and how much of it is
  chorus give its energy: calm (650+ ms a word, few `!`), loud (12%+ of lines with `!`, or fast with a big chorus), or
  mid.
- **Theme.** When 3+ lines (8%+ of them, 1.4 times the next theme) come back to one of night, fire, water, love,
  road, sky, party or hurt (`THEMES`: English words, a few Polish ones), the song takes one of the two tints nearest its
  hue (from the area's colours or the cover's, by the song's seed) and leans to its styles: night neon/cinema/orbit/wide, fire shatter/drip/giant/glitch, water
  drip/outline/wide/karaoke, love marker/sticker/karaoke/classic, road western/wide/tracking/headline, sky
  orbit/spread/wide/outline, party neon/sticker/headline/spread, hurt shatter/glitch/typewriter/tracking. No theme: the
  tint by the song's seed, as before.
- **Cast.** A pool of styles for the verses (4), the chorus (3; the peak too) and the bridge (2), none in two pools,
  each with a style for the whole line where it can (for long blocks), from the area's styles: the verse a step under
  the song's energy when loud, the chorus a step over, the bridge apart; the theme's styles lean within that energy (a
  slow song about fire stays calm); a seeded draw keeps songs alike from looking the same. A part deals its pool like
  cards (shuffled per song, each to a block it suits, never the same twice in a row), and a chorus line coming back
  keeps the style it had. So a song shows up to 9 of the 23 styles, its own, and the chorus never looks like a verse.
  (A cast of 3 styles was tried first: each song had a look, but it was boring.)
- **Build.** Each part plays differently: the beat (times the area's Beat) at 0.8 in verses, 1.15 in a chorus, 0.9 in
  the bridge, 1.45 at the peak and 0.55 in the outro; held words (times Held words) 1, 1.1, 1.1, 1.3 and 0.85. Not the
  size: most blocks fill the area, and the fit takes a bigger one back down (a peak 10% bigger showed 0-6% bigger).
- **The chorus grows.** A song that sings its chorus twice or more grows it (`chorusGrowth`, `cu.grow` 0 to 1): its
  first time fits 13% (`GROW`) smaller than the area holds, each time after it a bit more, the last all of it, so the
  same line gets 15% bigger from first to last. The size is held back after the fit, so it shows whatever the block
  fills. With it the letters get heavier (not in calm styles) and the beat goes from 0.85 of the part's to all of it (more
  would need more room for its kicks, and the last chorus came out smaller for it).

`node tools/lyrics-shape-check.mjs` (`-v` for every block) checks it on made-up songs of real shapes: pop, rap,
ballad, a chant, one without repeats, one in Polish.

### Its sound, from the second play

The words are known when a song starts; its sound isn't. So a song's first play only **measures** its sound, and from
its second play what was heard helps pick its look (the user chose this over re-dealing halfway through a first play:
the look changes once, between the first play and the second, and then stays).

- **Measuring** (`listenerOf`, `song()`): while a song plays (the renderer says which, and where, every frame), every
  500 ms of music after its first 8 s: its loudness (`slow`), how often it hits hard (hits a second, as `drive` counts
  them), `drive`, and whether the beat is locked; and with every new set of bands its tilt, the top (bands 46-63, ~5-14
  kHz) against the low end (0-5, up to ~140 Hz), only where both are off the floor (bands are dB: a volume change moves
  both alike). Seeks (the position off by 3 s or more, not after a pause) are counted.
- **Remembering** (`characterOf`, `soundSave`): when the song plays 3 s past its last line, or another song (or the
  same one again) starts, a full play (45 s or more of music, 60% of the song, under 3 seeks) is kept as steps:
  density (hits a second: under 0.5 sparse, over 1.1 busy), dynamics (the 10th percentile of the loudness over its
  90th: 0.7 or more flat, 0.4 or less wide), pulse (the beat locked under 30% of the time: none; else drive under 0.35
  slow, under 0.65 mid, else driving), steady (locked 60%+), and the tilt. Weight (dark, even, bright) is the tilt
  against the median of the songs remembered, 0.04 (~2.4 dB) either way, set once there are 8 of them. In
  `localStorage` (`laio.sound.<key>`, the key a hash of the title, artist and words; `laio.sound.index`), the 500 songs
  last played. The first full play is kept: a later play that agrees freezes it; one that disagrees is noted, and
  replaces it only when the next play agrees with that one, so a song near a step's edge doesn't flip its look each
  play. Only while a renderer says the song plays (not in a pause, nor while a track without words plays, nor in the
  5 s after a seek) is anything measured. One writer per play: each play's id is when the song started (10 s steps),
  and a save of a play already saved is skipped, as every monitor's scene page measures the same play.
- **Using it** (`castOf`, `soundLean`), in areas that hear the sound: a driving song with hits is a step louder than
  its words say, a slow sparse one a step calmer; and its family's styles lean in (as much as the theme's): a dark mix
  giant, echo, western, headline, stacked (a little for an even, driving one); a bright one wide, tracking, cinema,
  neon; a sparse one (few hits, little beat) marker, typewriter, karaoke; a busy, flat one glitch, shatter, drip.

What is heard is what the visualisers hear: Settings → Sound → "Visualisers hear" (`audio.source`). By default only
Spotify while it plays (a process-loopback capture of Spotify, `ProcessLoopback.cs`, beside the output's), and
everything on the output again once Spotify has been quiet 4 s; or always everything (`"output"`); or always only
Spotify (`"spotify"`). The host marks each set of bands with where it came from (`s`: `"spotify"`, or `"mixed"` for the
output when Spotify alone was asked for), and the sound memory measures nothing marked `"mixed"`: a song playing on
another device (the song server's feed) while this PC plays something else isn't measured from that. With
everything chosen, a video, a game or a call during a first play is measured as the song's (a later pair of plays
that agree puts it right). Measured on the same music, Spotify alone: the same level either way, so the steps mean
the same.

Weight comes in later: only once 8 songs are remembered, so until then only clearly sparse, busy-and-flat, driving or
slow songs look different on their second play. The thresholds come from the docs' notes on recorded songs, not from
recordings of their own: they need checking on real songs at a low, a normal and a high volume. A volume change during a song isn't guarded yet (it can widen the
dynamics). `node tools/lyrics-sound-check.mjs` plays made-up sound into the listener (a driving 120 BPM kick; a
sparse one that swells) and checks what is remembered and how the second play's cast changes.

### Visual personality

In Program settings, just below Spotify and lyrics, choose Automatic, Off or a named personality.
The default is Automatic at 70% influence with learning on. Off and 0% keep the existing sound-based
style selection and live movement. The learning switch separately stops new measurements and discards
the unfinished play. The controls apply to all lyric areas with sound and Beat enabled. A named choice
works from the first line. Follow the song can change its cast, while fixed styles keep their typography.

| Choice | Favours |
|---|---|
| Impact | Heavy type, compression, blackouts and strong landings |
| Electric | Neon and geometric type, quick accents and outline stops |
| Raw | Rough lettering, extra weight and hard exits |
| Cinematic | Spacious captions, restrained beats and a larger contrast at the chorus |
| Dream | Drifting words, soft tints and quiet transitions |
| Flow | Compact phrases with room for rapid vocal changes |
| Playful | Bouncing words and a wider range of the cover tint |
| Intimate | Handwritten and serif styles with very little beat movement |

The listener adds a versioned `visual` record to the existing sound entry. Older frozen entries keep their
original measurements and can learn this part on their next qualifying play. The usual minimums apply
(45 measured seconds, 60% of the song and fewer than three seeks). The record contains numbers for
low and high hits, drive, hit density, relative onset sharpness, contrast, sustained sound, returns after
cut-outs, on-grid precision and offbeat hits. The timing window is 65 ms either side of the nearest grid
point. Version 2 spreads three of them over the range real songs measured: the share of hits that read as bass
counts in full from 35%, hit density runs from 1.2 to 4.2 hits a second, and sustained sound from 60% to 90% of
the frames (in version 1 nearly every song was fully dense and sustained and none bass-heavy, so most leaned Raw
or Dream and none Impact). A version 1 record is set aside and measured again on the song's next full play.
These are estimates of musical behaviour. Raw audio, lyric text and event times are never saved
in the profile. The existing limit is 500 songs per wallpaper storage origin. Scene and video pages use
different origins. The menu shows one active page and sends a forget request to all loaded lyric pages,
guarded by the displayed song's hash. Forget removes both the original sound and the visual measurements.

Two samples within 0.22 on every 0–1 trait confirm the profile. If they differ, two consecutive matching
new samples can replace the first. The displayed play count covers samples used to learn the profile.
The engine stops collecting once both records are confirmed. It derives vocal pace, repeated phrases and
long phrases from the timed lines when planning, so a later word lookup cannot change the cast.

`personalityOf` scores the eight choices. A best score at or below 0.52 keeps the ordinary look.
Above that, the runner-up can contribute up to 40% when its score is close. An unconfirmed profile
uses 82% of its normal influence. `motionOf` computes the movement limits once per block. Verses,
bridges and outros hold back, while a final chorus gets the full allowance. Busy styles and passages
under 245 ms a word get less movement and longer gaps between accents. Quiet blocks take at most every
eighth beat. No personality adds a new event or bypasses the existing 8% kick limit.

`tools/lyrics-sound-check.mjs` covers frozen entries upgrading in place, two monitors hearing one play,
confirmation, conflicting samples, paused learning, manual choices, no sound, Beat off, zero influence
and forgetting the right song. The personality scores are tuned on synthetic inputs and need listening
tests on actual tracks.

## Picking a style

With `mix: "line"`, every style is dealt once (in an order shuffled per song) before any comes again. Of the styles still to deal, a block
gets the one that suits it best (the first dealt among equals), by what kind of style it is:

| kind | styles | suits |
|---|---|---|
| a word at a time | `oneword`, `giant`, `echo`, `western`, `sticker`, `tracking`, `spread`, `negative`, `afterburn` | 4 words or fewer, with at least 0.3 s a word; never a block of 8 words or more |
| the line at once | the rest | long blocks (8+ words) and fast ones (under 0.26 s a word) |

| energy | styles | suits |
|---|---|---|
| loud | `oneword`, `giant`, `echo`, `western`, `sticker`, `glitch`, `drip`, `shatter`, `spread`, `split`, `afterburn`, `manga`, `scrawl`, `ransom`, `slash`, `elastic` | a line with `!` or the hook; less a slow line (0.6 s a word or more) |
| calm | `karaoke`, `outline`, `typewriter`, `cinema`, `orbit`, `tracking`, `marker`, `wide`, `magnet`, `stardust`, `credits`, `notebook`, `chalk`, `polaroid`, `weather` | a slow line (0.5 s a word or more) without `!` |
| mid | `classic`, `side`, `neon`, `stacked`, `ribbon`, `headline`, `vertical`, `kinetic`, `mosaic`, `negative`, `tunnel`, `gravity`, `parallax`, `vhs`, `soundwave`, `rebus`, `map` | anything |

`most` and `slow` (see Writing a style) still rule a style out altogether. A style made for a script (`cjk`: `vertical`)
is left out of other songs altogether, and in a song in that script leans hard to its blocks: it ranks high for a part
of the song and comes up whenever it is dealt.

Notebook, Rebus, Weather, Map and Polaroid draw pictures for some words (see Pictures). Notebook leans to blocks with a word
it can draw (a weekday, a time, a month, a picture word: +2; an arrow word: +1), and in Follow the song a part with
many of them ranks it higher. Rebus, Weather, Map and Polaroid are guests:
never dealt. Now and then one takes a block it can draw for (Rebus: a prop or a picture, not an arrow alone;
Polaroid: the same; Weather: a word with weather to bring; Map: somewhere to go, a place, a car, a plane, "away", "back"): 70% of the
time for a calendar or a clock, 45% otherwise, at least 3 blocks after the last guest, and a chorus coming back
takes it again where it had it. In ordinary lyrics that is a block or two a song. With one style per song
(`mix: "song"`) there are no guests; chosen alone, a guest takes every block, drawing where it can.

## Punctuation and repeats

Punctuation is never drawn: it comes off the ends of words (`,` `.` `!` `?` `"` brackets, dashes...) and is kept as a
mark on the word. Inside a word `'` `-` `*` `/` stay (`don't`, `twenty-one`, `f**k`, `24/7`); so do a trailing `'`
(`runnin'`) and `&`. A dash joining two words splits them. A line of only punctuation shows nothing.

| mark | what it does |
|---|---|
| a phrase ends (`, . ; : ! ? -` a closing bracket or quote, a line's end in a joined block) | rows break there |
| in brackets: a backing vocal or an ad-lib | smaller (65%), a touch dimmer and in a colour of its own (the song's tint turned a third of the way round the colour wheel or more: blue gives coral, pink periwinkle, violet peach), moved after its line's other words and comes in after them; where words sit in rows (`placeRows`) it hangs off the line as an add-on: a tag tucked under the end of its last row, sticking out to the right and tilted up 7° ("(oh) I love you" shows I LOVE YOU with a small OH hanging off the end); a line all in brackets stays as it is |
| in quotes | starts and ends a row of its own and, in a block with other words, hangs off the line like words in brackets (tilted up 7°): after the line, tucked under the end of the row before it; before the line (a quote that opens it), over the start of its first row, sticking out to the left. In the line's other colour, and read as spoken: a bold italic serif 8% bigger where words sit in rows (`placeRows`, measured in that font); where the area has a font of its own or the style keeps its own (`keepFont`), that font in italic; a word a style lays out alone keeps its font, in italic, so it fits the room it was given |
| `!` | shouted: the word with the `!` lands with a punch and a short shake, leans back 5° and glows in the tint; where words sit in rows it is a wide black sans (Segoe UI Black) 15% bigger, or with a font of the area's or the style's own, that font at its heaviest (a word in quotes keeps its spoken font) |
| `?` | wonders: the word with the `?` is in the tint's light colour and sways as it comes in (7°), then slowly (2.5°) for as long as it shows; where words sit in rows it is a thin, light sans (Segoe UI Light) 10% bigger, or with a font of the area's or the style's own, that font at its lightest (5% bigger); a word a style lays out alone goes light in its own font |

Japanese and Chinese marks count as their Latin twins: `、。` end a phrase, `！？` are `!` and `?`, `（）` brackets,
`「」『』` quotes.

## Japanese, Chinese and Korean

- **Phrases.** Japanese and Chinese are written without spaces between words, so a run of them is split into phrases,
  each coming in as one word (`toksOf`, `phrasesOf`). Japanese: a phrase ends where kana gives way to kanji, katakana or
  Latin letters (夜の | 街を | 走り抜けて); a long run of kana (8 letters or more) after a particle, with 2 letters
  or more still to come (わたしは | あなたを | まっている). A verb made of two stays one: a verb's stem (one or two
  kanji and one kana, as 走り 想い 舞い) and then a verb (one or two kanji and kana that end as a verb does, not a
  particle alone) are one phrase: 走り抜けて, 想い出す, 舞い上がる, but 白い | 空は and 赤い | 糸を. Chinese: the browser's word breaks (`Intl.Segmenter`), a
  lone character kept with a short word before it or ending the run (我爱你 | 一万年). Opening marks start a phrase,
  other marks end one. Korean has spaces between words: left as it is.
- **Fonts.** The styles' fonts have none of these letters, so after each style's own come Windows' fonts for the
  song's script (`scriptOf`: any kana is Japanese, Chinese characters without kana Chinese, Korean letters Korean,
  when they are a fifth or more of the song's letters): Yu Gothic UI for Japanese (so kanji get Japanese shapes, not
  Chinese ones), Microsoft YaHei for Chinese, Malgun Gothic for Korean. Latin letters keep the style's font. A style
  whose face is heavy by itself (Impact, Arial Black, Rockwell Extra Bold, Arial Rounded MT Bold, no weight given)
  draws these letters bold, so they keep its weight.
- **The hook.** A Japanese or Chinese title is split into phrases as its lines are, so it is found in them.
- **Timing.** These go by syllables too: a kana, a Korean block or a Chinese character is one, a Japanese kanji about
  1.6, a small kana (ゃ ゅ ょ...) none.
- **Room.** Rows and chains count such a character as two Latin letters, as it is about that wide.
- **Vertical.** A style of their own, `vertical` (see Styles), comes up in Japanese and Chinese songs only, for blocks
  mostly in those letters.
- The host's word times (LRCLIB) split lines by spaces, so a Japanese or Chinese line rarely matches them; its phrases
  keep the engine's estimate.

## Subtitles

With **Translate lyrics in other languages** on (Program settings), the host translates lyrics sung in another
language (SongFeed.cs, Translator.cs) and sends each line's translation as its `x`, with `tr` (the service) on the
song. A song without `tr` draws exactly as before; a text area with `"subtitles": false` (scenezones.js) never shows them.

- **Which line.** The translation of the line being sung: the last of the block's lines to have started. It fades in
  over 260 ms as that line starts and out as the block ends, goes with the words in a music break, and shows in no
  gap. Only where the block shows all of the lyrics or their main part: not side words, an echo or a block leaving
  for another area. A line whose translation is the same words (a line already in that language) shows none.
- **Room.** A row under the block, upright and centred. The type is 7.5% of the area's height, 5% of its width and
  44 px at most. A long translation wraps at 88% of the width into 2 rows at most, with smaller type, ending in "…"
  if it still doesn't fit. The rows, a gap and 5.5% of the area below them are kept out of the block's room
  (`subRoomOf`), so the block is fitted into the area above them and moves up. The room is at most 30% of the area,
  and an area too small for 12 px type shows none.
- **Place.** With the block, wherever it went: just under its words where they rest (`restOf`, with what the style
  draws below the letters, as Drip's drops: `GLOSS_PAD`), centred on them and kept 6% in from the area's sides, but
  never lower than the room at the area's bottom. It wraps at 1.5 times the words' width (45% of the area at least,
  88% at most); a narrow block, as Vertical's columns, can take up to 3 rows if they fit under it.
- **Look** (`SUB_LOOKS`, by the block's style; the area's own font comes first). Plain: Segoe UI semibold, white with
  a little of the line's tint and a dark shadow.
  - Cinema and Credits: an italic serif. Stardust: the same with a glow of the tint.
  - Typewriter: a monospace font, its letters typed in 28 ms apart.
  - Glitch and VHS: a bold monospace font with a colour split. Split: Segoe UI bold with the split.
  - Neon: a glow of the tint, half the tint in the white. Tunnel: a lighter glow.
  - Outline: hollow letters in the tint. Karaoke: fills with the tint as the line is sung.
  - Western: the slab serif. Sticker, Marker, Drip and Ribbon: on a band of the tint, the words dark on
    a light band (Ribbon in capitals).
  - Manga, Afterburn and Slash: heavy italics. Elastic: the rounded font.
  - Giant, Headline and Soundwave: condensed capitals. Wide and Tracking: capitals spaced wide, as their own words.
  - Others (Magnet, Gravity, Parallax...): Segoe UI, bold.
- **Preview.** `tools/lyrics-preview.html?tr` plays made-up Japanese and Korean lines with an English translation
  each (`?tr=off`: the same lines with the subtitles off).

### Under each word

With **Show: under each word** the song has `gloss` (`service:language:the song's language`) as well. The page asks
the host for its words' translations (`glossWanted`: each word as `toksOf` splits it, once per marker, again after
60 s without an answer) and hands the answers to the engine (`setGloss`), for every renderer on the page. The song's
language is in the marker because a word in Chinese characters alone means one thing in a Japanese song and another
in a Chinese one.

- **Meanings.** A word alone can mean more than one thing (まだ: "still" or "not yet"). Google gives its others
  with each word, and the host keeps them all in its dictionary (`words-google-en.json`: `"ja|まだ": ["Not yet",
  "Still"]`). For each song it picks the one the word's lines bear out (`Translator.Pick`): the most of its words
  in those lines' translations, small words ("to", "the") counting less. まだ in a line translated "still alive" is
  "still". With none borne out, or no line translation yet (the host waits up to 10 s for it), Google's own pick.
  DeepL gives one meaning a word.
- **Which words.** Words with letters of another script than Latin and than the target language's: Japanese,
  Korean, Chinese or Cyrillic into English, Korean into Japanese. Word for word, Latin-script languages read as noise
  ("Bajo la luz" as "low the light"), so a block without such words shows the line's subtitle instead. So do:
  - blocks in Vertical, Orbit and Polaroid (`GLOSS_SIDE`: words in columns, on a ring, or on a card with no room);
  - a block whose glosses would be under 11 px on screen (a small area, or a block shrunk to fit);
  - a block with no gloss known and none to come: every word the same in both languages, or the host said the service
    refused or couldn't be reached (`failed` on its answer).

  Only a change in that choice lays the block out again (it's in `current()`'s key). A gloss that arrives later just
  appears, so the block never moves.
- **Where** (`glossLay`, right after a block is laid out). Under its word; over it in Drip, whose drops fall down
  from its letters. A word
  standing up (Side's first) gets it on the outer side, away from the other words. Each word's gloss goes on one of
  its items: the biggest copy where it's drawn as copies (Echo), or under all its pieces in a row (its letters). It
  is drawn in the word's own place (`paintItem`), so it moves, turns, scales and fades with its word.
- **Size and width.** 30% of its word's size, at least a quarter of the block's size and at most 45% of it. It's as
  wide as its word plus half the gap to the next word either side in its row; a lone word allows twice its own width.
  A longer gloss is set smaller, down to 72%, then cut short with "…". A block laid out before the host's answer
  came keeps room for each gloss a little wider than its word (five letters' height at least), and an answer longer
  than that is cut to it, so a late answer never reaches past the block's fit. Once a song has played, its words come
  from the host's dictionary at once.
- **Room.** Top to bottom, each word and everything below it moves down until it clears the glosses above it, with a
  gap of a tenth of a word's height. A row a style laid out (placeRows' `row`) moves whole, so its band or slip stays
  under all of it. The word's tilt is counted, since a wide word tilted a few degrees rises at one
  end. Then the block is centred again. Words in one place shown one at a time (Oneword) stay, as do rows that a
  style moves itself: Credits rolls its rows 1.65 words apart when glossed, against 1.15 without. `GLOSS_PAD` adds
  what a style draws past its letters, above and below (Typewriter's slips, Ribbon and Sticker's bands, Mosaic's
  tiles, Drip's drops, Soundwave's bars), so glosses sit beyond those. The block's fit (`inkOf`, through `inkG`) includes the glosses.
- **Look.** The style's subtitle font (`SUB_LOOKS`: its capitals, its glow), semibold, the word's colour lightened
  with a dark shadow, or with the glow for glowing styles.
- **Preview.** `tools/lyrics-preview.html?tr=words`: made-up glosses, one of them very long and one word without
  any (`&late=1500`: the answer 1.5 s after the page asks; `&late=fail`: the host says the service failed). `glossCheck()` lays out every line of every style and lists glosses that run into another word or gloss (a
  word falling past one in Gravity, for about 300 ms, is the only one left). `glossCheck(names, true)` checks with
  the words at rest, though styles that show their words one at a time in one place will clash there.

Repeats (worked out once per song):

- **A word said again**: earlier in its own line, or in the last two lines (a word of 4+ letters, a word right after
  itself as in "na na na", or a run of 2 to 4 words with a word of 4+ letters): the line's other colour, and it pops
  harder each time (up to the 4th). Said again in its own line (an echo), it also hangs off the line like the hook
  (below), where it reads as an echo: right after the word it repeats ("running running running" shows RUNNING with
  RUNNING RUNNING hanging off), or running to a phrase's end ("don't you stop, she said, don't you stop"). "every
  window, every door" stays together.
- **A line sung again right away** (the same as one of the last two lines, or mostly the same): its words pop a little
  harder each time it comes, with no change of colour.
- **The hook**: the title when the lyrics sing it in 2+ lines, else the run of 2 to 4 words sung in the most lines (3+,
  longer runs favoured). Its words pop in like a keyword's and keep their own colour, with no glow (a haze of the
  tint around them looked smudged). A keyword of the user's wins.
  In a line with other words (not counting words in brackets or quotes), the hook starts and ends a row of its own
  and, where words sit in rows (`placeRows`), hangs off the line like a quote: a tag tilted up 7°, before the line
  when it opens it ("this is where your" over the start of LYRICS GO), after it otherwise. A tag after the line
  tucks under the row's end by a quarter of its width, 1.2 letters' height at most, and drops until its letters clear
  the row's (measured in their fonts, the tilt counted). A line that is all hook stays a line.

## Held words

Where the host has word times (LRCLIB), the time from a word to the next one in its line is mostly the word being
sung, so a word that takes much longer than the song's usual word is held: at least 2.4 times the median gap inside
lines, at least 650 ms, at least 1.5 times that median per syllable (long words take longer anyway), at most 6 s. A
line's last word counts only when the line has a real end (150 ms or more before the next line). That marks about 3 to
12% of a song's words: every "halo" in Halo, "bittersweet" and "yesterday" in Someone Like You. A word spelled long
("sooo", "ohhh", "o-o-oh", "y-y-yeah": a letter three times, dashes or not) is held when it takes 450 ms or more.

Without word times the engine guesses (`est`), and shows a guess at 75%: a word spelled long is held until the next
word (700 ms at least); a short line's last word (6 words at most) is held when the line lasts much longer than its
words take to sing (900 ms or more, and 2.5 words' time, to spare) and a line with words follows, for up to 3 s.

How a held word shows (`holdLook`), all growing with the hold and by how long it is (from 0.3 under half a second to
all of it from 3 s), times the text area's **Held words** setting (Off, Normal, Big = 1.6; `"held": "off"|"big"`):

- it swells up to 14%, its letters get heavier (a stroke in their own colour under them, `hBold`), lighter (toward
  white, `hLight`, 30% at most), and its glow in the song's tint wider and stronger (`hGlow`, up to 1.8 times, at most
  60% opaque); it keeps the tint until it ends. The light and the glow stop growing at the full Normal amount: a
  chorus's share, the personality's and Big make the word swell and weigh more, not glare (they used to turn a long
  hold into a blob of the tint);
- as it ends it snaps back with a short light flash (`hRelease`), and a loud style throws a ring of sparks (`hSpark`);
- loud styles and `headline` shake a little through the last third.

Styles show it their own way too (a style's `hold(look, item, ms)`): `wide` and `tracking` spread the letters further
apart (the word really gets wider), `outline` stays hollow and fills up from the bottom, `karaoke` sweeps the tint
through the word over the hold, `neon` stops flickering and burns brighter, `glitch` glitches harder, `echo` spreads
its copies out, and `typewriter` (at a row's end) and `sticker` say the last vowel again as it goes on ("looove", up
to 4 more, kept when it ends; `sticker` squeezes it to a third wider at most).

## Moving with the music

In a scene, the lyrics also follow what the speakers play: the 64 bands per channel the host sends every scene page
(`AudioSpectrum`, about 30 times a second; `listenerOf` in `lyricsengine.js`). It's relative to the song, since the
levels depend on the volume (music at a normal headphone volume peaks near 0.15 of 1): the loudness of the last ~1.5 s
against the loudest of the last ~45 s. Below three quarters of it nothing changes; towards the loudest parts the white
leans up to 30% into the song's tint (a glow of the tint behind the words came with it once, and was taken out). It
comes in over the first 8 s of sound and is off in silence.

It follows the loudness over seconds, so it never pulses. The beat is separate:

- **Finding it** (`listenerOf`): the way beat trackers do, from how the sound repeats, not from single hits (a
  loud mix barely dips between drum hits, and the bands reach the page only 16-30 times a second). Each new set of
  bands gives an onset strength: how much the 64 bands rose. Every 500 ms the last 8 s of it give a tempo guess, the
  lag (320-1000 ms, leaning to 80-150 BPM) where it repeats most, counting it 2 and 4 beats on as well, folded into
  60-120 BPM (an 82 BPM song and its double read the same; a 170 BPM song pulses on every other beat), and a phase,
  where a comb of that period catches the most. It locks when guesses 2 and 4 s apart agree on the tempo and on where
  the beats fall, and most of the hits land near those beats (a fast beat folded to every other one: near its own
  beats). The bar count is for riffs of 3 + 3 + 2 eighths, which repeat after 1.5 beats nearly as much as after one:
  a 133 BPM song with one flipped between the two guesses and never locked (2% of the song); now it locks for 85%,
  within 30 ms of its hi-hats. Made-up beats at 75-150 BPM lock as before. Then it follows its own guess: every 500 ms it asks the newest sound whether it still
  repeats at that tempo, and each of the last 3.5 s of beats finds its nearest hit, pulling the phase and the tempo
  (a phase-locked loop). Lost trust (no beat, random bumps) lets go within a few seconds. It pulses on each beat (70 ms
  early, as the sound reaches the page late) only while locked and trusted.
  Tried on two recordings of a real song's bands (82 BPM; the installed version caught 4 beats in one and went double
  speed in the other; this one pulses on the beat, 720-740 ms apart, all through one and in the other all but a
  10 s stretch where the song's beat goes unclear) and on made-up drums
  (`tools/lyrics-preview.html?audio=fake`, and Node runs over random patterns): 75-170 BPM, with jitter, missing hits
  or random bass notes, lock within 5-10 s and pulse within ~15-45 ms of the drum; plain noise gives nothing, random
  bumps alone now and then a few pulses; after the drums stop it keeps going for about 3 s.
- **Finding an accent.** The listener compares the four places on the locked grid, looking for a hit from
  55 ms before to 100 ms after each beat in the sound. A place must hit at least twice as hard as usual and
  beat the runner-up by more than 18% twice in a row. Word accents line up with that place until another
  wins twice or two groups are unclear. A strong backbeat can win, so this is an estimate of the downbeat.
  Seeking, losing lock or changing songs clears it. Moving the accent keeps at least 80% of the usual interval.
- **Showing it.** Each area's **Beat** setting is Off, Subtle (default) or Strong (`"beat": "off"|"strong"`).
  Subtle takes every fourth beat, counting from lock until an accent stands out. Strong takes every second at drive 0.7 or more. At the grid time the
  newest visible word at least 120 ms old gets the accent. It stays with that word even as new words arrive.
  At confidence 0.8 or more and drive 0.5 or more, a non-calm style can pull in by up to 2.2% over the preceding
  110 ms. The kick lands on the beat and settles over 310 ms. A late frame can catch up within 100 ms.
  The accompanying detail rises over 90 ms and eases back over 650 ms, even across a faster beat.
- **One movement at a time.** Breaks, exits, cut-outs, returns, lifts and block kicks take priority over word
  accents. Combined block kicks stay within the fitted room (at most 8%). A keyword wash or a hold releasing
  also takes precedence on that word. Drawing a preview time skips live reactions.
- **Style.** Classic and other plain styles trade up to 62% of the fill for an outline. Sticker, ribbon and
  kinetic squash, neon brightens, tracking tightens, glitch and wide separate their colours, echo spreads its
  copies, western shifts its shadow, drip lengthens its drops and orbit nudges the word along. Typewriter and
  headline press down. Marker, karaoke and vertical take more of the tint.
- **Sound.** The strongest onset 20–140 ms after the visible beat (allowing for the host delay) shapes the
  recovery only when it reaches twice the usual onset. Compare the mean positive rise in bands 0–5, 6–45 and
  46–63. If one exceeds both others by a factor of 1.5, it adds a little compression, weight or tint respectively
  over 270 ms. An even rise leaves the style alone. These signals never trigger additional beats.
- **Returning choruses.** On repeated chorus blocks the beat opens a short accent line under the word over
  210 ms, growing to 55% of its width, then the full width in the final chorus. This replaces the outline.
  Styles with their own paint and vertical writing use tint instead. Side vocals and hook echoes skip this layer.
- **Slow and calm songs get less**: the listener rates how driving the music is (`drive`, 0-1): the tempo it feels
  like (the beat found, doubled when the half beats hit nearly as hard as the beats, since a 136 BPM song is found at
  68) from 75 BPM (0) to 120 (1), and how often it hits hard (3x the usual onset, over the last 6 s) from 0.3 a second
  (0) to 1.5 (1), half each, eased over a few seconds (Strong counts 0.3 more above the ballad cutoff). Under 0.15 (a ballad) there is no
  beat look and a music break keeps its line until the singing is near; under 0.5 the beat look comes every 8th beat
  and softer; under 0.45 a break moves every other beat and its words fade where they are. On the recorded songs: a
  calm 82 BPM stretch 0.14-0.28, a busier one 0.6-0.8, a 136 BPM song about 0.9.

An earlier beat kick (the whole line growing 3% on every bass hit) was taken out as too much; this one follows the
tempo instead of every hit, is subtle by default, and can be turned off on its own.

**Moments in the music.** With the Beat on (Subtle or Strong), the listener also tells moments as they happen
(`listenerOf`: `moments`, from each new set of bands; their mean is the level, 60 dB from 0 to 1), and the block moves
on them, on top of its style. Like the beat look, they follow `drive`: in a ballad (under 0.15) only cut-outs, under
0.5 half the kicks and line changes only zoom; and the kicks stay within the room the fit leaves for the beat (8% at
most). Only as the song plays (not in a drawn moment), so with the Beat off or no sound nothing changes:
- **Cut-outs** (the band stops for a beat, as at the end of a chorus): the level 12 dB or more under the top of the
  last 2 s in two sets running, after a steady sound (within 6 dB of that top in 70% of the sets 100-450 ms before;
  2 s heard first). The block goes dark, freezes dimly or freezes as outlines (plain type only). Calm lines
  favour the dim freeze. The pose fades from 600 to 900 ms. If the sound stays low the live line fades back
  over 300 ms. A return within 8 dB of the top by 1.2 s resumes at the current word with a 260 ms kick.
  The lyric clock keeps running throughout. Music fading away doesn't
  fall that fast, and staccato chords, a lone kick or a riff drop as far between their hits but aren't steady.
- **Hard hits after a line is sung** (the "dun dun dun" of a riff): a hit is an onset 3x the median of the last 8 s,
  90 ms or more after the last. From 400 ms after a line's last word until the next block (a gap shorter than a music
  break's 4 s), while hard hits come a second or more (a lone snare doesn't take a word), each hard hit takes the next word in reading order, the style's own
  way (rows for a style that leaves by rows); more at a time when far fewer hits are likely before the next block (at
  the rate they came lately). What is left goes with the line change. A block handed over to another area keeps the
  words the hits took gone.
- **Line changes on the beat**: with the beat found (on the half beats when they hit nearly as hard as the beats), on
  the last beat 90-520 ms before the next block (400 ms or more after its last word is sung) the block goes at once: a
  whip, a slam or a zoom, picked by the block (calm styles zoom); an area it moves on from doesn't hand it over word by
  word then. A block that starts within 100 ms of a beat lands with a kick. Not into a music break.
- **Lifts** (a louder part landing, as a chorus): the last 330 ms 4 dB or more over the 4 s before, with a clear hit in
  the last 400 ms, at least 6 s apart and outside the 4.5 s after a cut-out. In a chorus at drive 0.55 or
  higher, the main words compress for 220 ms while the block settles over 360 ms. This uses 78% of the
  available kick, rising to 100% in the final chorus. Calm styles and verses keep the simpler kick.
  A cut-out return or exit takes priority. While hard hits are taking a line's words neither lift lands, but a
  cut-out's return still slams. A drop uses the existing lift signal, so it only reacts once heard.

They were learnt from two songs mapped by hand (recorded, their beats, stops, riff hits and build-ups found offline,
and moves placed on them; taken out again, as per-song work). The moves that looked right there are the ones the sound
tells as it happens; a build-up's swell isn't, since a build-up is only clear once it has landed (in one of the songs
neither its busyness nor its loudness rose before the chorus), so only its landing (a lift) moves. On the second song's
sound: of cut-outs made in a copy of it, the 7 after a steady part were found (seen ~70 ms in, back within 40 ms of
the sound; one made inside its staccato verse riff wasn't), and none elsewhere but where it thins into its breakdown (no
sound back: the words come back without a slam); its choruses and
the part after the breakdown lift, and 2 places in verses; its verse riff gives 2.4 hard hits a second (most on the
riff's own hits), its choruses 0.4. `tools/lyrics-sound-check.mjs` checks them on made-up sounds (two cut-outs; none
in staccato chords, a lone kick or a fade; a hit on each kick and hat; one lift; no line going on the beat before it is
sung). The first song also taught the beat listener its bar count (above).

**Music breaks.** When the singing stops for 4 s or more before the next words (the last word sung, a held one let
go, to the next block with words; empty and ♪ lines count as the break; the song's last line has 25 s) and music is
playing as the break starts, the line doesn't just sit there or vanish:

- **On the beat**: with the beat found, the line moves on every beat (every other one in a calm song). It used to move
  once a bar, on the place in the bar that hit hardest, and a swap showed only every other move: the words changed on
  about every 3rd or 4th beat, which looked like it missed them. With no beat found, a hit three times the usual onset
  or more moves it, 900 ms apart, or any 2.4 s.
- **Leaving**: from the first beat, the words on screen leave one a move in a shuffled order (two, 220 ms or 40% of a
  beat apart, in a block of more than 8 words) until half are gone, each style its own way: neon flickers off, glitch splits and jitters away, typewriter backspaces,
  sticker peels off, wide and tracking pull their letters apart, ribbon fades where it is a row at a time (band and
  words), loud styles drop, the rest slide out to their side (`leaveLook`; a style's own `leave: "fade"` wins, and
  `leaveRows` makes its rows leave whole).
- **Coming back** (the default): once half the line is gone, each move brings back the word that left first,
  in its own place with its style's entrance (neon flickers on, typewriter types, sticker slaps on), and a third of a
  beat (260 ms at most) later
  another word leaves, so the line keeps changing; a one-word line goes and comes back. Words popping up around the area were
  tried first and taken out.
- 2 beats before the singing is back, what is left leaves (up to 120 ms apart, not all at once), so the next line lands on a clean area. The beat look on the
  newest word is off in a break.

A text area's **Music breaks** setting: Off (the line stays as it is), Leave on the beat, or Leave and come
back (default) (`"breaks": "off"|"leave"`); it needs the sound, like the beat. The ink of the leaving is part of the fit, and
words come back where they were. `tools/lyrics-preview.html?gaps&audio=fake` has
12 s breaks, half of them marked with a ♪ line.

It's on by default; a text area's "Move with the music" switch (`"sound": false`) turns it off, the beat with it. The sound is everything
the PC plays, not only Spotify, and the full mix: it can't tell when a word is sung.

## Styles

| name | look |
|---|---|
| `classic` | stacked rows of mixed sizes (stairs, mirrored stairs, centred, one big word); words pop, slide or zoom in |
| `side` | the first word standing up the left side, the rest stacked beside it; words pop, slide or zoom in |
| `giant` | one giant word at a time filling the area, slammed in, taking turns between an elegant serif and a heavy condensed face; behind a scene layer it gives the "word behind the subject" look |
| `neon` | words light up like neon tubes (flickering on, dipping now and then): hollow tubes with a white-hot core, or white letters in a coloured halo |
| `cinema` | the line as a tiny, widely spaced caption fading up word by word, with its strongest word (a keyword, or the longest) slammed in huge above it |
| `echo` | one big condensed word at a time, with outline copies stacked above and below that ripple out after it lands |
| `stacked` | a small italic serif lead-in over one huge heavy word (a keyword early in the line, or the longest), the rest small in a heavy sans |
| `ribbon` | the line on a slanted coloured band that wipes in, a thinner band of another colour behind it; words pop onto it and it drifts sideways; a glowing word lights up its stretch of the band like a highlighter |
| `orbit` | the line wrapped round a circle (an arch when short; two or three rings turning opposite ways when long), letters bent along it, spinning into place. Its rings shrink whole to fit, so where an area leaves its words under 36 px (or under 35% of what classic gets there) the block takes classic instead (or another of the area's styles); a full-screen area keeps it, an 800 x 300 one doesn't |
| `western` | big slab-serif words (Rockwell), one or two at a time, in white, cream or the song's tint, printed with a hard shadow |
| `sticker` | the CapCut caption: one chunky rounded lowercase word at a time, white with a thick black outline, bouncing in |
| `tracking` | one serif word at a time, its letters drifting apart while it is sung; the line's longest word in the accent colour |
| `drip` | graffiti words in a glowing colour (the song's tint when the line's is white) at odd angles and sizes, paint dripping from them |
| `marker` | brush-marker capitals (Ink Free) in a soft glow, written on from the left, the line split above and below the middle |
| `shatter` | heavy glowing words that fly together from shards as they come in and burst into pieces and sparks as the line leaves |
| `wide` | the sci-fi film caption: thin capitals spaced far apart, centred in calm rows; each word comes into focus as it is sung (a blur clearing, a faint red/cyan fringe settling), white shading down to silver |
| `spread` | a few heavy rounded lowercase words punched in across the area ("safe   to   say"), each with a zoom that blurs as it lands; longer lines in rows with plain spacing |
| `headline` | heavy italic capitals cut in hard, word by word, as a tight left-aligned block: each row a big word with the next one or two small beside it, lined up at the top |
| `kinetic` | A poster builds one row at a time. Words enter over 180 ms. Earlier rows lift, shrink by 12% and dim by 16% over 210 ms. Rows starting within 240 ms move together. Up to four words with 300 ms each get individual rows. A hook, keyword or long word gets the largest type. Select it directly with or without sound. Automatic mixes include it when the area hears the sound and its Beat is on (not only once music is heard: a song's styles would change as it plays). |
| `oneword` | one big word at a time, slammed in with a shake; each word replaces the last |
| `karaoke` | the whole line shows dim; each word lights up and hops as it is sung |
| `outline` | words come in as outlines that fill from the left |
| `glitch` | words land with a red/cyan split that jitters and settles, and glitch again now and then |
| `typewriter` | typed letter by letter on strips of tape, with a blinking cursor (always a monospaced font) |
| `split` | Two horizontal halves meet over 205 ms. A beat briefly offsets them again. |
| `negative` | A tinted stencil wipes in over 160 ms, one word at a time. The wallpaper shows through the letters. A separate 2048 × 512 surface keeps the cut away from other layers. |
| `afterburn` | A heavy italic word slides to a stop in 160 ms. Two trailing copies catch it within 255 ms. A beat gives it a shorter trail. |
| `mosaic` | Alternating dark and tinted tiles unfold over 180 ms. Each row shares out spare width and leaves together. |
| `magnet` | A keyword, hook or long word anchors the line. The surrounding words drift towards it over 340 ms, with a small pull on the beat. |
| `manga` | One tilted word bursts onto a halftone field. Beats extend the speed lines behind its inked outline. |
| `scrawl` | One word at a time in big hand-lettered letters (sized to the area, as Giant), like an animated film's lyric video. The letters are its own, not a font's (`SCRAWL`: A-Z, digits, accents, so Polish too): tall and narrow, each stroke thicker at one end and cut askew, each letter turned and raised a little its own way, the word leaning. A thin ink outline and a broken line down the middle of each stroke, on a pale cut-out bigger than the letters all round, like a sticker's edge, white whatever the song's tint (a keyword's goes a little to its colour at the bottom), the wallpaper showing through a little. Redrawn 12 times a second, a little different each time, as hand animation "on twos"; it slams in. Beats make it jitter harder. Cyrillic, Japanese and others, and a text area's own font, get the same outline and cut-out round that font's letters. On the big moments (`splashOf`) paint is thrown over part of one word of a chorus' block: the one shouted, else the hook's, else at the last chorus its longest; in the line's tint, only on the letters, opening as the word hits. |
| `ransom` | The line put together from cut-out letters, each from another magazine: nine faces, nine papers (one in the song's tint), never the same twice running, some lower case, some torn along a side, slapped down one after another as the word is sung. A keyword or a mark has every other scrap in its colour; a beat rattles them. Always in these faces; words in joined scripts (Arabic, Hindi...) are cut out whole. |
| `chalk` | Chalk capitals written on from the left, broken up as on a rough board (`grainTile`), dust falling as each word is written. In the line's last moments an eraser goes over it row by row, back and forth, leaving a smear that fades (a short line just fades). |
| `polaroid` | A guest, for up to 8 words with something to draw: an instant photo dropped on the screen with a bit of tape, developing to a picture of what is sung (two where the card is wide), the words handwritten in dark ink on its white edge. |
| `stardust` | Specks sampled from the letters gather into serif words, shimmer on beats and scatter at the end of the line. |
| `slash` | A diagonal streak reveals a word. Beats reopen the cut briefly and the halves slide apart on exit. |
| `tunnel` | Upcoming words approach in outline, turn solid as sung and accelerate past the viewer. Beats push the active word forward. |
| `gravity` | Words drop into rows, bounce twice and lift away together. A beat or the next landing nudges a word up. |
| `credits` | Serif rows roll upward as the singer moves through the line. The current row comes into focus and beats light up the active word. |
| `parallax` | Large foreground rows and smaller tinted rows drift in opposite directions. Beats nudge the two layers apart. |
| `vhs` | Monospaced words with scanlines, colour bleed and a rolling strip of tape distortion that jumps on beats. |
| `elastic` | Each rounded word springs from narrow to wide and settles. Beats stretch and squash it again. |
| `soundwave` | A word opens vertically over 64 bars showing the stereo average of each frequency band. Beats raise the bars. Without an audio feed, a timed wave fills in. |
| `notebook` | handwritten lower case (Ink Free), as notes: rows from the left, each word a little off the line and turned, written on from the left. The words it has a picture for (two, one in a line under 4 words) get it drawn in the margin beside their row as they are sung, on the side nearer the word, the word underlined in the tint; a line without one gets the word that stands out (shouted, the hook, else its longest) underlined or circled in red, most of the time |
| `weather` | the line plain and clear, its weather word in the tint with a glow, and the weather it brings over the whole area, behind the words: rain, drizzle (tears), a storm with lightning, snow, embers rising (fire), hearts floating up (love), stars (and a shooting star at night), the sun's rays, glitter (shine, diamonds), petals (roses), coins (money), notes (song), birds, butterflies, bubbles (ocean), clouds (dream), z's (sleep). It comes in as the word is sung and leaves with the block. A guest |
| `map` | the line in a bold serif, and under it a dotted route drawn on from the word that sets off (drive, fly, train, away, a place...): from a ring to a red pin with the place's name ("Paris", "w Warszawie": Warszawa) dropping in when it is sung, else an X; a car drives it, a plane flies it, a train, a rocket; "back" goes out and comes round again. A guest |
| `rebus` | the line as a picture puzzle: the words it has a picture for (the block's first two kinds, up to 4 words) are drawn instead of written, big, in the tint, each with its word small under it (a calendar or a clock says it itself, and a clock takes the "a.m." after its number); the other words in a heavy rounded sans, popping in as they are sung. A guest (see Picking a style) |
| `vertical` | Japanese or Chinese only: written top to bottom in columns read right to left, as on Japanese posters and music videos, bold or light; each line of the block starts a column (a long one carries on in the next, between phrases, a phrase up to 2 longer than the column kept whole); characters come down into place one by one as their phrase is sung; columns line up at the top, step down, or sit centred; `ー` and Latin words turn on their side, small kana sit high and right; the phrase with the most kanji in the tint |

Split, Negative, Afterburn, Mosaic, Magnet, Manga, Stardust, Slash, Tunnel, Gravity, Credits, Parallax, VHS, Elastic
and Soundwave follow Kinetic's selection rule. You can select them explicitly
with Beat off. Automatic mixes include them with sound enabled and Beat on. They shrink away on a beat exit.

In Follow the song, Impact and Raw favour Manga and Slash, Dream and Intimate favour Stardust,
Electric favours Slash and Tunnel, Cinematic favours Tunnel and Stardust, Flow favours Tunnel and Gravity,
and Playful favours Gravity and Manga.

Cinematic and Intimate also favour Credits. Parallax suits Cinematic, Dream and Flow, while VHS suits Raw
and Electric. Elastic gets a boost from Impact and Playful, and Soundwave
from Impact, Electric and Flow. With sound and Beat on, personality also affects a pinned style.
For example, Impact makes Gravity land faster and bounce higher than Dream. The influence slider blends
these changes with the ordinary animation, and the same motion eases off in bridges and outros.

## Pictures

Notebook and Rebus draw little hand-drawn pictures for some words, drawn in stroke by stroke as the word is sung, as if
by a pen, wobbling a little while they stay, as if drawn frame by frame (`DOODLES`, `drawDoodle` in
`lyricsengine.js`). Weather turns some of them into weather over the area (`SKY`, `drawSky`), and Map draws a
route for the travelling ones (car, plane, train, away, back, a place's pin):

- **Props** read the words: a weekday is a calendar with its day circled in red and an arrow to it, "weekend" both
  days, a month its page with a day circled; a time ("3 a.m.", "3am", "3:30 pm", "three o'clock", "midnight",
  "noon") a clock whose hands spin round to it, its time under it. With night words in the block, a small moon by
  them.
- **Pictures**: a heart (love), a broken heart, a flame (fire, burn), snow, a star (star, wish), a moon (night), a
  thought cloud (dream), the sun, rain, a bolt, a tear, a coin (money), a diamond, a crown, a note (song, dance), a
  phone (call), a car (drive), a house (home), a wave (ocean), a bird (fly), an eye (eyes), infinity (forever), a
  grave, sparkles (shine, gold), a flower, a key, a door, a plane, a rocket (space, planet), a ring (wedding), a cup
  (coffee, tea), a wine glass (wine, drink), lips (kiss), a smiley (smile, happy, laugh), zzz (sleep, tired), a cat,
  a butterfly, a camera (photo, picture), a train, a city skyline, a mirror, a road (journey, trip), a map pin (a
  place: Paris, London, New York, Warszawa, w Krakowie... `PLACES`).
- **Arrows**: up, down, back, away.
- **Polish**: the same pictures for Polish words, mostly by their stems as Polish words take many endings (kocham,
  miłość, serce, noc, ogień, deszcz, łzy, gwiazdy, marzenia, śpiewam, wracam do domu...), and Polish days and months
  as sung (w piątek, w sobotę, w grudniu), on a calendar with its name and Polish initials (P W Ś C P S N). `DOODLE_WORDS`,
  `PL_DAYS`, `PL_MONTHS`.

A block's pictures are its props first, then pictures, then arrows (the commonest words), each kind once.

Pictures wear out (`pictureBudget`): a song draws each kind in 3 blocks at most, a chorus coming back included, and
never in two blocks running, so a song that keeps singing "star" or "night" doesn't draw the star line after line.
Very common words aren't pictures at all ("see", "look", "always", "free"). A guest left with nothing to draw goes
back to the style it was dealt.

## Writing a style

A style is an object in `styles` in `lyricsengine.js`. The engine does the shared work, so a style never has to
handle timing, colours or fitting:

- **Timing.** Spotify gives only when each line starts. The engine works out how fast each song is sung from all its
  lines: the time to the next line per letter, taken from the song's tighter lines, since a line followed by a pause
  doesn't show the pace. It then brings each word in at that pace, weighted by length, and gives every word a start
  time. The last word stays on screen about 350 ms before the next line (at least half a line's time still goes to its
  words coming in). A slow song spreads its words out; a line before a break still finishes on time instead of
  stretching over the break.
- **Short lines.** In fast parts, lines on screen under 1.5 s join the lines after them (up to 12 words, or 24 when a
  few words would show under 0.8 s), so a block stays long enough to read instead of flashing by. Each word still
  comes in on its own line's time. A style lays out the whole block as one line.
- **Chaining.** In a fast part (each line on screen under 2.3 s, `CHAIN_GAP`), lines keep joining the block, each
  coming in under the last while those stay, so more of the part is on screen at once instead of going line by line:
  up to 4 lines, 16 words and 64 letters (so the text doesn't shrink too far) within 7 s. A chain ends at a slower
  line, an empty one, or a line sung before (a chorus coming back starts its own block and keeps its look). A slow
  song is unchanged.
- **Colours.** The text is white (`main`). Each song takes one tint (`accent`) from the widget's colours, whose hue
  drifts up to 25° either way through the song. The cover chooses among them: the app reads the song's cover once
  (Spotify's image servers only; `CoverColors.cs`) for its up to 3 strongest hues, at least 35° apart (a grey or
  black-and-white cover gives none: the colours as without a cover), leaving out one within 30° of a keyword's colour
  unless that leaves none (`tintsOf`). With colours of the area's own (a palette that suits its wallpaper), the
  colours to pick from are the area's nearest each cover hue (within 60°; none that close: as without a cover), so the lyrics keep to the wallpaper and follow the
  song; with none set, the cover's hues themselves, each made a tint like the built-in five, strong and as bright to
  the eye (`pastelOf`). The song's seed and its theme pick among them as among the five. The cover arrives a moment after the song: the line on screen keeps its colours and the next takes the tint; `flash` is the tint, lighter. Every white word comes in in that light
  tint and turns white over 0.65 s (a held word or the line's tint word over 1.4 s), so colour moves through the line as it is sung and the screen settles to white.
  Keywords bring the other colours.
- **Place.** When the line leaves room in its area (a big area, a short line), it goes to one of nine spots (a
  corner, an edge's middle, the middle), never the same as the line before; otherwise a little off the middle.
- **Fit.** The engine samples every word's look through its animation (and the block's motion), measures the real ink,
  and scales the line to stay inside the safe area (6% in from each edge). Effects such as the scene's colour split
  shift the picture by a few percent.

The style supplies:

- `layout(L)` → `{ items, tilt?, zoom?, ...anything the style needs later }`
  - `L` has `words` (capitals), `times` (each word's start), `t0`, `t1` (this line and the next), `end` (the last
    word's start), `W`, `H` (the layer in px), `base` (the base size in px), `rnd()` and `pick(array)` (seeded),
    `width(text, px, font?, weight?)`, `rowsOf(from, to, mostWords = 2, letters = 13)`, `placeRows(rows, base,
    align)`, `family` (the font in use) and `ownFont` (the area sets a font: keep to it instead of the style's own).
    `align` is `center`, `left`, `right`, `stairs` or `mirror`. Each row gets a size factor `f`. `lines` has each
    line of the block's words, `[from, past the last]`.
  - Each item is `{ text, word (its index, for its start time), cx, cy (its centre), px, rot?, color? }`. `color` is a
    role (`"main"`, `"accent"`, `"flash"`) or a CSS colour. `font` and `weight` override the style's for that item.
    `key` is the word as sung when `text` differs (spaced-out or lowercased letters), so keywords still match. A
    style may set its own fields on items (for example `end`).
  - `tilt`: radians, or leave it out for a random ±4.5°. `zoom`: how much the block grows while the line lasts
    (default 0.06). (`swap` is no longer used: colours don't swap.)
- `animate(item, ms, st)` → `null` (not drawn yet, or not any more) or
  `{ sc, dx, dy, rot, alpha, color, pad, padX, ... }`. `pad` is extra px around the ink, for strokes and offsets;
  `padX` extra px to the sides only (for an effect wider than its word). Without
  it, words pop in using `st.entrance`.
- `paint(ctx, item, look, color, st)`, optional: draws the word at the origin (centred, middle baseline) with
  whatever `animate` returned. Without it, the text is filled in `color`. A paint that fills the word's text should
  call `heavy(ctx, look, color, text)` first, so a held word gets heavier.
- `hold(look, item, ms)`, optional: a held word's look in this style, after the usual one (see Held words): it reads
  `look.held` (0-1 through the hold and back), `look.heldS` (how much), `look.heldP` (how far through, 1 after) and
  can change anything, `hBold` included (0: no heavier letters). `heldShake: true` shakes like a loud style.
- `block(prog, ms, st)`, optional → `{ zoom, dx, dy, rot, shake }` for the whole line. `shake` is the most px the
  block moves sideways, so the fit leaves room for it.
- `font`, `keepFont`, `weight`, optional: the style's font (used when the widget sets none), whether it wins over
  the widget's, and a CSS weight.
- `kind` (`"word"` or `"line"`), `energy` (`"loud"`, `"mid"`, `"calm"`), optional: see Picking a style. The table
  before the engine sets them for the built-in styles.
- `cjk`, optional: the style is only for Japanese or Chinese (see Picking a style).
- `most`, `slow`, optional: the most words a block may have for this style, and the fewest ms a word (on average)
  it needs (one-word-at-a-time styles). Blocks it doesn't suit get another style; the card waits for one it suits.
  Preferences only: with one style chosen, or `mix: "song"`, every block gets it.
- `needs`, optional: the least a block must have to draw (its `cu.doodle`: 3 a prop, 2 a picture, 1 an arrow) for
  the style to suit it. `draws`, optional: the kinds it draws (a Set): `needs` counts only them, and the picture
  limit gives it only them (`L.kinds`). `doodle`: the style leans to blocks with something to draw. `guest`: never
  dealt; the guest pass gives it a block it suits now and then (Rebus, Weather, Map, Polaroid).
- An item with `box` (`[left, top, right, bottom]` round its middle) is a shape of the style's own (Map's route,
  Weather's sky): its ink is that box, for the fit, and it isn't a keyword. `st.screen` (`{ m, W, H }`) is the area's
  transform before the block's moves, for a paint that draws over the whole area (Weather).
- `letterBox` on an item: for a word in letters of the style's own (Scrawl, Ransom): its ink box in units of `px`, used for
  the fit in place of the font's measure. It stays a word (its keyword and a marked `!` still count); its paint returns in `lettersPass`.
- An item with `pic` (`picItem`: a doodle, `{ kind, k (px per unit), seed, ... }` from `doodlesIn`) is a picture:
  its ink is the doodle's box, so the fit keeps it in the area; it takes its word's keyword colour; the style's paint
  draws it with `paintPic` (`look.now` from its `animate`: the ms to draw at).

Words reach a style as capitals with punctuation off (`L.words`); `L.marks[k]` has word k's marks (see Punctuation
and repeats). The engine applies them to items showing one word, so a style needn't.

## Testing

The sound checks put the strongest kick in each of four places and try equal kicks, then check the word
target, a freeze, its return and a final chorus landing. Chrome preview checks with synthetic drums and
Strong covered all five new styles on marked lines at 1100 × 580, holds at 800 × 300 and fast lines at 520 × 820.

The sound checks exercise a 500 ms grid, late frames, word changes during recovery, weak locks, ballads,
preview isolation, a lift, three frequency ranges and three choruses. The shape checks cover Kinetic's row
movement and the fallback cast. In Chrome with synthetic drums and Strong, Kinetic stayed outside the 3% edge
strip on the marked lines at 1100 × 580 and the held lines at 800 × 300. Its sideways exit travels 9% of the
area width. The new effects have been checked on synthetic audio only.

`tools/lyrics-preview.html` runs the engine on made-up lyrics. Serve the repo root
(`python -m http.server 8765 --bind 127.0.0.1`) and open `http://127.0.0.1:8765/tools/lyrics-preview.html`.

- Pick a style or font from the bar at the top.
- In the console, `check()` draws every line of every style every 33 ms and counts frames whose ink comes within 3% of
  the edge. It should report 0 hits for every style.
- `sheet(line, ms)` draws every style side by side.
- "all" in the Style menu follows the song's shape. `check()` runs one style at a time, so it never reaches the shape
  mix: check that on a made-up song with a chorus and `?audio=fake&held=big&beat=strong` (the peak's beat and held
  words are the strongest there are).

`tools/songfeed/fakesong.py` and `push.py` stand in for the Trakt server's Spotify feed with made-up songs. Point a
test config's `songServer` at `http://127.0.0.1:6072`. Never test with real lyrics or titles in logs or screenshots.

## Songs with a scene of their own

A song can have a scene drawn for it that covers scene and video wallpapers while it plays, lyrics included (not web
pages). So far: "My War" by Shinsei Kamattechan. The code is in `web/songscene/`: `overlay.js` (which songs, fading in
and out, the clock), `plan.js` (which shot shows when), `scene.js` and the rest (the drawing, all original). Program
settings: "Show songs' own scenes" (`songScenes`) and "Softer flashes in them" (`songScenesSoft`), both on by default.

- `score.js` times the shots of the full song and the TV size to its beat (144 BPM), in the anime opening's order: a
  rifle shot on the first beat of every bar before the singing, five on the sixteenths in the quick cuts. A shot's colour
  splashes out of the muzzle and swells into a cloud there, its streak leaves along the barrel and curls away (`shot` in `blast.js`), a band of the colour stays in the sky a while (`trail`); they fire from the far end of the line to the near. The scene
  listens too, and moves itself onto the beat it hears when Spotify's position is a little off. Words come in 250 ms
  early; everything else is on the beat.
- The drawn things are in `ink.js` (soldiers, ships, tanks, the airship) and `props.js` (statues, Titans, the hand, the street and
  its tower); smoke, the skull in it and blasts are in `blast.js`.
- For another version (live, sped up...), the plan comes from the song's timed lyrics: calm shots for verses and breaks, loud ones for the chorus, cuts where
  a line starts. A song without timed lyrics gets the scene without words, alternating calm and loud.
- A loud shot opens like a blot out of its own blast over the last picture, most of the way in 0.1 s, so the cut stays
  on the beat; a calm one dissolves in. Between two shots the camera sometimes flies through the smoke (`burst`).
- It runs at 60 fps, and a scene it covers at 5. On a slow PC it drops to 30 fps, then the picture gets smaller, then
  its clouds softer.
- `tools/war-preview.html` plays it for a made-up song. In a running page, `laioScene.songScene.state()` tells what it does.
- A new file the scene page loads must be allowed in `WebFiles` (`WeProject.cs`), or it gets a 404 in the app only.

## Keywords

Words that get their own colour and effect wherever they come up, in every style. They're set under **Keywords** in
the text areas editor and stored as `lyricKeywords` in the config:
`[{ "words": "fire, burn*", "color": "#FF6A1A", "effect": "flicker" }]`. Words are matched in capitals, letters and
digits only; a trailing `*` matches any ending. Leaving the list out uses the starter set in `LyricKeywords.cs` (39
groups: a colour where the word means one, such as fire, ice, gold, blood, night, light, water; every colour word, with
gems and metals, in its colour (red, crimson, ruby... black a dark slate that still reads, "rainbow" and "colours" in
every colour; also neon, glitter, sunset, smoke, poison); only an effect where it doesn't, such as boom, crazy,
dance, run); `[]` turns keywords off. With white text, keywords are where most of the colour comes from. A list of
your own keeps its entries when the starter set grows: the editor's "+ N starter keywords" adds the starter groups
none of whose words the list has yet.

Effects (`keywordLook` in `lyricsengine.js`): `glow` (soft, close to the letters), `flicker` (fire), `pulse`
(heartbeat), `big` (rows make room for it), `shake`, `rise` (hovers), `fall` (rain: drops fall from the letters),
`rainbow`, `glitch`, or none (colour only). A keyword without a colour takes the song's tint, so it stands out and
still matches. Effects keep the word in place, so the block stays put. An effect changes the word's look after the
style's, so the engine's fit counts it (`halo` is the room it needs).

A keyword comes in like any other word and switches to its colour and effect 180 ms later (`SWITCH`), with a kick
(22% bigger, easing back over 320 ms). As it switches, the words already on screen take its colour (or the tint, for
one without), 80% at first and gone in 900 ms (`WASH`, `washLook`), with a glow, and a short shake for a `shake` or
`glitch` keyword, a beat for a `pulse` or `big` one. Each keyword word washes the line once; the hook doesn't.

## Text areas (zones)

In the Wallpapers menu, open a scene's or video's settings and choose **Edit text areas…**. Over a picture of the
wallpaper, as its monitor shows it:

- Add lyrics, title or artist areas.
- Drag an area to move it, drag its corners to resize it, and drag the round handle to turn it. Arrow keys nudge it;
  Delete removes it.
- On the side, pick an area (they're numbered as on the picture) and set it up in tabs. **Area**: what it shows, its
  depth (behind a scene layer, or on top), a scene layer's effects, its angle, Duplicate and Remove. **Look**: font,
  size, Behind the text, and the tints (lyrics) or the colour, alignment, capitals and shadow (title and artist).
  Lyrics areas also have **Styles** and **Motion** (how early lyrics show, held words, moving with the music, the beat
  and music breaks).
- **Styles** lists the styles by look (Clean, Bold, Glow and retro, Motion and space, Japanese and Chinese; a style the
  wallpaper has that isn't in one goes under Other), with All and None for each group and for all of them. Every style
  ticked is stored as none (`styles` left out), so styles added later join in; with none ticked the area keeps its last
  choice until one is. A ♪ marks the styles made for the beat (`beatStyles`): with every style ticked, they're used
  only while the Beat is on. **Try** shows one style on its own on the wallpaper, a new pick each line, with made-up
  lyrics; it isn't saved, and Stop, another tab or another area ends it. Resting the pointer on a style says what it
  does. The groups are `STYLE_GROUPS` in textzones.js; tools/lyrics-shape-check.mjs checks that every style is in
  exactly one.
- **Behind the text** makes an area readable on bright parts of the wallpaper: a dark glow around the letters, or a
  soft dark cloud behind them, with a darkness slider. It follows whatever the area draws, every lyrics style included
  (`backdrop`: "halo" or "cloud", `backdropStrength`: 10-100). The dark part is made from the letters alone, without their
  glow or shadow (counted in, a glowing word's grew into a wide muddy cloud), and the text with its glow goes over it.
- On a video, areas are drawn over the video (scenezones.js `flat()`, on a canvas in video.html): there are no layers,
  so depth and effects don't apply, and fonts are installed ones.
- Every change shows on the wallpaper at once, with outlines. "Preview with made-up lyrics" plays a made-up song when
  no music is on.
- **Save** keeps the areas; **Cancel** puts the saved ones back. A new depth, effect source or font file needs the
  scene loaded again, which Save does.

With several lyrics areas, a block (the lines on screen together) stays in one area, and the lyrics move on to
another (by a seed, never the same one) where it fits, but not at every such place, and never after a single block
there: after a pause (an empty or ♪ line) or as a part sung before starts or ends (a chorus coming back), 65 in 100
times; as the song's hook comes in, or on each block from the 4th in one area, 35 in 100 (so most runs end between
the 4th and 7th block); after 8 blocks, surely. So it may go back
and forth where the song does, just not every time. The plan is made once a song, so it is the same every time
(scenezones.js `areaPlan`). A 3.5-minute song moved 12 times (21 when every such place moved it).
When the next block goes to another area, the old one's **Next area** setting (`"handover"`) says how it leaves:

- **Hand over** (default): it stays, and its words (rows, for ribbon) leave one by one in reading order, each as a
  word of the new block lands in the other area but never in a burst (at least 220 ms apart, down to 120 in a long
  block), the style's own way (as in a music break), all within 2.6 s. Words
  a music break had already taken stay gone.
- **Teleport** (`"teleport"`): its words glitch out within 0.3 s while a streak of light, in the new area's colour,
  runs from the old area's middle to the new one's (420 ms, a flash where it leaves and one where it lands).
- **Cut** (`"cut"`): gone at once, as before.

The editor shows the setting once there are two or more lyrics areas (`lyricsengine.js` `shownBlock`, `drawPast`).

The area the lyrics aren't in is used too, where the block has room for it (not in a block the lyrics have just moved
in, while the old area hands over):

- **Duets** (`duetPass`, in any area): 3 words or more in brackets (or a whole line of 2) that aren't only ooh and yeah
  are a second singer. In a song with two such runs or more, that voice shows at the right, full size, in the colour of
  brackets and in a style of its own, and the first voice keeps left. A block with both is two blocks at once
  (`voices`: the first at the top left, the second at the bottom right; side by side in a very wide area), each with
  its own state. Not where a voice would come out under 30 px and smaller than with the tag (a small area), with one
  style per song, where the song has subtitles or word translations (their row needs the room), nor when the side
  words go to another area (below): the brackets are then the tag on the line, or that area's.
- **Side words**: in a block with other words, its words in brackets (backing vocals, ad-libs) and a quote that ends
  a line after other words (and she said "I love you") go to the other area, each as it is sung, in their own
  colour; the block's main words fill their area without them. A quote with words after it stays in its line, as the
  line reads on through it; a block all in brackets stays as it is (`sideOf`).
- **The hook's echo**: as the song's hook comes in (the first block with it after one without), in a block with other
  words too and no side words, half the time (by a seed) the lyrics stay where they are and the other area shows the
  hook's words once more, on their own, as they are sung, while the line plays on in full (`hookRun`).
- Both stay until the block ends and then leave the way the area's **Next area** setting says, as does anything an
  area stops showing (`scenezones.js` `lyricZones`).

On songs played with two areas: 4 blocks of 42 and 2 of 44 sent side words over (the rest were blocks the lyrics had
just moved in); the second song echoed its hook once and moved 10 times.

Areas are stored as `"widget": "zone"` entries in the wallpaper's `sceneWidgets` list (fields in
`web/scenezones.js`). The first save replaces older widget entries (`title`, `artist`, `lyricsPop`, ...), which the
editor turns into areas when it opens. Before that, the config is copied to `config.json.before-text-zones`.

How it's drawn: every area is drawn by the scene page on a canvas layer the size of the scene, one layer per
depth/effects pair. That is why areas can change while the scene runs.

A scene wider or taller than its monitor is cropped (only its middle shows: a 5760x1080 scene on a 16:9 monitor shows
its middle third). Text goes in the part of an area the monitor shows, so it isn't cut off at the screen's edge; this
holds for areas at 0, 90 or 180 degrees (a tilted area keeps its whole size). The editor's outline is the area as set.

An area's shape changes how lyrics break into rows: wider than 2.2:1, rows get longer (up to 4 times as many words and
letters), so a long line in a flat strip runs along it instead of shrinking into a tall stack; narrower than 0.8:1,
rows get shorter (down to one word).
