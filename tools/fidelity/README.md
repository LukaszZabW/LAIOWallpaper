# Fidelity run tooling

Results: [docs/research/fidelity-run.md](../../docs/research/fidelity-run.md).

Shows every scene in the Wallpapers menu's library on one monitor of a **test host**, records how it went, and builds
a report that puts each scene next to its author's preview.

| File | Purpose |
|---|---|
| `run.mjs` | Drives the test host over DevTools. For each scene or preset it assigns the scene through the menu ("assign"), waits for the new scene page to reach "running" (90 s limit), and captures three JPEGs (3 s, 4 s and 10 s after). It records load time, fps, the renderer's diagnostics, exceptions, failed requests, console errors and new host log lines. One JSON line per scene goes to `<out>/results.jsonl` |
| `analyze.py` | Reads `results.jsonl` and the captures and writes `<out>/report.html` (one file, thumbnails embedded) and `<out>/summary.json`. Flags: failed or timeout, black, static, late, warnings, slow, and unlike-preview (the lowest eighth by similarity to the preview) |
| `out/` | Captures, results and the report (git-ignored). The captures and previews are Workshop authors' images: keep them out of git and don't publish them |

## Run

Start a test host with DevTools on port 9333 and the menu open. The host must not be the installed one: the menu's
picks rewrite the config it was started with. The config needs the monitor you test on, with input off, so the
cursor doesn't move the scene.

```powershell
node tools/fidelity/run.mjs --out tools/fidelity/out --monitor MSI1462 --log <test host log>
```

- `--monitor` takes the monitor's model id, as the menu shows it.
- `--only key1,key2` limits the run to some library keys (such as `2:retro`, or `0:<workshop id>`).
- A stopped run resumes where it stopped.
- `--retry` re-runs the scenes whose last result wasn't "running".
- `--again` re-runs every chosen scene. Use it after a fix. The last result for a key wins.
- A scene whose monitor was paused during the run (a lock, say) is marked "interrupted": run it again with `--retry`.

```powershell
python -I -X utf8 tools/fidelity/analyze.py tools/fidelity/out <library root 0> <library root 1> <library root 2>
```

Give the roots in the menu's order. A key `1:abc` is folder `abc` in root 1. On this PC the roots are:
1. the Workshop folder (`steamapps\workshop\content\431960`)
2. WE's `projects\myprojects`
3. WE's `projects\defaultprojects`

The script needs Pillow and NumPy.
