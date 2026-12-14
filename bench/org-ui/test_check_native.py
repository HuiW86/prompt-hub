"""Window transitions for check-native.py, simulated so they run off the Mac.

python3 -m unittest discover -s bench/org-ui -p 'test_*.py'
"""

import importlib.util
from pathlib import Path
import sys
import unittest

here = Path(__file__).resolve().parent
sys.path.insert(0, str(here))
spec = importlib.util.spec_from_file_location("check_native", here / "check-native.py")
native = importlib.util.module_from_spec(spec)
spec.loader.exec_module(native)

FAST = dict(seconds=0.4, poll=0.005)


class App:
    """The two windows as driver.swift reports them.

    Each chord follows org::hotkey_action and takes effect after `lag` polls,
    the way a real window settles a moment after the key event.
    """

    def __init__(self, library=False, hud=False, lag=3, chord=None):
        self.library, self.hud, self.lag = library, hud, lag
        self.chord = chord or self.hotkey_action
        self.pending = []
        self.wakes = 0
        self.title = ""

    def hotkey_action(self):
        if self.library:
            self.library = False
        else:
            self.hud = not self.hud

    def wake(self):
        self.wakes += 1
        self.pending.append([self.lag, self.chord])

    def state(self):
        for item in self.pending:
            item[0] -= 1
        while self.pending and self.pending[0][0] <= 0:
            self.pending.pop(0)[1]()
        widths = ([720.0] if self.hud else []) + (
            [float(native.LIBRARY_WIDTH)] if self.library else []
        )
        return {"visible": self.hud, "windowWidths": widths, "title": self.title}


class Summon(unittest.TestCase):
    def summon(self, app, **kw):
        return native.summon(app.state, app.wake, settle=0.05, **FAST, **kw)

    def test_one_chord_when_no_library_is_in_front(self):
        app = App()
        self.assertTrue(self.summon(app)["visible"])
        self.assertEqual(app.wakes, 1)

    def test_no_chord_when_the_hud_is_already_up(self):
        app = App(hud=True)
        self.assertTrue(self.summon(app)["visible"])
        self.assertEqual(app.wakes, 0)

    def test_second_chord_after_the_first_hid_the_front_library(self):
        app = App(library=True)
        now = self.summon(app)
        self.assertTrue(now["visible"])
        self.assertNotIn(native.LIBRARY_WIDTH, now["windowWidths"])
        self.assertEqual(app.wakes, 2)

    def test_library_behind_other_apps_does_not_block_one_chord(self):
        def wake_hud():
            app.hud = True

        app = App(library=True, chord=wake_hud)
        now = self.summon(app)
        self.assertTrue(now["visible"])
        self.assertEqual(app.wakes, 1)

    def test_fails_when_the_second_chord_still_shows_no_hud(self):
        def hide_library_only():
            app.library = False

        app = App(library=True, chord=hide_library_only)
        with self.assertRaises(RuntimeError):
            self.summon(app)
        self.assertEqual(app.wakes, 2)

    def test_no_retry_when_the_chord_does_nothing(self):
        for library in (False, True):
            app = App(library=library, chord=lambda: None)
            with self.assertRaises(RuntimeError):
                self.summon(app)
            self.assertEqual(app.wakes, 1)


class Library(App):
    """HUD action → role workbench in the library → Esc back to the chart."""

    def __init__(self, back_title=native.BACK_TITLE, esc_hides=False, esc_ignored=False):
        super().__init__(hud=True)
        self.back_title, self.esc_hides, self.esc_ignored = back_title, esc_hides, esc_ignored
        self.keys = []

    def key(self, *keys):
        for k in keys:
            self.keys.append(k)
            if k == "enter":
                self.hud, self.library, self.title = False, True, self.back_title
            elif k == "esc" and not self.esc_ignored:
                self.title = "架构师"
                if self.esc_hides:
                    self.library = False


class OpenRole(unittest.TestCase):
    def run_it(self, app):
        return native.open_role_and_return(app.state, app.key, **FAST)

    def test_back_button_then_esc_keeps_the_library(self):
        app = Library()
        now = self.run_it(app)
        self.assertEqual(app.keys, ["cmdk", "enter", "esc"])
        self.assertNotEqual(now["title"], native.BACK_TITLE)
        self.assertIn(native.LIBRARY_WIDTH, now["windowWidths"])

    def test_old_back_title_fails(self):
        with self.assertRaises(RuntimeError):
            self.run_it(Library(back_title="返回"))

    def test_esc_that_puts_the_library_away_fails(self):
        with self.assertRaises(RuntimeError):
            self.run_it(Library(esc_hides=True))

    def test_esc_that_does_not_return_fails(self):
        with self.assertRaises(RuntimeError):
            self.run_it(Library(esc_ignored=True))


if __name__ == "__main__":
    unittest.main()
