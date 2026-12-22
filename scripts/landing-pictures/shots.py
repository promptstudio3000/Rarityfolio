import os;exec(open(os.path.join(os.path.dirname(__file__),'scene.py')).read())
k,spp,scale=sys.argv[1],int(sys.argv[2]),float(sys.argv[3])
stage('#6b2fe6',.95)
W,H=int(1600*scale),int(1000*scale)
def go(name,**kw):
    json.dump(boxes(W,H),open(f'{OUT}s-{k}.json','w'));render(name,W,H,spp)
if k=='card':
    card('charizard','hi-charizard.png',0,0,-6,bend=.2);cam((0,-9,24),(0,-.1,0),52);go(OUT+'s-card.png')
if k=='live':
    for i,(c,x,y,r) in enumerate((('pikachu',-4.2,5.2,7),('lucario',4.0,5.4,-5),('sv01-245',-4.0,-5.0,-6),('charizard',4.1,-5.2,8))):card(c,c+'.png',x,y,r)
    cam((0,-18,46),(0,-.6,0),46);go(OUT+'s-live.png')
if k=='pile':
    for i,(c,x,y,r) in enumerate((('venusaur',-6.6,5.4,12),('sv03.5-173',.3,6.1,-4),('lucario',7.0,5.0,9),('blastoise',-6.4,-4.6,-9),('charizard',.6,-3.9,5),('pikachu',7.3,-5.0,-12))):card(c,c+'.png',x,y,r)
    cam((0,-20,52),(0,-.4,0),44);go(OUT+'s-pile.png')
if k=='coin':
    coin('obverse',-2.45,.9,-10,2.1,'#e3e7ee');coin('reverse',2.2,-.7,9,2.1,'#e3e7ee',tex='coinb.png');cam((0,-8.6,21.5),(0,-.1,0),50);go(OUT+'s-coin.png')
if k=='barcode':
    book('book',0,0,8,cover='back.png');cam((0,-22,50),(0,-1.4,0),66);go(OUT+'s-barcode.png')
if k=='spin':
    g=robot('robot',0,0,0,1);bpy.context.view_layer.update()
    e=bpy.data.objects.new('turn',None);sc.collection.objects.link(e);g.parent=e;g.rotation_euler=(math.radians(90),0,0);g.location=(0,1.7,6.28)
    cam((0,-44,25),(0,0,6.7),56);a,b=int(sys.argv[4]),int(sys.argv[5])
    for i in range(a,b):
        e.rotation_euler=(0,0,math.radians(i*15));go(f'{OUT}spin-{i:02d}.png')
