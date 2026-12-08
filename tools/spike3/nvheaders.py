"""Fetch only the pinned nv-codec-headers tarball (MIT, headers only) that baker's renderer build
includes from .deps/ffmpeg-encoder-gpl2/sources/nv-codec-headers; verify its SHA256 from the
project's own fetch-encoder-inputs.py, then extract."""
import hashlib, pathlib, re, shutil, sys, tarfile, urllib.request

root = pathlib.Path(sys.argv[1])
src = (root / "scripts/fetch-encoder-inputs.py").read_text(encoding="utf-8")
url = re.search(r'NVCODEC_URL\s*=\s*"([^"]+)"', src)[1]
sha = re.search(r'NVCODEC_SHA\s*=\s*"([0-9a-f]{64})"', src)[1]
archive = root / ".tools/downloads" / url.rsplit("/", 1)[1]
archive.parent.mkdir(parents=True, exist_ok=True)
if not archive.exists():
    with urllib.request.urlopen(url, timeout=60) as r, archive.open("wb") as f:
        shutil.copyfileobj(r, f)
digest = hashlib.sha256(archive.read_bytes()).hexdigest()
if digest != sha:
    archive.unlink(); sys.exit(f"SHA256 mismatch: {digest} != {sha}")
dest = root / ".deps/ffmpeg-encoder-gpl2/sources/nv-codec-headers"
tmp = dest.parent / "_nvtmp"
shutil.rmtree(tmp, ignore_errors=True); tmp.mkdir(parents=True)
with tarfile.open(archive) as t:
    t.extractall(tmp, filter="data")
top = next(tmp.iterdir())
shutil.rmtree(dest, ignore_errors=True); shutil.move(str(top), str(dest)); shutil.rmtree(tmp)
print("ok", url, sha, "->", dest, (dest / "include/ffnvcodec/dynlink_loader.h").exists())
