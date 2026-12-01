"""Exercise a production dist in Chrome. Run this after pnpm build."""

import html
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = Path(__file__).resolve().parents[1]


def main():
    chrome = os.environ.get("CHROME_BIN") or shutil.which("google-chrome")
    if not chrome:
        raise SystemExit("Set CHROME_BIN to a Chrome executable.")
    with tempfile.TemporaryDirectory() as temp:
        work = Path(temp)
        web = work / "web"
        web.mkdir()
        (web / "assets").symlink_to(ROOT / "dist" / "assets", target_is_directory=True)
        index = (ROOT / "dist" / "index.html").read_text(encoding="utf-8")
        (web / "index.html").write_text(
            index.replace("<head>", '<head><script src="/browser-smoke.js"></script>', 1),
            encoding="utf-8",
        )
        shutil.copyfile(ROOT / "scripts" / "browser-smoke.js", web / "browser-smoke.js")
        serve = partial(SimpleHTTPRequestHandler, directory=str(web))
        with ThreadingHTTPServer(("127.0.0.1", 0), serve) as server:
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                result = subprocess.run(
                    [
                        chrome,
                        "--headless",
                        "--disable-background-networking",
                        "--disable-extensions",
                        "--no-first-run",
                        "--window-size=1440,900",
                        f"--user-data-dir={work / 'profile'}",
                        "--virtual-time-budget=20000",
                        "--dump-dom",
                        f"http://127.0.0.1:{server.server_port}/",
                    ],
                    capture_output=True,
                    text=True,
                    timeout=60,
                )
            finally:
                server.shutdown()
                thread.join()
        status = re.search(r'<output id="smoke-result">([^<]*)</output>', result.stdout)
        message = html.unescape(status[1]) if status else "Browser did not finish the scenarios."
        if result.returncode or not message.startswith("PASS "):
            raise SystemExit(f"{message}\n{result.stderr[-3000:]}")
        print(message)


if __name__ == "__main__":
    main()
