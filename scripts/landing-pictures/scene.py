import os,bpy,math,random,sys,json
from mathutils import Vector,Matrix
from bpy_extras.object_utils import world_to_camera_view
random.seed(7)
OUT=os.environ.get('RF_RENDER','/tmp/rf-render/')
T=OUT+'t/'
bpy.ops.wm.read_factory_settings(use_empty=True)
sc=bpy.context.scene
def col(h):
    h=h.lstrip('#');c=[int(h[i:i+2],16)/255 for i in (0,2,4)]
    return tuple(x/12.92 if x<=.04045 else ((x+.055)/1.055)**2.4 for x in c)+(1,)
def mat(name,c='#ffffff',rough=.4,metal=0,img=None,coat=0,trans=0,bump=None,bs=.3,bd=.1,alpha=False,ior=1.45,noise=None):
    m=bpy.data.materials.new(name);m.use_nodes=True;N=m.node_tree.nodes;L=m.node_tree.links
    p=next(n for n in N if n.type=='BSDF_PRINCIPLED')
    I=p.inputs;I['Base Color'].default_value=col(c);I['Roughness'].default_value=rough;I['Metallic'].default_value=metal
    I['Coat Weight'].default_value=coat;I['Coat Roughness'].default_value=.08;I['Transmission Weight'].default_value=trans;I['IOR'].default_value=ior
    if img:
        t=N.new('ShaderNodeTexImage');t.image=bpy.data.images.load(T+img,check_existing=True);L.new(t.outputs['Color'],I['Base Color'])
        if alpha:L.new(t.outputs['Alpha'],I['Alpha'])
    if bump:
        t=N.new('ShaderNodeTexImage');t.image=bpy.data.images.load(T+bump,check_existing=True);t.image.colorspace_settings.name='Non-Color'
        b=N.new('ShaderNodeBump');b.inputs['Strength'].default_value=bs;b.inputs['Distance'].default_value=bd
        L.new(t.outputs['Color'],b.inputs['Height']);L.new(b.outputs['Normal'],I['Normal'])
    if noise:
        t=N.new('ShaderNodeTexNoise');t.inputs['Scale'].default_value=noise;t.inputs['Detail'].default_value=6
        c2=N.new('ShaderNodeTexCoord');L.new(c2.outputs['Object'],t.inputs['Vector'])
        b=N.new('ShaderNodeBump');b.inputs['Strength'].default_value=bs;b.inputs['Distance'].default_value=bd
        L.new(t.outputs['Fac'],b.inputs['Height']);L.new(b.outputs['Normal'],I['Normal'])
    return m
def mesh(name,v,f,mats=(),uv=None,smooth=False,mi=None):
    me=bpy.data.meshes.new(name);me.from_pydata(v,[],f);
    if uv:
        u=me.uv_layers.new()
        for p in me.polygons:
            for li,vi in zip(p.loop_indices,p.vertices):u.data[li].uv=uv(me.vertices[vi].co)
    o=bpy.data.objects.new(name,me);sc.collection.objects.link(o)
    for m in mats:me.materials.append(m)
    if mi:
        for p in me.polygons:p.material_index=mi(p)
    if smooth:
        for p in me.polygons:p.use_smooth=True
    me.update();return o
def bevel(o,w,n=3,ang=35):
    b=o.modifiers.new('b','BEVEL');b.width=w;b.segments=n;b.limit_method='ANGLE';b.angle_limit=math.radians(ang)
    for p in o.data.polygons:p.use_smooth=True
    return o
def box(n,x,y,z,m,loc=(0,0,0),bw=.1,par=None,rot=None):
    X,Y,Z=x/2,y/2,z/2
    v=[(sx*X,sy*Y,sz*Z) for sx in(-1,1) for sy in(-1,1) for sz in(-1,1)]
    f=[(0,1,3,2),(4,6,7,5),(0,4,5,1),(2,3,7,6),(0,2,6,4),(1,5,7,3)]
    o=mesh(n,v,f,[m]);o.location=loc
    if rot:o.rotation_euler=[math.radians(a) for a in rot]
    if bw:bevel(o,bw)
    if par:o.parent=par
    return o
def lathe(n,prof,m,seg=96,par=None,loc=(0,0,0),uv=None,rot=None,fn=None):
    v=[];f=[];k=len(prof)
    for i in range(seg):
        a=2*math.pi*i/seg
        for r,z in prof:
            rr=fn(r,z,a) if fn else r
            v.append((rr*math.cos(a),rr*math.sin(a),z))
    for i in range(seg):
        for j in range(k-1):
            a=i*k+j;b=((i+1)%seg)*k+j;f.append((a,b,b+1,a+1))
    o=mesh(n,v,f,m if isinstance(m,(list,tuple)) else [m],uv=uv,smooth=True);o.location=loc
    e=o.modifiers.new('e','EDGE_SPLIT');e.split_angle=math.radians(40)
    if rot:o.rotation_euler=[math.radians(a) for a in rot]
    if par:o.parent=par
    return o
