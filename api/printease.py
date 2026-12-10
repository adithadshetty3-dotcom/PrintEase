"""PrintEase backend: orders, files and shop status, stored in Postgres (Supabase).

Environment variables (Vercel -> Settings -> Environment Variables, or the local .env file):
  DATABASE_URL    Postgres connection string (the Supabase integration may call it POSTGRES_URL)
  SHOP_PIN        secret PIN the shopkeeper types to open the terminal
  ENCRYPTION_KEY  long random secret (16+ characters). Names, file names and file contents are
                  encrypted with it (AES-256-GCM) before they are stored. If it is lost,
                  the stored data can no longer be read.
"""
import base64
import hashlib
import threading
import hmac
import json
import os
import re
import time
from contextlib import contextmanager
import unicodedata
from typing import Optional
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

import psycopg
from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import FastAPI, Header, HTTPException, Query, Request
from fastapi.responses import Response
from psycopg.rows import dict_row
from pydantic import BaseModel, Field, field_validator

app = FastAPI()

BW_PRICE, COLOUR_PRICE, A3_EXTRA = 1, 5, 2
MAX_FILE_BYTES = 100 * 1024 * 1024
CHUNK = 3 * 1024 * 1024          # the browser sends files in pieces of exactly this size
CHUNK_LIMIT = 4 * 1024 * 1024    # Vercel rejects request bodies over 4.5 MB
STATUSES = {"ready", "picked_up"}   # the only statuses the shopkeeper can set (waiting/printing are automatic)
PICKUP_BUFFER_MIN = 30        # a picked-up order stays in "Recently picked up" this long so a mis-click can be undone
COMPLAINT_MAX = 2000           # longest complaint message, in characters
COMPLAINT_PHOTOS = 3           # photos a student can attach to a complaint
COMPLAINT_PHOTO_BYTES = 1_000_000   # per photo after the browser shrinks it; 3 photos as base64 stay under Vercel's 4.5 MB request limit
COMPLAINT_HOURS = 24          # after pick-up the order and its files are kept this long, so the student can report an issue
TZ = "Asia/Kolkata"

