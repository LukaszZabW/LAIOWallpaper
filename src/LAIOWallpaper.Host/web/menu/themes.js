"use strict";

const ThemeMenu = (() => {
  const pack = LaioThemes.packs[0];
  const directions = Object.entries(pack.directions).map(([k, v]) => [k, v[0]]);
  let track = () => {};
  async function render(body, host, send, song) {
    const { el, selectRow, sliderRow, switchRow } = Settings.ui;
    const root = el("details", "theme-pack");
    const header = el("summary", null, "Attack on Titan");
    root.append(header);
    body.append(el("div", "dr-sec", "Theme packs"), root);
    let o;
    try { o = { ...pack.defaults, ...await host.call("themepack", {}) }; }
    catch (err) { root.append(el("p", null, err.message)); return; }
    if (!root.isConnected) return;
    let version = 0, previewFace = "auto";
    const current = el("div"), tuning = el("div"), art = el("div");
    const canvas = el("canvas");
    canvas.width = 700; canvas.height = 330; canvas.hidden = true;
    const button = (label, action) => {
      const b = el("button", "btn", label); b.onclick = action; return b;
    };
    function save(change) {
      o = { ...o, ...change };
      send({ themePack:o });
      version++; canvas.hidden = true;
      showTrack();
    }
    function showTrack() {
      const key = LaioThemes.keyOf(song);
      const dir = key && pack.identify(song, o);
      const name = dir && !o.assigned[key] && pack.directions[o.direction]?.[0] || pack.directions[dir]?.[0];
      const status = o.mode === "off" || !o.intensity ? "Off" : name || (o.mode === "always" ? "Always" : "Automatic");
      header.textContent = "Attack on Titan · " + status;
      current.replaceChildren(el("p", null, key ? [song.title, song.artist, song.playing ? "" : "Paused"].filter(Boolean).join(" · ") : "Waiting for a Spotify track"));
      if (key) current.append(selectRow("This song", [["auto","Follow detection"],["off","Exclude"],...directions],
        o.assigned[key] || "auto", value => {
          const assigned = { ...o.assigned };
          if (value === "auto") delete assigned[key]; else assigned[key] = value;
          save({ assigned });
        }));
    }
    track = next => {
      if (JSON.stringify(next) === JSON.stringify(song)) return;
      song = next; showTrack();
    };
    const toggle = (id, label) => switchRow(label, o[id], v => save({ [id]:v }));
    function group(label, ...rows) {
      const section = el("details");
      section.append(el("summary", null, label), ...rows);
      return section;
    }
    function switches(labels) {
      return Object.entries(labels).map(([id, label]) => switchRow(label, !o.disabled.includes(id), v =>
        save({ disabled:v ? o.disabled.filter(k => k !== id) : [...o.disabled, id] })));
    }
    function tune() {
      function adjust(change) { save({ ...change, preset:"custom" }); tuning.querySelector("select").value = "custom"; }
      const slider = (id, label) => {
        const row = sliderRow(label, o[id], { min:0, max:100, step:5, format:x => x + "%" }, () => {});
        row.querySelector("input").onchange = e => adjust({ [id]:+e.target.value });
        return row;
      };
      tuning.replaceChildren(selectRow("Preset", [["subtle","Subtle"],["cinematic","Cinematic"],["epic","Epic"],["custom","Custom"]],
        o.preset, preset => { save({ preset, ...pack.presets[preset] }); tune(); }),
        slider("intensity","Intensity"), slider("density","Particles"), slider("grade","Colour grade"),
        selectRow("Major events", [["off","Off"],["rare","Up to 2 per song"],["normal","Up to 3 per song"]], o.events, events => adjust({ events })));
    }
    function preview() {
      const id = ++version;
      const sample = { title:"Sample", artist:"Preview", playing:true, sync:"LINE_SYNCED", durationMs:6000,
        lines:[{t:0,w:"Above the horizon"},{t:4200,w:""}] };
      const direction = o.direction === "auto" || o.assigned[LaioThemes.keyOf(song)] ? pack.identify(song || {}, o) || "storm" : o.direction;
      const theme = pack.match({ ...o, mode:"always", assigned:{}, direction, override:true }, sample);
      if (!theme) { host.toast("Raise intensity to preview the pack."); return; }
      if (previewFace !== "auto") theme.deck = [previewFace];
      LaioThemes.current = { ...theme, track:LaioThemes.keyOf(sample) };
      LaioThemes.revision++;
      const scene = pack.make(theme, sample), c = canvas.getContext("2d");
      let pos = 0;
      const lyrics = LaioLyrics.renderer({ size:54, beat:"off" }, () => sample, () => pos);
      const start = performance.now();
      canvas.hidden = false;
      function frame(now) {
        if (version !== id || !root.open || !root.isConnected || !Program.isOpen) return;
        pos = Math.min(3600, now - start);
        const grad = c.createLinearGradient(0,0,0,330);
        grad.addColorStop(0,"#101724"); grad.addColorStop(1,"#484042");
        c.fillStyle = grad; c.fillRect(0,0,700,330);
        scene.paint(c,700,330,now,pos,40,{ drive:0.65, loud:0.7 },true);
        lyrics.draw(c,700,330);
        if (pos < 3600) requestAnimationFrame(frame);
      }
      frame(start);
    }
    function artwork() {
      const file = el("input"); file.type = "file"; file.accept = "image/png,image/jpeg,image/webp";
      file.onchange = async () => {
        const f = file.files[0];
        if (!f) return;
        try {
          if (!/^image\/(png|jpeg|webp)$/.test(f.type) || f.size > 16000000) throw Error("Choose a PNG, JPEG or WebP under 16 MB.");
          const img = await createImageBitmap(f), c = el("canvas");
          const scale = Math.min(1, 960 / Math.max(img.width,img.height));
          c.width = Math.max(1,img.width*scale); c.height = Math.max(1,img.height*scale);
          c.getContext("2d").drawImage(img,0,0,c.width,c.height); img.close();
          const data = c.toDataURL("image/webp",0.78);
          if (data.length > 500000) throw Error("Choose a smaller texture.");
          save({ artwork:data }); artwork();
        } catch (e) { host.toast(e.message,true); }
      };
      art.replaceChildren(button(o.artwork ? "Replace texture" : "Add texture", () => file.click()));
      if (o.artwork) art.append(button("Remove", () => { save({ artwork:"" }); artwork(); }));
    }
    tune(); artwork(); showTrack();
    root.append(selectRow("Activation", [["auto","Automatic"],["always","Always"],["off","Off"]], o.mode, mode => save({ mode })),
      current, selectRow("All matched songs", [["auto","Per song"],...directions], o.direction, direction => save({ direction })),
      tuning, group("Detection and lyrics", toggle("openings","Openings and endings"), toggle("soundtrack","Soundtrack"),
        toggle("instrumental","Play without timed lyrics"), toggle("title","Brief instrumental title"),
        toggle("override","Replace hand-picked zone styles")),
      group("Lyric styles", ...switches(pack.labels)), group("Atmosphere and events", ...switches(pack.effects)),
      group("Artwork and performance", el("p",null,"A faint texture behind the lyrics. A resized copy is saved in your local configuration."), art,
        selectRow("Quality", [["eco","Eco"],["balanced","Balanced"],["high","High"]], o.performance, performance => save({ performance }))),
      selectRow("Preview style", [["auto","Per song"],...Object.entries(pack.labels)],previewFace, v => { previewFace = v; preview(); }),
      button("Preview",preview), canvas);
  }
  return { render, track:song => track(song) };
})();
