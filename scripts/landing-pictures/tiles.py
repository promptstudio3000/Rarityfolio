import os;exec(open(os.path.join(os.path.dirname(__file__),'scene.py')).read())
k,spp,scale=sys.argv[1],int(sys.argv[2]),float(sys.argv[3])
def lbox(n,x,y,rz,s=1):
    g=grp(n,x,y,rz,0,0,0,s);box('lb',19.5,5,13.5,mat('lb','#1d6fd1',.35,coat=.4),(0,0,6.75),.08,g)
    f=sheet('lf',19.3,13.3,'box.png',g,rad=.05,th=.01,gloss=.3,coat=.4);f.rotation_euler=(math.radians(90),0,0);f.location=(0,-2.52,6.75);return g
SC=dict(coins='#0f7a5a',lego='#49b6f2',vinyl='#ff7a3d',books='#f4d9b0',cards='#6b2fe6',cars='#ffc531',watches='#b3203c',mugs='#ff8fb3')
S=(900,900)
if k in SC:stage(SC[k],1.0)
if k=='coins':
    g=grp('tray',0,0,0);w=mat('wood','#5b2f17',.35,coat=.5,noise=3,bs=.1);v=mat('velvet','#123a8c',.95)
    box('tb',27,21,.6,v,(0,0,.3),.1,g)
    for X in(-13.6,13.6):box('ts',1,22.4,1.6,w,(X,0,.8),.12,g)
    for Y in(-10.7,10.7):box('ts',28.2,1,1.6,w,(0,Y,.8),.12,g)
    cs=['#e3e7ee','#f0b429','#d97a3a','#e3e7ee','#f0b429','#d97a3a','#e3e7ee','#e3e7ee','#f0b429','#e3e7ee','#d97a3a','#f0b429']
    i=0
    for r in range(3):
        for c in range(4):
            x,y=-9.6+c*6.4,6.6-r*6.6
            ring=lathe('hole',[(2.75,.6),(2.75,.75),(2.95,.75),(2.95,.6)],mat('hr','#0d2c6b',.9),64,g,(x,y,0))
            if (r,c)!=(1,2):coin(f'c{i}',x,y,random.uniform(-25,25),2.55,cs[i],z=.62,tex='coin.png' if i%2 else 'coinb.png')
            i+=1
    cam((0,-26,38),(0,-.6,0),46)
if k=='lego':house('house',0,.5,-28,1);cam((0,-46,27),(0,0,4.6),62)
if k=='vinyl':
    for i,(im,x,rz) in enumerate((('sleeve2.png',-5,-8),)):g=grp('s2',x-1,5,14);sheet('s2_',18,18,im,g,rad=.05,th=.18,gloss=.4,coat=.2)
    v_=vinyl('v',-2.5,-3.5,-8);v_.location.z=.35;cam((0,-28,40),(1.5,-.6,0),44)
if k=='books':
    b=book('b1',0,0,-8,'cover3.png');g2=book('b2',.6,.3,12);g2.location.z=3;b3_=book('b3',-.3,-.3,-16,'cover2.png');b3_.location.z=6;cam((0,-34,38),(0,-.8,3.4),58)
if k=='cards':
    for i,(c,x,y,rz,z) in enumerate((('liliana',-7,1.4,20,0),('bolt',-2.6,2.3,7,.15),('pikachu',2.2,2.1,-7,.3),('hi-charizard',6.8,.8,-20,.45))):card(c,c+'.png',x,y,rz,z=z,bend=.3)
    cam((0,-17,27),(0,1.0,0),58)
if k=='cars':
    car('c1',-3.9,4.3,-28,'#19b5c8');car('c2',4.6,1.1,-28,'#e8402f');car('c3',-2.6,-3.9,-28,'#6b2fe6');cam((0,-26,24),(0,0,.8),56)
if k=='watches':
    g=watch('w1',-.6,-.6,24);cam((0,-9,16),(.3,.2,.4),52)
if k=='mugs':
    mug('m1',-5.2,2.4,-60);mug('m2',5.4,-.6,-25);cam((0,-36,24),(.3,0,3.6),58)
if k=='box':
    stage('#6b2fe6',.95);lbox('box',-9.5,6.5,10,1);house('house',7.5,-3,-24,.92);cam((0,-56,30),(-.6,0,5),46);S=(1600,1000)
if k=='record':
    stage('#6b2fe6',.95);g=grp('back',-1.6,0,6);sheet('bk',18,18,'sleeveback.png',g,rad=.05,th=.18,gloss=.45,coat=.15);cam((0,-20,44),(0,-.8,0),48);S=(1600,1000)
if k in('plego','precord'):
    if k=='plego':stage('#49b6f2');house('house',0,.5,-28,1);cam((0,-46,27),(0,0,4.6),60)
    else:stage('#ff7a3d');vinyl('v',-3.5,-.5,-6);cam((0,-20,40),(.5,-.6,0),46)
W,H=int(S[0]*scale),int(S[1]*scale)
json.dump(boxes(W,H),open(OUT+'tile-'+k+'.json','w'));render(OUT+'tile-'+k+'.png',W,H,spp)
