import json,os,glob
from PIL import Image,ImageEnhance as E
B=OUT=os.environ.get('RF_RENDER','/tmp/rf-render/');O='public/assets/landing/'
def sv(src,name,q,size=None,fmt=None):
    if not os.path.exists(B+src):return print('missing',src)
    im=Image.open(B+src);im=im.convert('RGBA' if fmt=='a' else 'RGB')
    if src in('wide.png','tall.png'):im=E.Color(E.Brightness(im).enhance(1.055)).enhance(1.06)
    if fmt=='a':  # shadows fade out before the edge of the picture
        from PIL import ImageDraw,ImageFilter,ImageChops
        W,H=im.size;m=Image.new('L',(W,H),0);d=int(min(W,H)*.09);ImageDraw.Draw(m).rectangle((d,0 if 'robot' in src else d,W-d,H-d),fill=255);im.putalpha(ImageChops.multiply(im.getchannel('A'),m.filter(ImageFilter.GaussianBlur(d*.5))))
    if size:im=im.resize(size,Image.LANCZOS)
    im.save(O+name,quality=q,method=6);print(name,os.path.getsize(O+name)//1024,'KB')
sv('wide.png','hero-wide.webp',80);sv('tall.png','hero-tall.webp',68)
for k in('card','live','pile','coin','barcode'):sv(f's-{k}.png',f'scene-{k}.webp',76)
for i in range(24):sv(f'spin-{i:02d}.png',f'spin-{i:02d}.webp',68)
sv('cut-car.png','cut-car.webp',80,(640,420),'a');sv('cut-robot.png','cut-robot.webp',80,(420,640),'a')
T={}
fx={'wide':(1,(9/16)*(2560/1080)),'tall':(1400/1170,16/9 and 9/16*1)}
for k in('wide','tall','card','live','pile','coin','barcode'):
    d=json.load(open(B+(k if k in fx else 's-'+k)+'.json'));a,b=fx.get(k,(1,.9));T[k]={}
    for n,(x,y,w,h) in d.items():
        T[k][n]=[round((x-50)*a+50,1),round((y-50)*b+50,1),round(w*a,1),round(h*b,1)]
g=T['wide'];  # keep the frames of things that are mostly inside
for k in('wide','tall'):T[k]={n:v for n,v in T[k].items() if v[0]+v[2]>12 and v[0]<88 and v[1]<90 and v[1]+v[3]>10}
T['barcode']={'code':[37.8,38.5,28.3,31]}  # the code itself, not the book
json.dump(T,open(O+'things.json','w'))
Image.open(B+'photo-a.png').convert('RGB').save(B+'photo-a.jpg',quality=90) if os.path.exists(B+'photo-a.png') else 0
Image.open(B+'photo-b.png').convert('RGB').save(B+'photo-b.jpg',quality=90) if os.path.exists(B+'photo-b.png') else 0
if os.path.exists(B+'spin-02.png'):
    im=Image.open(B+'spin-02.png').convert('RGB');W,H=im.size;im.crop(((W-H)//2,0,(W+H)//2,H)).save(B+'photo-r.jpg',quality=92)
for f in glob.glob(B+'app-*.png'):sv(os.path.basename(f),os.path.basename(f)[:-3]+'webp',72,(585,1200))
