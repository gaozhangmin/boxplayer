"""Load the runtime from an extracted release package and play a generated video."""

import argparse
from contextlib import contextmanager, nullcontext
import ctypes
import gzip
import os
from pathlib import Path
import platform
import struct
import subprocess
import sys
import tempfile
import time


RUNTIMES = {"linux": "libmpv.so.2", "win32": "libmpv-2.dll", "darwin": "libmpv.dylib"}
ARCHITECTURES = {"amd64": "x64", "x86_64": "x64", "aarch64": "arm64", "arm64": "arm64"}
ELF_MACHINES = {62: "x64", 183: "arm64"}
BLURAY_FIXTURE = Path(__file__).parent.parent / "tests/fixtures/bluray-color-bars.iso.gz"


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


def extract_bluray_title(library, image, output):
    handle = ctypes.c_void_p
    read_blocks = ctypes.CFUNCTYPE(ctypes.c_int, handle, handle, ctypes.c_int, ctypes.c_int)
    init = bind(library, "bd_init", handle)
    open_stream = bind(library, "bd_open_stream", ctypes.c_int, handle, handle, read_blocks)
    titles = bind(library, "bd_get_titles", ctypes.c_uint32, handle, ctypes.c_uint8, ctypes.c_uint32)
    main_title = bind(library, "bd_get_main_title", ctypes.c_int, handle)
    select = bind(library, "bd_select_title", ctypes.c_int, handle, ctypes.c_uint32)
    size = bind(library, "bd_get_title_size", ctypes.c_uint64, handle)
    read = bind(library, "bd_read", ctypes.c_int, handle, handle, ctypes.c_int)
    close = bind(library, "bd_close", None, handle)

    @read_blocks
    def read_image(_state, destination, lba, count):
        if lba < 0 or count <= 0 or not destination:
            return -1
        start = lba * 2048
        end = start + count * 2048
        if end > len(image):
            return -1
        ctypes.memmove(destination, image[start:end], end - start)
        return count

    disc = init()
    if not disc:
        raise RuntimeError("Packaged libbluray could not create a disc reader")
    try:
        if open_stream(disc, None, read_image) != 1 or not titles(disc, 3, 0):
            raise RuntimeError("Packaged libbluray could not open the ISO and enumerate Blu-ray titles")
        title = main_title(disc)
        if select(disc, max(0, title)) != 1:
            raise RuntimeError("Packaged libbluray could not select the Blu-ray title")
        remaining = size(disc)
        if not remaining:
            raise RuntimeError("Packaged libbluray reported an empty Blu-ray title")
        buffer = ctypes.create_string_buffer(128 * 1024)
        with output.open("wb") as target:
            while remaining:
                count = read(disc, buffer, min(remaining, len(buffer)))
                if count <= 0 or count > remaining:
                    raise RuntimeError("Packaged libbluray could not read the complete Blu-ray title")
                target.write(buffer.raw[:count])
                remaining -= count
    finally:
        close(disc)


@contextmanager
def software_output(mpv, context, check):
    """Exercise the same render API used by the Linux X11 player."""
    handle = ctypes.c_void_p

    class Param(ctypes.Structure):
        _fields_ = [("kind", ctypes.c_int), ("value", handle)]

    create = bind(mpv, "mpv_render_context_create", ctypes.c_int, ctypes.POINTER(handle), handle, ctypes.POINTER(Param))
    render = bind(mpv, "mpv_render_context_render", ctypes.c_int, handle, ctypes.POINTER(Param))
    update = bind(mpv, "mpv_render_context_update", ctypes.c_uint64, handle)
    free = bind(mpv, "mpv_render_context_free", None, handle)
    renderer = handle()
    api = ctypes.create_string_buffer(b"sw")
    params = (Param * 2)(Param(1, ctypes.addressof(api)), Param())
    check(create(ctypes.byref(renderer), context, params), "Create software renderer")
    try:
        size = (ctypes.c_int * 2)(16, 16)
        pixel_format = ctypes.create_string_buffer(b"bgr0")
        stride = ctypes.c_size_t(64)
        backing = ctypes.create_string_buffer(stride.value * 16 + 63)
        aligned = (ctypes.addressof(backing) + 63) & ~63
        params = (Param * 5)(
            Param(17, ctypes.addressof(size)),
            Param(18, ctypes.addressof(pixel_format)),
            Param(19, ctypes.addressof(stride)),
            Param(20, aligned),
            Param(),
        )

        def frame():
            if update(renderer) & 1:
                check(render(renderer, params), "Draw software video frame")
            pixel = ctypes.string_at(aligned + stride.value * 8 + 8 * 4, 3)
            return any(pixel)

        yield frame
    finally:
        free(renderer)