def cyl(n,r,h,m,loc=(0,0,0),par=None,b=.06,rot=None,seg=96):
    return lathe(n,[(0,0),(r-b,0),(r,b),(r,h-b),(r-b,h),(0,h)],m,seg,par,loc,rot=rot)
def disc(n,r,z,m,par=None,loc=(0,0,0),hole=0):
    v=[(0,0,z)]+[(r*math.cos(2*math.pi*i/128),r*math.sin(2*math.pi*i/128),z) for i in range(128)]
    f=[(0,i+1,(i+1)%128+1) for i in range(128)]
    o=mesh(n,v,f,[m],uv=lambda c:(c.x/r/2+.5,c.y/r/2+.5));o.location=loc
    if par:o.parent=par
    return o
THINGS={}
def grp(n,x,y,rz=0,z=0,rx=0,ry=0,s=1):
    e=bpy.data.objects.new(n,None);sc.collection.objects.link(e);e.location=(x,y,z);e.rotation_euler=[math.radians(a) for a in(rx,ry,rz)];e.scale=(s,s,s);THINGS[n]=e;return e
def sheet(n,w,h,img,par,rad=.32,th=.05,bend=0,gloss=.25,coat=.5,alpha=False,loc=(0,0,0),edge='#f4f1ea'):
    # rounded, slightly bent card
    pts=[]
    for cx,cy,a0 in((w/2-rad,h/2-rad,0),(-w/2+rad,h/2-rad,90),(-w/2+rad,-h/2+rad,180),(w/2-rad,-h/2+rad,270)):
        for k in range(9):
            a=math.radians(a0+k*90/8);pts.append((cx+rad*math.cos(a),cy+rad*math.sin(a)))
    import bmesh
    bm=bmesh.new();vs=[bm.verts.new((x,y,0)) for x,y in pts];bm.faces.new(vs)
    for i in range(1,24):
        x=-w/2+w*i/24
        bmesh.ops.bisect_plane(bm,geom=bm.verts[:]+bm.edges[:]+bm.faces[:],plane_co=(x,0,0),plane_no=(1,0,0))
    me=bpy.data.meshes.new(n);bm.to_mesh(me);bm.free()
    u=me.uv_layers.new()
    for p in me.polygons:
        for li,vi in zip(p.loop_indices,p.vertices):
            c=me.vertices[vi].co;u.data[li].uv=(c.x/w+.5,c.y/h+.5)
    for v in me.vertices:v.co.z=bend*(2*v.co.x/w)**2+th
    o=bpy.data.objects.new(n,me);sc.collection.objects.link(o)
    me.materials.append(mat(n,img=img,rough=gloss,coat=coat,alpha=alpha));me.materials.append(mat(n+'e',edge,.7))
    if not alpha:
        s=o.modifiers.new('s','SOLIDIFY');s.thickness=th;s.offset=-1;s.material_offset=1;s.material_offset_rim=1
    for p in me.polygons:p.use_smooth=True
    if me.polygons[0].normal.z<0:me.flip_normals()
    o.parent=par;o.location=loc;return o
# ---------- things ----------
def card(n,img,x,y,rz,**k):
    g=grp(n,x,y,rz,k.pop('z',0),k.pop('rx',0),k.pop('ry',0),k.pop('s',1));sheet(n+'_',6.3,8.8,img,g,bend=k.pop('bend',.12));return g
GOLD=None
def coin(n,x,y,rz,r,c,z=0,rx=0,ry=0,rough=.3,tex='coin.png'):
    g=grp(n,x,y,rz,z,rx,ry)
    m=mat(n,c,rough,.62,coat=.3,bump=tex,bs=1,bd=.5);e=mat(n+'e',c,.3,.7)
    lathe(n+'b',[(0,0),(r-.03,0),(r,.03),(r,.25),(r-.03,.28),(r-.02,.28)],e,240,g,fn=lambda rr,zz,a:rr-(.03 if .03<=zz<=.25 and int(a/(2*math.pi)*240)%2 else 0))
    disc(n+'t',r-.02,.28,m,g);return g
