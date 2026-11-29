"""Repro for S11: the real Handler from deploy/scan-service/server.py with stubbed model/numpy/PIL.
Shows that a request whose client already gave up still waits for the lock and then runs the model."""
import sys, types, time, threading, json, socket, base64, http.client
sys.dont_write_bytecode = True  # never write __pycache__ into the repository

calls = []
t0 = time.perf_counter()
now = lambda: round(time.perf_counter() - t0, 2)

np = types.ModuleType("numpy")
class _G: pass
np.generic = _G; np.ndarray = _G; np.float64 = float; np.float32 = float
sys.modules["numpy"] = np
pil = types.ModuleType("PIL"); image = types.ModuleType("PIL.Image"); ops = types.ModuleType("PIL.ImageOps")
class _Img:
    size = (256, 358)
    def convert(self, mode): return self
image.open = lambda fh: _Img()
image.DecompressionBombWarning = Warning  # server.py turns it into an error
ops.exif_transpose = lambda im: im
pil.Image = image; pil.ImageOps = ops
sys.modules.update({"PIL": pil, "PIL.Image": image, "PIL.ImageOps": ops})
cc = types.ModuleType("cc_onnx")
class OnnxScanner:
    ids = []
    def __init__(self, *a, **k): pass
    def embed_crops(self, crops):
        calls.append(("model start", now(), len(crops)))
        time.sleep(1.5)  # stands for the DINOv3 pass
        calls.append(("model end", now()))
        return [{"decision": "none"} for _ in crops]
cc.OnnxScanner = OnnxScanner; cc.portrait_rolls = None; cc.straighten = None
sys.modules["cc_onnx"] = cc

sys.path.insert(0, "/Users/coinmandeer/WORK/AI-PROJECTS/_FINALS/POKEMON-COLLECTOR/deploy/scan-service")
import server  # the real file; __main__ guard keeps it from listening
from http.server import ThreadingHTTPServer
srv = ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
port = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()
body = json.dumps({"crops": [base64.b64encode(b"x").decode()]}).encode()

def request(name, timeout):
    c = http.client.HTTPConnection("127.0.0.1", port, timeout=timeout)
    try:
        c.request("POST", "/embed-crops", body, {"Content-Type": "application/json", "X-Deadline-Ms": str(int(timeout * 1000))})
        r = c.getresponse(); r.read()
        calls.append((name + " got reply", now(), r.status))
    except Exception as err:
        calls.append((name + " client gave up", now(), type(err).__name__))
    finally:
        c.close()

a = threading.Thread(target=request, args=("A", 10)); a.start()
time.sleep(0.1)
b = threading.Thread(target=request, args=("B", 0.4)); b.start()  # like Node's AbortSignal.timeout, scaled down
a.join(); b.join(); time.sleep(2.0)
srv.shutdown()
for c in calls: print(c)