def verify_linux_libraries(directory, expected_architecture):
    # Loader fallback can hide an invalid packaged dependency or an unused alias.
    for path in sorted(directory.iterdir()):
        if not (path.name.endswith(".so") or ".so." in path.name):
            continue
        if not path.is_file() or path.resolve().parent != directory:
            raise RuntimeError(f"Missing or invalid packaged runtime file: {path}")
        with path.open("rb") as library:
            header = library.read(64)
        if len(header) != 64 or header[:7] != b"\x7fELF\x02\x01\x01":
            raise RuntimeError(f"{path}: expected a 64-bit little-endian ELF library")
        kind, machine = struct.unpack_from("<HH", header, 16)
        if kind != 3:  # ET_DYN
            raise RuntimeError(f"{path}: expected an ELF shared object")
        actual = ELF_MACHINES.get(machine, f"machine {machine}")
        if actual != expected_architecture:
            raise RuntimeError(f"{path}: expected {expected_architecture} ELF library, found {actual}")


def verify(directory, expected_architecture, staged=None, macos_headless=False):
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
        # Universal macOS apps combine separate runtime slices. The other
        # packages must contain only the native libraries staged for this build.
        if sys.platform in ("win32", "linux"):
            extra = sorted(str(path.relative_to(directory)) for path in directory.rglob("*")
                           if path.is_file() and (path.suffix.lower() == ".dll" or ".so" in path.name)
                           and str(path.relative_to(directory)) not in dependencies)
            if extra:
                raise RuntimeError(f"Unexpected packaged libraries: {extra}")
    if sys.platform == "linux":
        verify_linux_libraries(directory, expected_architecture)
    mpv_name = RUNTIMES[sys.platform]
    patterns = {"linux": "libbluray.so.2", "win32": "libbluray-*.dll", "darwin": "libbluray.*.dylib"}
    candidates = sorted(directory.glob(patterns[sys.platform]))
    if sys.platform == "darwin":
        # Universal packages can carry different libbluray sonames per slice.
        candidates = [
            path for path in candidates
            if platform.machine() in subprocess.check_output(
                ["lipo", "-archs", str(path)], text=True
            ).split()
        ]
    bluray_path = next(iter(candidates), None)
    if bluray_path is None:
        raise RuntimeError(f"Packaged Blu-ray library missing from {directory}")
    mpv = load(directory, mpv_name)
    version = bind(mpv, "mpv_client_api_version", ctypes.c_ulong)()
    if version >> 16 != 2:
        raise RuntimeError(f"Unsupported libmpv client ABI: {version:#x}")
    print(f"libmpv client API {version >> 16}.{version & 0xffff}")
    bluray = load(directory, bluray_path.name)
    if sys.platform == "linux":
        load(directory, "libudfread.so.0")
    for symbol in (
        "bd_init", "bd_open_stream", "bd_get_titles", "bd_get_main_title",
        "bd_select_title", "bd_get_title_size", "bd_read", "bd_seek", "bd_close",
    ):
        getattr(bluray, symbol)
    getattr(mpv, "mpv_stream_cb_add_ro")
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
        linux = sys.platform == "linux"
        macos = sys.platform == "darwin"
        video_output = "libmpv" if linux else "null"
        for key, value in {"config": "no", "load-scripts": "no", "audio": "no", "vo": video_output, "hwdec": "no"}.items():
            check(set_option(context, key.encode(), value.encode()), f"Set {key}")
        if macos:
            check(set_option(context, b"bluray-device", b""), "Check native Blu-ray reader")
        check(initialize(context), "Initialize packaged libmpv")
        if macos:
            formats = ctypes.c_char_p()
            check(get_property(context, b"coreaudio-dolby-formats", 1, ctypes.byref(formats)),
                  "Check CoreAudio Dolby patch")
            bind(mpv, "mpv_free", None, handle)(formats)
        renderer = software_output(mpv, context, check) if linux else nullcontext(lambda: True)
        with renderer as picture_ready, tempfile.TemporaryDirectory(prefix="boxplayer-release-playback-") as temporary:
            if linux:
                fixture = Path(temporary) / "blu-ray-title.m2ts"
                extract_bluray_title(bluray, gzip.decompress(BLURAY_FIXTURE.read_bytes()), fixture)
            else:
                fixture = Path(temporary) / "playback.y4m"
                frame = b"FRAME\n" + bytes([96]) * 256 + bytes([128]) * 128
                fixture.write_bytes(b"YUV4MPEG2 W16 H16 F25:1 Ip A1:1 C420jpeg\n" + frame * 50)
            arguments = (ctypes.c_char_p * 3)(b"loadfile", str(fixture).encode("utf-8"), None)
            check(command(context, arguments), "Open video fixture")
            position = ctypes.c_double()
            deadline = time.monotonic() + 8
            while time.monotonic() < deadline:
                if picture_ready() and get_property(context, b"time-pos", 5, ctypes.byref(position)) == 0 and position.value >= 0.2:
                    if linux:
                        width, height = ctypes.c_int64(), ctypes.c_int64()
                        check(get_property(context, b"width", 4, ctypes.byref(width)), "Read Blu-ray video width")
                        check(get_property(context, b"height", 4, ctypes.byref(height)), "Read Blu-ray video height")
                        if (width.value, height.value) != (1280, 720):
                            raise RuntimeError(f"Unexpected Blu-ray fixture size: {width.value}×{height.value}")
                    label = "Blu-ray playback" if linux else "playback"
                    print(f"{directory}: native {expected_architecture} {label} advanced to {position.value:.3f}s")
                    if macos and not macos_headless:
                        driver = directory / "MoltenVK_icd.json"
                        if not driver.is_file():
                            raise RuntimeError(f"Missing packaged Vulkan driver description: {driver}")
                        probe = Path(__file__).with_name("verify-macos-video-surface.swift")
                        iso = Path(temporary) / "color-bars.iso"
                        iso.write_bytes(gzip.decompress(BLURAY_FIXTURE.read_bytes()))
                        env = dict(os.environ, VK_DRIVER_FILES=str(driver), VK_ICD_FILENAMES=str(driver))
                        # Run the native Metal probe outside the Swift interpreter.
                        executable = Path(temporary) / "video-surface"
                        subprocess.run(
                            ["xcrun", "swiftc", "-swift-version", "5", str(probe), "-o", str(executable)],
                            check=True, timeout=120,
                        )
                        subprocess.run(
                            [str(executable), str(directory / mpv_name), str(iso)],
                            env=env, check=True, timeout=45,
                        )
                    return
                time.sleep(0.025)
            raise RuntimeError("Packaged libmpv did not render and advance playback")
    finally:
        destroy(context)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("runtime_directory", type=Path)
    parser.add_argument("architecture", choices=("x64", "arm64"))
    parser.add_argument("--staged-runtime", type=Path)
    parser.add_argument(
        "--macos-headless", action="store_true",
        help="Check decode and runtime loading on virtualized macOS without probing the embedded Metal surface.",
    )
    args = parser.parse_args()
    try:
        verify(args.runtime_directory.resolve(), args.architecture, args.staged_runtime, args.macos_headless)
    except (OSError, RuntimeError, AttributeError, subprocess.SubprocessError) as error:
        sys.exit(str(error))
