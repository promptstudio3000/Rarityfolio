"""One-shot collection animations. RF_RENDER must contain t/ from textures.cjs.
blender -b -t 4 -P scripts/landing-pictures/collect.py -- cards coins lego vinyl cars own
"""
import os
exec(open(os.path.join(os.path.dirname(__file__), 'scene.py')).read())
exec(open(os.path.join(os.path.dirname(__file__), 'binder.py')).read())

def setup(kind):
    global sc
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc=bpy.context.scene
    THINGS.clear();studm.clear()
    random.seed(52)
    materials={'cards':'#7b54ec','coins':'#22a77e','lego':'#58b9f1','vinyl':'#f57444','cars':'#ffbd26','own':'#ff90b3'}
    stage(materials[kind],.99)
    sc.cycles.use_adaptive_sampling=True
    sc.render.use_persistent_data=True
    sc.cycles.max_bounces=4
    def ortho(eye,target,size):
        c=cam(eye,target,50);c.data.type='ORTHO';c.data.ortho_scale=size
    def wall(z=0):
        m=bpy.data.materials['table']
        box('wall',195,2,130,m,(0,7,z+25),0)
        # Fill the shadow on the display wall with a broad window.
        lights=[o for o in sc.objects if o.type=='LIGHT']
        for l in lights:
            l.location.y=-32 if l.location.x<0 else -20
            l.rotation_euler=(Vector((0,0,6))-l.location).to_track_quat('-Z','Y').to_euler()
            l.data.size=24
    moving=[]
    def travel(g, start, duration, delta, turns=(0,0,0),arc=0):
        final=g.location.copy(); rot=g.rotation_euler.copy()
        def step(t):
            u=max(0,min(1,(t-start)/duration))
            p=(1-u)**3*(1+3*u)
            g.location=final+Vector(delta)*p
            g.location.z+=arc*4*p*(1-p)
            g.rotation_euler=[a+math.radians(b)*p for a,b in zip(rot,turns)]
        moving.append(step)
    nickel=mat('satin','#e0e5f6',.22,.81,coat=.28)
    white=mat('paint','#fff9ec',.28,coat=.27)
    ink=mat('black','#19192a',.28,coat=.2)
    if kind=='cards':
        # Reuse the stitched binder, individual cards slide into the open pockets.
        binder()
        ortho((0,-32,68),(0,0,1),40)
        g=THINGS['album'];g.rotation_euler.z=math.radians(-7)
        for obj in [o for o in g.children if o.name.startswith('card')]:
            x,y,z=obj.location
            if (x>0 and y<0) or (x<-10 and y>0):
                travel(obj, 0 if x<0 else (.21 if x<11 else .42),.575,(1.8,20,8),(-17,5,-12),1.6)
            # Lip above the bottom edge of each card.
            box('pocket edge',6.6,.12,.028,mat('PVC','#8a8795',.19,.41),(x,y-4.47,1.42),.012,g)
    if kind=='coins':
        wood=mat('walnut','#823e21',.31,coat=.5,noise=14,bs=.2,bd=.015)
        g=grp('cabinet',-4,-.8,0)
        velvet=mat('velvet','#172649',.89,noise=64,bs=.32,bd=.025)
        box('pad',21,20,1.35,wood,(0,0,.7),.38,g)
        box('felt',19.74,18.75,.65,velvet,(0,0,1.23),.24,g)
        for r in range(3):
            for c in range(3):
                x=-6.22+c*6.22;y=6.02-r*6.02
                lathe('seat',[(2.65,1.5),(2.65,1.86),(2.72,1.96),(2.84,1.96),(2.92,1.54)],mat('seat','#253963',.72),64,g,(x,y,0))
                j=r*3+c
                coinObj=coin('relief'+str(j),x,y,random.uniform(-22,22),2.48,['#f6d076','#e5ebf5','#eb9453'][j%3 if r!=1 else (j+1)%3],z=1.57,tex='coinb.png' if j%2 else 'coin.png')
                coinObj.parent=g
                if j in [2,4,8]:
                    travel(coinObj,{2:0,4:.19,8:.39}[j],.6,(15-x,2.8-y,7),(52,-70,124),5)
        # Drawstring bag, gathered mouth, braided ties.
        purse=grp('purse',11,2,-14,0)
        fabric=mat('suede','#a04b22',.78,noise=15,bs=.7,bd=.06)
        lathe('bag',[(.1,0),(2.8,.05),(3.8,.45),(4.28,2),(4.15,3.8),(3.42,5.45),(3.04,6.1),(3.02,6.62),(3.54,7.56),(3.68,7.82),(3.56,7.98),(3.28,7.86),(2.72,6.44),(2.72,5.2),(0,5.1)],fabric,192,purse,fn=lambda r,z,a:r+(math.sin(12*a)+.52*math.sin(7*a))*min(z*.035,.27))
        for z in [6.1,6.38]:
            lathe('twine',[(3.11,z-.13),(3.39,z-.1),(3.42,z+.07),(3.23,z+.18),(3.07,z+.13)],mat('rope','#fcd17b',.62,noise=18),128,purse)
        for i in range(4):
            piece=coin('inside'+str(i),11+.05*i,2+.04*i,30*i,2.4,'#ffb837',z=5.63+.32*i)
            if i>=2:
                # The last two land in the pouch once the tray has filled.
                travel(piece,.47 if i==2 else .65,.35,(.5,3,21),(0,72,148))
        for i in range(2):
            coin('spill'+str(i),11.41-i*2.7,-5.7-i*1.98,33*i,2.42,['#f1bc53','#d9e3f7'][i],z=.12+.34*i)
        ortho((9,-36,62),(-.25,0,1),38)
    if kind=='lego':
        wall()
        for x,z,w in [(-3,4,24),(4,16,19)]:
            box('ledge',w,11,.83,white,(x,.28,z),.17)
            for dx in [-w*.32,w*.32]:box('support',.66,6,2.8,white,(x+dx,3.4,z-1.6),.14)
        cottage=house('cottage',-4.3,-.13,-9,.69);cottage.location.z=4.44
        travel(cottage,.21,.76,(-10,-32,6),(0,0,-13),1.05)
        for j,(x,c) in enumerate([(0,'#e02b2b'),(5.2,'#ffd23f'),(10.4,'#215ddd')]):
            block=brick('top'+str(j),x,.35,12 if j==2 else 0,3,2,c,z=16.44,s=1.87)
            if j:travel(block,j*.16-.14,.54,(0,-5,13),(0,-26,20))
        for j,c in enumerate(('#f5bf33','#276ed2','#e53d24')):
            block=brick('side'+str(j),5.2,0,8*j,2,2,c,z=4.45+j*1.56,s=1.62)
            if j==2:travel(block,.42,.57,(3,-24,5),(18,0,-56),1)
        ortho((14,-63,31),(0,-.8,11.3),35)
    if kind=='vinyl':
        g=grp('deck',.5,-.4,-7)
        walnut=mat('wood','#6a2f1e',.28,coat=.45,noise=17,bs=.2,bd=.015)
        box('body',28.5,21,2.1,walnut,(0,0,1.08),.56,g)
        box('panel',28.2,20.8,.53,white,(0,0,2.15),.3,g)
        cyl('platter',9.35,.8,nickel,(-3,0,2.43),g,.12)
        cyl('felt',9.14,.28,ink,(-3,0,3.2),g)
        cyl('pin',.19,1.36,nickel,(-3,0,3.3),g,.04)
        for x in (8.8,11.9):
            cyl('knob',1.02,.58,ink,(x,-8.25,2.43),g)
            cyl('cap',.87,.58,nickel,(x,-8.25,2.63),g)
            box('tick',.09,.49,.032,ink,(x,-8.72,3.212),.01,g)
        for j in range(3):cyl('speed',.2,.09,rmat(['#ea4444','#e9b400','#235b54'][j]),(8.9+j*1.5,-6.27,2.44),g,.03)
        record=vinyl('lp',0,0,0)
        sleeve=bpy.data.objects['lps']
        sleeve.location=(0,0,.2)
        record.location=(-14,3,0);record.rotation_euler.z=math.radians(11)
        lp=bpy.data.objects['lpd'];lp.parent=g;lp.location=(-3,0,3.49);lp.rotation_euler=(0,0,0)
        travel(lp,0,.65,(-20,5,7),(0,15,-58),2.1)
        def rotate(t):
            if t>.65:lp.rotation_euler.z=-math.radians(188)*(t-.65)**1.4
        moving.append(rotate)
        cyl('pivot',1.63,1.5,ink,(10,6.7,2.43),g)
        arm=grp('arm',10,6.7,-29,4.36);arm.parent=g
        cyl('pivot cap',1.35,.96,nickel,(0,0,-.55),arm)
        cyl('arm',.24,14.2,nickel,(0,2.2,0),arm,rot=(90,0,0))
        cyl('weight',.88,2.5,ink,(0,2.7,0),arm,rot=(90,0,0))
        box('head',1.58,2.85,.88,ink,(0,-11.67,-.1),.18,arm)
        box('needle',1.36,1.22,.42,rmat('#d62b31'),(0,-12.33,-.7),.12,arm)
        travel(arm,.63,.36,(0,0,.54),(0,0,29))
        cyl('on',.46,.22,rmat('#f55027'),(-12.82,-8.83,2.43),g)
        ortho((-4,-25,64),(-3,.3,1),41)
    if kind=='cars':
        wall()
        for row in range(2):
            z=3.0+row*7.85
            box('ledge',25,8,.52,white,(0,1.8,z),.14)
            for x in (-9.5,9.5):box('post',.46,5.2,1.77,white,(x,3.35,z-1.0),.15)
            for col in range(2):
                k=2*row+col
                body=grp('case'+str(k),-5.7+11.4*col,1,0,z+.28)
                box('base',10.9,5.4,.51,ink,(0,0,.28),.13,body)
                box('lining',10.58,5.1,.18,white,(0,0,.61),.065,body)
                box('back',10.9,.26,4.37,white,(0,2.49,2.62),.09,body)
                box('canopy',10.9,5.45,.21,ink,(0,0,4.83),.065,body)
                for x in [-5.37,5.37]:
                    box('end',.16,5.35,4.31,ink,(x,0,2.56),.078,body)
                    box('bar',.08,.06,4.23,nickel,(x,-2.68,2.56),.02,body)
                box('plate',2.92,.1,.29,nickel,(0,-2.72,.23),.03,body)
                auto=car('mini'+str(k),0,-.32,-5,['#20bdd3','#f33724','#7828d1','#fdb60e'][k],1.02)
                auto.parent=body;auto.location.z=.71
                if k in [1,2]:
                    travel(auto,0 if k==2 else .16,.47,(-3,-10,0),(0,0,-11))
                    travel(body,.45 if k==2 else .57,.425,(0,-10,0))
        ortho((17,-60,26),(0,1,9.9),32)
    if kind=='own':
        # The bottom rim of each upper cup rests on two lower rims.
        for j,(amount,z) in enumerate([(3,0),(2,8.85),(1,17.7)]):
            for i in range(amount):
                x=(i-(amount-1)/2)*10.25
                n='cup'+str(j)+str(i)
                g=mug(n,x,0,-48 if i or amount==1 else 220)
                bpy.data.objects[n+'t'].hide_render=True
                g.location.z=z
                if j:
                    start=.23*i if j==1 else .49
                    travel(g,start,.5,((i-.5)*8 if j==1 else 1.8,-1.7,22),(8,9 if i else -9,37),.2)
                if (j==0 and i==1) or j==2:
                    obj=bpy.data.objects[n+'o']; obj.data.materials[0]=mat('glaze','#ffb627' if j==0 else '#4866c7',.18,coat=.9)
                    trim=white
                    bpy.data.objects[n+'rim'].data.materials[0]=trim
                    bpy.data.objects[n+'h'].data.materials[0]=trim
        ortho((2,-74,31),(0,0,12.76),42)
    return moving

def render_animation(kind):
    steps=setup(kind)
    folder=OUT+kind+'/'
    os.makedirs(folder,exist_ok=True)
    count=int(os.getenv('RF_FRAMES','28'))
    draft=os.getenv('RF_DRAFT')
    for frame in ([count-1] if draft else range(count)):
        for f in steps: f(frame/(count-1))
        name=folder+('draft' if draft else '%02d'%frame)+'.png'
        if not draft and frame==count-1 and not os.path.exists(folder+'still.png'): render(folder+'still.png',800,600,14)
        if not draft and os.path.exists(name): continue
        render(name,480 if draft else 544,360 if draft else 408,5)
for kind in sys.argv[sys.argv.index('--')+1:]:
    render_animation(kind)
