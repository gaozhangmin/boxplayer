"""Offline checks for the native-builder handoff and pinned playback downloads."""
import hashlib
import json
import os
import subprocess
from pathlib import Path
import runpy
import tempfile
import unittest

APP = Path(__file__).resolve().parents[1]
dispatch = runpy.run_path(str(APP / "scripts/dispatch-macos.py"))


class DesktopRelease(unittest.TestCase):
    def test_require_successful_native_playback(self):
        run = dict(display_title="desktop-test", head_branch="main", event="workflow_dispatch",
                   actor={"login": "gaozhangmin"}, path=".github/workflows/desktop-runtime.yml",
                   conclusion="success")
        step = dict(name="Verify playback from final release artifacts", conclusion="success")
        job = dict(conclusion="success", labels=["self-hosted", "macOS", "ARM64"], steps=[step])
        verify = dispatch["verify_run"]
        verify(run, [job], "desktop-test", "ARM64")
        for field, bad in [("display_title", "other"), ("head_branch", "feature"),
                           ("event", "push"), ("conclusion", "cancelled")]:
            with self.assertRaises(ValueError):
                verify(dict(run, **{field: bad}), [job], "desktop-test", "ARM64")
        with self.assertRaises(ValueError):
            verify(run, [job], "desktop-test", "X64")
        step["conclusion"] = "skipped"
        with self.assertRaises(ValueError):
            verify(run, [job], "desktop-test", "ARM64")

    def test_reject_swapped_source_missing_files_and_corruption(self):
        verify = dispatch["verify_files"]
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            files = {}
            for suffix in [".dmg", ".app.tar.gz", ".app.tar.gz.sig"]:
                path = root / ("boxplayer-1.2.3-mac-x64" + suffix)
                path.write_bytes(b"verified")
                files[path.name] = hashlib.sha256(b"verified").hexdigest()
            receipt = root / "receipt.json"
            receipt.write_text(json.dumps(dict(source="abc", arch="x64", version="1.2.3", files=files)))
            with self.assertRaises(ValueError):
                verify(root, "different", "x64", "1.2.3")
            for change in (None, b"tampered"):
                if change is None:
                    path.unlink()
                else:
                    path.write_bytes(change)
                with self.assertRaises(ValueError):
                    verify(root, "abc", "x64", "1.2.3")
            path.write_bytes(b"verified")
            verify(root, "abc", "x64", "1.2.3")
            self.assertFalse(receipt.exists())

    def test_draft_requires_all_four_signed_packages(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            stub = root / "gh"
            stub.write_text("#!/bin/sh\necho \"$@\" >> calls\n[ \"$2\" = create ]\n")
            stub.chmod(0o755)
            for name in ["LICENSE", "THIRD_PARTY_NOTICES.md", "notes"]:
                (root / name).write_text("fixture")
            for suffix in ["win-x64.exe", "win-arm64.exe",
                           "linux-x86_64.AppImage", "linux-arm64.AppImage"]:
                package = root / ("boxplayer-1.2.3-" + suffix)
                package.write_text("binary")
                signature = root / (package.name + ".sig")
                signature.write_text("signature")
            signature.unlink()
            env = dict(os.environ, PATH=tmp + os.pathsep + os.environ["PATH"], RELEASE_VERSION="1.2.3",
                       RELEASE_TAG="v1.2.3", RELEASE_REPO="mock/desktop", RELEASE_SOURCE="abc",
                       RELEASE_NOTES=str(root / "notes"), PRERELEASE="false")
            cmd = ["bash", str(APP / "scripts/desktop-draft.sh")]
            self.assertNotEqual(subprocess.run(cmd, cwd=tmp, env=env, capture_output=True).returncode, 0)
            self.assertFalse((root / "calls").exists())
            signature.write_text("signature")
            subprocess.run(cmd, cwd=tmp, env=env, capture_output=True, check=True)
            self.assertEqual(len(json.loads((root / "latest.json").read_text())["platforms"]), 4)
            self.assertIn("--draft", (root / "calls").read_text())
            self.assertIn("latest.json", (root / "SHA256SUMS.txt").read_text())

    def test_linux_url_handler_registration_does_not_abort_setup(self):
        source = (APP / "src-tauri/src/lib.rs").read_text()
        setup = source[source.index('app.set_menu(tauri::menu::Menu::default'):source.index('// Resume jobs that were already queued')]
        self.assertRegex(setup, r'#\[cfg\(target_os = "windows"\)\]\s*app\.deep_link\(\)\.register_all\(\)\?;')
        self.assertRegex(setup, r'#\[cfg\(target_os = "linux"\)\]\s*if app\.deep_link\(\)\.register_all\(\)\.is_err\(\)\s*\{\s*//')
        self.assertIn('log::warn!("Linux URL handler registration failed;', setup)
        self.assertLess(setup.index('register_all().is_err()'), setup.index('on_open_url'))
        self.assertLess(setup.index('on_open_url'), setup.index('main.show()?'))
        self.assertIn('get_current()?', setup)
        self.assertIn('accept_open(app.handle(), std::env::args().skip(1));', setup)

    def test_pinned_targets(self):
        pins = json.loads((APP / "scripts/playback-runtimes.json").read_text())
        for os in ("win32", "linux"):
            for arch in ("x64", "arm64"):
                target, digest = pins[f"{os}-{arch}"]
                self.assertIn("arm64" if arch == "arm64" else "x86_64", target)
                self.assertRegex(digest, "^[a-f0-9]{64}$")


if __name__ == "__main__":
    unittest.main()
