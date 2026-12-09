#!/usr/bin/env python3
"""Native messaging host: write screenshot images under /tmp/copy-ui-path-lite."""

import base64
import binascii
import json
import os
import re
import struct
import sys
import uuid
from datetime import datetime, timezone

IMAGE_DIR = "/tmp/copy-ui-path-lite"
DATA_URL = re.compile(r"^data:image/(jpeg|png|webp);base64,(.*)$", re.S)
MAX_MESSAGE = 20 * 1024 * 1024


def read_message():
    header = sys.stdin.buffer.read(4)
    if not header:
        return None
    if len(header) != 4:
        raise ValueError("short native message header")
    size = struct.unpack("<I", header)[0]
    if size == 0 or size > MAX_MESSAGE:
        raise ValueError("invalid native message size")
    payload = sys.stdin.buffer.read(size)
    if len(payload) != size:
        raise ValueError("short native message body")
    return json.loads(payload.decode("utf-8"))


def write_message(value):
    payload = json.dumps(value).encode("utf-8")
    sys.stdout.buffer.write(struct.pack("<I", len(payload)) + payload)
    sys.stdout.buffer.flush()


def save_image(data_url):
    match = DATA_URL.match(data_url or "")
    if not match:
        raise ValueError("unsupported image data URL")
    extension = "jpg" if match.group(1) == "jpeg" else match.group(1)
    try:
        image = base64.b64decode(match.group(2), validate=True)
    except (binascii.Error, ValueError) as error:
        raise ValueError("invalid base64 image data") from error
    if not image or len(image) > MAX_MESSAGE:
        raise ValueError("invalid image size")

    os.makedirs(IMAGE_DIR, mode=0o700, exist_ok=True)
    name = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ") + "-" + uuid.uuid4().hex + "." + extension
    path = os.path.join(IMAGE_DIR, name)
    temporary = path + ".part"
    with open(temporary, "wb") as stream:
        stream.write(image)
    os.replace(temporary, path)
    return path


def main():
    while True:
        try:
            message = read_message()
        except Exception as error:
            write_message({"error": str(error)})
            return
        if message is None:
            return
        try:
            if message.get("action") != "save-image":
                raise ValueError("unknown native host action")
            write_message({"path": save_image(message.get("dataUrl"))})
        except Exception as error:
            write_message({"error": str(error)})


if __name__ == "__main__":
    main()
