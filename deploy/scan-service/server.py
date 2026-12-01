"""Rarityfolio scan service: the CardCorpus Scanner (ONNX, CPU) behind a small HTTP API on 127.0.0.1.

POST /match       body = JPEG/PNG/WebP bytes; header X-Crop: 1 when the image is already a straightened card.
POST /detect      body = a camera frame of a table: every card in it, {"w", "h", "cards": [{"score", "quad"}]} (px).
POST /identify    body = a full-resolution frame, header X-Quads = JSON list of quads (4 corners, 0-1 of the frame),
                  X-Number: 0 for the quick pass (picture only). {"results": [decision per quad]} in the same order.
POST /embed-crops body = JSON {"crops": [base64 JPEG/WebP ...]} of already-straightened small portrait crops (live fast path).
                  Runs one batched DINOv3 pass (0 deg first, 180 deg only when needed).
POST /read-number body = straightened card JPEG/WebP; X-Candidates = JSON [[id, sim], ...], X-Flipped: 0|1.
                  Runs ONLY the CRNN number reader without re-running DINOv3.
Every POST may carry X-Langs: "en" (default) or "en,ja" when the collector has Japanese cards switched on;
the language model then picks between a card's English and Japanese print (ids "ja-..." in the index).
POST /mtg/match   body = a photo of one Magic card (X-Crop: 1 when already straightened): the Tithies picture
                  layer (mtg_print.py), {"top": [[scryfall_id, similarity], ...]}. Only when SCAN_MTG_MODELS holds it.
POST /gallery/match  body = a photo of one Yu-Gi-Oh! or One Piece card, header X-Game: ygo | op (gallery.py):
                  {"top": [[passcode or code, similarity], ...]}. Only for a game whose gallery is built.
GET  /health      {"ok": true, "cards": <index size>, "mtg": <Magic prints, 0 without the layer>, "galleries": {"ygo": n, "op": n}}

Models and the catalogue index live outside the releases (SCAN_MODELS); the catalogue data the decision
uses (data/catalog.json.gz, data/set-totals.json) comes from the running release (RARITYFOLIO_ROOT, formerly POKELANDIA_ROOT).
The matcher is DINOv3-based: see LICENSES in the models folder ("Built with DINOv3").
"""
import base64, io, json, os, sys, threading, time, warnings
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import numpy as np
from PIL import Image, ImageOps

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from cc_onnx import OnnxScanner, languages_of, portrait_rolls, straighten  # noqa: E402
import gallery as galleries  # noqa: E402
import mtg_print  # noqa: E402

MODELS = os.environ.get("SCAN_MODELS", "/opt/ps3000/apps/rarityfolio-scan/models")
ROOT = os.environ.get("RARITYFOLIO_ROOT") or os.environ.get("POKELANDIA_ROOT") or "/opt/ps3000/apps/rarityfolio/current"
PORT = int(os.environ.get("SCAN_PORT", "4389"))
THREADS = int(os.environ.get("SCAN_THREADS", "3"))
MAX_BYTES = 4_000_000
# A few kB can declare 10 000 x 10 000 px and unpack to hundreds of MB. Nothing the app sends is near
# 16 Mpx, so anything larger is refused before it is decoded (Pillow checks the header in open()).
Image.MAX_IMAGE_PIXELS = 16_000_000
warnings.simplefilter("error", Image.DecompressionBombWarning)
MAX_WAITING = int(os.environ.get("SCAN_MAX_WAITING", "6"))  # requests queued per lane before new ones are turned away

