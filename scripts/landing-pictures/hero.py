import os;exec(open(os.path.join(os.path.dirname(__file__),'scene.py')).read())
def lean(g):
    # seen from above only the roof would show, so the house leans back a little
    g.rotation_euler[0]=math.radians(-27);g.location.z=-6*g.scale[0]*math.sin(math.radians(27))+.05
mode,spp,scale=sys.argv[1],int(sys.argv[2]),float(sys.argv[3])
stage()
if mode=='wide':
    vinyl('vinyl',-25.5,8.5,8);mug('mug',-5.5,17,-15);book('book',29.5,12.5,-12)
    camera('camera',11,15,9);robot('robot',15.4,.4,20,.82);car('car',-15.2,-7.2,-152,s=1.12)
    for i,(n,im,x,y,rz) in enumerate((('liliana','liliana.png',-9.4,3.5,16),('charizard','hi-charizard.png',-3.5,5.0,5),('ragavan','ragavan.png',2.4,5.0,-6),('gardevoir','sv01-245.png',8.0,3.5,-17))):card(n,im,x,y,rz,z=.02+i*.2,s=1.22,bend=0)
    card('bolt','hi-bolt.png',22.4,.4,13);card('pikachu','pikachu.png',-31.5,-6.8,-16)
    handheld('handheld',30.2,-5.2,-15)
    watch('watch',-23,-7.6,30)
    coin('coin',6.4,-6.6,12,2.1,'#dfe3ea');coin('coin2',3.0,-8.9,-40,1.5,'#f0b429');coin('coin3',8.2,-10.2,70,1.35,'#d97a3a')
    lean(house('house',-4.0,-5.6,-16,.5));brick('brick',.6,-11.6,24,2,2,'#e02b2b',s=1.3);brick('brick2',-9.6,-11.4,-32,2,2,'#2b6be0',s=1.3)
    stamp('stamp',"stamp1.png",16.4,-9.4,-10,3.4,4.25);stamp('stamp2','stamp2.png',20.6,-8.6,14,4.2,3.36)
    die('die',-15.2,2.2,0,1.35,'#7a2be0');marble('marble',-14.6,-.8,1.05,'#ff5a3c','#ffd23f');marble('marble2',-17.6,.2,.85,'#2f7bff','#ffffff');marble('marble3',12.0,-8.6,.95,'#13b07a','#ffffff')
    cap('cap',22.8,7.6,20,'cap.png','#e23a2e');cap('cap2',-28,-12.4,-20,'cap2.png','#1c7a4c')
    sheetg=grp('postcard',-42.5,22.5,-12);sheet('pc',14.8,10.4,'post.png',sheetg,loc=(0,0,.5),rad=.05,th=.04,bend=.15,gloss=.4,coat=.2)
    W,H=2560,1080;cam((0,-46,88),(0,2.2,0),48)
else:
    vinyl('vinyl',-9,16,10);mug('mug',10,20,-60);book('book',-20.5,1,10)
    camera('camera',17.5,6.5,-12);car('car',14.6,-4.0,-150,s=1.05)
    for i,(n,im,x,y,rz) in enumerate((('liliana','liliana.png',-7.6,.2,15),('charizard','hi-charizard.png',-1.3,1.6,0),('ragavan','ragavan.png',5.0,.2,-15))):card(n,im,x,y,rz,z=.02+i*.2,s=1.2,bend=0)
    
    handheld('handheld',-10.5,-17,12);coin('coin',4,-9.5,12,2.1,'#d9dce2');coin('coin2',.6,-11.6,-40,1.5,'#e9b13a');lean(house('house',11.6,-11.6,-18,.52));brick('brick2',5.4,-13.4,-32,2,2,'#2b6be0',s=1.3)
    robot('robot',19,-18,-14,.9);card('pikachu','pikachu.png',3,-19,12);watch('watch',-18.5,-24,30);marble('marble',-5.6,-7.6,1.05,'#ff5a3c','#ffd23f');stamp('stamp','stamp1.png',-3.6,-12.6,-14,3.4,4.25)
    die('die',-12.4,-6.4,0,1.35,'#7a2be0');cap('cap',18.2,-3.2,20,'cap.png','#e23a2e');ammonite('ammonite',14,-30,40,.95);card('bolt','hi-bolt.png',10.0,-21.5,-9)
    W,H=1170,1400;cam((0,-42,86),(0,-4,0),62)
W,H=int(W*scale),int(H*scale)
json.dump(boxes(W,H),open(OUT+mode+'.json','w'))
render(OUT+mode+'.png',W,H,spp)