def vinyl(n,x,y,rz,r=8.75):
    g=grp(n,x,y,rz)
    sheet(n+'s',18,18,'sleeve.png',g,rad=.05,th=.18,gloss=.45,coat=.15)
    d=bpy.data.objects.new(n+'d',None);sc.collection.objects.link(d);d.parent=g;d.location=(8.2,1,.2);d.rotation_euler=(0,math.radians(1),math.radians(20))
    m=mat(n+'v','#08070c',.36);N=m.node_tree.nodes;L=m.node_tree.links
    w=N.new('ShaderNodeTexWave');w.wave_type='RINGS';w.rings_direction='Z';w.inputs['Scale'].default_value=3.2;tc=N.new('ShaderNodeTexCoord');L.new(tc.outputs['Object'],w.inputs['Vector'])
    b=N.new('ShaderNodeBump');b.inputs['Strength'].default_value=.6;b.inputs['Distance'].default_value=.02;L.new(w.outputs['Fac'],b.inputs['Height']);p=next(q for q in N if q.type=='BSDF_PRINCIPLED');L.new(b.outputs['Normal'],p.inputs['Normal'])
    p.inputs['Anisotropic'].default_value=.85;tg=N.new('ShaderNodeTangent');tg.direction_type='RADIAL';tg.axis='Z';L.new(tg.outputs[0],p.inputs['Tangent'])
    lathe(n+'r',[(0,.0),(r-.05,0),(r,.05),(r,.13),(r-.06,.2),(r-.3,.16),(3.4,.16),(3.2,.2),(0,.2)],m,160,d)
    disc(n+'l',2.9,.215,mat(n+'lb',img='label.png',rough=.5),d);return g
def brick(n,x,y,rz,nx,ny,c,z=0,h=.96,rx=0,ry=0,s=1.7):
    g=grp(n,x,y,rz,z,rx,ry,s);m=mat(n,c,.16,0,coat=.6)
    box(n+'b',nx*.8,ny*.8,h,m,(0,0,h/2),.035,g)
    for i in range(nx):
        for j in range(ny):cyl(n+'s',.24,.2,m,((i-(nx-1)/2)*.8,(j-(ny-1)/2)*.8,h-.01),g,.03,seg=48)
    return g
def mug(n,x,y,rz):
    g=grp(n,x,y,rz);R=4.1;H=8.6
    m=mat(n,img='mug.png',rough=.12,coat=1);w=mat(n+'w','#fbf7ef',.12,coat=1);b=mat(n+'rim','#2453c4',.15,coat=1);tea=mat(n+'tea','#7a2f0c',.03,coat=1)
    o=lathe(n+'o',[(R-.5,0),(R-.1,.12),(R,.5),(R,H)],m,96,g,uv=lambda c:((math.atan2(c.y,c.x)/(2*math.pi))%1,c.z/H))
    me=o.data;u=me.uv_layers[0]
    for p in me.polygons:
        us=[u.data[l].uv.x for l in p.loop_indices]
        if max(us)-min(us)>.5:
            for l in p.loop_indices:
                if u.data[l].uv.x<.5:u.data[l].uv.x+=1
    lathe(n+'rim',[(R,H),(R+.06,H+.1),(R-.05,H+.24),(R-.25,H+.24),(R-.34,H+.08),(R-.34,H-.2)],b,96,g)
    lathe(n+'in',[(R-.34,H-.2),(R-.34,.6),(0,.5)],w,96,g);disc(n+'t',R-.35,H-1.5,tea,g)
    v=[];f=[];S=40;K=16
    for i in range(S+1):
        a=math.radians(-100+200*i/S);cx=R-.25+2.6*math.cos(a);cz=H*.52+2.9*math.sin(a)
        for k in range(K):
            t=2*math.pi*k/K;v.append((cx+.42*math.cos(t)*math.cos(a),.62*math.sin(t),cz+.42*math.cos(t)*math.sin(a)))
    for i in range(S):
        for k in range(K):f.append((i*K+k,i*K+(k+1)%K,(i+1)*K+(k+1)%K,(i+1)*K+k))
    h=mesh(n+'h',v,f,[b],smooth=True);h.parent=g;return g
def book(n,x,y,rz,cover='book.png'):
    g=grp(n,x,y,rz);w,h,t=13,18.2,3;cl=mat(n+'c','#0f6b66',.6,noise=60,bs=.15,bd=.02);pg=mat(n+'p','#efe3c8',.85)
    wv=pg.node_tree;q=wv.nodes.new('ShaderNodeTexWave');q.bands_direction='Z';q.inputs['Scale'].default_value=6;q.inputs['Distortion'].default_value=1.5;tc=wv.nodes.new('ShaderNodeTexCoord');wv.links.new(tc.outputs['Object'],q.inputs['Vector']);r=wv.nodes.new('ShaderNodeMix');r.data_type='RGBA';r.inputs[6].default_value=col('#f3e8cf');r.inputs[7].default_value=col('#cdb98f');wv.links.new(q.outputs['Fac'],r.inputs[0]);wv.links.new(r.outputs[2],next(z for z in wv.nodes if z.type=='BSDF_PRINCIPLED').inputs['Base Color'])
    box(n+'p',w-.6,h-.8,t-.5,pg,(.05,0,t/2),.05,g);box(n+'b',w,h,.26,cl,(0,0,.13),.06,g);box(n+'s',.3,h,t,cl,(-w/2+.05,0,t/2),.12,g);box(n+'f',w,h,.26,cl,(0,0,t-.13),.06,g)
    sheet(n+'cv',w-.1,h-.1,cover,g,rad=.05,th=.01,gloss=.5,coat=.1,loc=(0,0,t+.005),alpha=False,edge='#0f6b66');return g
