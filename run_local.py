"""Run PrintEase on your own computer:   python run_local.py   then open http://localhost:8000

Needs a ".env" file (copy .env.example) and:  pip install -r requirements.txt uvicorn
"""
import os
from pathlib import Path

HERE = Path(__file__).parent


def load_env():
    """Minimal .env reader: KEY=value lines, '#' comments ignored."""
    env_file = HERE / ".env"
    if not env_file.exists():
        print("No .env file found - copy .env.example to .env and fill it in.")
        return
    for line in env_file.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            key, value = line.split("=", 1)
            os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


load_env()

import sys  # noqa: E402

sys.path.insert(0, str(HERE / "api"))

import uvicorn  # noqa: E402
from fastapi.responses import FileResponse  # noqa: E402
from printease import app  # noqa: E402

# Only these files are served, so .env and the backend source can never be downloaded.
PUBLIC = ["index.html", "style.css", "script.js", "shop.html", "shop.css", "shop.js",
          "request.html", "request.css", "request.js", "theme.js"]


def make_route(name):
    return lambda: FileResponse(HERE / name, headers={"Cache-Control": "no-store"})


app.add_api_route("/", make_route("index.html"), methods=["GET"], include_in_schema=False)
for _name in PUBLIC:
    app.add_api_route("/" + _name, make_route(_name), methods=["GET"], include_in_schema=False)

if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=8000)
