import os;exec(open(os.path.join(os.path.dirname(__file__),'scene.py')).read())
stage('#6b2fe6',.95)
k=sys.argv[1];coin('c',0,0,0,2.1,'#e3e7ee',tex='coin.png' if k=='a' else 'coinb.png');cam((0,-.01,20),(0,0,0),165);render(f'{OUT}photo-{k}.png',640,640,40)
