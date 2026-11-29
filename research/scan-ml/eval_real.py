"""A fine-tuned detector against the shipped one on the 25 real test photos (runtime/scan-testset).
Reference corners = the shipped model at its native 1280 px input.

  python eval_real.py <new detector.onnx> [labels-used-in-training.json]
"""
import sys, json, os, numpy as np, cv2
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__))); from qd import make_session, detect, corner_err
R=os.path.abspath(os.path.join(os.path.dirname(__file__),'..','..'))
old=make_session(R+'/public/assets/scan/detector.onnx',4); new=make_session(sys.argv[1],4)
man=json.load(open(R+'/runtime/scan-testset/manifest.json'))
res={}
skip=set(json.load(open(sys.argv[2]))) if len(sys.argv)>2 else set()  # labels used in training
for it in man:
    if it['label'] in skip: continue
    fr=cv2.cvtColor(cv2.imread(it['file'] if os.path.isabs(it['file']) else R+'/'+it['file']),cv2.COLOR_BGR2RGB); H,W=fr.shape[:2]
    ref=detect(old,fr,side=1280,conf=0.2)
    if not ref: continue
    g=ref[0]['corners']*[W,H]; short=min(np.hypot(*(g[0]-g[1])),np.hypot(*(g[1]-g[2])))
    for name,s in (('old',old),('new',new)):
        for side in (416,640,960):
            d=detect(s,fr,side=side,conf=0.28); r=res.setdefault((name,side),dict(hit=0,n=0,err=[],extra=0)); r['n']+=1
            best=min(d,key=lambda x:np.hypot(*(x['c']*[W,H]-g.mean(0))),default=None)
            if best is not None and np.hypot(*(best['c']*[W,H]-g.mean(0)))<0.3*short:
                e=corner_err(best['corners']*[W,H],g)[0]/short
                if e<0.15: r['hit']+=1; r['err'].append(e)
            r['extra']+=max(0,len(d)-1)
for k in sorted(res): r=res[k]; print(k, f"{r['hit']}/{r['n']} found, corner error median {100*np.median(r['err']) if r['err'] else 0:.1f} % of the short side, other detections {r['extra']}")