def stamp(n,img,x,y,rz,w,h,z=0,bend=.12):
    g=grp(n,x,y,rz,z);sheet(n+'_',w,h,img,g,rad=.01,th=.03,bend=bend,gloss=.7,coat=0,alpha=True);return g
def marble(n,x,y,r,c,c2):
    g=grp(n,x,y,random.random()*360,r,random.random()*90)
    bpy.ops.mesh.primitive_uv_sphere_add(segments=64,ring_count=32,radius=r);o=bpy.context.object;bpy.ops.object.shade_smooth();gm=mat(n,'#ffffff',.0,trans=1,ior=1.42);N=gm.node_tree.nodes;L=gm.node_tree.links;P=next(q for q in N if q.type=='BSDF_PRINCIPLED');O=next(q for q in N if q.type=='OUTPUT_MATERIAL');X=N.new('ShaderNodeMixShader');TT=N.new('ShaderNodeBsdfTransparent');TT.inputs[0].default_value=(.8,.8,.8,1);LP=N.new('ShaderNodeLightPath');MX=N.new('ShaderNodeMath');MX.operation='MAXIMUM';L.new(LP.outputs['Is Shadow Ray'],MX.inputs[0]);L.new(LP.outputs['Is Diffuse Ray'],MX.inputs[1]);L.new(MX.outputs[0],X.inputs[0]);L.new(P.outputs[0],X.inputs[1]);L.new(TT.outputs[0],X.inputs[2]);L.new(X.outputs[0],O.inputs[0]);o.data.materials.append(gm);o.parent=g
    for k,cc in enumerate((c,c2,c)):
        v=[];f=[]
        for i in range(33):
            t=i/32*2-1;a=t*2.2+k*2.1;q=r*.72*math.sqrt(max(0,1-t*t))+.001
            v+=[(q*math.cos(a)*.05,q*math.sin(a)*.05,t*r*.8),(q*math.cos(a),q*math.sin(a),t*r*.8)]
        for i in range(32):f.append((2*i,2*i+1,2*i+3,2*i+2))
        s=mesh(n+str(k),v,f,[mat(n+'c'+str(k),cc,.4)],smooth=True);s.parent=g;so=s.modifiers.new('s','SOLIDIFY');so.thickness=r*.07
    return g
def watch(n,x,y,rz):
    g=grp(n,x,y,rz);au=mat(n,'#e6b04a',.14,1);R=2.6
    lathe(n+'c',[(0,0),(R-.5,.05),(R,.5),(R+.02,.75),(R-.1,1.02),(R-.3,1.1),(R-.38,1.0),(R-.4,.86)],au,96,g)
    disc(n+'d',R-.38,.86,mat(n+'dl',img='dial.png',rough=.4),g)
    lathe(n+'st',[(0,0),(.25,0),(.25,.5),(.42,.55),(.42,1.05),(.25,1.15),(0,1.15)],au,24,g,(0,R-.05,.6),rot=(-90,0,0))
    def tor(R1,r1,loc,rot):
        bpy.ops.mesh.primitive_torus_add(major_radius=R1,minor_radius=r1,major_segments=40,minor_segments=12);o=bpy.context.object;bpy.ops.object.shade_smooth();o.data.materials.append(au);o.parent=g;o.location=loc;o.rotation_euler=rot;return o
    tor(.62,.09,(0,R+1.25,.5),(math.radians(12),0,0))
    # chain
    px,py,a=0,R+1.9,math.radians(80)
    for i in range(34):
        o=tor(.26,.07,(px,py,.18+.06*(i%2)),(math.radians(8 if i%2 else 62),0,a));o.scale=(1.35,1,1)
        a+=.17*math.sin(i*.33)+.02;px+=.46*math.cos(a);py+=.46*math.sin(a)
    return g
def handheld(n,x,y,rz):
    g=grp(n,x,y,rz);b=mat(n,'#cfcbd6',.42);dk=mat(n+'d','#45435a',.3);pk=mat(n+'p','#c2185b',.25,coat=.5);bl=mat(n+'k','#1d1c26',.35)
    box(n+'b',9,14.8,2.4,b,(0,0,1.2),.38,g);box(n+'s',7.6,6.2,.2,dk,(0,3.2,2.4),.09,g)
    s=sheet(n+'sc',4.7,4.23,'screen.png',g,rad=.02,th=.01,gloss=.12,coat=1,loc=(0,3.2,2.505))
    box(n+'x1',2.5,.82,.5,bl,(-2.4,-2.2,2.55),.1,g);box(n+'x2',.82,2.5,.5,bl,(-2.4,-2.2,2.551),.1,g)
    cyl(n+'a',.68,.5,pk,(3.0,-1.6,2.3),g,.14);cyl(n+'bb',.68,.5,pk,(1.3,-2.5,2.3),g,.14)
    for i in(0,1):box(n+'q'+str(i),1.3,.36,.3,dk,(-1.3+i*1.8,-5,2.45),.12,g,(0,0,28))
    for i in range(5):box(n+'g'+str(i),.2,1.9,.1,bl,(1.7+i*.5,-5.6,2.38),.05,g,(0,0,-28))
    return g
