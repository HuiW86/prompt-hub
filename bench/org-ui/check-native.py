"""Run the packaged Mac app with a disposable checkout, DB and hotkey."""

import argparse
import json
from pathlib import Path
import plistlib
import sqlite3
import subprocess
import tempfile
import time

from fixture import install


# Widths CGWindow reports for the two windows (driver.swift reads them).
LIBRARY_WIDTH = 1060
# Accessible name of the way back from a role workbench (RoleWorkbench.tsx).
BACK_TITLE = "返回组织图"


def wait(test, seconds=12, poll=0.09):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        result = test()
        if result:
            return result
        time.sleep(poll)
    raise RuntimeError("Timed out waiting for " + str(test))


def library_shown(state):
    return LIBRARY_WIDTH in state["windowWidths"]


def summon(state, wake, seconds=12, settle=1.5, poll=0.09):
    """Show the HUD with the test chord and return its state.

    The hotkey puts a library in front away before it touches the HUD
    (org::hotkey_action), so a fresh install that opens on the library needs
    two chords. A second chord is sent only once the first was seen hiding
    the library and the HUD stayed hidden for `settle` seconds; anything else
    that leaves the HUD hidden fails.
    """
    before = state()
    if before["visible"]:
        return before
    library_before = library_shown(before)
    wake()

    def first_chord():
        now = state()
        if now["visible"]:
            return ("hud", now)
        if library_before and not library_shown(now):
            return ("library hidden", now)
        return None

    outcome, now = wait(first_chord, seconds, poll)
    print("wake", outcome, now, flush=True)
    if outcome == "hud":
        return now
    try:
        return wait(lambda: (s := state())["visible"] and s, settle, poll)
    except RuntimeError:
        pass
    wake()
    now = wait(lambda: (s := state())["visible"] and s, seconds, poll)
    print("second chord woke the HUD", now, flush=True)
    return now


def open_role_and_return(state, key, seconds=12, poll=0.09):
    """From the HUD action panel, open the role in the library, then Esc back.

    Esc must peel the workbench back to the organization chart and leave the
    library open; putting the library away is the next Esc's job.
    """
    key("cmdk")
    print("library action entry", state(), flush=True)
    key("enter")
    wait(lambda: library_shown(s := state()) and not s["visible"], seconds, poll)
    wait(lambda: state().get("title") == BACK_TITLE, seconds, poll)
    key("esc")
    returned = wait(
        lambda: (s := state()).get("title") != BACK_TITLE and library_shown(s) and s,
        seconds,
        poll,
    )
    print("after Esc", returned, flush=True)
    return returned


def stop(proc):
    proc.terminate()
    try:
        proc.wait(5)
    except subprocess.TimeoutExpired:
        proc.kill()
        proc.wait()


def check(args, home):
    install(home)
    checkout = home / "Library/Application Support/dev.prompt-hub/org"
    for command in (
        ["init", "-q"],
        ["add", "catalog"],
        ["commit", "--no-gpg-sign", "-qm", "Fixture"],
    ):
        subprocess.run(
            [
                "git",
                "-c",
                "core.hooksPath=/dev/null",
                "-c",
                "user.name=Fixture",
                "-c",
                "user.email=fixture@example.invalid",
                *command,
            ],
            cwd=checkout,
            check=True,
        )
    db = home / "Library/Application Support/dev.prompt-hub/prompt-hub.db"

    def drive(*keys):
        return subprocess.check_output(
            [args.driver, *map(str, keys)], text=True
        ).strip()

    parent = "com.apple.inputmethod.SCIM"
    pinyin = parent + ".ITABC"
    original = drive("source")
    enabled = drive("enabled", parent) == "true"
    try:
        if args.keys:
            if not enabled:
                drive("enable", parent)
            drive("select", pinyin)
            wait(lambda: drive("source") == pinyin)
        exercise(args, home, db, drive, pinyin)
    finally:
        if args.keys:
            if drive("source") == pinyin and original != pinyin:
                drive("select", original)
            if not enabled and drive("enabled", parent) == "true":
                drive("disable", parent)


