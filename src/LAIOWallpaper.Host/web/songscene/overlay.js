// A song with a scene of its own: while it plays, the scene covers the wallpaper, in time with the song; when it is
// paused, or another song comes on, the wallpaper is back. Loaded by scene.html and video.html; the drawing code is
// only loaded once such a song plays. Fed by the host's messages: {t:"songscene", on, soft} (the settings: scenes at
// all, softer flashes; sent on "hello" and when changed) and {t:"song", ...} (SongFeed.cs).
//   LaioSongScene.attach({ cover, sound }) -> { settings(d), song(d), editing(on), state() }
//     cover(on): the scene hides the wallpaper completely, or no longer (time to save its work);
//     sound: () => the spectrum the page gets, or null; editing(on): the text editor is open, so keep out of the way.
(() => {
  // Which songs. Any version (TV size, live) will do: the scene is planned from the lyrics' own times.
  const SONGS = [{ artist: /神聖かまってちゃん|shinsei\s*kamatte[\s-]*chan/i, title: /僕の戦争|\bmy war\b|\bboku no sensou?\b/i }];
  const FILES = ["gl.js", "blast.js", "ink.js", "props.js", "letters.js", "score.js", "plan.js", "scene.js"], base = document.currentScript.src.replace(/[^/]*$/, "");
  const FADE = 900; // ms
  const has = d => !!d && SONGS.some(s => s.artist.test(d.artist || "") && s.title.test(d.title || ""));
  let loading = null;
  const load = () => loading ||= FILES.reduce((p, f) => p.then(() => new Promise((ok, no) => { const s = document.createElement("script"); s.src = base + f; s.onload = ok; s.onerror = () => no(new Error("can't load " + f)); document.head.append(s); })), Promise.resolve());

  function attach({ cover = () => {}, sound = null } = {}) {
    let on = false, soft = true, edit = false, song = null;
    let canvas = null, ctx = null, scene = null, planKey = "", shown = false, covering = false, timer = 0, raf = 0, failed = null;
    let at = 0, anchor = 0, slip = 0, slipAt = 0, moving = false; // where the song is: at (ms) when it was `anchor`
    // Spotify's word on where the song is can be a tenth of a second or two off, enough to miss the beat: once the beat
    // is heard clearly (listenerOf), the scene is moved onto it. off: by how much (ms), eased; heard: when it was last sure.
    let off = 0, aim = 0, votes = [];
    function tune(e, t) {
      const S = window.WarScore; if (!scene?.plan.beat || !S || !e || !(e.per > 0) || !(e.conf >= 0.6) || !moving) return;
      const beat = scene.plan.beat * 1000, times = Math.round(e.per / beat); if (times < 1 || times > 3 || Math.abs(e.per / times / beat - 1) > 0.02) return;
      if (votes.length && t - votes[votes.length - 1][0] < 400) return;
      // where the beat heard says the song is, against where the clock puts it: the nearest beat (e.ph: when a beat sounded)
      const at = now(e.ph) - scene.plan.beatAt * 1000, d = -(((at % beat) + beat * 1.5) % beat - beat / 2);
      votes.push([t, d]); if (votes.length > 9) votes.shift(); if (votes.length < 5) return;
      const m = votes.map(v => v[1]).sort((a, b) => a - b), mid = m[m.length >> 1]; if (m.filter(v => Math.abs(v - mid) < 35).length >= votes.length * 0.7) aim = mid;
    }
    let last = 0, step = 1000 / 60, width = 2560, slow = 0, frames = 0, spent = 0;
    const ear = sound && window.LaioLyrics?.listenerOf?.(sound);
    // (a new position a little off the one being shown is slid to, not jumped to)
    const now = t => at + (moving ? t - anchor : 0) + slip * Math.exp(-(t - slipAt) / 350);
    const clock = d => {
      const t = performance.now(), before = scene ? now(t) : null; at = +d.progressMs || 0; anchor = t - (+d.age || 0); if (moving !== !!d.playing) votes = []; moving = !!d.playing; slip = 0;
      const gapTo = before === null ? 0 : before - now(t); if (Math.abs(gapTo) >= 600) { votes = []; aim = off = 0; return; } // (a seek)
      if (votes.length < 5) { slip = gapTo; slipAt = t; return; }
      // on the beat already: what shows stays where it is, and the new clock is off by that much more or less
      off += gapTo; aim += gapTo; votes = votes.map(([v, d]) => [v, d + gapTo]);
    };
    const covered = v => { if (covering !== v) { covering = v; try { cover(v); } catch { } } };

    function frame(t) {
      raf = requestAnimationFrame(frame); if (!scene || t - last < step - 5) return;
      const gap = t - last; last = t;
      const k = Math.min(1, width / (innerWidth * (devicePixelRatio || 1))) * (devicePixelRatio || 1), w = Math.round(innerWidth * k), h = Math.round(innerHeight * k); if (!w || !h) return;
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      if (ear) { const e = ear.at(t); scene.beat = Math.min(1, Math.max(0, +e?.beat || 0)); tune(e, t); off += (aim - off) * Math.min(1, gap / 900); }
      scene.softFlashes = soft;
      try { scene.draw(ctx, w, h, now(performance.now()) + off); } catch (e) { failed = String(e && e.message || e); console.error("song scene:", e); hide(true); return; }
      // too slow for this PC: 30 fps instead of 60, then a smaller picture, then softer clouds
      if (gap < 500) { frames++; spent += gap; } if (frames >= 45) { slow = spent / frames > step * 1.38 ? slow + 1 : 0; frames = spent = 0; if (slow >= 2) { slow = 0; if (step < 30) step = 1000 / 30; else if (width > 1280) width = Math.round(width * 0.75); else if (scene.quality > 0.5) scene.quality = 0.5; } }
    }
    function show() {
      if (!canvas) { canvas = document.createElement("canvas"); canvas.id = "songscene"; canvas.style.cssText = `position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:10;opacity:0;transition:opacity ${FADE}ms ease`; document.body.append(canvas); ctx = canvas.getContext("2d", { alpha: false }); }
      if (shown) return; shown = true; clearTimeout(timer); frames = spent = 0; cancelAnimationFrame(raf); raf = requestAnimationFrame(frame);
      canvas.style.display = ""; void canvas.offsetWidth; canvas.style.opacity = "1"; timer = setTimeout(() => covered(true), FADE + 100);
    }
    function hide(fast) {
      if (!shown && !fast) return; shown = false; clearTimeout(timer); covered(false); if (canvas) canvas.style.opacity = "0"; const done = () => { cancelAnimationFrame(raf); raf = 0; scene = null; planKey = ""; off = aim = 0; votes = []; if (canvas) { canvas.style.display = "none"; canvas.width = canvas.height = 1; } };
      if (fast) done(); else timer = setTimeout(done, FADE + 100);
    }
    async function look() {
      if (!(on && !edit && !failed && has(song) && song.playing)) { if (scene && has(song)) clock(song); hide(); return; }
      const d = song; try { await load(); } catch (e) { failed = String(e.message || e); console.error("song scene:", e); return; }
      if (d !== song || !on || edit || failed) return; // (it changed meanwhile, and was looked at then)
      clock(d); const key = JSON.stringify([d.title, d.durationMs, d.sync, d.lines]);
      if (!scene || key !== planKey) { const q = scene?.quality || 1; try { scene = window.WarScene.create(window.WarPlan.plan(d)); } catch (e) { failed = String(e && e.message || e); console.error("song scene:", e); hide(true); return; } scene.quality = q; planKey = key; }
      show();
    }
    return {
      settings(d) { on = !!d.on; soft = d.soft !== false; failed = null; look(); },
      song(d) { song = d; look(); },
      editing(v) { if (edit !== !!v) { edit = !!v; look(); } },
      state: () => ({ on, soft, shown, offBeat: Math.round(off), votes: votes.map(v => Math.round(v[1])), covering, failed, width, fps: Math.round(1000 / step), quality: scene?.quality, at: scene ? Math.round(now(performance.now())) : null, shots: scene?.plan.shots.length, shot: scene?.plan.shots.find(x => now(performance.now()) + off < x.to * 1000)?.kind, lines: scene?.plan.lines.length, song: has(song) }),
    };
  }
  window.LaioSongScene = { attach, has };
})();
