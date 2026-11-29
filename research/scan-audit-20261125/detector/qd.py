"""Shared helpers: QuadDet preprocessing + a line-by-line port of decodeQuadDet from public/scan-detect.js."""
import numpy as np, cv2, onnxruntime as ort
STRIDE = 4

def make_session(path, threads=1, providers=("CPUExecutionProvider",)):
    o = ort.SessionOptions(); o.intra_op_num_threads = threads; o.inter_op_num_threads = 1
    o.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    return ort.InferenceSession(str(path), o, providers=list(providers))

def prep(frame_rgb, side=640, interp=cv2.INTER_AREA, fixed=None):
    """frame HxWx3 uint8 -> (tensor 1x3xchxcw float32, nw, nh). Mirrors detectOnDevice: long side -> side, pad to /32 with 114."""
    h, w = frame_rgb.shape[:2]
    gain = side / max(w, h)
    nw, nh = round(w * gain), round(h * gain)
    cw, ch = (int(np.ceil(nw / 32)) * 32, int(np.ceil(nh / 32)) * 32) if fixed is None else fixed
    canvas = np.full((ch, cw, 3), 114, np.uint8)
    canvas[:nh, :nw] = cv2.resize(frame_rgb, (nw, nh), interpolation=interp)
    t = (canvas.transpose(2, 0, 1)[None].astype(np.float32)) * (1 / 255)
    return np.ascontiguousarray(t), nw, nh

def decode(out, nw, nh, aspect, conf=0.28):
    """out: [15,h4,w4] -> list of dict(corners 4x2 normalized 0..1, score). Port of decodeQuadDet."""
    h4, w4 = out.shape[1:]
    ys, xs = np.nonzero(out[12] > 0.1)
    peaks = np.stack([(xs + 0.5 + out[13, ys, xs]) * STRIDE, (ys + 0.5 + out[14, ys, xs]) * STRIDE, out[12, ys, xs]], 1) if len(ys) else np.zeros((0, 3))
    hy, hx = np.nonzero(out[0] > conf)
    order = np.argsort(-out[0, hy, hx], kind='stable')[:40]
    kept = []
    for i in order:
        y, x = int(hy[i]), int(hx[i]); score = float(out[0, y, x])
        cx = (x + 0.5 + out[1, y, x]) * STRIDE; cy = (y + 0.5 + out[2, y, x]) * STRIDE
        size = float(np.exp(np.clip(out[3, y, x], -4, 8))) * STRIDE
        q = []
        for k in range(4):
            px = cx + out[4 + 2 * k, y, x] * size; py = cy + out[5 + 2 * k, y, x] * size
            bx, by = px, py
            if len(peaks):
                d = np.hypot(peaks[:, 0] - px, peaks[:, 1] - py); near = np.nonzero(d <= 0.08 * size)[0]
                if len(near):
                    j = near[np.argmax(peaks[near, 2])]; bx, by = peaks[j, 0], peaks[j, 1]
            q.append([min(1, max(0, bx / nw)), min(1, max(0, by / nh))])
        q = np.array(q, float); c = q.mean(0)
        side = lambda a, b: np.hypot((a[0] - b[0]) * aspect, a[1] - b[1]) / aspect
        s0, s1, s2 = side(q[0], q[1]), side(q[1], q[2]), side(q[0], q[3])
        min_side = min(s0, s1)
        if min_side < 0.03: continue
        if any(np.hypot((c[0] - k['c'][0]) * aspect, c[1] - k['c'][1]) / aspect < 0.35 * min_side for k in kept): continue
        kept.append(dict(corners=q, c=c, size=max(s0, s1, s2), score=score))
    return kept

def detect(sess, frame_rgb, side=640, conf=0.28, interp=cv2.INTER_AREA):
    t, nw, nh = prep(frame_rgb, side, interp)
    out = sess.run(None, {"image": t})[0][0]
    h, w = frame_rgb.shape[:2]
    return decode(out, nw, nh, w / h, conf)

def corner_err(det_px, gt_px):
    """min over cyclic rolls and both windings of the per-corner distances (px). Returns (mean, max)."""
    best = None
    for q in (det_px, det_px[::-1]):
        for k in range(4):
            d = np.hypot(*(np.roll(q, -k, axis=0) - gt_px).T)
            if best is None or d.mean() < best[0]: best = (d.mean(), d.max())
    return best
