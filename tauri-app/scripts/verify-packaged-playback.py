"""Load the runtime from an extracted release package and play a generated video."""

import argparse
import ctypes
from pathlib import Path
import platform
import sys
import tempfile
import time


RUNTIMES = {
    "linux": ("libmpv.so.2", "libsoia_utils.so"),
    "win32": ("libmpv-2.dll", "libsoia_utils.dll"),
    "darwin": ("libmpv.dylib", None),
}
RENDERER_SYMBOLS = (
    "soia_utils_create",
    "soia_utils_destroy",
    "soia_utils_render_context_update",
    "soia_utils_render_target_resize",
    "soia_utils_uses_render_context",
)
ARCHITECTURES = {"amd64": "x64", "x86_64": "x64", "aarch64": "arm64", "arm64": "arm64"}


def load(directory, filename):
    path = directory / filename
    if not path.is_file() or not path.stat().st_size or path.resolve().parent != directory:
        raise RuntimeError(f"Missing or invalid packaged runtime file: {path}")
    if sys.platform == "win32":
        # Match libloading's search of the library's directory and standard system paths.
        return ctypes.CDLL(str(path), winmode=0x1100)
    return ctypes.CDLL(str(path))


def bind(library, name, result, *arguments):
    function = getattr(library, name)
    function.restype = result
    function.argtypes = arguments
    return function


def verify(directory, expected_architecture, staged=None):
    architecture = ARCHITECTURES.get(platform.machine().lower())
    if architecture != expected_architecture:
        raise RuntimeError(f"Expected native {expected_architecture} verification, running {platform.machine()}")
    if staged is not None:
        dependencies = {path.name for path in staged.iterdir() if path.is_file()}
        if not dependencies:
            raise RuntimeError(f"Empty staged runtime: {staged}")
        missing = sorted(name for name in dependencies if not (directory / name).is_file() or not (directory / name).stat().st_size)
        if missing:
            raise RuntimeError(f"{directory} omitted staged dependencies: {', '.join(missing)}")
    mpv_name, renderer_name = RUNTIMES[sys.platform]
    mpv = load(directory, mpv_name)
    if renderer_name:
        renderer = load(directory, renderer_name)
        for symbol in RENDERER_SYMBOLS:
            getattr(renderer, symbol)

    handle = ctypes.c_void_p
    create = bind(mpv, "mpv_create", handle)
    destroy = bind(mpv, "mpv_terminate_destroy", None, handle)
    initialize = bind(mpv, "mpv_initialize", ctypes.c_int, handle)
    set_option = bind(mpv, "mpv_set_option_string", ctypes.c_int, handle, ctypes.c_char_p, ctypes.c_char_p)
    command = bind(mpv, "mpv_command", ctypes.c_int, handle, ctypes.POINTER(ctypes.c_char_p))
    get_property = bind(mpv, "mpv_get_property", ctypes.c_int, handle, ctypes.c_char_p, ctypes.c_int, handle)
    error_string = bind(mpv, "mpv_error_string", ctypes.c_char_p, ctypes.c_int)

    def check(result, operation):
        if result < 0:
            raise RuntimeError(f"{operation}: {error_string(result).decode()}")

    context = create()
    if not context:
        raise RuntimeError("Packaged libmpv could not create a player")
    try:
        for key, value in {"config": "no", "load-scripts": "no", "audio": "no", "vo": "null", "hwdec": "no"}.items():
            check(set_option(context, key.encode(), value.encode()), f"Set {key}")
        check(initialize(context), "Initialize packaged libmpv")
        with tempfile.TemporaryDirectory(prefix="boxplayer-release-playback-") as temporary:
            fixture = Path(temporary) / "playback.y4m"
            frame = b"FRAME\n" + bytes([96]) * 256 + bytes([128]) * 128
            fixture.write_bytes(b"YUV4MPEG2 W16 H16 F25:1 Ip A1:1 C420jpeg\n" + frame * 50)
            arguments = (ctypes.c_char_p * 3)(b"loadfile", str(fixture).encode("utf-8"), None)
            check(command(context, arguments), "Open video fixture")
            position = ctypes.c_double()
            deadline = time.monotonic() + 8
            while time.monotonic() < deadline:
                if get_property(context, b"time-pos", 5, ctypes.byref(position)) == 0 and position.value >= 0.2:
                    print(f"{directory}: native {expected_architecture} playback advanced to {position.value:.3f}s")
                    return
                time.sleep(0.025)
            raise RuntimeError("Packaged libmpv did not advance playback")
    finally:
        destroy(context)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("runtime_directory", type=Path)
    parser.add_argument("architecture", choices=("x64", "arm64"))
    parser.add_argument("--staged-runtime", type=Path)
    args = parser.parse_args()
    try:
        verify(args.runtime_directory.resolve(), args.architecture, args.staged_runtime)
    except (OSError, RuntimeError, AttributeError) as error:
        sys.exit(str(error))
