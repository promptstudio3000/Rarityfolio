"""Card image embeddings with DINOv2-small (ONNX): CLS token + mean patch token, L2-normalised."""
import numpy as np, onnxruntime as ort
from PIL import Image

W, H = 224, 224  # the exported model has fixed position embeddings: the card is squashed the same way for index and query
MEAN = np.array([0.485, 0.456, 0.406], dtype=np.float32)
STD = np.array([0.229, 0.224, 0.225], dtype=np.float32)

class Embedder:
    def __init__(self, model):
        opts = ort.SessionOptions(); opts.intra_op_num_threads = 8
        self.s = ort.InferenceSession(model, opts, providers=['CPUExecutionProvider'])
    @staticmethod
    def prep(img):
        img = img.convert('RGB').resize((W, H), Image.BILINEAR)
        a = (np.asarray(img, dtype=np.float32) / 255.0 - MEAN) / STD
        return a.transpose(2, 0, 1)
    def __call__(self, imgs):
        x = np.stack([self.prep(i) for i in imgs]).astype(np.float32)
        h = self.s.run(None, {'pixel_values': x})[0]
        v = np.concatenate([h[:, 0], h[:, 1:].mean(1)], axis=1)
        return v / np.linalg.norm(v, axis=1, keepdims=True)
