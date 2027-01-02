"""Regression checks for Linux runtime libraries shadowed by the host loader."""

import importlib.util
from pathlib import Path
import struct
import tempfile
import unittest
from unittest.mock import patch


SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "verify-packaged-playback.py"
SPEC = importlib.util.spec_from_file_location("packaged_playback", SCRIPT)
PLAYBACK = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(PLAYBACK)


class PackagedLinuxRuntimeTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.directory = Path(temporary.name).resolve()

    def write_elf(self, name, machine):
        header = bytearray(64)
        header[:7] = b"\x7fELF\x02\x01\x01"
        struct.pack_into("<HH", header, 16, 3, machine)
        (self.directory / name).write_bytes(header)

    def test_native_aliases_and_non_elf_config(self):
        for arch, machine in (("x64", 62), ("arm64", 183)):
            with self.subTest(arch=arch):
                self.write_elf("libmpv.so.2", machine)
                self.write_elf("libz.so.1", machine)
                alias = self.directory / "libmpv.so"
                if not alias.exists():
                    alias.symlink_to("libmpv.so.2")
                (self.directory / "config.data").write_text("settings")
                PLAYBACK.verify_linux_libraries(self.directory, arch)

    def test_unstaged_library_is_rejected_before_loading(self):
        self.write_elf("libmpv.so.2", 62)
        self.write_elf("libbluray.so.2", 62)
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        staged = Path(scratch.name)
        for name in ("libmpv.so.2", "libbluray.so.2"):
            (staged / name).touch()
        self.write_elf("libunexpected.so", 62)
        with patch.object(PLAYBACK.sys, "platform", "linux"), \
             patch.object(PLAYBACK.platform, "machine", return_value="x86_64"), \
             patch.object(PLAYBACK, "load") as load:
            with self.assertRaisesRegex(RuntimeError, "Unexpected packaged libraries"):
                PLAYBACK.verify(self.directory, "x64", staged)
            load.assert_not_called()

    def test_unsupported_client_abi_is_rejected_before_creating_a_player(self):
        self.write_elf("libmpv.so.2", 62)
        self.write_elf("libbluray.so.2", 62)
        with patch.object(PLAYBACK.sys, "platform", "linux"), \
             patch.object(PLAYBACK.platform, "machine", return_value="x86_64"), \
             patch.object(PLAYBACK, "load"), patch.object(PLAYBACK, "bind", return_value=lambda: 1 << 16):
            with self.assertRaisesRegex(RuntimeError, "Unsupported libmpv client ABI"):
                PLAYBACK.verify(self.directory, "x64")

    def test_wrong_architecture_is_rejected_before_any_library_load(self):
        self.write_elf("libmpv.so.2", 183)
        for name in ("libmpv.so", "libz.so.1"):
            with self.subTest(name=name):
                self.write_elf(name, 62)
                try:
                    with patch.object(PLAYBACK.sys, "platform", "linux"), \
                         patch.object(PLAYBACK.platform, "machine", return_value="aarch64"), \
                         patch.object(PLAYBACK, "load") as load:
                        with self.assertRaisesRegex(RuntimeError, r"expected arm64 ELF library, found x64"):
                            PLAYBACK.verify(self.directory, "arm64", self.directory)
                        load.assert_not_called()
                finally:
                    (self.directory / name).unlink()

    def test_truncated_header_and_external_alias_are_rejected(self):
        broken = self.directory / "libbroken.so"
        broken.write_bytes(b"\x7fELF")
        with self.assertRaisesRegex(RuntimeError, "64-bit little-endian ELF"):
            PLAYBACK.verify_linux_libraries(self.directory, "arm64")
        broken.unlink()
        with tempfile.TemporaryDirectory() as outside:
            target = Path(outside) / "outside.so"
            target.touch()
            broken.symlink_to(target)
            with self.assertRaisesRegex(RuntimeError, "invalid packaged runtime file"):
                PLAYBACK.verify_linux_libraries(self.directory, "arm64")


if __name__ == "__main__":
    unittest.main()