scanner = OnnxScanner(f"{MODELS}/onnx", MODELS, f"{MODELS}/catalog-cc.npz", ROOT, threads=THREADS)
MTG_MODELS = os.environ.get("SCAN_MTG_MODELS", f"{MODELS}/mtg")
mtg = mtg_print.MtgPrints(MTG_MODELS, threads=THREADS) if mtg_print.available(MTG_MODELS) else None
# Yu-Gi-Oh! and One Piece: the same recogniser against galleries of our own pictures (gallery.py).
gallery = {g: galleries.Gallery(galleries.path_of(MODELS, g)) for g in galleries.GAMES if os.path.isfile(galleries.path_of(MODELS, g))}
recognizer = mtg.recognizer if mtg else None
if gallery and recognizer is None and os.path.isfile(f"{MTG_MODELS}/card-recognizer.onnx"):
    recognizer = mtg_print.session(f"{MTG_MODELS}/card-recognizer.onnx", THREADS)
if recognizer is None:
    gallery = {}


def gallery_match(game, img, crop):
    """The card in the photo (the Pokémon detector finds any card), both upright turns, the better one."""
    if crop:
        cards = [img]
    else:
        found = scanner.det(img)
        cards = [straighten(img, q) for q in portrait_rolls(found[0][1])] if found else [img]
    best = None
    for card in cards[:2]:
        top = gallery[game].search(mtg_print.embed(recognizer, card))
        if best is None or (top and top[0][1] > best[0][1]):
            best = top
    return {"top": best or [], "detected": crop or len(cards) > 1}
busy = threading.Lock()  # one scan at a time: the CPU is shared with the web server
spot = threading.Lock()  # detection has its own lane, so the live view keeps tracking while cards are identified
MAX_QUADS = 12
waiting = {"busy": 0, "spot": 0}
count = threading.Lock()


def plain(x):
    if isinstance(x, dict):
        return {str(k): plain(v) for k, v in x.items()}
    if isinstance(x, (list, tuple)):
        return [plain(v) for v in x]
    if isinstance(x, np.generic):
        return x.item()
    if isinstance(x, np.ndarray):
        return x.tolist()
    return x


