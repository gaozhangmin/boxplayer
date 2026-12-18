"""Trigger hosted Windows and Linux builds and assemble a draft GitHub Release."""
import argparse
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
from tempfile import TemporaryDirectory

SCRIPTS = Path(__file__).resolve().parent
PUBLIC = "gaozhangmin/boxplayer"


def gh(*args):
    return subprocess.check_output(["gh", *args], text=True, timeout=600)


def hosted(tag, source, verify_only, root):
    url = gh("workflow", "run", "tauri-release.yml", "-R", PUBLIC, "--ref", "main",
             "-f", "tag=" + tag, "-f", "local_driver=true", "-f", f"verify_only={str(verify_only).lower()}")
    match = re.search(r"/actions/runs/(\d+)", url)
    if not match:
        raise RuntimeError("Expected a run URL from gh workflow run. Update GitHub CLI.")
    run = match[1]
    print("Hosted build", run, flush=True)
    subprocess.run(["gh", "run", "watch", run, "-R", PUBLIC, "--exit-status", "--interval", "30"],
                   check=True, timeout=6000, stdout=subprocess.DEVNULL)
    meta = json.loads(gh("api", f"repos/{PUBLIC}/actions/runs/{run}"))
    if (meta["head_sha"], meta["head_branch"], meta["conclusion"]) != (source, "main", "success"):
        raise ValueError("Wrong hosted build source or result")
    jobs = json.loads(gh("api", f"repos/{PUBLIC}/actions/runs/{run}/jobs"))["jobs"]
    for target in ("windows-x64", "windows-arm64", "linux-x64", "linux-arm64"):
        job = next(j for j in jobs if j["name"] == f"Build Tauri Release ({target})")
        if job["conclusion"] != "success" or not any(
                s["name"] == "Verify playback from final release artifacts" and s["conclusion"] == "success"
                for s in job["steps"]):
            raise ValueError("Unverified release target: " + target)
        gh("run", "download", run, "-R", PUBLIC, "-n", "boxplayer-release-" + target, "-D", str(root / target))
    if not verify_only:
        gh("run", "download", run, "-R", PUBLIC, "-n", "tauri-release-notes", "-D", str(root))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("tag")
    parser.add_argument("--verify-only", action="store_true")
    parser.add_argument("--prerelease", action="store_true")
    args = parser.parse_args()
    version = json.loads((SCRIPTS.parent / "src-tauri/tauri.conf.json").read_text())["version"]
    if not re.fullmatch("v" + re.escape(version) + r"(-[A-Za-z0-9._-]+)?", args.tag):
        parser.error("Tag must match tauri.conf.json")
    source = gh("api", f"repos/{PUBLIC}/commits/main", "--jq", ".sha").strip()
    if source != subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=SCRIPTS, text=True).strip():
        parser.error("Check out the current public main commit first")
    with TemporaryDirectory(prefix="desktop-release-") as tmp:
        root = Path(tmp)
        hosted(args.tag, source, args.verify_only, root)
        if args.verify_only:
            print("Verified all four builds. No release created.")
            return
        out = root / "packages"
        out.mkdir()
        for path in root.glob("*/*"):
            if path.parent == out:
                continue
            dest = out / path.name
            if dest.exists() and dest.read_bytes() != path.read_bytes():
                raise ValueError("Conflicting release artifacts: " + path.name)
            shutil.copyfile(path, dest)
        env = dict(os.environ, RELEASE_VERSION=args.tag[1:], RELEASE_TAG=args.tag,
                   RELEASE_SOURCE=source, RELEASE_REPO=PUBLIC, PRERELEASE=str(args.prerelease).lower(),
                   RELEASE_NOTES=str(root / "tauri-release-notes.md"))
        subprocess.run(["bash", str(SCRIPTS / "desktop-draft.sh")], cwd=out, env=env, check=True)


if __name__ == "__main__":
    main()