def camera(n,x,y,rz):
    g=grp(n,x,y,rz);si=mat(n,'#d4d6da',.24,1);lt=mat(n+'l','#26211f',.55,noise=9,bs=.5,bd=.05);bk=mat(n+'k','#15151a',.3,coat=.3);gl=mat(n+'g','#2a1c5c',.02,coat=1)
    # lying on its back, lens up
    box(n+'b',13,7.6,3.2,si,(0,0,1.6),.45,g);box(n+'w',13.06,4.7,3.0,lt,(0,-.35,1.72),.4,g)
    box(n+'v',4.4,1.5,3.1,si,(0,4.2,1.6),.3,g);box(n+'vw',1.7,.95,.2,gl,(3.9,2.85,3.2),.06,g);box(n+'vf',1.0,.7,.2,gl,(-.3,2.9,3.2),.06,g);
    lathe(n+'len',[(3.1,3.2),(3.1,3.9),(2.8,4.0),(2.8,4.5),(2.95,4.55),(2.95,5.3),(2.7,5.4),(2.6,5.4),(2.5,5.2),(1.9,4.7)],si,96,g)
    lathe(n+'ring',[(2.97,4.65),(3.02,4.7),(3.02,5.15),(2.97,5.2)],bk,96,g,fn=lambda r,z,a:r+(.05 if int(a*15)%2 else 0))
    lathe(n+'in',[(2.52,5.25),(1.75,4.75),(1.75,4.4)],bk,96,g)
    lathe(n+'gl',[(1.78,4.62),(1.4,4.82),(.9,4.96),(.4,5.02),(0,5.03)],gl,64,g)
    for a,b,r in((-4.6,4.0,.85),(4.6,4.0,1.0)):cyl(n+'kn',r,.9,si,(a,3.7,1.6),g,.1,rot=(-90,0,0))
    return g
def die(n,x,y,rz,s,c):
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1,radius=s);o=bpy.context.object;o.data.materials.append(mat(n,c,.08,coat=1,trans=.35));bevel(o,s*.06,3)
    nrm=o.data.polygons[0].normal.copy();q=nrm.rotation_difference(Vector((0,0,-1)));o.rotation_mode='QUATERNION';o.rotation_quaternion=q
    g=grp(n,x,y,rz,-min((q@v.co).z for v in o.data.vertices));o.parent=g;return g
def cap(n,x,y,rz,img,c,rx=0,z=0):
    g=grp(n,x,y,rz,z,rx);m=mat(n,c,.3,.3,coat=.6)
    lathe(n+'s',[(1.6,0),(1.52,.15),(1.36,.5),(1.28,.6),(1.2,.63)],m,252,g,fn=lambda r,z,a:r+(.09*(1-z/.63)*math.cos(21*a)))
    disc(n+'t',1.21,.63,mat(n+'i',img=img,rough=.25,coat=.8),g);return g
def ammonite(n,x,y,rz,s=1):
    g=grp(n,x,y,rz,0,0,0,s);v=[];f=[];S=900;K=20;turns=3.6
    for i in range(S+1):
        t=i/S;a=t*turns*2*math.pi;R=4.2*math.exp((t-1)*2.55);r=R*.36*(1+.085*math.sin(a*17))
        for k in range(K):
            q=2*math.pi*k/K;rr=R*.86+r*math.cos(q)*1.0;v.append((rr*math.cos(a),rr*math.sin(a),1.35*.62+r*.86*math.sin(q)))
    for i in range(S):
        for k in range(K):f.append((i*K+k,(i+1)*K+k,(i+1)*K+(k+1)%K,i*K+(k+1)%K))
    f.append(tuple(S*K+k for k in range(K)))
    m=mat(n,'#a9713e',.32,coat=.35,noise=1.4,bs=.12,bd=.1);N=m.node_tree.nodes;L=m.node_tree.links
    t=N.new('ShaderNodeTexNoise');t.inputs['Scale'].default_value=.9;t.inputs['Detail'].default_value=8;tc=N.new('ShaderNodeTexCoord');L.new(tc.outputs['Object'],t.inputs['Vector']);r=N.new('ShaderNodeValToRGB');r.color_ramp.elements[0].position=.35;r.color_ramp.elements[0].color=col('#5b2f17');r.color_ramp.elements[1].position=.66;r.color_ramp.elements[1].color=col('#e2b57c');L.new(t.outputs['Fac'],r.inputs[0]);L.new(r.outputs[0],next(q for q in N if q.type=='BSDF_PRINCIPLED').inputs['Base Color'])
    o=mesh(n+'_',v,f,[m],smooth=True);o.parent=g;return g
