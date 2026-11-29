"""Finds the card in a photo and warps it upright to 630×880 (OpenCV prototype of the browser step)."""
import cv2, numpy as np

CW, CH = 630, 880

def order(pts):
    pts = pts.reshape(4, 2).astype(np.float32)
    s, d = pts.sum(1), np.diff(pts, axis=1).ravel()
    return np.array([pts[s.argmin()], pts[d.argmin()], pts[s.argmax()], pts[d.argmax()]], np.float32)  # tl, tr, br, bl

def warp(img, quad):
    tl, tr, br, bl = quad
    w = (np.linalg.norm(tr - tl) + np.linalg.norm(br - bl)) / 2
    h = (np.linalg.norm(bl - tl) + np.linalg.norm(br - tr)) / 2
    if w > h:  # card lies sideways: rotate the corner order
        quad = np.array([bl, tl, tr, br], np.float32)
    M = cv2.getPerspectiveTransform(quad, np.array([[0, 0], [CW, 0], [CW, CH], [0, CH]], np.float32))
    return cv2.warpPerspective(img, M, (CW, CH))

def find_card(img):
    """Returns (warped card, method). Tries edge contours, then the largest blob's rotated box."""
    h, w = img.shape[:2]
    scale = 900 / max(h, w)
    small = cv2.resize(img, None, fx=scale, fy=scale) if scale < 1 else img.copy()
    s = small.shape[0] * small.shape[1]
    gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
    best = None
    for lo, hi in ((30, 90), (50, 150), (80, 200)):
        edges = cv2.Canny(cv2.GaussianBlur(gray, (5, 5), 0), lo, hi)
        edges = cv2.dilate(edges, np.ones((3, 3), np.uint8), iterations=2)
        cnts, _ = cv2.findContours(edges, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        for c in sorted(cnts, key=cv2.contourArea, reverse=True)[:8]:
            area = cv2.contourArea(c)
            if area < 0.06 * s or area > 0.97 * s: continue
            approx = cv2.approxPolyDP(c, 0.02 * cv2.arcLength(c, True), True)
            if len(approx) == 4 and cv2.isContourConvex(approx):
                q = order(approx) / (scale if scale < 1 else 1)
                r = cv2.minAreaRect(approx); ar = min(r[1]) / max(r[1]) if max(r[1]) else 0
                if 0.55 < ar < 0.85 and (best is None or area > best[0]): best = (area, q, 'quad')
            elif best is None:
                r = cv2.minAreaRect(c); ar = min(r[1]) / max(r[1]) if max(r[1]) else 0
                if 0.6 < ar < 0.82:
                    q = order(cv2.boxPoints(r)) / (scale if scale < 1 else 1)
                    best = (area * 0.5, q, 'box')
        if best and best[2] == 'quad': break
    if not best: return img, 'none'
    return warp(img, best[1]), best[2]
