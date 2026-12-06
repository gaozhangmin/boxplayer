#!/usr/bin/env python3
"""Review changes between Git refs and render source-pinned Tauri release notes."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys


LOCALES = {"zh-Hans": "简体中文", "zh-Hant": "繁體中文", "en-US": "English"}
TAG = re.compile(r"v\d+\.\d+\.\d+(?:-[a-zA-Z0-9][a-zA-Z0-9.-]*)?")


def git(*args):
    return subprocess.check_output(["git", *args])


def commit(ref):
    return git("rev-parse", "--verify", "--end-of-options", ref + "^{commit}").decode().strip()


def release_range(base_ref, source_ref):
    base = commit(base_ref)
    source = commit(source_ref)
    if base == source or subprocess.run(["git", "merge-base", "--is-ancestor", base, source]).returncode:
        raise ValueError("The previous release must be a strict ancestor of the build source")
    return base, source


def fingerprint(base, source):
    changes = git("diff", "--raw", "--no-abbrev", "--no-renames", "-z", base, source,
                  "--", ".", ":(exclude)release-notes/tauri-*.json")
    return hashlib.sha256(changes).hexdigest()


def collect(base, source):
    history = git("log", "--topo-order", "--reverse", "-z",
                  "--format=%H%x1f%s%x1f%(trailers:key=Release-Note,valueonly,separator=%x1e)",
                  f"{base}..{source}")
    commits = []
    for entry in history.decode().split("\0"):
        if not entry:
            continue
        sha, subject, trailers = entry.split("\x1f", 2)
        notes = [note.strip() for note in trailers.split("\x1e") if note.strip()]
        commits.append({"commit": sha, "subject": subject, "release_notes": notes})
    return {
        "base_commit": base,
        "source_commit": source,
        "diff_sha256": fingerprint(base, source),
        "commits": commits,
        "unrecorded_commits": [entry["commit"] for entry in commits if not entry["release_notes"]],
    }


def render(base, source, tag, base_tag, notes_file):
    if not TAG.fullmatch(tag) or not TAG.fullmatch(base_tag) or "-" in base_tag:
        raise ValueError("Use a release tag and a previous stable release tag")
    if commit(f"refs/tags/{base_tag}") != base:
        raise ValueError("Previous release tag does not resolve to the reviewed baseline")
    path = f"release-notes/tauri-{tag}.json"
    contents = notes_file.read_bytes() if notes_file else git("show", f"{source}:{path}")
    try:
        record = json.loads(contents)
    except (json.JSONDecodeError, UnicodeDecodeError) as error:
        raise ValueError("Reviewed release notes contain invalid JSON") from error
    if not isinstance(record, dict):
        raise ValueError("Reviewed release notes must be a JSON object")
    expected = {"tag": tag, "base_tag": base_tag, "base_commit": base,
                "diff_sha256": fingerprint(base, source)}
    if any(record.get(key) != value for key, value in expected.items()):
        raise ValueError("Release notes do not match the previous stable release and the build source. Review the new range.")

    notes = record.get("notes")
    if not isinstance(notes, dict) or set(notes) != set(LOCALES) or any(
        not isinstance(note, str) or not note.strip() for note in notes.values()
    ):
        raise ValueError("Provide complete zh-Hans, zh-Hant, and en-US release notes")
    blocks = [f"<!-- tauri-release-notes: base={base_tag} source={source} -->"]
    blocks.extend(f"## {heading}\n\n{notes[locale].strip()}" for locale, heading in LOCALES.items())
    return "\n\n".join(blocks)


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--repo", type=Path, help="Run Git commands in this checkout")
    commands = cli.add_subparsers(dest="command", required=True)
    report = commands.add_parser("collect", help="Print every commit and its release-note trailers")
    report.add_argument("--base", required=True)
    report.add_argument("--source", default="HEAD")
    stage = commands.add_parser("render", help="Validate source-pinned Tauri notes and print Markdown")
    stage.add_argument("--base-tag", required=True)
    stage.add_argument("--tag", required=True)
    stage.add_argument("--source", default="HEAD")
    stage.add_argument("--notes-file", type=lambda path: Path(path).resolve(), help="Reviewed notes for a historical build")
    args = cli.parse_args()
    if args.repo:
        os.chdir(args.repo)
    if args.command == "collect":
        base, source = release_range(args.base, args.source)
        print(json.dumps(collect(base, source), indent=2, ensure_ascii=False))
    else:
        base, source = release_range(f"refs/tags/{args.base_tag}", args.source)
        print(render(base, source, args.tag, args.base_tag, args.notes_file))


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, KeyError, TypeError, subprocess.CalledProcessError) as error:
        sys.exit(str(error))
