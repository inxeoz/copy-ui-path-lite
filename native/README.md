# Native messaging host

The extension cannot write to `/tmp` itself. This host does it for it. It receives
a captured image from the background script, writes a uniquely named file under
`/tmp/copy-ui-path-lite/`, and replies with the real path. That path is appended
to the copied context as `- Image path: "..."`.

## Install once per browser

```bash
python3 native/install.py firefox
python3 native/install.py chromium --ext-dir chromium
python3 native/install.py chrome   --ext-dir chromium
```

For Chrome/Chromium the allowed origin is derived from the absolute path of the
unpacked extension directory. Re-run the installer if you move that directory.

No Python packages are needed. The host script is `native/host.py`; registrations
go to:

- Firefox: `~/.mozilla/native-messaging-hosts/com_copy_ui_path_lite.json`
- Chromium: `~/.config/chromium/NativeMessagingHosts/com_copy_ui_path_lite.json`
- Chrome: `~/.config/google-chrome/NativeMessagingHosts/com_copy_ui_path_lite.json`

## Settings

**Image path** is on by default. **Image base64** stays independent; turn it on
only if you also want the base64 line in the clipboard text. If the host is not
installed, the path line is omitted and the browser console reports the error.

## Local sidecar fallback

Chrome builds that do not expose native messaging to the service worker can use a
small local service instead. Start it while the picker is in use:

```bash
python3 native/server.py          # listens on 127.0.0.1:18765
```

The background script tries the native host first, then falls back to this
service. Firefox can use either one; install the host once and no service is
needed.

File names look like `20261209T103522Z-9f2c....png`. The timestamp is UTC and the
suffix is a UUID, so repeated copies never overwrite each other. Saved files are
full-resolution, lossless PNG; the resolution and compression sliders affect only
the base64 line in the clipboard text.
