import os;exec(open(os.path.join(os.path.dirname(__file__),'scene.py')).read())
k=sys.argv[1];stage('#ff6f9f',1.0);bpy.data.objects['table'].is_shadow_catcher=True
if k=='car':
    g=car('car',0,0,-24,s=1);cam((0,-34,17),(0,0,1.3),92);W,H=960,630
else:
    g=robot('robot',0,0,0,1);bpy.context.view_layer.update();e=bpy.data.objects.new('turn',None);sc.collection.objects.link(e);g.parent=e;g.rotation_euler=(math.radians(90),0,0);g.location=(0,1.7,6.28);e.rotation_euler=(0,0,math.radians(-24));cam((0,-44,20),(0,0,6.7),82);W,H=630,960
render(OUT+'cut-'+k+'.png',W,H,40,True)
