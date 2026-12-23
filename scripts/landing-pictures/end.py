import os;exec(open(os.path.join(os.path.dirname(__file__),'scene.py')).read())
def lean(g):
    # seen from above only the roof would show, so the house leans back a little
    g.rotation_euler[0]=math.radians(-27);g.location.z=-6*g.scale[0]*math.sin(math.radians(27))+.05
mode,spp,scale=sys.argv[1],int(sys.argv[2]),float(sys.argv[3])
stage()
def fan(cx,cy,ims,step=5.6,s=1.2,turn=9,drop=.35):
    n=len(ims)
    for i,im in enumerate(ims):
        k=i-(n-1)/2;card(f'fan{cx}{i}',im+'.png',cx+k*step,cy-abs(k)**2*drop,-k*turn,z=.02+i*.2,s=s,bend=0)
if mode=='end-wide':
    book('b1',-31,12.5,14,'cover3.png');mug('mug',-18.5,15.5,-50);fan(-3,17,('venusaur','hi-bolt','lucario'));camera('camera',14.5,15.5,-10);vinyl('vinyl',28,11,-8)
    car('c1',-29.5,-4.2,-28,'#e8402f');coin('k1',-20.5,3.4,10,2.1,'#dfe3ea',z=.35,rx=9,ry=-9);coin('k2',-22.6,-.6,-30,1.5,'#f0b429',z=.3,rx=9,ry=-9);coin('k3',-18.6,-.4,60,1.35,'#d97a3a',z=.3,rx=9,ry=-9)
    lean(house('house',-20.5,-13,-14,.62));fan(-2.5,-14.5,('liliana','hi-charizard','ragavan','pikachu'));robot('robot',13.8,-11.4,-16,.9);handheld('handheld',23.5,-10.5,10)
    watch('watch',33.5,-7,-20);stamp('stamp','stamp1.png',18.4,2.6,-10,3.4,4.25);stamp('stamp2','stamp2.png',22.2,.6,14,4.2,3.36)
    die('die',-13.6,-6.5,0,1.35,'#7a2be0');marble('marble',-15.6,8.0,1.05,'#ff5a3c','#ffd23f');marble('m2',14.6,7.4,.95,'#13b07a','#ffffff');cap('cap',-12.4,9.6,20,'cap.png','#e23a2e');brick('brick',-11.8,-10.2,24,2,2,'#2b6be0',s=1.3)
    W,H=2560,1360;cam((0,-40,92),(0,0,0),48)
else:
    vinyl('vinyl',-12,24,10);mug('mug',9.4,26,-60);camera('camera',15,18,-12);fan(-6,12.4,('venusaur','hi-bolt'),5.8,1.1);car('c1',7.8,11.8,-28,'#e8402f')
    coin('k1',-15.2,4.4,10,1.9,'#dfe3ea',z=.35,rx=9,ry=-9);coin('k2',14.8,6.2,-30,1.5,'#f0b429');coin('k3',-11.6,5.8,60,1.35,'#d97a3a',z=.3,rx=9,ry=-9);fan(-6,-16.5,('liliana','hi-charizard','ragavan'),5.6,1.15)
    lean(house('house',11.0,-16.6,-16,.6));handheld('handheld',-11,-29.5,12);robot('robot',2.8,-28.5,-14,.85);watch('watch',14,-28,-20)
    die('die',4.2,-11.2,0,1.3,'#7a2be0');marble('marble',16.2,-10.2,1.0,'#ff5a3c','#ffd23f');stamp('stamp','stamp1.png',-15.8,-9.0,-14,3.2,4)
    W,H=1170,2000;cam((0,-36,92),(0,-2,0),64)
W,H=int(W*scale),int(H*scale)
render(OUT+mode+'.png',W,H,spp)