def car(n,x,y,rz,c='#19b5c8',s=1):
    g=grp(n,x,y,rz,0,0,0,s);p=mat(n,c,.12,.25,coat=1);w=mat(n+'w','#f6f1e4',.2,coat=1);bk=mat(n+'k','#17161c',.5);cr=mat(n+'c','#e3e5ea',.1,1);gl=mat(n+'g','#1b2a3f',.03,coat=1)
    def loftbody(nm,secs,m,sub=2):
        v=[];f=[]
        for (X,W,z0,z1,tw) in secs:v+=[(X,-W,z0),(X,W,z0),(X,W*1.02,(z0+z1)/2),(X,tw,z1),(X,-tw,z1),(X,-W*1.02,(z0+z1)/2)]
        for i in range(len(secs)-1):
            for k in range(6):f.append((i*6+k,(i+1)*6+k,(i+1)*6+(k+1)%6,i*6+(k+1)%6))
        f.append(tuple(range(6)));f.append(tuple(reversed(range(len(v)-6,len(v)))))
        o=mesh(nm,v,f,[m],smooth=True);q=o.modifiers.new('s','SUBSURF');q.levels=q.render_levels=3;o.parent=g
        import bmesh;bm=bmesh.new();bm.from_mesh(o.data);bmesh.ops.recalc_face_normals(bm,faces=bm.faces);bm.to_mesh(o.data);bm.free();return o
    loftbody(n+'b',[(-4.3,1.3,.7,1.5,1.0),(-4.2,1.62,.55,1.95,1.3),(-3,1.75,.5,2.1,1.45),(-1,1.78,.5,2.15,1.5),(1.2,1.78,.5,2.15,1.5),(3.2,1.72,.5,1.95,1.35),(4.1,1.6,.55,1.7,1.2),(4.25,1.3,.7,1.4,.95)],p)
    loftbody(n+'g',[(-2.75,1.45,1.6,1.8,1.4),(-2.2,1.42,1.6,2.75,1.15),(-1.2,1.42,1.6,3.0,1.15),(.3,1.42,1.6,3.0,1.15),(1.1,1.42,1.6,2.7,1.15),(1.95,1.45,1.6,1.8,1.4)],gl)
    loftbody(n+'r',[(-2.0,1.12,2.72,2.86,1.0),(-1.3,1.2,2.78,3.12,1.05),(.3,1.2,2.78,3.12,1.05),(.95,1.12,2.72,2.86,1.0)],w)
    for X in(-2.6,2.6):
        for S in(-1,1):
            cyl(n+'t',.86,.62,bk,(X,S*1.38,.86),g,.12,rot=(-90*S,0,0));cyl(n+'h',.5,.66,cr,(X,S*1.38,.86),g,.08,rot=(-90*S,0,0));cyl(n+'hc',.3,.72,p,(X,S*1.38,.86),g,.08,rot=(-90*S,0,0))
    for X in(-4.35,4.35):box(n+'bm',.22,3.2,.3,cr,(X,0,.85),.1,g)
    for S in(-1,1):cyl(n+'hl',.3,.2,cr,(4.05,S*1.05,1.35),g,.05,rot=(0,90,0))
    box(n+'st',2.1,.5,.03,w,(3,0,2.0),.01,g,(0,5,0));return g
def robot(n,x,y,rz,s=1,lie=True):
    g=grp(n,x,y,rz,0,0,0,s);r=mat(n,'#e8402f',.16,.2,coat=1);b=mat(n+'b','#2c63d6',.16,.2,coat=1);y_=mat(n+'y','#ffcf3a',.2,coat=.8);si=mat(n+'s','#d9dbe0',.2,1);k=mat(n+'k','#1a1922',.3);e=mat(n+'e','#8ff0ff',.05,coat=1)
    # on its back: X width, Y height, Z depth
    box(n+'body',5.2,5.4,3.2,r,(0,0,1.7),.3,g);box(n+'head',3.7,3.0,2.8,b,(0,4.6,1.7),.35,g);box(n+'neck',1.6,1,1.6,si,(0,2.9,1.7),.05,g)
    box(n+'pan',3.8,2.7,.2,y_,(0,.7,3.32),.08,g)
    for i,m in enumerate((r,b,si)):cyl(n+'bt',.4,.35,m,(-1.15+i*1.15,1.2,3.35),g,.1)
    for i in range(3):box(n+'gr'+str(i),2.6,.18,.14,k,(0,.45-i*.36,3.42),.04,g)
    for S in(-1,1):
        cyl(n+'ey',.62,.3,si,(S*.85,4.9,3.05),g,.1);cyl(n+'ei',.42,.36,e,(S*.85,4.9,3.05),g,.1)
        cyl(n+'er',.55,.5,y_,(S*1.8,4.6,1.7),g,.12,rot=(0,90*S,0));box(n+'arm',1.1,4.2,1.3,b,(S*3.25,-.2,1.7),.2,g,(0,0,S*7));cyl(n+'hand',.75,1.1,si,(S*3.55,-2.7,1.15),g,.15)
        box(n+'leg',1.7,3.0,1.8,b,(S*1.3,-4.0,1.6),.2,g);box(n+'ft',2.1,1.1,2.9,y_,(S*1.3,-5.7,1.7),.25,g)
    box(n+'mo',1.7,.34,.2,k,(0,3.8,3.1),.06,g)
    cyl(n+'an',.1,1.3,si,(0,6.0,1.7),g,.02,rot=(-90,0,0));bpy.ops.mesh.primitive_uv_sphere_add(radius=.38,location=(0,7.5,1.7));o=bpy.context.object;bpy.ops.object.shade_smooth();o.data.materials.append(y_);o.parent=g;return g
