import cv2, numpy as np, json, glob
B=json.load(open('boxes.json'))
bg=cv2.imread('bg.png').astype(int)
sky=np.median(bg,axis=1)  # per row colour
SUB=[109, 100, 125]
S=1.0; L,R,T,BOT=185,215,140,712
cw,ch=int((L+R)*S),int((BOT-T)*S)
seq=list(range(20,46))+list(range(46,84))
cells=[]; info=[]
for i in seq:
    f=cv2.imread(f'ref/f{i+1:03d}.png'); m=cv2.imread(f'ref/m{i:03d}.png',0)
    hx=int(round(B[i]['hx']))
    d=np.abs(f.astype(int)-sky[:,None,:]).sum(2)
    m=np.where(d<24,0,m).astype(np.uint8)
    hsv=cv2.cvtColor(f,cv2.COLOR_BGR2HSV); Hh,Ss,Vv=hsv[...,0].astype(int),hsv[...,1].astype(int),hsv[...,2].astype(int)
    yy,xx=np.mgrid[0:720,0:1280]
    foot=B[i]['foot']
    # floating blue square (and its outline) near his hand
    blue=((Hh>=95)&(Hh<=115)&(Ss>110)&(Vv>150)).astype(np.uint8)
    blue=cv2.dilate(blue,np.ones((13,13),np.uint8))
    m[(blue>0)&(xx>hx+70)&(yy>400)&(yy<520)&(i<60)]=0
    # yellow ground shape at his feet
    m[(Hh>=15)&(Hh<=35)&(Ss>150)&(Vv>180)&(yy>620)]=0
    # pale shadow under the feet (ours draws its own)
    m[(yy>foot-14)&(Vv>195)&(Ss<70)]=0
    # bits of the title text: thin strokes in the text band
    band=(yy>250)&(yy<360)
    op=cv2.morphologyEx(m,cv2.MORPH_OPEN,np.ones((7,7),np.uint8))
    m=np.where(band,op,m).astype(np.uint8)
    core=cv2.dilate(cv2.erode(m,np.ones((11,11),np.uint8)),np.ones((5,5),np.uint8))
    fi=f.astype(int)
    txt=(np.abs(fi-np.array([56,50,30])).sum(2)<70)|(np.abs(fi-np.array(SUB)).sum(2)<80)|(np.abs(fi-sky[:,None,:]).sum(2)<110)
    m[band & (core==0) & txt]=0
    m=cv2.morphologyEx(m,cv2.MORPH_OPEN,np.ones((3,3),np.uint8))
    n,lab,st,_=cv2.connectedComponentsWithStats(m)
    k=1+np.argmax(st[1:,cv2.CC_STAT_AREA]); m=((lab==k)*255).astype(np.uint8)
    a=cv2.GaussianBlur(m,(3,3),0)
    # clean the video's compression blocks, then a light sharpen so he matches the drawn Naserian
    fc=cv2.fastNlMeansDenoisingColored(f,None,3,3,5,15)
    bl=cv2.GaussianBlur(fc,(0,0),1.1); fc=cv2.addWeighted(fc,1.55,bl,-.55,0)
    rgba=np.dstack([fc,a])
    pad=cv2.copyMakeBorder(rgba,0,0,400,400,cv2.BORDER_CONSTANT,value=(0,0,0,0))
    c=pad[T:BOT, hx-L+400:hx+R+400]
    c=cv2.resize(c,(cw,ch),interpolation=cv2.INTER_AREA)
    cells.append(c); info.append(B[i]['hx'])
cols=10; rows=(len(cells)+cols-1)//cols
sheet=np.zeros((rows*ch,cols*cw,4),np.uint8)
for j,c in enumerate(cells): sheet[(j//cols)*ch:(j//cols+1)*ch,(j%cols)*cw:(j%cols+1)*cw]=c
cv2.imwrite('nas-walk.png',sheet)
for q in (86,92):
    cv2.imwrite(f'nas-walk-{q}.webp',sheet,[cv2.IMWRITE_WEBP_QUALITY,q])
hx=[float(x) for x in info]
json.dump(dict(cw=cw,ch=ch,cols=cols,n=len(cells),loop=26,ax=L*S,foot=(695-T)*S,scale=S,hx=hx,front_h=B[82]['h']*S),open('walk.json','w'))
print(cw,ch,len(cells),sheet.shape)
