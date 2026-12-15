"""Dispatch one trusted native builder and import only its verified packages."""
import hashlib
import json
import os
from pathlib import Path
import secrets
import subprocess
import time

BUILDERS = {"arm64": ("gaozhangmin/boxplayer-build", "ARM64"),
            "x64": ("gaozhangmin/XbyVideoHub", "X64")}
WORKFLOW = "desktop-runtime.yml"


def gh(*args):
    return subprocess.check_output(["gh", *args], text=True, timeout=600)


def verify_run(run, jobs, title, label):
    if not (run["display_title"] == title and run["head_branch"] == "main"
            and run["event"] == "workflow_dispatch" and run["actor"]["login"] == "gaozhangmin"
            and run["path"] == ".github/workflows/" + WORKFLOW and run["conclusion"] == "success"):
        raise ValueError("Unexpected builder run or unsuccessful build")
    if not any(job["conclusion"] == "success"
               and {"self-hosted", "macos", label.lower()} <= {x.lower() for x in job["labels"]}
               and any(step["name"] == "Verify playback from final release artifacts"
                       and step["conclusion"] == "success" for step in job["steps"]) for job in jobs):
        raise ValueError("Native runner or playback verification missing")


def verify_files(root, source, arch, version):
    prefix = f"boxplayer-{version}-mac-{arch}"
    expected = {prefix + suffix for suffix in (".dmg", ".app.tar.gz", ".app.tar.gz.sig")}
    receipt = root / "receipt.json"
    data = json.loads(receipt.read_text())
    if (data["source"], data["arch"], data["version"]) != (source, arch, version):
        raise ValueError("Wrong release provenance")
    if {p.name for p in root.iterdir()} != expected | {receipt.name}:
        raise ValueError("Unexpected release files")
    for name in expected:
        path = root / name
        if path.is_symlink() or not path.is_file() or not path.stat().st_size:
            raise ValueError(name)
        with path.open("rb") as stream:
            if hashlib.file_digest(stream, "sha256").hexdigest() != data["files"][name]:
                raise ValueError("Invalid checksum for " + name)
    receipt.unlink()


def build(arch, source, version, directory):
    repo, label = BUILDERS[arch]
    request = secrets.token_hex(16)
    title = "desktop-" + request
    api = f"repos/{repo}/actions"
    gh("workflow", "run", WORKFLOW, "-R", repo, "--ref", "main",
       "-f", "source=" + source, "-f", "version=" + version, "-f", "request=" + request)
    for _ in range(30):
        recent = json.loads(gh("api", f"{api}/workflows/{WORKFLOW}/runs?branch=main&event=workflow_dispatch"))
        match = next((r for r in recent["workflow_runs"] if r["display_title"] == title), None)
        if match:
            break
        time.sleep(5)
    else:
        raise TimeoutError("Native build did not register")
    run_id = str(match["id"])
    print("Native build", arch, run_id, flush=True)
    route = f"{api}/runs/{run_id}"
    deadline = time.monotonic() + 155 * 60
    while time.monotonic() < deadline:
        try:
            run = json.loads(gh("api", route))
        except subprocess.CalledProcessError:
            time.sleep(30)
            continue
        if run["status"] == "completed":
            break
        time.sleep(20)
    else:
        gh("run", "cancel", run_id, "-R", repo)
        raise TimeoutError("Native build timed out")
    verify_run(run, json.loads(gh("api", route + "/jobs"))["jobs"], title, label)
    gh("run", "download", run_id, "-R", repo, "-n", "desktop-" + arch, "-D", str(directory))
    verify_files(directory, source, arch, version)


if __name__ == "__main__":
    build(os.environ["ARCH"], os.environ["GITHUB_SHA"], os.environ["RELEASE_VERSION"], Path("packages"))
