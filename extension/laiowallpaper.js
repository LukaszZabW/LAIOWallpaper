// LAIOWallpaper for Spotify (a Spicetify extension): tells LAIOWallpaper on this PC what Spotify is playing, with the
// song's lyrics, so text areas on scene wallpapers can show them. It only talks to 127.0.0.1 (LAIOWallpaper's song
// port, 7651 unless changed) and to Spotify itself for the lyrics.
//
// Settings (Spotify's console, Ctrl+Shift+I, then Spicetify.LocalStorage.set(key, value), then restart Spotify):
//   "laiowallpaper:url"        LAIOWallpaper's address, if its song port was changed (default http://127.0.0.1:7651)
//   "laiowallpaper:alsoSendTo" another address that takes the same reports (POST {url}/api/spotify/playback), such as
//                              a Trakt bridge; left out: none
(function laiowallpaper() {
  if (!globalThis.Spicetify?.Player || !Spicetify.Platform?.PlayerAPI || !Spicetify.LocalStorage) {
    setTimeout(laiowallpaper, 100);
    return;
  }

  const VERSION = "1.0.0";
  console.log(`LAIOWallpaper for Spotify ${VERSION}`);

  const trim = s => String(s || "").trim().replace(/\/+$/, "");
  const targets = [
    { name: "LAIOWallpaper", url: trim(Spicetify.LocalStorage.get("laiowallpaper:url")) || "http://127.0.0.1:7651", timeout: 3000 },
    ...(trim(Spicetify.LocalStorage.get("laiowallpaper:alsoSendTo")) ? [{ name: "also", url: trim(Spicetify.LocalStorage.get("laiowallpaper:alsoSendTo")), timeout: 10000 }] : []),
  ].map(t => ({ ...t, endpoint: `${t.url}/api/spotify/playback`, pending: null, busy: false, down: false }));

  let cachedLyrics = null, currentUri = null, lyricsGeneration = 0, lyricsLoading = false, lyricsRetryAt = 0, lyricsTries = 0;
  let lastPlaying = false, lastSentAt = 0, lastSentProgress = 0;

  const token = () => Spicetify.Platform?.AuthorizationAPI?.getState?.()?.token?.accessToken || Spicetify.Platform?.Session?.accessToken || null;

  function post(url, options) {
    const host = new URL(url).hostname;
    const loopback = host === "127.0.0.1" || host === "localhost" || host === "[::1]";
    return fetch(url, loopback ? { ...options, targetAddressSpace: "loopback" } : options);
  }

  function progressNow() {
    try { const p = Spicetify.Player.getProgress(); return Number.isFinite(p) ? p : null; } catch { return null; }
  }

  // The song's lyrics from Spotify (the same ones its lyrics view shows), timed by line where Spotify has times.
  async function fetchLyrics(trackUri, imageUri) {
    const trackId = trackUri.split(":")[2], access = token();
    if (!trackId) return null;
    if (!imageUri) throw new Error("no cover yet"); // (the lookup needs it: tried again)
    if (!access) throw new Error("no Spotify access token yet");
    const url = `https://spclient.wg.spotify.com/color-lyrics/v2/track/${encodeURIComponent(trackId)}/image/${encodeURIComponent(imageUri)}?format=json&vocalRemoval=false`;
    const res = await fetch(url, {
      signal: AbortSignal.timeout(8000),
      headers: {
        Accept: "application/json", Authorization: `Bearer ${access}`,
        "Spotify-App-Version": Spicetify.Platform.version, "App-Platform": Spicetify.Platform.PlatformData?.app_platform || "win32",
      },
    });
    if (res.status === 404) return null; // no lyrics for this song
    if (!res.ok) throw new Error(`lyrics: HTTP ${res.status}`);
    const json = await res.json();
    if (!json?.lyrics) return null;
    return {
      syncType: json.lyrics.syncType || "UNSYNCED", provider: json.lyrics.provider || "spotify", language: json.lyrics.language || "unknown",
      lines: (json.lyrics.lines || []).map(l => ({ startTimeMs: parseInt(l.startTimeMs || 0), words: l.words || "", endTimeMs: l.endTimeMs ? parseInt(l.endTimeMs) : null })),
    };
  }

  function readPlayback() {
    try {
      const track = Spicetify.Player.data?.item;
      if (!track) return null;
      const isPlaying = Spicetify.Player.isPlaying(), progressMs = progressNow();
      if (typeof isPlaying !== "boolean" || progressMs === null) return null;
      return { track, isPlaying, progressMs };
    } catch { return null; }
  }

  function send(event) {
    const playback = readPlayback();
    if (!playback) return false;
    const { track, isPlaying, progressMs } = playback;
    const albumArt = track.metadata?.image_xlarge_url || track.metadata?.image_url;
    if (track.uri !== currentUri) {
      currentUri = track.uri; lyricsGeneration++; cachedLyrics = null; lyricsLoading = false; lyricsRetryAt = 0; lyricsTries = 0;
      event = "song_change";
    }
    const payload = {
      event, name: track.name, artist: (track.artists || []).map(a => a.name).join(", "), album: track.album?.name || "",
      albumArt, uri: track.uri, isPlaying, progressMs, durationMs: track.duration?.milliseconds || 0,
      lyrics: cachedLyrics, timestamp: new Date().toISOString(),
    };
    lastSentAt = Date.now(); lastSentProgress = progressMs; lastPlaying = isPlaying;
    for (const t of targets) { t.pending = payload; void flush(t); }

    // The song arrives at once; its lyrics follow when Spotify has them. A lookup that fails (no token yet, a busy or
    // slow Spotify) is tried again 3 s later, then 8, 15, and every 30 s, each on a timer of its own (waiting for the
    // next 30 s report made one failed lookup cost the song's first 30-60 s).
    if (!lyricsLoading && Date.now() >= lyricsRetryAt) {
      lyricsLoading = true;
      const generation = lyricsGeneration;
      fetchLyrics(track.uri, albumArt).then(lyrics => {
        if (generation !== lyricsGeneration || Spicetify.Player.data?.item?.uri !== track.uri) return;
        cachedLyrics = lyrics; lyricsLoading = false; lyricsRetryAt = Infinity;
        send("lyrics_update");
      }).catch(e => {
        if (generation !== lyricsGeneration) return;
        const wait = [3000, 8000, 15000][lyricsTries++] ?? 30_000;
        lyricsLoading = false; lyricsRetryAt = Date.now() + wait;
        setTimeout(() => { if (generation === lyricsGeneration && !cachedLyrics) send("heartbeat"); }, wait + 50);
        console.log("LAIOWallpaper for Spotify: no lyrics yet:", e.message);
      });
    }
    return true;
  }

  // One report at a time per address, only the latest waiting. An address going away or coming back is logged once
  // (LAIOWallpaper not running is normal: nothing is shown to the user).
  async function flush(t) {
    if (t.busy) return;
    t.busy = true;
    try {
      while (t.pending) {
        const payload = t.pending;
        t.pending = null;
        try {
          const res = await post(t.endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload), signal: AbortSignal.timeout(t.timeout) });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          if (t.down) console.log(`LAIOWallpaper for Spotify: ${t.name} is receiving again.`);
          t.down = false;
        } catch (e) {
          if (!t.down) console.log(`LAIOWallpaper for Spotify: ${t.name} not reachable (${t.url}):`, e.message);
          t.down = true;
        }
      }
    } finally { t.busy = false; }
  }

  Spicetify.Player.addEventListener("songchange", () => send("song_change"));
  Spicetify.Player.addEventListener("onplaypause", () => send("play_pause"));
  // A seek: the position drifting more than 2 s from where it should be.
  Spicetify.Player.addEventListener("onprogress", () => {
    const playback = readPlayback();
    if (!playback) return;
    if (!lastSentAt || playback.track.uri !== currentUri || playback.isPlaying !== lastPlaying) { send("play_pause"); return; }
    const expected = lastPlaying ? lastSentProgress + (Date.now() - lastSentAt) : lastSentProgress;
    if (Math.abs(playback.progressMs - expected) > 2000) send("seek");
  });
  // Spotify's player can be there before its state is: try the first report again until it works.
  (function first() { if (!send("song_change")) setTimeout(first, 250); })();
  // While playing, a report every 30 s keeps the lyrics in step; one also goes out if an address was down (LAIOWallpaper
  // started after Spotify gets the song within 30 s).
  setInterval(() => {
    const playback = readPlayback();
    if (playback && (playback.isPlaying || targets.some(t => t.down) || playback.track.uri !== currentUri)) send("heartbeat");
  }, 30_000);
})();
