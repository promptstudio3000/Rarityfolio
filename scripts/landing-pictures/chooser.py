"""Small square 3D category pictures for account creation."""
import os
exec(open(os.path.join(os.path.dirname(__file__), 'scene.py')).read())
for k in ('pokemon','mtg','books'):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc=bpy.context.scene
    stage({'pokemon':'#ffce45','mtg':'#926fe9','books':'#f3d9b8'}[k])
    if k=='books':
        b=book('b1',0,0,-13,'cover3.png')
        book('b2',0,.52,8,'cover2.png').location.z=3.1
        cam((0,-18,36),(.1,.5,2.4),45)
    else:
        for i,name in enumerate(('pikachu','charizard') if k=='pokemon' else ('bolt','liliana')):
            card(name,name+'.png',i*3-1.5,.1-i*.15,11-21*i,z=.22*i,bend=0)
        cam((0,-4,18),(0,0,0),43)
    render(OUT+'pick-'+k+'.png',256,256,7)
