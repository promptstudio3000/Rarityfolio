"""Static assets for the camera demo. Run with blender -b -t 4 -P scripts/landing-pictures/capture.py.
Use RF_RENDER as in scene.py, with the original eight landing card textures in t/<name>.png.
Pack each output with cwebp -q 81 -m 6. No 3D runtime in the page.
"""
import os
exec(open(os.path.join(os.path.dirname(__file__), 'scene.py')).read())
stage('#6b2fe6', .95)
def shoot(name, eye, aim):
    cam(eye, aim, 49)
    render(OUT + 'scene-' + name + '.png', 1280, 800, 22)
    for o in list(sc.objects):
        if o.name != 'table' and o.type != 'LIGHT':
            bpy.data.objects.remove(o, do_unlink=True)

def binder():
    leather = mat('linen', '#272341', .58, noise=100, bs=.33, bd=.04)
    seam = mat('contrast thread', '#ded6ff', .62)
    metal = mat('brushed nickel', '#dddded', .21, .91, coat=.18)
    edge = mat('page', '#55536c', .45)
    pocket = mat('sleeve', '#151526', .3, coat=.35, noise=56, bs=.16, bd=.02)
    trim = mat('weld', '#767589', .4, .45)
    g = grp('album',0,0,4)
    stack = iter(('pikachu','venusaur','blastoise','charizard','bolt','ragavan','lucario','liliana'))
    box('spine',4.4,21,.58,leather,(0,0,.32),.25,g)
    box('rail',1.8,19.5,.4,metal,(0,0,.78),.18,g)
    for side in (-1,1):
        cx = side*8.46
        box('cover',16.18,21.6,.59,leather,(cx,0,.33),.24,g)
        for t in range(52):
            box('stitch',.055,.23,.034,seam,(side*16.19,t*.4-10.2,.63),.016,g)
        for t in range(6):
            box('leaf',14.88,19.96,.094,edge if t%2 else pocket,(side*(8.44-.024*t),.01*t,.69+t*.097),.043,g)
        for x in (-3.46,3.46):
            for y in (-4.8,4.8):
                box('pocket',6.82,9.43,.08,pocket,(cx+x,y,1.27),.035,g)
                sheet('card',6.3,8.8,next(stack)+'.png',g,th=.068,gloss=.33,coat=.36,loc=(cx+x,y,1.32))
                for offset in (-3.37,3.37):
                    box('heat seam',.037,9.32,.06,trim,(cx+x+offset,y,1.33),.017,g)
                box('lip',6.69,.048,.045,trim,(cx+x,y+4.62,1.335),.015,g)
        for y in (-8,-3.15,3.15,8):
            cyl('eyelet',.35,.1,metal,(side*1.41,y,1.26),g,b=.036)
            cyl('hole',.22,.12,pocket,(side*1.41,y,1.26),g,b=.02)
    for y in (-8,-3.15,3.15,8):
        bpy.ops.mesh.primitive_torus_add(major_radius=1.42,minor_radius=.135,major_segments=64,minor_segments=16)
        loop=bpy.context.object
        loop.parent=g
        loop.location=(0,y,1.14)
        loop.rotation_euler=(math.pi/2,0,0)
        loop.data.materials.append(metal)
        for p in loop.data.polygons: p.use_smooth=True
    shoot('binder',(0,-21,56),(0,-.28,1))

binder()
card('front','blastoise.png',0,0,0,bend=.015)
shoot('grade',(0,0,24),(0,0,0))
for i,(c,x,y,r) in enumerate((('pikachu',-8,1.2,10),('lucario',0,-.2,0),('venusaur',8,.6,-8))):
    card(c,c+'.png',x,y,r)
shoot('live',(0,-14,40),(0,0,0))
