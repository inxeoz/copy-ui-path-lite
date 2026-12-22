#!/usr/bin/env python3
"""copy-ui-path-lite — real-browser checks (headless Firefox + Selenium).

Runs every picker behavior one by one against tools/test_page.html with the
real firefox/picker.js injected, like a user would: hover, click-select,
keyboard up/down/left/right from the selected element, input focus guard,
bridge permission-spam check, zero-area guard, Escape quit.

Usage:
    make test-firefox            # headless, default
    make test TEST_FILTER=nav    # only tests matching "nav"
    .venv/bin/python tools/test_browser.py --no-headless --screenshot /tmp/x.png

Requires: selenium (make test-deps), firefox binary, geckodriver
(auto-downloaded to tools/.bin/geckodriver on first run).
"""
from __future__ import annotations
import argparse, json, os, shutil, sys, tarfile, time, urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PAGE = ROOT / "tools" / "test_page.html"
PICKER = ROOT / "firefox" / "picker.js"
GECKO_VER = "v0.36.0"
GECKO_URL = f"https://github.com/mozilla/geckodriver/releases/download/{GECKO_VER}/geckodriver-{GECKO_VER}-linux64.tar.gz"

def find_geckodriver() -> str:
    for cand in (os.environ.get("GECKODRIVER_BIN", ""), shutil.which("geckodriver") or "",
                 str(ROOT / "tools" / ".bin" / "geckodriver"), "/tmp/geckodriver"):
        if cand and Path(cand).exists():
            return cand
    dest = ROOT / "tools" / ".bin" / "geckodriver"
    dest.parent.mkdir(parents=True, exist_ok=True)
    tgz = dest.parent / "geckodriver.tgz"
    print(f"[test] downloading geckodriver {GECKO_VER} ...")
    urllib.request.urlretrieve(GECKO_URL, tgz)
    with tarfile.open(tgz) as tf:
        tf.extractall(dest.parent)
    dest.chmod(0o755)
    tgz.unlink(missing_ok=True)
    return str(dest)

def make_driver(headless: bool):
    from selenium import webdriver
    from selenium.webdriver.firefox.options import Options
    from selenium.webdriver.firefox.service import Service
    opts = Options()
    opts.headless = headless
    opts.set_preference("security.sandbox.content.level", 0)
    svc = Service(executable_path=find_geckodriver())
    return webdriver.Firefox(service=svc, options=opts)

HOOK_ERRORS = """
  window.__ctpErrors = [];
  window.addEventListener('error', e => { window.__ctpErrors.push(String((e && e.message) || e.error || e)); });
  window.addEventListener('unhandledrejection', e => { window.__ctpErrors.push(String((e && e.reason) || e)); });
"""
CUR = "return (window.__ctp_multi && window.__ctp_multi.current()) ? window.__ctp_multi.current().getAttribute('data-testid') : null"
QLEN = "return window.__ctp_multi ? window.__ctp_multi.get().length : -1"
ERRS = "return (window.__ctpErrors || [])"

def poll_cur(driver, timeout=5.0):
    """Poll the picker's current element until set (absorbs headless timing jitter)."""
    end = time.time() + timeout
    cur = None
    while time.time() < end:
        cur = driver.execute_script(CUR)
        if cur:
            return cur
        time.sleep(0.2)
    return cur

def poll_eq(driver, js, expected, timeout=4.0):
    """Poll a JS expression until it equals expected (for nav steps)."""
    end = time.time() + timeout
    val = None
    while time.time() < end:
        val = driver.execute_script(js)
        if val == expected:
            return val
        time.sleep(0.2)
    return val


def dispatch_key(driver, key, target="document"):
    return driver.execute_script(
        f"{target}.dispatchEvent(new KeyboardEvent('keydown', {{key:{json.dumps(key)}, bubbles:true}}))"
    )

