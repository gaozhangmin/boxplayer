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


TAURI_TAG = re.compile(r"v(?:[6-9]|[1-9][0-9]+)\.\d+\.\d+")
ANDROID_TAG = re.compile(r"android-(test-)?v(\d+\.\d+\.\d+)-code([1-9]\d*)")
# Earlier Android releases did not record per-channel receipts. Explicit tag
# dispatch can still recover an older release after checking its announcement.
RECONCILE_FROM = "2026-12-05T10:54:50Z"


def gh(*args):
    return json.loads(subprocess.check_output(["gh", *args], text=True))


def announcement(release, product):
    body = re.sub(r"<!--.*?-->", "", release.get("body") or "", flags=re.DOTALL).strip()
    sections = re.split(r"^## (?!#)", body, flags=re.MULTILINE)
    notes = {section.partition("\n")[0].strip(): section.partition("\n")[2] for section in sections}
    for language in ("简体中文", "繁體中文", "English"):
        if not re.search(r"^- \S", notes.get(language, ""), re.MULTILINE):
            raise ValueError(f"Published release is missing its {language} change list")
    tag = release["tag_name"]
    url = release["html_url"]
    if product == "tauri":
        title = f"BoxPlayer 桌面版 {tag} " + ("预发布" if release["prerelease"] else "已发布")
        details = notes["简体中文"].strip()
        link = f"完整更新说明与下载\n{url}"
    else:
        match = ANDROID_TAG.fullmatch(tag)
        title = f"BoxPlayer Android {match[2]}（{match[3]}）"
        if release["prerelease"]:
            title += " 签名测试版"
            link = f"测试 APK（需仓库访问权限）\n{url}"
        else:
            title += " 已发布"
            link = "官网下载安装 / Official downloads\nhttps://boxplayer.cc/download/"
        details = body
    lines = []
    used = 0
    for line in details.splitlines():
        size = len(line.encode("utf-16-le")) // 2 + 1
        if used + size > 1450:
            lines.append("…")
            break
        lines.append(line)
        used += size
    return "\n".join([title, "", *lines, "", link])


def valid_tag(tag, product):
    pattern = TAURI_TAG if product == "tauri" else ANDROID_TAG
    return bool(pattern.fullmatch(tag))


def validate_release(release, product):
    tag = release["tag_name"]
    if not valid_tag(tag, product) or release["draft"] or not release["published_at"]:
        raise ValueError("Expected a published release in the requested product")
    assets = {item["name"] for item in release["assets"] if item["state"] == "uploaded" and item["size"] > 0}
    if product == "tauri":
        required = {"latest.json", "SHA256SUMS.txt", f"boxplayer-{tag[1:]}-win-x64.exe"}
    else:
        match = ANDROID_TAG.fullmatch(tag)
        if bool(match[1]) != release["prerelease"]:
            raise ValueError("Android test tags must be published as prereleases")
        apk = f"BoxPlayer-v{match[2]}.apk"
        required = {apk, apk + ".sha256", "build.json"}
    if not required <= assets:
        raise ValueError("Release installers or verification metadata are missing")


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


class RejectedDelivery(ValueError):
    """The provider rejected the request, so the next attempt can send safely."""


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
        error_type = RejectedDelivery if 400 <= error.code < 500 and error.code != 408 else ValueError
        raise error_type(f"{channel} returned HTTP {error.code}{detail}") from None
    except (URLError, TimeoutError, OSError, ValueError):
        raise ValueError(f"{channel} did not return a delivery receipt. Check the channel before retrying.") from None
    if not isinstance(result, dict):
        raise ValueError(f"{channel} returned an invalid delivery receipt")
    if channel == "discord":
        receipt = result.get("id")
    else:
        receipt = result.get("result", {}).get("message_id") if result.get("ok") else None
    if not receipt:
        raise ValueError(f"{channel} did not confirm delivery. Check the channel before retrying.")
    return str(receipt)


def record(repo, sha, context, state, description):
    gh("api", "--method", "POST", f"repos/{repo}/statuses/{sha}", "-f", f"state={state}",
       "-f", f"context={context}", "-f", f"description={description}")


def deliver(repo, product, release, channel, verify_only, retry_unconfirmed):
    validate_release(release, product)
    tag = release["tag_name"]
    # Keep the old stable Tauri context so historical receipts still deduplicate.
    scope = f"{product}-prerelease" if release["prerelease"] else f"{product}-release"
    context = f"{scope}/{tag}/{channel}"
    sha = gh("api", f"repos/{repo}/commits/{tag}")["sha"]
    pages = gh("api", "--paginate", "--slurp", f"repos/{repo}/commits/{sha}/statuses?per_page=100")
    receipts = [status for page in pages for status in page if status["context"] == context]
    success = next((status for status in receipts if status["state"] == "success"), None)
    if success:
        print(f"{context} already confirmed: {success['description']}")
        return
    if receipts and receipts[0]["state"] == "pending" and not retry_unconfirmed:
        raise ValueError("Previous delivery is unconfirmed. Check the channel before explicitly retrying it.")

    url, payload = destination(channel, announcement(release, product))
    if verify_only:
        print(f"Verified {context} release notes, assets and channel configuration")
        return
    # Store the attempt before POST. If transport or receipt persistence is
    # ambiguous, reconciliation must not send a potentially duplicate message.
    record(repo, sha, context, "pending", "Delivery started; provider receipt pending")
    try:
        receipt = send(channel, url, payload)
    except RejectedDelivery:
        record(repo, sha, context, "failure", "Provider rejected delivery; safe to retry")
        raise

    print(f"{context} delivered, message ID {receipt}", flush=True)
    record(repo, sha, context, "success", f"Delivered message {receipt}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("channel", choices=("discord", "telegram"))
    parser.add_argument("--tag")
    parser.add_argument("--verify-only", action="store_true")
    parser.add_argument("--retry-unconfirmed", action="store_true")
    args = parser.parse_args()
    if args.retry_unconfirmed and (not args.tag or args.verify_only):
        parser.error("Unconfirmed deliveries require an explicit tag and a send attempt")
    repo = os.environ["GITHUB_REPOSITORY"]
    product = {"boxplayer": "tauri", "boxplayer_android": "android"}[repo.split("/")[-1].lower()]
    if args.tag:
        if not valid_tag(args.tag, product):
            if os.environ.get("GITHUB_EVENT_NAME") == "release":
                return
            raise ValueError("Release tag does not match the requested product")
        releases = [gh("api", f"repos/{repo}/releases/tags/{args.tag}")]
    else:
        pages = gh("api", "--paginate", "--slurp", f"repos/{repo}/releases?per_page=100")
        releases = [release for page in pages for release in page
                    if valid_tag(release["tag_name"], product) and not release["draft"]
                    and (release["published_at"] or "") >= RECONCILE_FROM]

    failed = False
    for release in sorted(releases, key=lambda item: item["published_at"] or ""):
        try:
            deliver(repo, product, release, args.channel, args.verify_only, args.retry_unconfirmed)
        except (ValueError, KeyError, OSError, subprocess.CalledProcessError) as error:
            print(f"{release['tag_name']}/{args.channel}: {error}", file=sys.stderr)
            failed = True
    return int(failed)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (ValueError, KeyError, OSError, subprocess.CalledProcessError) as error:
        sys.exit(str(error))