def exercise(args, home, db, drive, pinyin):
    with tempfile.TemporaryFile() as log:
        proc = subprocess.Popen([args.binary], stdout=log, stderr=log)
        try:

            def schema_ready():
                if not db.exists():
                    return False
                with sqlite3.connect(db) as conn:
                    return conn.execute("pragma user_version").fetchone()[0] >= 20

            wait(schema_ready)
        finally:
            stop(proc)
        with sqlite3.connect(db) as conn:
            conn.execute(
                "insert or replace into settings(key,value) values ('global_hotkey','Ctrl+Alt+Shift+J')"
            )
        proc = subprocess.Popen([args.binary], stdout=log, stderr=log)
        state = lambda: json.loads(drive(proc.pid, "state"))
        key = lambda *keys: drive(proc.pid, *keys)
        try:
            time.sleep(2)
            print("initial", state(), flush=True)
            summon(state, lambda: drive("wake"))
            if args.frame:
                output = subprocess.check_output([args.frame, str(proc.pid)], text=True)
                print(output.strip(), flush=True)
            if args.keys:
                assert drive("source") == pinyin
                key("n", "i")
                print("source after ni", drive("source"), flush=True)
                marked = state()
                print("preedit", marked, flush=True)
                assert (
                    marked["visible"]
                    and (
                        marked.get("role") == "AXTextField"
                        or marked.get("inputFocused")
                    )
                    and marked.get("value")
                )
                key("down", "up", "enter")
                raw_commit = state()
                print("return during composition", raw_commit, flush=True)
                assert raw_commit["visible"] and any(
                    "\u3400" <= c <= "\u9fff" for c in raw_commit.get("value", "")
                )
                key("esc")
                assert state().get("value") == ""
                key("n", "i", "space")
                print("source after space", drive("source"), flush=True)
                committed = state()
                print("commit", committed, flush=True)
                assert committed["visible"] and any(
                    "\u3400" <= c <= "\u9fff" for c in committed.get("value", "")
                )
                key("n", "i", "esc")
                assert state().get("value") == committed["value"]
                key("cmdk")
                actions = state()
                print("actions", actions, flush=True)
                assert actions.get("title") == "在资料库中查看"
                key("esc")
                assert state().get("value") == committed["value"]
                key("enter")
                wait(lambda: not state()["visible"])
                assert subprocess.check_output(["pbpaste"]).decode() == "测试正文 0"
                summon(state, lambda: drive("wake"))
                print("Pinyin result copied exactly and HUD closed.", flush=True)
            if args.grid or args.keys:
                # First virtual focus lands on tile 0. Right / down / up / left then
                # right / down ends on tile 4 in three columns; verify the actual clipboard.
                for arrow in ("down", "right", "down", "up", "left", "right", "down"):
                    key(arrow)
                    assert state().get("role") == "AXTextField" or state().get(
                        "inputFocused"
                    )
                key("enter")
                wait(lambda: not state()["visible"])
                copied = subprocess.check_output(["pbpaste"]).decode()
                assert copied == "测试正文 4", (
                    "wrong test tile",
                    copied if copied.startswith("测试正文 ") else "(other)",
                )

                summon(state, lambda: drive("wake"))
                key("esc")
                wait(lambda: not state()["visible"])
                print(
                    "Four grid directions, input focus, exact clipboard and layered Esc passed.",
                    flush=True,
                )
            if args.library:
                summon(state, lambda: drive("wake"))
                open_role_and_return(state, key)
                print(
                    "HUD action opened role detail in the library; Esc returned.",
                    flush=True,
                )
        except Exception:
            print("pid", proc.pid, "status", proc.poll(), "last", state(), flush=True)
            print(
                "test logs",
                [(x.name, x.read_text()[-1200:]) for x in home.rglob("*.log")],
                flush=True,
            )
            log.seek(0)
            for line in log.read().decode(errors="replace").splitlines():
                print(line, flush=True)
            raise
        finally:
            stop(proc)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("binary")
    parser.add_argument("driver")
    parser.add_argument("--frame")
    parser.add_argument("--keys", action="store_true")
    parser.add_argument("--library", action="store_true")
    parser.add_argument("--grid", action="store_true")
    args = parser.parse_args()
    info = Path(args.binary).resolve().parents[1] / "Info.plist"
    with info.open("rb") as file:
        bundle = plistlib.load(file)["CFBundleIdentifier"]
    if bundle != "dev.prompt-hub.orgbench":
        parser.error("Use the dedicated dev.prompt-hub.orgbench test bundle")
    with tempfile.TemporaryDirectory(prefix="prompt-hub-m3-") as tmp:
        temp = Path(tmp)
        target = temp / "Library/Application Support/dev.prompt-hub"
        target.mkdir(parents=True)
        # Preserve the macOS login session's input-method preferences. Only the
        # isolated bundle's application data points into the disposable directory.
        link = Path.home() / "Library/Application Support" / bundle
        link.symlink_to(target)
        try:
            check(args, temp)
        finally:
            if link.is_symlink() and link.resolve() == target.resolve():
                link.unlink()
