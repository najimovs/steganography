"""Print the original two-page HTML fixture with a locally installed Chrome."""
import base64
from pathlib import Path
import subprocess
import sys
import tempfile

folder = Path(__file__).resolve().parent
chrome = sys.argv[1] if len(sys.argv) > 1 else "google-chrome"
data = base64.b64encode((folder / "chrome-source.html").read_bytes()).decode("ascii")
with tempfile.TemporaryDirectory(prefix="pdf-print-") as profile:
    subprocess.run([
        chrome, "--headless", "--disable-background-networking", "--disable-sync",
        "--disable-extensions", "--disable-component-update", "--disable-default-apps",
        "--host-resolver-rules=MAP * ~NOTFOUND", "--no-first-run", "--no-default-browser-check",
        "--user-data-dir=" + profile, "--no-pdf-header-footer",
        "--print-to-pdf=" + str(folder / "chrome-surface-observations.pdf"),
        "data:text/html;charset=utf-8;base64," + data,
    ], check=True, timeout=60)
