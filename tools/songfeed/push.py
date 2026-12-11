# Test only: pushes a made-up song to fakesong.py (127.0.0.1:6072). Point a test config's "songServer" at
# http://127.0.0.1:6072 to see scene widgets without Spotify. Never put real lyrics or titles in here.
# Usage: python push.py play|pause|long|nolyrics|unsynced [progressSeconds] [agoSeconds]
#   play: short numbered lines 4 s apart; long: lines of every shape (long, short, long words) 1.2-6 s apart.
import json, sys, urllib.request
cmd = sys.argv[1]; prog = float(sys.argv[2]) if len(sys.argv) > 2 else 0; ago = float(sys.argv[3]) if len(sys.argv) > 3 else 0
lines = [{"startTimeMs": i * 4000, "words": f"test line number {i + 1}", "endTimeMs": None} for i in range(40)]
s = {"event": "songchange", "name": "MIDNIGHT TEST SONG", "artist": "The Placeholders", "album": "Fixtures", "albumArt": None, "uri": "spotify:track:test",
     "isPlaying": cmd != "pause", "progressMs": int(prog * 1000), "durationMs": 200000, "timestamp": "", "ago": int(ago * 1000),
     "lyrics": {"syncType": "LINE_SYNCED", "provider": "test", "language": "en", "lines": lines}}
if cmd == "long":
    words = ["and i do not know if i can keep on running from the shadows of the city lights tonight", "oh",
             "everything everywhere all at once and nothing at all to hold on to", "unbelievable",
             "extraordinarily incomprehensible misunderstandings", "hold me", "counting every window on the way back down"]
    t = 0; lines = []
    for i in range(48):
        lines.append({"startTimeMs": t, "words": words[i % len(words)], "endTimeMs": None}); t += [2000, 1200, 3500, 2600, 6000][i % 5]
    s.update(name="An Extremely Long Placeholder Song Title For Testing The Fit (Extended Remix)", artist="First Fixture, Second Fixture, Third Fixture")
    s["lyrics"]["lines"] = lines
if cmd == "nolyrics": s["lyrics"] = None
if cmd == "unsynced": s["lyrics"]["syncType"] = "UNSYNCED"
req = urllib.request.Request("http://127.0.0.1:6072/push", data=json.dumps(s).encode(), headers={"Content-Type": "application/json"})
urllib.request.urlopen(req).read(); print("pushed", cmd, prog)
