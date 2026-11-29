"""Baseline: the single-card /match path (detector 1280 + orient_embed + full number grid) on the 25 photos."""
from lib import *
sc = scanner(threads=3)
print('index', sc.V.shape, sc.V.dtype, 'matcher', sc.mat.s._model_path if hasattr(sc.mat.s, '_model_path') else '?')
rows = []
tally = {}
for it in MAN:
    img = load(it['file'])
    t0 = time.perf_counter(); r = sc.scan(img); dt = time.perf_counter() - t0
    truth = it['truth']
    if r['decision'] == 'auto': k = 'auto_ok' if r['card'] == truth else 'auto_wrong'
    elif r['decision'] == 'choose': k = 'choose_with' if truth in r['choices'] else 'choose_without'
    else: k = 'none'
    tally[k] = tally.get(k, 0) + 1
    rank = next((i for i, (c, _) in enumerate(r['candidates']) if c == truth), -1)
    rd = r.get('read')
    rows.append({'label': it['label'], 'k': k, 'why': r.get('why'), 'rank': rank, 'top': r['candidates'][:3], 'read': rd and rd['text'], 'votes': rd and rd['votes'],
                 't': {a: round(b * 1000) for a, b in r['t'].items()}, 'ms': round(dt * 1000), 'px': r['px']})
    print(f"{it['label']:30} {k:14} rank={rank} why={r.get('why')} read={rd and rd['text']}/{rd and rd['votes']} top={r['candidates'][0]} second={r['candidates'][1]} t={rows[-1]['t']} px={r['px']}")
print(tally)
for key in ('detect', 'match', 'number'):
    v = [x['t'].get(key) for x in rows if x['t'].get(key) is not None]; print(key, 'median ms', float(np.median(v)), 'n', len(v))
print('total median', float(np.median([x['ms'] for x in rows])))
json.dump({'tally': tally, 'rows': rows}, open(OUT + '/exp00.json', 'w'), indent=1, default=str)