class Handler(BaseHTTPRequestHandler):
    def reply(self, status, body):
        data = json.dumps(plain(body)).encode()
        try:
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass  # the caller hung up (its own timeout): nothing to tell it

    def do_GET(self):
        if self.path == "/health":
            return self.reply(200, {"ok": True, "cards": len(scanner.ids), "japanese": int(scanner.ja.sum()), "languageModel": scanner.lang is not None, "mtg": len(mtg) if mtg else 0, "galleries": {g: len(x) for g, x in gallery.items()}})
        self.reply(404, {"error": "not_found"})

    def do_POST(self):
        if self.path not in ("/match", "/detect", "/identify", "/embed-crops", "/read-number", "/mtg/match", "/gallery/match", "/mtg/embed-crops", "/gallery/embed-crops"):
            return self.reply(404, {"error": "not_found"})
        if self.path in ("/mtg/match", "/mtg/embed-crops") and mtg is None:
            return self.reply(404, {"error": "not_found"})
        if self.path in ("/gallery/match", "/gallery/embed-crops") and self.headers.get("X-Game") not in gallery:
            return self.reply(404, {"error": "not_found"})
        try:
            size = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            size = 0
        if not 0 < size <= MAX_BYTES:
            return self.reply(413, {"error": "too_large"})
        raw = self.rfile.read(size)
        langs = languages_of(self.headers.get("X-Langs"))
        if self.path in ("/embed-crops", "/mtg/embed-crops", "/gallery/embed-crops"):
            try:
                payload = json.loads(raw)
                items = payload.get("crops") if isinstance(payload, dict) else None
                assert isinstance(items, list) and 0 < len(items) <= MAX_QUADS
                crops = [ImageOps.exif_transpose(Image.open(io.BytesIO(base64.b64decode(b)))).convert("RGB") for b in items]
            except Exception:
                return self.reply(400, {"error": "invalid_image"})
            if self.path == "/mtg/embed-crops":
                return self.work("busy", busy, lambda: {"results": [mtg.match(c, crop=True) for c in crops]})
            if self.path == "/gallery/embed-crops":
                g = self.headers.get("X-Game")
                return self.work("busy", busy, lambda: {"results": [gallery_match(g, c, crop=True) for c in crops]})
            return self.work("busy", busy, lambda: {"results": scanner.embed_crops(crops, langs=langs)})
        try:
            img = ImageOps.exif_transpose(Image.open(io.BytesIO(raw))).convert("RGB")
        except Exception:
            return self.reply(400, {"error": "invalid_image"})
        quads = None
        cands = None
        if self.path == "/identify":
            try:
                quads = json.loads(self.headers.get("X-Quads") or "[]")
                assert isinstance(quads, list) and 0 < len(quads) <= MAX_QUADS
                quads = [np.array(q, np.float64).reshape(4, 2) for q in quads]
                assert all(np.isfinite(q).all() and (q >= -0.2).all() and (q <= 1.2).all() for q in quads)
            except Exception:
                return self.reply(400, {"error": "invalid_quads"})
        elif self.path == "/read-number":
            try:
                cands = json.loads(self.headers.get("X-Candidates") or "[]")
                assert isinstance(cands, list) and 0 < len(cands) <= 12
                cands = [(str(c[0]), float(c[1])) for c in cands]
            except Exception:
                return self.reply(400, {"error": "invalid_candidates"})
        def job():
            if self.path == "/mtg/match":
                return mtg.match(img, crop=self.headers.get("X-Crop") == "1")
            if self.path == "/gallery/match":
                return gallery_match(self.headers.get("X-Game"), img, self.headers.get("X-Crop") == "1")
            if self.path == "/match":
                return scanner.scan(img, crop=self.headers.get("X-Crop") == "1", langs=langs)
            if self.path == "/detect":
                w, h = img.size
                return {"w": w, "h": h, "cards": [{"score": round(s, 3), "quad": np.round(q, 1).tolist()} for s, q in scanner.cards(img)]}
            if self.path == "/read-number":
                return scanner.read_number_for(img, cands, flipped=self.headers.get("X-Flipped") == "1", fast=True, langs=langs)
            w, h = img.size
            number = self.headers.get("X-Number") != "0"
            px_quads = [(q * [w, h]).astype(np.float32) for q in quads]
            if not number:
                # Batched quick pass: straighten upright-most portrait quad of each card, embed in one batch.
                return {"results": scanner.embed_crops([straighten(img, portrait_rolls(q)[0]) for q in px_quads], langs=langs)}
            return {"results": [scanner.identify(img, q, number=True, fast_number=True, langs=langs) for q in px_quads]}

        if self.path == "/detect":
            return self.work("spot", spot, job)
        self.work("busy", busy, job)

    def work(self, lane, lock, job):
        """Runs job under the lane's lock. A full queue answers 429 at once; a request that waited past
        its deadline (X-Deadline-Ms, set by the Node side to its own timeout) is dropped unrun, because
        the caller has given up; an error inside the model is a 500, never a hung connection."""
        try:
            deadline = float(self.headers.get("X-Deadline-Ms") or 0) / 1000
        except ValueError:
            deadline = 0
        with count:
            if waiting[lane] >= MAX_WAITING:
                return self.reply(429, {"error": "busy"})
            waiting[lane] += 1
        started = time.perf_counter()
        try:
            with lock:
                waited = time.perf_counter() - started
                if deadline and waited > deadline * 0.9:
                    return self.reply(429, {"error": "expired"})
                out = job()
        except Exception as err:  # noqa: BLE001
            print(f"scan service error on {self.path}: {type(err).__name__}: {err}", flush=True)
            return self.reply(500, {"error": "internal"})
        finally:
            with count:
                waiting[lane] -= 1
        out["ms"] = round((time.perf_counter() - started) * 1000)
        out["queued_ms"] = round(waited * 1000)
        self.reply(200, out)

    def log_message(self, *args):  # no access log: photos are private, outcomes are logged by Node
        pass


if __name__ == "__main__":
    print(f"scan service: {len(scanner.ids)} cards, {len(mtg) if mtg else 0} Magic prints, galleries {({g: len(x) for g, x in gallery.items()})}, 127.0.0.1:{PORT}", flush=True)
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
