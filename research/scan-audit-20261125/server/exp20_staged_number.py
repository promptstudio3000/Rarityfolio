"""Staged number reading (design/SKENER-AUDIT.md, N9) against reading all six slots, on the 25 test photos.
Two paths: "single" = identify() with the full grid (the one-card scanner), "live" = picture match of a
256x358 crop, then read_number_for() on a 640x890 crop with the fast grid (live view and Hromada).
Outcome per photo: auto_ok / auto_wrong / choose_with (truth among the choices) / choose_without / none."""
from lib import *

sc = scanner(threads=3)
orig = sc.num.logits
variants = [("all slots", dict(staged=False)), ("staged, 2 slots", dict(staged=True, keep=2))]
photos = []
for it in MAN:
    img = load(it['file']); found = sc.det(img)
    if found: photos.append((it, img, found[0][1]))
print('photos with a card found:', len(photos), 'of', len(MAN))

def outcome(r, truth):
    if r['decision'] == 'auto': return 'auto_ok' if r['card'] == truth else 'auto_wrong'
    if r['decision'] == 'choose': return 'choose_with' if truth in r['choices'] else 'choose_without'
    return 'none'

for name, kw in variants:
    used = []
    def logits(card, fast=False, staged=True, keep=None, _kw=kw):
        t0 = time.perf_counter(); lg = orig(card, fast=fast, **_kw); used.append((len(lg), time.perf_counter() - t0)); return lg
    sc.num.logits = logits
    for path in ('single', 'live'):
        used.clear(); tally = {}; confirmed = 0
        for it, img, quad in photos:
            truth = it['truth']
            if path == 'single':
                r = sc.identify(img, quad, number=True)
            else:
                q = portrait_rolls(quad)[0]
                fast, _ = jpeg(straighten(img, q, 256, 358), 80)
                e = sc.embed_crops([fast])[0]
                if not e['need_number'] or not e['candidates']:
                    r = e
                else:
                    hi, _ = jpeg(straighten(img, q, 640, 890), 86)
                    r = sc.read_number_for(hi, e['candidates'], flipped=e['flipped'], fast=True)
            k = outcome(r, truth); tally[k] = tally.get(k, 0) + 1
            confirmed += bool(r.get('read_ok'))
        ms = [t * 1000 for _, t in used]
        print(f"{name:16} {path:6} {dict(sorted(tally.items()))} number confirmed {confirmed:2}  number passes {len(used):2}  strips {int(np.median([n for n, _ in used])) if used else 0:3}  median {np.median(ms) if ms else 0:6.0f} ms  max {max(ms) if ms else 0:6.0f} ms", flush=True)