# ---------- table, light ----------
def stage(c='#ffc531',strength=1.0):
    m=mat('table',c,.62,noise=220,bs=.06,bd=.01)
    mesh('table',[(-200,-200,0),(200,-200,0),(200,200,0),(-200,200,0)],[(0,1,2,3)],[m])
    w=bpy.data.worlds.new('w');sc.world=w;w.use_nodes=True;b=w.node_tree.nodes.get('Background');
    N=w.node_tree.nodes;L=w.node_tree.links;tc=N.new('ShaderNodeTexCoord');mp=N.new('ShaderNodeMapping');mp.inputs['Rotation'].default_value=(0,math.radians(30),math.radians(40));gr=N.new('ShaderNodeTexGradient');rp=N.new('ShaderNodeValToRGB');rp.color_ramp.elements[0].position=.32;rp.color_ramp.elements[0].color=(.3,.32,.42,1);rp.color_ramp.elements[1].position=.75;rp.color_ramp.elements[1].color=(1.5,1.42,1.3,1)
    mp2=N.new('ShaderNodeMapping');mp2.inputs['Location'].default_value=(.5,0,0);mp2.inputs['Scale'].default_value=(.5,1,1)
    L.new(tc.outputs['Generated'],mp.inputs[0]);L.new(mp.outputs[0],mp2.inputs[0]);L.new(mp2.outputs[0],gr.inputs[0]);L.new(gr.outputs[0],rp.inputs[0]);L.new(rp.outputs[0],b.inputs[0]);b.inputs[1].default_value=.55*strength
    def area(loc,size,e,c=(1,1,1),tgt=(0,0,0)):
        l=bpy.data.lights.new('a','AREA');l.size=size;l.energy=e*strength;l.color=c;o=bpy.data.objects.new('a',l);sc.collection.objects.link(o);o.location=loc;o.rotation_euler=(Vector(tgt)-Vector(loc)).to_track_quat('-Z','Y').to_euler()
    area((-45,40,60),18,52000,(1,.95,.86));area((40,30,40),30,9000,(.9,.95,1))
def cam(loc,tgt,lens,shift=(0,0)):
    c=bpy.data.cameras.new('c');o=bpy.data.objects.new('c',c);sc.collection.objects.link(o);c.lens=lens;c.sensor_width=36;c.shift_x,c.shift_y=shift;c.clip_end=1000
    o.location=loc;o.rotation_euler=(Vector(tgt)-Vector(loc)).to_track_quat('-Z','Y').to_euler();sc.camera=o;return o
def render(path,w,h,spp,alpha=False):
    r=sc.render;r.engine='CYCLES';sc.cycles.device='CPU';sc.cycles.samples=spp;sc.cycles.use_denoising=True;sc.cycles.max_bounces=10;sc.cycles.caustics_refractive=False;sc.cycles.caustics_reflective=False
    r.resolution_x,r.resolution_y,r.resolution_percentage=w,h,100;r.film_transparent=alpha;r.image_settings.file_format='PNG';r.filepath=path;sc.view_settings.view_transform='Khronos PBR Neutral'
    bpy.ops.render.render(write_still=True)
def boxes(w,h):
    bpy.context.view_layer.update();dg=bpy.context.evaluated_depsgraph_get();out={}
    for n,e in THINGS.items():
        xs=[];ys=[]
        for o in e.children_recursive:
            if o.type!='MESH':continue
            for v in o.evaluated_get(dg).to_mesh().vertices:
                p=world_to_camera_view(sc,sc.camera,o.matrix_world@v.co);xs.append(p.x);ys.append(1-p.y)
        out[n]=[round(100*q,2) for q in(min(xs),min(ys),max(xs)-min(xs),max(ys)-min(ys))]
    return out
# Building bricks and a house made of them
def rmat(c,r=.16):
    key='pl'+c
    return bpy.data.materials.get(key) or mat(key,c,r,0,coat=.6)
studm={}
def b3(par,x,y,z,nx,ny,c,h=1.2,studs=True):
    # one brick at grid position (studs of 1 unit), brick height 1.2, plate .4
    m=rmat(c);o=box('bk',nx-.03,ny-.03,h-.02,m,(x+nx/2,y+ny/2,z+h/2),.03,par)
    if studs:
        for i in range(nx):
            for j in range(ny):
                if m.name not in studm:
                    s=cyl('st',.3,.2,m,(0,0,-50),None,.03,seg=32);studm[m.name]=s.data
                s=bpy.data.objects.new('st',studm[m.name]);sc.collection.objects.link(s);s.parent=par;s.location=(x+i+.5,y+j+.5,z+h-.02)
    return o
