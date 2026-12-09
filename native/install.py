#!/usr/bin/env python3
"""Register copy-ui-path-lite's native messaging host for one browser."""

import argparse
import hashlib
import json
import os
from pathlib import Path

HOST_NAME = "com_copy_ui_path_lite"
FIREFOX_EXTENSION_ID = "copy-ui-path-lite@ui"


def unpacked_chrome_id(extension_dir):
    digest = hashlib.sha256(str(extension_dir.resolve()).encode("utf-8")).digest()[:16]
    return "".join(chr(ord("a") + (byte >> 4)) + chr(ord("a") + (byte & 0x0F)) for byte in digest)


def host_manifest(browser, extension_dir):
    host = Path(__file__).resolve().parent / "host.py"
    host.chmod(host.stat().st_mode | 0o111)
    manifest = {
        "name": HOST_NAME,
        "description": "Writes screenshot images for copy-ui-path-lite",
        "path": str(host),
        "type": "stdio",
    }
    if browser == "firefox":
        manifest["allowed_extensions"] = [FIREFOX_EXTENSION_ID]
    else:
        manifest["allowed_origins"] = ["chrome-extension://" + unpacked_chrome_id(extension_dir) + "/"]
    return manifest


def manifest_destination(browser):
    home = Path.home()
    if browser == "firefox":
        return home / ".mozilla" / "native-messaging-hosts" / (HOST_NAME + ".json")
    if browser == "chromium":
        return home / ".config" / "chromium" / "NativeMessagingHosts" / (HOST_NAME + ".json")
    return home / ".config" / "google-chrome" / "NativeMessagingHosts" / (HOST_NAME + ".json")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("browser", choices=["firefox", "chrome", "chromium"])
    parser.add_argument("--ext-dir", type=Path, help="unpacked Chromium extension directory (needed for chrome/chromium)")
    args = parser.parse_args()
    if args.browser != "firefox" and args.ext_dir is None:
        parser.error("--ext-dir is required for chrome/chromium")

    destination = manifest_destination(args.browser)
    destination.parent.mkdir(parents=True, exist_ok=True)
    manifest = host_manifest(args.browser, args.ext_dir)
    destination.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    allowed = manifest.get("allowed_extensions") or manifest.get("allowed_origins")
    print("Wrote " + str(destination))
    print("Allowed: " + ", ".join(allowed))
    print("Images: /tmp/copy-ui-path-lite/")


if __name__ == "__main__":
    main()
