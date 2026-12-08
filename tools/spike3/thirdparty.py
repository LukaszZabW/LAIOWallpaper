"""Run only the third-party stage of baker's build-native-cmake.py (it is needed before FFmpeg,
which wants glslang.exe), then copy glslang.exe where build-ffmpeg-lgpl21.py looks for it."""
import importlib.util, os, pathlib, shutil, sys

root = pathlib.Path(sys.argv[1])
spec = importlib.util.spec_from_file_location("bnc", root / "scripts/build-native-cmake.py")
m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
toolchain = pathlib.Path(os.path.abspath(root / m.DEFAULT_TOOLCHAIN))
env = m.native_environment(toolchain, pathlib.Path(os.path.abspath(root / m.DEFAULT_FFMPEG)))
vk_import = m.DEPS / "install/lib/vulkan-1.dll.a"
vk_import.parent.mkdir(parents=True, exist_ok=True)
if not vk_import.exists():
    m.run([str(toolchain / "bin/llvm-dlltool.exe"), "-m", "i386:x86-64", "-d", str(m.DEPS / "vulkan-loader/loader/vulkan-1.def"), "-l", str(vk_import)], "vulkan-import.log", env)
cmake = str(m.TOOLS / "cmake/bin/cmake.exe")
preset = [cmake, "-S", str(m.ENGINE), "--preset", "release"]
tp = root / "build/third-party" / m.third_party_key(toolchain)
if not (tp / "complete").exists():
    m.run(preset + ["-B", str(tp), "-DWPE_THIRD_PARTY_ONLY=ON"], "third-party-configure.log", env)
    m.run([cmake, "--build", str(tp), "-j", sys.argv[2] if len(sys.argv) > 2 else "12"], "third-party-build.log", env)
    (tp / "complete").write_text("", encoding="utf-8")
hits = list(tp.rglob("glslang.exe")) + list(tp.rglob("glslang*.exe"))
print("third-party dir:", tp)
print("glslang candidates:", [str(h) for h in hits])
if hits:
    dest = root / "build/native22/bin/glslang.exe"
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(hits[0], dest)
    print("copied to", dest)
else:
    sys.exit("no glslang.exe produced by the third-party build")