# allowed file types: extension -> (kind, mime type, accepted first bytes)
FILE_TYPES = {
    "pdf": ("pdf", "application/pdf", (b"%PDF",)),
    "docx": ("pdf", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", (b"PK\x03\x04",)),
    "doc": ("pdf", "application/msword", (b"\xd0\xcf\x11\xe0",)),
    "png": ("photo", "image/png", (b"\x89PNG",)),
    "jpg": ("photo", "image/jpeg", (b"\xff\xd8\xff",)),
    "jpeg": ("photo", "image/jpeg", (b"\xff\xd8\xff",)),
    "webp": ("photo", "image/webp", (b"RIFF",)),
}

SCHEMA = """
SELECT pg_advisory_xact_lock(727001);
CREATE TABLE IF NOT EXISTS pe_orders (
    id         SERIAL PRIMARY KEY,
    request_id TEXT UNIQUE NOT NULL,
    token      TEXT UNIQUE,
    name       TEXT NOT NULL,          -- encrypted
    bw         INTEGER NOT NULL,
    colour     INTEGER NOT NULL,
    a3         INTEGER NOT NULL,
    amount     INTEGER NOT NULL,
    status     TEXT NOT NULL DEFAULT 'uploading',
    details    TEXT NOT NULL,          -- encrypted JSON
    paid_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS pe_order_files (
    id       SERIAL PRIMARY KEY,
    order_id INTEGER NOT NULL REFERENCES pe_orders(id) ON DELETE CASCADE,
    idx      INTEGER NOT NULL,
    name     TEXT NOT NULL,            -- encrypted
    ext      TEXT NOT NULL,
    size     BIGINT NOT NULL,
    chunks   INTEGER NOT NULL,
    UNIQUE (order_id, idx)
);
CREATE TABLE IF NOT EXISTS pe_file_chunks (
    file_id INTEGER NOT NULL REFERENCES pe_order_files(id) ON DELETE CASCADE,
    n       INTEGER NOT NULL,
    data    BYTEA NOT NULL,            -- encrypted
    PRIMARY KEY (file_id, n)
);
CREATE TABLE IF NOT EXISTS pe_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
ALTER TABLE pe_orders ADD COLUMN IF NOT EXISTS picked_up_at TIMESTAMPTZ;
-- complaint box: the student's message (encrypted) and where it stands ('open' while the shopkeeper still has to fix it, then 'resolved')
ALTER TABLE pe_orders ADD COLUMN IF NOT EXISTS complaint TEXT;
ALTER TABLE pe_orders ADD COLUMN IF NOT EXISTS complaint_at TIMESTAMPTZ;
ALTER TABLE pe_orders ADD COLUMN IF NOT EXISTS complaint_state TEXT;
-- photos the student attached to the complaint (encrypted); deleted together with the order
CREATE TABLE IF NOT EXISTS pe_complaint_images (
    id       SERIAL PRIMARY KEY,
    order_id INTEGER NOT NULL REFERENCES pe_orders(id) ON DELETE CASCADE,
    idx      INTEGER NOT NULL,
    ext      TEXT NOT NULL,
    data     BYTEA NOT NULL,            -- encrypted
    UNIQUE (order_id, idx)
);
ALTER TABLE pe_complaint_images ENABLE ROW LEVEL SECURITY;
-- anonymous numbers for the Analytics page; kept after an order (and its files) is deleted
CREATE TABLE IF NOT EXISTS pe_stats (
    token   TEXT PRIMARY KEY,
    paid_at TIMESTAMPTZ NOT NULL,
    bw      INTEGER NOT NULL,
    colour  INTEGER NOT NULL,
    a3      INTEGER NOT NULL,
    amount  INTEGER NOT NULL,
    files   INTEGER NOT NULL
);
INSERT INTO pe_stats (token, paid_at, bw, colour, a3, amount, files)
    SELECT o.token, o.paid_at, o.bw, o.colour, o.a3, o.amount,
           (SELECT count(*) FROM pe_order_files f WHERE f.order_id = o.id)
    FROM pe_orders o WHERE o.status <> 'uploading' AND o.token IS NOT NULL
    ON CONFLICT (token) DO NOTHING;
ALTER TABLE pe_stats ENABLE ROW LEVEL SECURITY;
-- Supabase exposes public tables through its API; with security on and no policies,
-- only this backend (which connects directly) can read them.
ALTER TABLE pe_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE pe_order_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE pe_file_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE pe_settings ENABLE ROW LEVEL SECURITY;
"""
_ready = False


# ------------------------------------------------------------------ database
def database_url():
    url = (os.environ.get("DATABASE_URL") or os.environ.get("POSTGRES_URL")
           or os.environ.get("POSTGRES_URL_NON_POOLING"))
    if not url:
        raise HTTPException(503, "DATABASE_URL (or POSTGRES_URL) is not set")
    # the Supabase integration adds a "supa=" option that the Postgres driver does not accept
    parts = urlsplit(url)
    query = [(k, v) for k, v in parse_qsl(parts.query) if k != "supa"]
    return urlunsplit(parts._replace(query=urlencode(query)))


def _connect():
    global _ready
    # prepare_threshold=None: poolers in "transaction" mode cannot keep prepared statements
    conn = psycopg.connect(database_url(), row_factory=dict_row, prepare_threshold=None, connect_timeout=10)
    if not _ready:
        conn.execute(SCHEMA)
        conn.commit()
        _ready = True
    return conn


_pool = []
_pool_lock = threading.Lock()


@contextmanager
def db():
    """Borrow a database connection. Connections are kept between requests, because opening a
    new one to Supabase costs several network round trips (this is what made the shop screen slow)."""
    conn = None
    while True:
        with _pool_lock:
            candidate = _pool.pop() if _pool else None
        if candidate is None:
            break
        try:
            candidate.execute("SELECT 1")
            candidate.rollback()
            conn = candidate
            break
        except psycopg.Error:  # the connection went stale while the server slept
            try:
                candidate.close()
            except Exception:
                pass
    if conn is None:
        conn = _connect()
    try:
        yield conn
        conn.commit()
    except BaseException:
        try:
            conn.rollback()
        except Exception:
            pass
        raise
    finally:
        with _pool_lock:
            keep = not conn.closed and len(_pool) < 4
            if keep:
                _pool.append(conn)
        if not keep:
            try:
                conn.close()
            except Exception:
                pass


# ---------------------------------------------------------------- encryption
def _aes():
    secret = os.environ.get("ENCRYPTION_KEY", "")
    if len(secret) < 16:
        raise HTTPException(503, "ENCRYPTION_KEY is not set (use at least 16 random characters)")
    return AESGCM(hashlib.sha256(secret.encode()).digest())


def encrypt(data: bytes, aad: bytes = b"") -> bytes:
    nonce = os.urandom(12)
    return nonce + _aes().encrypt(nonce, data, aad)


def decrypt(blob: bytes, aad: bytes = b"") -> bytes:
    blob = bytes(blob)
    return _aes().decrypt(blob[:12], blob[12:], aad)


def encrypt_text(text: str) -> str:
    return base64.b64encode(encrypt(text.encode())).decode()


def decrypt_text(text: str) -> str:
    return decrypt(base64.b64decode(text)).decode()


# ---------------------------------------------------------------- validation
def valid_name(name: str) -> bool:
    """Letters (any language), marks, digits, spaces and . ' - _ only; 1 to 40 characters."""
    if not 1 <= len(name) <= 40:
        return False
    return all(c.isalnum() or c in " _.'-" or unicodedata.category(c).startswith("M") for c in name)


def file_ext(name: str) -> str:
    return name.rsplit(".", 1)[-1].lower() if "." in name else ""


def require_pin(pin):
    expected = os.environ.get("SHOP_PIN")
    if not expected:
        raise HTTPException(503, "SHOP_PIN is not set on the server")
    if not pin or not hmac.compare_digest(pin.encode(), expected.encode()):
        time.sleep(1)  # slows down PIN guessing
        raise HTTPException(401, "Wrong PIN")


class Sheet(BaseModel):
    name: str = Field(max_length=60)
    pages: str = Field(max_length=80)
    mode: str

    @field_validator("mode")
    @classmethod
    def mode_ok(cls, v):
        if v not in ("bw", "colour"):
            raise ValueError("mode must be bw or colour")
        return v


class Doc(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    type: str
    pages: int = Field(ge=1, le=5000)
    paper: str
    sides: str
    layout: int
    copies: int = Field(ge=1, le=100)
    size: int = Field(ge=1, le=MAX_FILE_BYTES)
    chunks: int = Field(ge=1, le=40)
    sheets: list[Sheet] = Field(min_length=1, max_length=5000)

    @field_validator("name")
    @classmethod
    def name_ok(cls, v):
        if "/" in v or "\\" in v or any(ord(c) < 32 for c in v):
            raise ValueError("bad file name")
        if file_ext(v) not in FILE_TYPES:
            raise ValueError("unsupported file type (use PDF, DOCX, PNG, JPG or WebP)")
        return v

    @field_validator("paper")
    @classmethod
    def paper_ok(cls, v):
        if v not in ("a4", "a3"):
            raise ValueError("paper must be a4 or a3")
        return v

    @field_validator("sides")
    @classmethod
    def sides_ok(cls, v):
        if v not in ("single", "double"):
            raise ValueError("sides must be single or double")
        return v

    @field_validator("layout")
    @classmethod
    def layout_ok(cls, v):
        if v not in (1, 2, 4, 9):
            raise ValueError("layout must be 1, 2, 4 or 9")
        return v

    def check(self):
        kind = FILE_TYPES[file_ext(self.name)][0]
        if self.type != kind:
            raise HTTPException(422, f"{self.name}: file type does not match")
        if self.chunks != max(1, -(-self.size // CHUNK)):
            raise HTTPException(422, f"{self.name}: wrong number of pieces")
        if kind == "photo" and len(self.sheets) != 1:
            raise HTTPException(422, f"{self.name}: an image is printed on one sheet")


class NewOrder(BaseModel):
    request_id: str = Field(min_length=8, max_length=80, pattern=r"^[A-Za-z0-9_.-]+$")
    name: str = Field(min_length=1, max_length=40)
    details: list[Doc] = Field(min_length=1, max_length=30)

    @field_validator("name")
    @classmethod
    def name_ok(cls, v):
        v = v.strip()
        if not valid_name(v):
            raise ValueError("name may only have letters, numbers, spaces and . ' - _")
        return v


def price(details):
    """The server calculates the price itself; the browser's number is never trusted."""
    bw = colour = a3 = 0
    for d in details:
        for s in d.sheets:
            if s.mode == "bw":
                bw += d.copies
            else:
                colour += d.copies
            if d.paper == "a3":
                a3 += d.copies
    return bw, colour, a3, bw * BW_PRICE + colour * COLOUR_PRICE + a3 * A3_EXTRA


def _ranges(nums):
    """[1, 2, 3, 7] -> '1-3, 7'"""
    nums = sorted(nums)
    out, i = [], 0
    while i < len(nums):
        j = i
        while j + 1 < len(nums) and nums[j + 1] == nums[j] + 1:
            j += 1
        out.append(str(nums[i]) if i == j else f"{nums[i]}-{nums[j]}")
        i = j + 1
    return ", ".join(out)


def _sheet_pages(label):
    m = re.match(r"p\. (\d+)(?:-(\d+))?$", label or "")
    if not m:
        return []
    return list(range(int(m[1]), int(m[2] or m[1]) + 1))


def doc_summary(d):
    """Plain-language description of one file for the shopkeeper."""
    sheets = d.get("sheets", [])
    if d["type"] == "photo":
        colour = "Colour" if sheets and sheets[0]["mode"] == "colour" else "B&W"
        layout = d["layout"]
        what = "1 photo on the sheet" if layout == 1 else f"{layout} copies of the photo on one sheet"
        return {"colour": colour, "pages": what, "sheets": len(sheets)}
    printed, colour = set(), set()
    for sh in sheets:
        for p in _sheet_pages(sh["pages"]):
            printed.add(p)
            if sh["mode"] == "colour":
                colour.add(p)
    bw = printed - colour
    if not colour:
        text = "All B&W"
    elif not bw:
        text = "All colour"
    elif len(colour) <= len(bw):
        text = f"Colour: p. {_ranges(colour)}, rest B&W"
    else:
        text = f"B&W: p. {_ranges(bw)}, rest colour"
    all_pages = set(range(1, d["pages"] + 1))
    pages = "All pages" if printed == all_pages or not printed else f"Pages {_ranges(printed)} only"
    return {"colour": text, "pages": pages, "sheets": len(sheets)}


def order_summary(details):
    files = []
    for d in details:
        f = doc_summary(d)
        f.update(name=d["name"], copies=d["copies"], paper=d["paper"].upper(), sides=d["sides"],
                 layout=d["layout"], type=d["type"])
        files.append(f)
    if not files:
        return {"files": [], "line": ""}
    sheets = sum(f["sheets"] for f in files)
    papers = sorted({f["paper"] for f in files})
    sides = {f["sides"] for f in files if f["type"] == "pdf"}
    copies = {f["copies"] for f in files}
    def col(f):  # colour text, with the page range first when only part of the file is printed
        return f["colour"] if f["type"] == "photo" or f["pages"] == "All pages" else f"{f['pages']}, {f['colour']}"
    colours = {col(f) for f in files}
    bits = [files[0]["name"] + (f" +{len(files) - 1} more" if len(files) > 1 else ""),
            f"{sheets} sheet{'s' if sheets != 1 else ''}"]
    if len(colours) == 1:
        bits.append(colours.pop())
    elif len(files) == 1:
        bits.append(col(files[0]))
    else:
        bits.append("; ".join(f"{f['name'].rsplit('.', 1)[0]}: {col(f)}" for f in files))
    bits.append(" + ".join(papers))
    if sides:
        bits.append("Both sides" if sides == {"double"} else "One side" if sides == {"single"} else "Mixed sides")
    if copies != {1}:
        bits.append("×" + str(copies.pop()) + " copies" if len(copies) == 1 else "different copies")
    return {"files": files, "line": " · ".join(bits)}


def ms(ts):
    return int(ts.timestamp() * 1000) if ts else None


def order_json(o, full=False):
    try:
        name = decrypt_text(o["name"])
        details = json.loads(decrypt_text(o["details"]))
    except (InvalidTag, ValueError):
        name, details = "(unreadable: encryption key changed)", []
    out = {
        "token": o["token"],
        "student": name,
        "bw": o["bw"],
        "colour": o["colour"],
        "a3": o["a3"],
        "amount": o["amount"],
        "status": o["status"],
        "paidAt": ms(o["paid_at"]),
        "pickedUpAt": ms(o.get("picked_up_at")),
        "summary": order_summary(details),
        "complaint": None,
    }
    if o.get("complaint_state"):
        try:
            text = decrypt_text(o["complaint"]) if o.get("complaint") else ""
        except (InvalidTag, ValueError):
            text = "(unreadable: encryption key changed)"
        out["complaint"] = {"state": o["complaint_state"], "text": text, "at": ms(o.get("complaint_at")),
                            "images": int(o.get("complaint_images") or 0)}
    if full:
        out["details"] = details
        out["files"] = [d["name"] for d in details]
    return out


def keep_one_printing(conn):
    """If nothing is being printed, the oldest waiting order starts printing."""
    conn.execute(
        """UPDATE pe_orders SET status = 'printing' WHERE id = (
               SELECT id FROM pe_orders WHERE status = 'waiting' ORDER BY id LIMIT 1)
           AND NOT EXISTS (SELECT 1 FROM pe_orders WHERE status = 'printing')"""
    )


def shop_is_open(conn):
    row = conn.execute("SELECT value FROM pe_settings WHERE key = 'shop_open'").fetchone()
    return not row or row["value"] != "0"


# ------------------------------------------------------------ student side
@app.get("/api/health")
def health():
    return {"ok": True}


@app.get("/api/shop-status")
def shop_status():
    with db() as conn:
        return {"open": shop_is_open(conn)}


@app.post("/api/orders")
def create_order(order: NewOrder):
    for d in order.details:
        d.check()
    bw, colour, a3, amount = price(order.details)
    with db() as conn:
        if not shop_is_open(conn):
            raise HTTPException(409, "The shop is not taking new orders right now")
        details = encrypt_text(json.dumps([d.model_dump() for d in order.details]))
        created = conn.execute(
            """INSERT INTO pe_orders (request_id, name, bw, colour, a3, amount, details)
               VALUES (%s, %s, %s, %s, %s, %s, %s)
               ON CONFLICT (request_id) DO NOTHING RETURNING id""",
            (order.request_id, encrypt_text(order.name), bw, colour, a3, amount, details),
        ).fetchone()
        row = created or conn.execute("SELECT id FROM pe_orders WHERE request_id = %s", (order.request_id,)).fetchone()
        oid = row["id"]
        if created:
            conn.execute("UPDATE pe_orders SET token = 'PE-' || lpad(id::text, 3, '0') WHERE id = %s", (oid,))
            for i, d in enumerate(order.details):
                conn.execute(
                    "INSERT INTO pe_order_files (order_id, idx, name, ext, size, chunks) VALUES (%s,%s,%s,%s,%s,%s)",
                    (oid, i, encrypt_text(d.name), file_ext(d.name), d.size, d.chunks),
                )
        o = conn.execute("SELECT token, amount FROM pe_orders WHERE id = %s", (oid,)).fetchone()
    return {"token": o["token"], "amount": o["amount"]}


@app.put("/api/orders/{token}/files/{idx}/chunks/{n}")
async def upload_chunk(token: str, idx: int, n: int, request: Request):
    data = await request.body()
    if len(data) > CHUNK_LIMIT:
        raise HTTPException(413, "Chunk too large")
    with db() as conn:
        f = conn.execute(
            """SELECT f.id, f.chunks, f.size, f.ext FROM pe_order_files f JOIN pe_orders o ON o.id = f.order_id
               WHERE o.token = %s AND f.idx = %s AND o.status = 'uploading'""",
            (token, idx),
        ).fetchone()
        if not f or not 0 <= n < f["chunks"]:
            raise HTTPException(404, "Unknown file or chunk")
        expected = CHUNK if n < f["chunks"] - 1 else f["size"] - CHUNK * (f["chunks"] - 1)
        if len(data) != expected:
            raise HTTPException(422, "Piece has the wrong size")
        if n == 0 and not data.startswith(FILE_TYPES[f["ext"]][2]):
            raise HTTPException(422, "The file content does not match its type")
        conn.execute(
            """INSERT INTO pe_file_chunks (file_id, n, data) VALUES (%s, %s, %s)
               ON CONFLICT (file_id, n) DO UPDATE SET data = EXCLUDED.data""",
            (f["id"], n, encrypt(data, f"{f['id']}:{n}".encode())),
        )
    return {"ok": True}


@app.post("/api/orders/{token}/complete")
def complete_order(token: str):
    with db() as conn:
        o = conn.execute("SELECT id, status FROM pe_orders WHERE token = %s", (token,)).fetchone()
        if not o:
            raise HTTPException(404, "Order not found")
        if o["status"] == "uploading":
            missing = conn.execute(
                """SELECT count(*) AS c FROM pe_order_files f WHERE f.order_id = %s
                   AND (SELECT count(*) FROM pe_file_chunks c WHERE c.file_id = f.id) < f.chunks""",
                (o["id"],),
            ).fetchone()["c"]
            if missing:
                raise HTTPException(409, "Some files are not fully uploaded")
            conn.execute("UPDATE pe_orders SET status = 'waiting', paid_at = now() WHERE id = %s", (o["id"],))
            conn.execute(
                """INSERT INTO pe_stats (token, paid_at, bw, colour, a3, amount, files)
                   SELECT token, paid_at, bw, colour, a3, amount,
                          (SELECT count(*) FROM pe_order_files f WHERE f.order_id = pe_orders.id)
                   FROM pe_orders WHERE id = %s ON CONFLICT (token) DO NOTHING""",
                (o["id"],),
            )
            keep_one_printing(conn)
    return {"token": token}


# ----------------------------------------------------------- shopkeeper side
_last_cleanup = 0.0
CLEANUP_EVERY = int(os.environ.get("CLEANUP_EVERY", "30"))   # seconds between clean-ups


def cleanup(conn, force=False):
    """Removes finished work. Runs at most every 30 seconds (the shop screen triggers it)."""
    global _last_cleanup
    if not force and time.time() - _last_cleanup < CLEANUP_EVERY:
        return
    _last_cleanup = time.time()
    # picked-up orders: once the complaint window is over, the order, its files and its name are deleted
    # (an order with an open complaint is not 'picked_up', so it is never deleted while it still needs fixing)
    conn.execute(
        "DELETE FROM pe_orders WHERE status = 'picked_up' AND picked_up_at < now() - make_interval(hours => %s)",
        (COMPLAINT_HOURS,),
    )
    # orders whose upload never finished
    conn.execute("DELETE FROM pe_orders WHERE status = 'uploading' AND paid_at < now() - interval '1 hour'")


@app.get("/api/orders")
def list_orders(x_shop_pin: Optional[str] = Header(None)):
    require_pin(x_shop_pin)
    with db() as conn:
        cleanup(conn)
        rows = conn.execute(
            """SELECT *, (SELECT count(*) FROM pe_complaint_images i WHERE i.order_id = pe_orders.id) AS complaint_images
               FROM pe_orders
               WHERE status IN ('waiting', 'printing', 'ready', 'complaint')
                  OR (status = 'picked_up' AND picked_up_at > now() - make_interval(mins => %s))
               ORDER BY id""",
            (PICKUP_BUFFER_MIN,),
        ).fetchall()
        is_open = shop_is_open(conn)
    orders = [order_json(r) for r in rows]
    return {
        "orders": [o for o in orders if o["status"] != "picked_up"],
        "recent": [o for o in reversed(orders) if o["status"] == "picked_up"],
        "open": is_open,
        "bufferMinutes": PICKUP_BUFFER_MIN,
        "complaintHours": COMPLAINT_HOURS,
        "serverTime": int(time.time() * 1000),
    }


@app.get("/api/orders/{token}")
def get_order(token: str, x_shop_pin: Optional[str] = Header(None)):
    require_pin(x_shop_pin)
    with db() as conn:
        o = conn.execute(
            """SELECT *, (SELECT count(*) FROM pe_complaint_images i WHERE i.order_id = pe_orders.id) AS complaint_images
               FROM pe_orders WHERE token = %s AND status <> 'uploading'""", (token,)).fetchone()
    if not o:
        raise HTTPException(404, "Order not found")
    return order_json(o, full=True)


class StatusChange(BaseModel):
    status: str


@app.patch("/api/orders/{token}/status")
def change_status(token: str, body: StatusChange, x_shop_pin: Optional[str] = Header(None)):
    """ready: from waiting/printing, from a complaint (= "Resolve & Ready again"), or to undo a pick-up.
    picked_up: only from ready.  Repeating the same change (a double click) does nothing."""
    require_pin(x_shop_pin)
    if body.status not in STATUSES:
        raise HTTPException(422, "Bad status")
    allowed = ("waiting", "printing", "picked_up", "complaint") if body.status == "ready" else ("ready",)
    with db() as conn:
        o = conn.execute(
            """UPDATE pe_orders SET status = %s,
                      picked_up_at = CASE WHEN %s = 'picked_up' THEN now() ELSE NULL END,
                      complaint_state = CASE WHEN status = 'complaint' AND %s = 'ready' THEN 'resolved' ELSE complaint_state END
               WHERE token = %s AND status = ANY(%s) RETURNING id""",
            (body.status, body.status, body.status, token, list(allowed)),
        ).fetchone()
        if not o:
            cur = conn.execute("SELECT status FROM pe_orders WHERE token = %s AND status <> 'uploading'", (token,)).fetchone()
            if not cur:
                raise HTTPException(404, "Order not found (it may have been cleared after pick-up)")
            if cur["status"] == body.status:
                return {"ok": True, "status": cur["status"]}
            raise HTTPException(409, "Mark the order as Ready first")
        keep_one_printing(conn)
    return {"ok": True, "status": body.status}


@app.delete("/api/orders/{token}")
def delete_order(token: str, x_shop_pin: Optional[str] = Header(None)):
    """Remove an order and all of its files."""
    require_pin(x_shop_pin)
    with db() as conn:
        gone = conn.execute("DELETE FROM pe_orders WHERE token = %s RETURNING id", (token,)).fetchone()
        if not gone:
            raise HTTPException(404, "Order not found")
        keep_one_printing(conn)
    return {"ok": True}


class ShopOpen(BaseModel):
    open: bool


@app.put("/api/shop-status")
def set_shop_status(body: ShopOpen, x_shop_pin: Optional[str] = Header(None)):
    require_pin(x_shop_pin)
    with db() as conn:
        conn.execute(
            """INSERT INTO pe_settings (key, value) VALUES ('shop_open', %s)
               ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value""",
            ("1" if body.open else "0",),
        )
    return {"open": body.open}


@app.get("/api/orders/{token}/files/{idx}")
def download_file(token: str, idx: int, x_shop_pin: Optional[str] = Header(None)):
    require_pin(x_shop_pin)
    with db() as conn:
        f = conn.execute(
            """SELECT f.id, f.name, f.ext FROM pe_order_files f JOIN pe_orders o ON o.id = f.order_id
               WHERE o.token = %s AND f.idx = %s AND o.status <> 'uploading'""",
            (token, idx),
        ).fetchone()
        if not f:
            raise HTTPException(404, "File not found")
        parts = conn.execute("SELECT n, data FROM pe_file_chunks WHERE file_id = %s ORDER BY n", (f["id"],)).fetchall()
    if not parts:
        raise HTTPException(410, "This file was deleted after pick-up")
    try:
        content = b"".join(decrypt(p["data"], f"{f['id']}:{p['n']}".encode()) for p in parts)
        name = decrypt_text(f["name"])
    except (InvalidTag, ValueError):
        raise HTTPException(500, "Could not decrypt this file (the encryption key may have changed)")
    safe = name.replace('"', "").encode("ascii", "ignore").decode() or "file"
    mime = FILE_TYPES[f["ext"]][1]  # decided by the server, never by the browser
    inline = "attachment" if f["ext"] in ("doc", "docx") else "inline"
    return Response(
        content,
        media_type=mime,
        headers={"Content-Disposition": f'{inline}; filename="{safe}"', "X-Content-Type-Options": "nosniff"},
    )


# ------------------------------------------------------------ student tracking
@app.get("/api/track/{token}")
def track(token: str):
    """Public, so it only reveals what the student's token already tells them: no name, no files."""
    if not re.fullmatch(r"PE-\d{3,7}", token):
        raise HTTPException(404, "Order not found")
    with db() as conn:
        o = conn.execute(
            """SELECT o.token, o.status, o.bw + o.colour AS sheets, o.amount, o.paid_at, o.picked_up_at,
                 o.complaint_at, o.complaint_state,
                 (SELECT count(*) FROM pe_complaint_images i WHERE i.order_id = o.id) AS complaint_images,
                 (o.status = 'picked_up' AND o.picked_up_at > now() - make_interval(hours => %s)) AS can_complain,
                 (SELECT count(*) FROM pe_orders p WHERE p.status IN ('waiting', 'printing') AND p.id < o.id) AS ahead,
                 (SELECT coalesce(sum(p.bw + p.colour), 0) FROM pe_orders p
                    WHERE p.status IN ('waiting', 'printing') AND p.id < o.id) AS sheets_ahead
               FROM pe_orders o WHERE o.token = %s AND o.status <> 'uploading'""",
            (COMPLAINT_HOURS, token),
        ).fetchone()
        is_open = shop_is_open(conn)
    if not o:
        raise HTTPException(404, "Order not found")
    # the public tracking page only learns the state of a complaint, never its message or photos (tokens are guessable)
    complaint = None
    if o["complaint_state"]:
        complaint = {"state": o["complaint_state"], "at": ms(o["complaint_at"]), "images": int(o["complaint_images"])}
    return {
        "token": o["token"], "status": o["status"], "sheets": o["sheets"], "amount": o["amount"],
        "paidAt": ms(o["paid_at"]), "ahead": int(o["ahead"]), "sheetsAhead": int(o["sheets_ahead"]),
        "shopOpen": is_open, "canComplain": bool(o["can_complain"]), "complaint": complaint,
    }


class ComplaintIn(BaseModel):
    text: str = Field(default="", max_length=COMPLAINT_MAX + 1000)   # trimmed and checked again below
    images: list[str] = Field(default_factory=list, max_length=COMPLAINT_PHOTOS)   # base64 photos (optional)


PHOTO_TYPES = {"jpg": b"\xff\xd8\xff", "png": b"\x89PNG\r\n\x1a\n", "webp": b"RIFF"}


def read_photo(value: str):
    """Decode one base64 photo and check it really is a JPEG, PNG or WebP of a sane size."""
    if value.startswith("data:"):
        value = value.split(",", 1)[-1]
    try:
        data = base64.b64decode(value, validate=True)
    except Exception:
        raise HTTPException(422, "One of the photos could not be read")
    if not 100 <= len(data) <= COMPLAINT_PHOTO_BYTES:
        raise HTTPException(422, "A photo is empty or too large (the browser normally shrinks it first)")
    for ext, magic in PHOTO_TYPES.items():
        if data.startswith(magic) and (ext != "webp" or data[8:12] == b"WEBP"):
            return ext, data
    raise HTTPException(422, "Photos must be JPG, PNG or WebP images")


@app.post("/api/track/{token}/complaint")
def file_complaint(token: str, body: ComplaintIn):
    """Complaint box: after pick-up the student can report an issue. The order then comes back to the
    shopkeeper's queue as a complaint. Public like tracking: the token is the student's key."""
    if not re.fullmatch(r"PE-\d{3,7}", token):
        raise HTTPException(404, "Order not found")
    text = "\n".join(line.strip() for line in body.text.strip().splitlines())
    text = re.sub(r"\n{3,}", "\n\n", text)
    if len(text) > COMPLAINT_MAX:
        raise HTTPException(422, f"Please keep the message under {COMPLAINT_MAX} characters")
    if any(unicodedata.category(c) == "Cc" and c != "\n" for c in text):
        raise HTTPException(422, "The message contains characters that are not allowed")
    photos = [read_photo(v) for v in body.images]
    if not text and not photos:
        raise HTTPException(422, "Please describe the issue or attach a photo")
    with db() as conn:
        o = conn.execute(
            """UPDATE pe_orders SET status = 'complaint', complaint = %s, complaint_at = now(), complaint_state = 'open'
               WHERE token = %s AND status = 'picked_up' AND picked_up_at > now() - make_interval(hours => %s)
               RETURNING id""",
            (encrypt_text(text), token, COMPLAINT_HOURS),
        ).fetchone()
        if not o:
            cur = conn.execute("SELECT status FROM pe_orders WHERE token = %s AND status <> 'uploading'", (token,)).fetchone()
            if not cur:
                raise HTTPException(404, "Order not found")
            if cur["status"] == "complaint":
                raise HTTPException(409, "Your complaint has already been sent")
            if cur["status"] != "picked_up":
                raise HTTPException(409, "You can report an issue once the order has been picked up")
            raise HTTPException(410, f"The {COMPLAINT_HOURS}-hour period to report an issue has ended")
        conn.execute("DELETE FROM pe_complaint_images WHERE order_id = %s", (o["id"],))   # a new complaint replaces the old photos
        for i, (ext, data) in enumerate(photos):
            conn.execute(
                "INSERT INTO pe_complaint_images (order_id, idx, ext, data) VALUES (%s, %s, %s, %s)",
                (o["id"], i, ext, encrypt(data, f"cimg:{o['id']}:{i}".encode())),
            )
    return {"ok": True}


@app.get("/api/orders/{token}/complaint-images/{idx}")
def complaint_image(token: str, idx: int, x_shop_pin: Optional[str] = Header(None)):
    """A photo the student attached to a complaint (shopkeeper only)."""
    require_pin(x_shop_pin)
    with db() as conn:
        row = conn.execute(
            """SELECT i.ext, i.data, o.id AS oid FROM pe_complaint_images i JOIN pe_orders o ON o.id = i.order_id
               WHERE o.token = %s AND i.idx = %s""", (token, idx)).fetchone()
    if not row:
        raise HTTPException(404, "Photo not found")
    try:
        data = decrypt(bytes(row["data"]), f"cimg:{row['oid']}:{idx}".encode())
    except InvalidTag:
        raise HTTPException(500, "Could not decrypt this photo (the encryption key may have changed)")
    mime = {"jpg": "image/jpeg", "png": "image/png", "webp": "image/webp"}[row["ext"]]
    return Response(content=data, media_type=mime, headers={"X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=3600"})


# ------------------------------------------------------------------ analytics
@app.get("/api/stats")
def stats(period: str = Query("week", alias="range"), x_shop_pin: Optional[str] = Header(None)):
    require_pin(x_shop_pin)
    range_ = period
    if range_ not in ("week", "month", "year"):
        raise HTTPException(422, "range must be week, month or year")
    now_ist = f"(now() AT TIME ZONE '{TZ}')"
    with db() as conn:
        if range_ == "year":
            rows = conn.execute(
                f"""SELECT d::date AS bucket, coalesce(sum(s.amount), 0)::int AS revenue, count(s.token)::int AS orders
                    FROM generate_series(date_trunc('month', {now_ist}) - interval '11 months',
                                         date_trunc('month', {now_ist}), interval '1 month') d
                    LEFT JOIN pe_stats s ON date_trunc('month', s.paid_at AT TIME ZONE '{TZ}') = d
                    GROUP BY d ORDER BY d"""
            ).fetchall()
            prev = conn.execute(
                "SELECT coalesce(sum(amount), 0)::int AS v FROM pe_stats WHERE paid_at >= now() - interval '24 months' AND paid_at < now() - interval '12 months'"
            ).fetchone()["v"]
        else:
            days = 7 if range_ == "week" else 30
            rows = conn.execute(
                f"""SELECT d::date AS bucket, coalesce(sum(s.amount), 0)::int AS revenue, count(s.token)::int AS orders
                    FROM generate_series({now_ist}::date - {days - 1}, {now_ist}::date, interval '1 day') d
                    LEFT JOIN pe_stats s ON (s.paid_at AT TIME ZONE '{TZ}')::date = d::date
                    GROUP BY d ORDER BY d"""
            ).fetchall()
            prev = conn.execute(
                f"SELECT coalesce(sum(amount), 0)::int AS v FROM pe_stats WHERE (paid_at AT TIME ZONE '{TZ}')::date >= {now_ist}::date - {2 * days - 1} AND (paid_at AT TIME ZONE '{TZ}')::date < {now_ist}::date - {days - 1}"
            ).fetchone()["v"]
        totals = conn.execute(
            """SELECT coalesce(sum(amount), 0)::int AS sales, count(*)::int AS orders,
                      coalesce(sum(bw), 0)::int AS bw, coalesce(sum(colour), 0)::int AS colour FROM pe_stats"""
        ).fetchone()
    if range_ == "week":
        labels = [r["bucket"].strftime("%a %d") for r in rows]
    elif range_ == "month":
        labels = [str(r["bucket"].day) for r in rows]
    else:
        labels = [r["bucket"].strftime("%b") for r in rows]
    revenue = [r["revenue"] for r in rows]
    orders = [r["orders"] for r in rows]
    peak = labels[revenue.index(max(revenue))] if any(revenue) else None
    total = sum(revenue)
    change = round((total - prev) * 100 / prev) if prev else None
    return {"range": range_, "labels": labels, "revenue": revenue, "orders": orders, "periodRevenue": total,
            "periodOrders": sum(orders), "peak": peak, "change": change, "totals": totals}
