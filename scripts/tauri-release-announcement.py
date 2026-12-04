#!/usr/bin/env python3
"""Announce a public Tauri release and track delivery separately per channel."""

import argparse
import json
import os
import re
import subprocess
import sys
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit
from urllib.request import Request, urlopen


STABLE_TAG = re.compile(r"v(?:[6-9]|[1-9][0-9]+)\.\d+\.\d+")


def gh(*args):
    return json.loads(subprocess.check_output(["gh", *args], text=True))


def announcement(release):
    body = (release.get("body") or "").strip()
    if not body or "pending manual verification & publish" in body:
        raise ValueError("Published release is missing release notes")
    match = re.search(r"^## 简体中文\s*\n(.*?)(?=^## (?!#)|\Z)", body, re.MULTILINE | re.DOTALL)
    if not match or not match[1].strip():
        raise ValueError("Published release is missing its Simplified Chinese notes")
    lines = [line for line in match[1].strip().splitlines() if line.strip()]
    summary = []
    used = 0
    for line in lines:
        line_size = len(line.encode("utf-16-le")) // 2 + 1
        if used + line_size > 1450:
            break
        summary.append(line)
        used += line_size
    return "\n".join([f"BoxPlayer 桌面版 {release['tagName']} 已发布", "", *summary,
                      "", f"完整更新说明与下载\n{release['url']}"])


def destination(channel, message):
    if channel == "discord":
        webhook = os.environ.get("DISCORD_RELEASE_WEBHOOK", "").strip()
        parts = urlsplit(webhook)
        if parts.netloc != "discord.com" or parts.scheme != "https" or not re.fullmatch(r"/api/webhooks/\d+/[\w-]+", parts.path) or parts.fragment:
            raise ValueError("Discord webhook is missing or invalid")
        query = [(key, value) for key, value in parse_qsl(parts.query) if key != "wait"]
        query.append(("wait", "true"))
        return urlunsplit(parts._replace(query=urlencode(query))), {"content": message, "allowed_mentions": {"parse": []}}

    token = os.environ.get("TELEGRAM_BOT_TOKEN", "").strip()
    chat = os.environ.get("TELEGRAM_CHAT_ID", "").strip()
    if not re.fullmatch(r"\d+:[\w-]+", token) or not chat:
        raise ValueError("Telegram credentials are missing or invalid")
    return f"https://api.telegram.org/bot{token}/sendMessage", {
        "chat_id": chat, "text": message, "link_preview_options": {"is_disabled": True},
    }


def send(channel, url, payload):
    request = Request(url, data=json.dumps(payload).encode(), method="POST", headers={
        "Content-Type": "application/json", "User-Agent": "BoxPlayer-Release-Notifier",
    })
    try:
        with urlopen(request, timeout=30) as response:
            result = json.load(response)
    except HTTPError as error:
        try:
            code = json.loads(error.read(4096)).get("code")
        except (ValueError, OSError, AttributeError):
            code = None
        detail = f" (API code {code})" if isinstance(code, int) else ""
        raise ValueError(f"{channel} returned HTTP {error.code}{detail}") from None
    except (URLError, TimeoutError, OSError, ValueError):
        raise ValueError(f"{channel} did not return a delivery receipt. Check the channel before retrying.") from None
    if channel == "discord":
        receipt = result.get("id")
    else:
        receipt = result.get("result", {}).get("message_id") if result.get("ok") else None
    if not receipt:
        raise ValueError(f"{channel} did not confirm delivery. Check the channel before retrying.")
    return str(receipt)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("tag")
    parser.add_argument("channel", choices=("discord", "telegram"))
    parser.add_argument("--verify-only", action="store_true")
    args = parser.parse_args()
    if not STABLE_TAG.fullmatch(args.tag):
        raise ValueError("Expected a stable Tauri release tag")
    repo = os.environ["GITHUB_REPOSITORY"]
    release = gh("release", "view", args.tag, "-R", repo, "--json",
                 "tagName,isDraft,isPrerelease,publishedAt,url,body,assets")
    assets = {asset["name"] for asset in release["assets"]}
    required = {"latest.json", "SHA256SUMS.txt", f"boxplayer-{args.tag[1:]}-win-x64.exe"}
    if release["tagName"] != args.tag or release["isDraft"] or release["isPrerelease"] or not release["publishedAt"] or not required <= assets:
        raise ValueError("Expected a published stable Tauri release with installers and updater metadata")

    message = announcement(release)
    url, payload = destination(args.channel, message)
    sha = gh("api", f"repos/{repo}/commits/{args.tag}")["sha"]
    context = f"tauri-release/{args.tag}/{args.channel}"
    endpoint = f"repos/{repo}/commits/{sha}/statuses?per_page=100"
    pages = gh("api", "--paginate", "--slurp", endpoint)
    if any(status["context"] == context and status["state"] == "success" for page in pages for status in page):
        print(f"{context} already has a delivery receipt")
        return
    if args.verify_only:
        print(f"Verified {args.channel} configuration and published notes for {args.tag}")
        return

    receipt = send(args.channel, url, payload)
    print(f"{context} delivered, message ID {receipt}", flush=True)
    try:
        gh("api", "--method", "POST", f"repos/{repo}/statuses/{sha}", "-f", "state=success",
           "-f", f"context={context}", "-f", f"description=Delivered message {receipt}")
    except subprocess.CalledProcessError:
        raise ValueError("Message was delivered but the GitHub receipt could not be saved. Check the channel before retrying.") from None


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, OSError, subprocess.CalledProcessError) as error:
        sys.exit(str(error))
