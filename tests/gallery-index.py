"""Gallery refresh observes changed bytes, deleted pictures and recognizer versions."""
import importlib.util
import sys
import tempfile
import types
from pathlib import Path

import numpy as np
from PIL import Image

sys.modules["mtg_print"] = types.SimpleNamespace(
    embed=lambda _, img: np.array([img.getpixel((0, 0))[0], 1], dtype=np.float32))
spec = importlib.util.spec_from_file_location("gallery", Path(__file__).resolve().parents[1] / "deploy/scan-service/gallery.py")
gallery = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gallery)
with tempfile.TemporaryDirectory() as work:
    root = Path(work)
    pic = root / "card.jpg"
    out = str(root / "gallery.npz")
    Image.new("RGB", (4, 4), (20, 0, 0)).save(pic)
    assert gallery.build(None, work, out, "model-a") == (1, 1, True)
    assert gallery.build(None, work, out, "model-a") == (1, 0, False)
    Image.new("RGB", (4, 4), (220, 0, 0)).save(pic)
    assert gallery.build(None, work, out, "model-a") == (1, 1, True)
    assert gallery.build(None, work, out, "model-b") == (1, 1, True)
    pic.unlink()
    assert gallery.build(None, work, out, "model-b") == (0, 0, True)
print("gallery index: 5 checks passed")