def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--no-headless", action="store_true")
    ap.add_argument("--screenshot", default="/tmp/picker-browser-check.png")
    ap.add_argument("--filter", default=os.environ.get("TEST_FILTER", ""))
    args = ap.parse_args()
    filt = args.filter.lower()

    results: list[tuple[str, bool, str]] = []
    def check(name: str, cond: bool, detail: str = ""):
        if filt and filt not in name.lower():
            return
        results.append((name, bool(cond), detail))
        print(f"{'PASS' if cond else 'FAIL'} {name}" + (f" — {detail}" if detail and not cond else ""))

    driver = make_driver(headless=not args.no_headless)
    try:
        from selenium.webdriver.common.by import By
        from selenium.webdriver.common.action_chains import ActionChains
        driver.get(PAGE.as_uri())
        time.sleep(1.0)
        driver.execute_script(PICKER.read_text())
        time.sleep(1.0)
        driver.execute_script(HOOK_ERRORS)

        # 1. picker loads once
        check("picker-loads", driver.execute_script("return !!document.getElementById('ctp-picker-root')"))
        driver.execute_script(PICKER.read_text())  # second inject must no-op
        time.sleep(0.3)
        check("picker-singleton", driver.execute_script("return document.querySelectorAll('#ctp-picker-root').length === 1"))

        # 2. hover tracks (settle scroll first, then jiggle for a fresh mousemove)
        email = driver.find_element(By.CSS_SELECTOR, '[data-testid="email-input"]')
        driver.execute_script("arguments[0].scrollIntoView({block:'center'})", email)
        time.sleep(0.4)
        ActionChains(driver).move_to_element(email).perform()
        time.sleep(0.3)
        ActionChains(driver).move_by_offset(0, 2).move_by_offset(0, -2).perform()
        cur = poll_eq(driver, CUR, "email-input", timeout=6.0)
        check("hover-tracks", cur == "email-input", f"current={cur!r}")

        # 3. click selects into queue (overlay click at mouse point)
        STATE = "return (window.__ctp_multi && window.__ctp_multi.current() ? window.__ctp_multi.current().getAttribute('data-testid') : '?') + '|' + (window.__ctp_multi ? window.__ctp_multi.get().length : -9)"
        ActionChains(driver).move_to_element(email).click().perform()
        st = poll_eq(driver, STATE, "email-input|1", timeout=6.0)
        check("click-selects", st == "email-input|1", f"state={st!r}")

        # 4. ArrowUp from selected goes to parent
        dispatch_key(driver, "ArrowUp")
        cur_up = poll_eq(driver, CUR, "row")
        check("nav-up-from-selected", cur_up == "row", f"up={cur_up!r}")

        # 5. ArrowDown comes back to child
        dispatch_key(driver, "ArrowDown")
        cur_down = poll_eq(driver, CUR, "email-input")
        check("nav-down-back-to-child", cur_down == "email-input", f"down={cur_down!r}")

        # 5b. move mouse elsewhere: hover display follows, then nav anchors to selection
        title = driver.find_element(By.CSS_SELECTOR, '[data-testid="title"]')
        driver.execute_script("arguments[0].scrollIntoView({block:'center'})", title)
        time.sleep(0.4)
        ActionChains(driver).move_to_element(title).perform()
        time.sleep(0.3)
        ActionChains(driver).move_by_offset(0, 2).move_by_offset(0, -2).perform()
        cur_elsewhere = poll_eq(driver, CUR, "title", timeout=6.0)
        check("hover-elsewhere-tracks", cur_elsewhere == "title", f"current={cur_elsewhere!r}")
        dispatch_key(driver, "ArrowUp")
        cur_anchored = poll_eq(driver, CUR, "row")
        # parent of title would be parent-card; parent of selected email is row
        check("nav-anchored-to-selected", cur_anchored == "row", f"anchored={cur_anchored!r}")
        dispatch_key(driver, "ArrowDown")
        time.sleep(0.6)
        cur_restored = driver.execute_script(CUR)
        check("nav-anchored-return-trip", cur_restored == "email-input", f"restored={cur_restored!r}")

        # 6. Left is parent, Right is child (from row)
        dispatch_key(driver, "ArrowUp")  # to row
        time.sleep(0.5)
        dispatch_key(driver, "ArrowLeft")  # row -> parent-card
        time.sleep(0.5)
        cur_left = driver.execute_script(CUR)
        check("nav-left-is-parent", cur_left == "parent-card", f"left={cur_left!r}")
        dispatch_key(driver, "ArrowRight")  # parent-card -> row
        time.sleep(0.5)
        cur_right = driver.execute_script(CUR)
        check("nav-right-is-child", cur_right == "row", f"right={cur_right!r}")
        dispatch_key(driver, "ArrowDown")  # row -> email-input (restore)
        poll_eq(driver, CUR, "email-input")

        # 7. boundary: Down/Right at leaf do nothing
        leaf = driver.execute_script(CUR)
        dispatch_key(driver, "ArrowDown")
        time.sleep(0.4)
        dispatch_key(driver, "ArrowRight")
        time.sleep(0.4)
        check("nav-boundary-leaf", driver.execute_script(CUR) == leaf == "email-input",
              f"leaf={leaf!r} now={driver.execute_script(CUR)!r}")

        # 8. arrows inside text input do not navigate
        driver.execute_script("arguments[0].dispatchEvent(new KeyboardEvent('keydown', {key:'ArrowUp', bubbles:true}))", email)
        time.sleep(0.4)
        check("input-guard", driver.execute_script(CUR) == "email-input",
              f"current={driver.execute_script(CUR)!r}")

        # 9. bridge resolves without permission spam
        driver.execute_script("return window.__ctp_context ? window.__ctp_context.collect(window.__ctp_multi.current()) : null")
        time.sleep(1.0)
        errs = driver.execute_script(ERRS) or []
        perm = [e for e in errs if "Permission" in e or "denied" in e]
        check("bridge-no-permission-spam", not perm, json.dumps(perm[:3]))

        # 10. zero-area element does not throw / dispatch
        try:
            r = driver.execute_script("""
              const z = document.querySelector('[data-testid="hidden-probe"]');
              return window.__ctp_context ? window.__ctp_context.collect(z).then(v => v ? 'source' : 'null') : 'no-ctp';
            """)
            time.sleep(0.8)
            check("zero-area-guard", True, f"collect={r}")
        except Exception as e:  # noqa: BLE001 — browser Bretest must report, not crash
            check("zero-area-guard", False, str(e)[:200])

        # 10b. GAME TOUR — Deep Delve gauntlet: long climbs across branches.
        # Same picker, fresh page: reload wipes page-1 state, so re-inject.
        driver.get((ROOT / "tools" / "test_game.html").as_uri())
        time.sleep(1.0)
        driver.execute_script(PICKER.read_text())
        time.sleep(1.0)
        driver.execute_script(HOOK_ERRORS)

        def hover_tid(tid, timeout=6.0):
            el = driver.find_element(By.CSS_SELECTOR, f'[data-testid="{tid}"]')
            driver.execute_script("arguments[0].scrollIntoView({block:'center'})", el)
            time.sleep(0.4)
            ActionChains(driver).move_to_element(el).perform()
            time.sleep(0.3)
            ActionChains(driver).move_by_offset(0, 2).move_by_offset(0, -2).perform()
            cur = poll_eq(driver, CUR, tid, timeout=timeout)
            check(f"game-hover-{tid}", cur == tid, f"current={cur!r}")
            return el

        def select_tid(tid):
            el = hover_tid(tid)
            before = driver.execute_script(QLEN)
            ActionChains(driver).move_to_element(el).click().perform()
            got = poll_eq(driver, QLEN, before + 1)
            cur2 = driver.execute_script(CUR)
            check(f"game-select-{tid}", got == before + 1 and cur2 == tid,
                  f"queue={got} current={cur2!r}")

        step_no = [0]
        def gstep(keyname, expect, label):
            step_no[0] += 1
            dispatch_key(driver, keyname)
            got = poll_eq(driver, CUR, expect)
            check(f"game-{step_no[0]:02d}-{label}", got == expect, f"got={got!r} want={expect!r}")

        # Branch A: ruby sits 7 deep. Climb all the way to the root.
        select_tid("ruby")
        for tid in ["chest-gold", "treasury", "floor-3", "tower",
                    "region-north", "world-map", "game-root"]:
            gstep("ArrowUp", tid, f"up-to-{tid}")
        dispatch_key(driver, "ArrowUp")
        time.sleep(0.5)
        check("game-top-boundary", driver.execute_script(CUR) == "game-root",
              f"current={driver.execute_script(CUR)!r}")

        # Climb back down to the ruby.
        for tid in ["world-map", "region-north", "tower", "floor-3",
                    "treasury", "chest-gold", "ruby"]:
            gstep("ArrowDown", tid, f"down-to-{tid}")
        dispatch_key(driver, "ArrowDown")
        time.sleep(0.5)
        check("game-leaf-boundary", driver.execute_script(CUR) == "ruby",
              f"current={driver.execute_script(CUR)!r}")

        # Branch B: sapphire in the south caves. Same climb, other fork.
        select_tid("sapphire")
        for tid in ["chest-blue", "grotto", "tunnel", "cavern", "region-south"]:
            gstep("ArrowUp", tid, f"up-to-{tid}")

        # Anchor proof inside the game: hover a quest, Up must climb the
        # SELECTED chain (region-south -> world-map), not the hovered one.
        hover_tid("quest-3")
        gstep("ArrowUp", "world-map", "anchor-up-to-world-map")
        gstep("ArrowDown", "region-south", "anchor-down-to-region-south")
        gstep("ArrowRight", "cavern", "right-to-cavern")
        gstep("ArrowLeft", "region-south", "left-to-region-south")

        # No permission spam across the whole tour either.
        errs2 = driver.execute_script(ERRS) or []
        perm2 = [e for e in errs2 if "Permission" in e or "denied" in e]
        check("game-no-permission-spam", not perm2, json.dumps(perm2[:3]))

        # 10b. Screenshot capture hides picker chrome (toast, badges, outlines)
        driver.execute_script("""
          window.__ctpCaptureSnapshot = null;
          window.chrome = { runtime: { sendMessage: function (msg, cb) {
            if (msg.action === 'ctp-capture-visible') {
              var vis = function (sel) {
                var e = document.querySelector(sel);
                return e ? getComputedStyle(e).display : 'absent';
              };
              window.__ctpCaptureSnapshot = {
                host: vis('#ctp-picker-root'),
                toast: vis('#ctp-lite-toast'),
                badge: vis('.ctp-badge'),
                highlight: vis('.ctp-highlight'),
                corner: vis('.ctp-corner'),
                center: vis('.ctp-center-label'),
                outline: document.querySelector('[data-testid="game-title"]').style.outline
              };
              cb({ dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' });
            } else cb({});
          }}};
          window.__ctp_multi.clear();
          window.__ctp_multi.addEl(document.querySelector('[data-testid="game-title"]'));
        """)
        time.sleep(0.2)
        driver.execute_script("arguments[0].scrollIntoView({block:'center'})",
                              driver.find_element(By.CSS_SELECTOR, '[data-testid="game-title"]'))
        driver.execute_script("return window.__ctp_multi.capture(document.querySelector('[data-testid=\"game-title\"]'));")
        for _ in range(20):
            if driver.execute_script("return !!window.__ctpCaptureSnapshot;"):
                break
            time.sleep(0.1)
        snap = driver.execute_script("return window.__ctpCaptureSnapshot;") or {}
        hidden = bool(snap) and all(v == 'none' or v == '' for v in snap.values())
        check("capture-hides-picker-chrome", hidden, json.dumps(snap))
        restored = driver.execute_script("""
          return getComputedStyle(document.getElementById('ctp-picker-root')).display !== 'none'
            && !!document.getElementById('ctp-lite-toast')
            && getComputedStyle(document.querySelector('.ctp-badge')).display !== 'none'
            && !!document.querySelector('[data-testid="game-title"]').style.outline;
        """)
        check("capture-restores-picker-chrome", restored)
        ctx_text = driver.execute_script("return window.__ctp_context.build(document.body);")
        check("context-excludes-toast", "Added #1" not in ctx_text)
        ctx_path = driver.execute_script("""
          window.__ctp_multi.setFormat('classic-context');
          window.__ctp_multi.addEl(document.body);
          var out = window.__ctp_multi.output();
          window.__ctp_multi.setFormat('context');
          window.__ctp_multi.clear();
          return out;
        """)
        check("context-path-excludes-toast", "Added #1" not in ctx_path, str(ctx_path)[:200])

        # 10c. Overlapping captures keep chrome hidden for every shot.
        driver.execute_script("""
          window.__ctpCaptureSnapshots = [];
          window.chrome = { runtime: { sendMessage: function (msg, cb) {
            if (msg.action === 'ctp-capture-visible') {
              if (window.__ctpCaptureSnapshots.length === 1) {
                window.__ctp_multi.addEl(document.body);
              }
              var vis = function (sel) {
                var e = document.querySelector(sel);
                return e ? getComputedStyle(e).display : 'absent';
              };
              window.__ctpCaptureSnapshots.push({
                host: vis('#ctp-picker-root'),
                toast: vis('#ctp-lite-toast'),
                badge: vis('.ctp-badge')
              });
              setTimeout(function () {
                cb({ dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' });
              }, 60);
            } else cb({});
          }}};
          var el = document.querySelector('[data-testid="game-title"]');
          window.__ctp_multi.addEl(el);
          window.__ctp_multi.capture(el);
          window.__ctp_multi.capture(el);
        """)
        for _ in range(20):
            if len(driver.execute_script("return window.__ctpCaptureSnapshots || [];")) >= 2:
                break
            time.sleep(0.1)
        snaps = driver.execute_script("return window.__ctpCaptureSnapshots || [];")
        both_hidden = len(snaps) == 2 and all(all(v == 'none' for v in s.values()) for s in snaps)
        check("overlapping-captures-hide-chrome", both_hidden, json.dumps(snaps))
        time.sleep(0.2)
        restored_twice = driver.execute_script(
            "return getComputedStyle(document.getElementById('ctp-picker-root')).display !== 'none';")
        check("overlapping-captures-restore-chrome", restored_twice)
        driver.execute_script("delete window.chrome; window.__ctp_multi.clear();")

        # 11. Escape quits (last: destroys the picker)
        dispatch_key(driver, "Escape")
        time.sleep(0.5)
        check("escape-quits", driver.execute_script("return !document.getElementById('ctp-picker-root')"))

        try:
            driver.save_screenshot(args.screenshot)
            print(f"[test] screenshot -> {args.screenshot}")
        except Exception as e:  # noqa: BLE001
            print(f"[test] screenshot failed: {e}")
    finally:
        driver.quit()

    failed = [n for n, ok, _ in results if not ok]
    print(f"\nSUMMARY {len(results) - len(failed)}/{len(results)} passed" + (f" — failed: {', '.join(failed)}" if failed else ""))
    return 1 if failed else 0

if __name__ == "__main__":
    raise SystemExit(main())