def house(n,x,y,rz,s=1):
    g=grp(n,x,y,rz,0,0,0,s);W='#fff4dc';R='#e02b2b';B='#2b6be0';G='#2fa84f'
    o=bpy.data.objects.new('o',None);sc.collection.objects.link(o);o.parent=g;o.location=(-8,-6,0)
    b3(o,0,0,0,16,12,G,.4)
    b3(o,6,0,.4,3,3,'#b9b4c4',.4)
    H=5;x0,x1,y0,y1=2,14,3,10
    for r in range(H):
        z=.4+r*1.2;off=r%2
        def run(a,b,fn,skip=()):
            p=a
            first=True
            while p<b:
                L=min((2 if (first and off) else 4),b-p)
                # openings cut bricks
                q=p
                while q<p+L and q in skip:q+=1
                e=q
                while e<p+L and e not in skip:e+=1
                if e>q:fn(q,e-q)
                p=e if e>p else p+L
                first=False
        door={6,7,8} if r<3 else set();win=set()
        if r in(1,2):win={3,4,11,12}
        run(x0,x1,lambda q,L:b3(o,q,y0,z,L,1,W),door|win)
        run(x0,x1,lambda q,L:b3(o,q,y1-1,z,L,1,W))
        run(y0+1,y1-1,lambda q,L:b3(o,x0,q,z,1,L,W),{5,6} if r in(1,2) else ())
        run(y0+1,y1-1,lambda q,L:b3(o,x1-1,q,z,1,L,W),{5,6} if r in(1,2) else ())
    gl=mat('glass','#9fe0f7',.05,coat=1);fr=rmat(B)
    for wx in(3,11):
        box('w',1.94,.35,2.36,gl,(wx+1,y0+.5,1.6+1.2),.02,o)
        for dx in(.1,1,1.9):box('f',.16,.6,2.38,fr,(wx+dx,y0+.42,2.8),.02,o)
        for dz in(1.7,2.8,3.9):box('f',1.96,.6,.16,fr,(wx+1,y0+.42,dz),.02,o)
        b3(o,wx,y0-1,1.2,2,1,'#8a5a33',.4);
        for i,c in enumerate(('#ff5d8f','#ffd23f')):b3(o,wx+i,y0-1,1.6,1,1,c,.4)
    for wx in(x0,x1-1):box('w',.5,1.94,2.36,gl,(wx+.5,6,2.8),.02,o)
    box('d',2.94,.5,3.56,rmat(B),(7.5,y0+.5,.4+1.8),.05,o);box('dw',1.5,.6,1.1,gl,(7.5,y0+.46,3.1),.03,o);cyl('kn',.16,.3,mat('au','#e6b04a',.15,1),(8.5,y0+.25,2.0),o,.03,rot=(90,0,0),seg=24)
    # stepped roof
    z=.4+H*1.2
    for i in range(4):
        yy0,yy1=2+i,11-i
        if yy1-yy0<=0:break
        for (a,L) in ((1,4),(5,4),(9,4),(13,2)) if i%2==0 else ((1,2),(3,4),(7,4),(11,4)):
            b3(o,a,yy0,z,L,1 if yy1-yy0>1 else 1,R);
            if yy1-1>yy0:b3(o,a,yy1-1,z,L,1,R)
        if i<4:
            for a in(2,13):
                if yy1-yy0>2:b3(o,a,yy0+1,z,1,yy1-yy0-2,W)
        z+=1.2
    b3(o,1,5,z-0.0,4,3,R,.4);b3(o,5,5,z,4,3,R,.4);b3(o,9,5,z,4,3,R,.4);b3(o,13,5,z,2,3,R,.4)
    for i in range(3):b3(o,11,7,z-1.2+i*1.2,2,2,'#b9b4c4' if i<2 else '#5b566b',1.2)
    # tree, fence, flowers
    for i in range(2):cyl('tr',.45,1.2,rmat('#8a5a33'),(14.5,1.5,.4+i*1.2),o,.03)
    for i,(w,c) in enumerate(((3,'#1f8a45'),(3,'#27a052'),(2,'#1f8a45'),(1,'#27a052'))):b3(o,16-w-(.0 if w==3 else (3-w)/2),1.5-w/2 if w!=3 else 0,2.8+i*1.2,w,w,c)
    for fx,fy,c in((1,1,'#ffd23f'),(3,1,'#ff5d8f'),(10,1,'#ffffff'),(12,.0,'#ffd23f'),(5,0,'#ff5d8f')):b3(o,int(fx),int(fy),.4,1,1,'#1f8a45',.4,False);b3(o,int(fx),int(fy),.8,1,1,c,.4)
    return g
