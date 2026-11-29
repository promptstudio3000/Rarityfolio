"""Pokelandia scan service: the CardCorpus Scanner (ONNX, CPU) behind a small HTTP API on 127.0.0.1.

POST /match   body = JPEG/PNG/WebP bytes; header X-Crop: 1 when the image is already a straightened card
              (the live view's 600 x 825 crop). Returns the scanner's decision as JSON.
GET  /health  {"ok": true, "cards": <index size>}

Models and the catalogue index live outside the releases (SCAN_MODELS); the catalogue data the decision
uses (data/catalog.json.gz, data/set-totals.json) comes from the running release (POKELANDIA_ROOT).
The matcher is DINOv3-based: see LICENSES in the models folder ("Built with DINOv3").
"""
import io, json, os, sys, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import numpy as np
from PIL import Image, ImageOps

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from cc_onnx import OnnxScanner  # noqa: E402

MODELS = os.environ.get("SCAN_MODELS", "/opt/ps3000/apps/pokelandia-scan/models")
ROOT = os.environ.get("POKELANDIA_ROOT", "/opt/ps3000/apps/pokelandia/current")
PORT = int(os.environ.get("SCAN_PORT", "4389"))
THREADS = int(os.environ.get("SCAN_THREADS", "3"))
MAX_BYTES = 4_000_000

scanner = OnnxScanner(f"{MODELS}/onnx", MODELS, f"{MODELS}/catalog-cc.npz", ROOT, threads=THREADS)
busy = threading.Lock()  # one scan at a time: the CPU is shared with the web server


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
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path == "/health":
            return self.reply(200, {"ok": True, "cards": len(scanner.ids)})
        self.reply(404, {"error": "not_found"})

    def do_POST(self):
        if self.path != "/match":
            return self.reply(404, {"error": "not_found"})
        size = int(self.headers.get("Content-Length") or 0)
        if not 0 < size <= MAX_BYTES:
            return self.reply(413, {"error": "too_large"})
        try:
            img = ImageOps.exif_transpose(Image.open(io.BytesIO(self.rfile.read(size)))).convert("RGB")
        except Exception:
            return self.reply(400, {"error": "invalid_image"})
        started = time.perf_counter()
        with busy:
            waited = time.perf_counter() - started
            out = scanner.scan(img, crop=self.headers.get("X-Crop") == "1")
        out["ms"] = round((time.perf_counter() - started) * 1000)
        out["queued_ms"] = round(waited * 1000)
        self.reply(200, out)

    def log_message(self, *args):  # no access log: photos are private, outcomes are logged by Node
        pass


if __name__ == "__main__":
    print(f"scan service: {len(scanner.ids)} cards, 127.0.0.1:{PORT}", flush=True)
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
