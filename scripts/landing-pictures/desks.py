"""New masthead and portrait scanner sets. Reuse models and collector-supplied textures."""
import os
exec(open(os.path.join(os.path.dirname(__file__), 'scene.py')).read())
kind=sys.argv[-1]
draft=os.getenv('RF_DRAFT')
def fan(cx,cy,ims,step=5.1,s=1.23,turn=14):
    for i,im in enumerate(ims):
        k=i-(len(ims)-1)/2
        card(im,im+'.png',cx+k*step,cy-abs(k)**2*.56,-k*turn,z=.03+i*.31,s=s,bend=.04)
def lean(g):
    g.rotation_euler.x=math.radians(-38)
    g.location.z=6*g.scale[0]*math.sin(math.radians(38))+.05
def overhead(span):
    cam((0,-38,119),(0,0,0),52)
    sc.camera.data.type='ORTHO';sc.camera.data.ortho_scale=span
if kind=='welcome':
    stage()
    vinyl('vinyl',-45,13,9)
    fan(-36.0,-3.1,['liliana','charizard','pikachu'],5,1.35)
    coin('coin',-24.65,-9.6,-7,2.4,'#e4e6ed')
    coin('coin2',-28.6,-12.64,24,1.85,'#f3af22')
    coin('coin3',-24.1,-13.6,-18,1.19,'#ea8765')
    lean(house('house',-38,-18.95,-15,.82))
    brick('brick',-21.1,-20.4,29,3,2,'#3069dd',s=1.93)
    mug('mug',-25.3,18.3,-52)
    camera('camera',32.65,14.01,-13)
    robot('robot',39,.25,-16,1.08)
    car('car',29.25,2.52,18,'#ee402c',1.23)
    handheld('handheld',31.4,-12.6,13)
    stamp('stamp','stamp1.png',43.8,-13.83,-7,5.45,6.81)
    die('die',22.4,-6.18,7,1.72,'#6d24cf')
    cap('cap',20.85,-19.58,-24,'cap.png','#e33b2c')
    marble('blue',-23.56,6.48,1.15,'#2d55d0','#f5eadd')
    marble('green',24.28,12.07,.91,'#318360','#e8f977')
    marble('red',25.7,8.8,.72,'#ff4320','#ffde62')
    overhead(90); W,H=2048,1024
elif kind=='welcome-phone':
    stage()
    vinyl('vinyl',-14.9,24,8)
    mug('mug',9.4,23.5,-50)
    car('car',5,17.92,-16,'#e8402f',.94)
    coin('coin',-13.8,13.2,0,1.68,'#deebf8')
    coin('coin2',-10.95,15.38,-23,1.19,'#fdb939')
    fan(-6,-21.65,['liliana','charizard','pikachu'],4.72,1.18)
    robot('robot',9.54,-21.15,-15,.92)
    die('die',4.1,-15.99,0,1.25,'#7034ef')
    marble('blue',13.9,13.92,.91,'#204bf1','#ffffff')
    overhead(52); W,H=900,1560
else:
    # Each camera occupies the top of a portrait phone. Keep the centre clear of top controls.
    stage('#d5b68f',.9)
    m=bpy.data.materials['table'];nodes=m.node_tree.nodes;links=m.node_tree.links
    p=next(n for n in nodes if n.type=='BSDF_PRINCIPLED')
    tc=nodes.new('ShaderNodeTexCoord')
    mapping=nodes.new('ShaderNodeMapping');mapping.inputs['Scale'].default_value=(.13,1.82,.8)
    mapping.inputs['Rotation'].default_value.z=.17
    noise=nodes.new('ShaderNodeTexNoise');noise.inputs['Scale'].default_value=1.25;noise.inputs['Detail'].default_value=4.2
    ramp=nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].color=col('#875436');ramp.color_ramp.elements[1].color=col('#e5c798')
    links.new(tc.outputs['Object'],mapping.inputs[0]);links.new(mapping.outputs[0],noise.inputs[0]);links.new(noise.outputs[0],ramp.inputs[0]);links.new(ramp.outputs[0],p.inputs['Base Color'])
    W,H=736,960
    if kind=='card':
        card('charizard','charizard.png',0,-.84,-3,bend=.045,z=.08)
        card('bolt','bolt.png',-7.64,4,19,bend=.1)
        card('lucario','lucario.png',8.02,-4.4,13,bend=.1)
        overhead(14.55)
    if kind=='grade':
        felt=mat('pad','#1d2130',.87,noise=37,bs=.55,bd=.028)
        box('desk mat',20,24,.4,felt,(0,0,.2),.2)
        card('blastoise','blastoise.png',0,-.64,0,bend=0,z=.44)
        cam((0,0,50),(0,0,0),52);sc.camera.data.type='ORTHO';sc.camera.data.ortho_scale=13.45
    if kind=='live':
        for name,x,y,a in [('pikachu',-3.99,3.54,10),('lucario',3.65,2.96,-4),('venusaur',-.6,-6.8,-9)]:
            card(name,name+'.png',x,y,a,z=.07)
        coin('coin',8.36,-7.7,9,2.66,'#faaf23')
        overhead(24.8)
    if kind=='binder':
        exec(open(os.path.join(os.path.dirname(__file__), 'binder.py')).read())
        binder(('pikachu','venusaur','blastoise','charizard','gardevoir','pikachu','lucario','venusaur'))
        THINGS['album'].location=(-7.4,-2.3,.01)
        THINGS['album'].rotation_euler.z=math.radians(-4)
        overhead(28.8)
    if kind=='pile':
        for i,name in enumerate(('venusaur','lucario','gardevoir','blastoise','charizard','pikachu')):
            card(name,name+'.png',(i%2-.5)*8.65,8.96-10.6*(i//2),[9,-7,-4,10,6,-13][i],z=.07)
        overhead(35.9)
    if kind=='coin':
        coin('head',-.88,1.8,4,2.87,'#e3e7ed');coin('tails',1.44,-4.02,-5,2.87,'#e3e7ed',tex='coinb.png')
        book('album',-10,-9,12,'cover3.png')
        overhead(15.85)
    if kind=='box':
        g=grp('box',0,4.7,-8)
        box('carton',19.5,13.5,4,mat('c','#1d6fd1',.3),(0,0,2.01),.09,g)
        sheet('print',19.45,13.46,'box.png',g,th=.05,rad=.08,loc=(0,0,4.02))
        lean(house('house',.95,-9.09,12,.84))
        brick('brick',-10.4,-6.4,22,2,2,'#e33025')
        overhead(34.15)
    if kind=='record':
        g=grp('back',0,-1.7,-4);sheet('print',18,18,'sleeveback.png',g,rad=.1,th=.17,gloss=.42)
        vinyl('vinyl',-14.8,14,24)
        overhead(28.3)
sc.render.resolution_x=W;sc.render.resolution_y=H;sc.render.resolution_percentage=100
if not draft:
    bpy.context.view_layer.update()
    things={}
    for name,obj in THINGS.items():
        pts=[world_to_camera_view(sc,sc.camera,k.matrix_world@Vector(v)) for k in obj.children_recursive if k.type=='MESH' for v in k.bound_box]
        if not pts:continue
        xs=[v.x for v in pts];ys=[1-v.y for v in pts]
        things[name]=[round(100*v,2) for v in (min(xs),min(ys),max(xs)-min(xs),max(ys)-min(ys))]
    json.dump(things,open(OUT+kind+'-boxes.json','w'))
render(OUT+kind+('-draft' if draft else '')+'.png',W//3 if draft else W,H//3 if draft else H,4 if draft else (12 if kind.startswith('welcome') else 10))
