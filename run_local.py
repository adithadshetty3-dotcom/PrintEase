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

# Everything the browser opens lives in the "public" folder. Only .html / .css / .js files from there are served,
# so .env and the backend source can never be downloaded.
PUBLIC_DIR = HERE / "public"
PUBLIC = sorted(p.relative_to(PUBLIC_DIR).as_posix() for p in PUBLIC_DIR.rglob("*") if p.suffix in (".html", ".css", ".js"))


def make_route(path):
    return lambda: FileResponse(PUBLIC_DIR / path, headers={"Cache-Control": "no-store"})


from fastapi import Request  # noqa: E402
from fastapi.responses import RedirectResponse  # noqa: E402

# Pretty addresses (no ".html" in the address bar). The same table lives in vercel.json for the live site.
PAGES = {"/": "index.html", "/home": "index.html", "/upload": "index.html", "/configuration": "index.html",
         "/payment": "index.html", "/track": "index.html", "/shop": "shop.html", "/analytics": "shop.html", "/request": "request.html"}
for _url, _file in PAGES.items():
    app.add_api_route(_url, make_route(_file), methods=["GET"], include_in_schema=False)


def make_redirect(target):
    def go(request: Request):
        return RedirectResponse(target + ("?" + request.url.query if request.url.query else ""))
    return go


for _file, _url in (("index.html", "/home"), ("shop.html", "/shop"), ("request.html", "/request")):
    app.add_api_route("/" + _file, make_redirect(_url), methods=["GET"], include_in_schema=False)
for _name in (n for n in PUBLIC if not n.endswith(".html")):
    app.add_api_route("/" + _name, make_route(_name), methods=["GET"], include_in_schema=False)

if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=8000)
