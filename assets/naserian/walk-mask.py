import cv2, numpy as np, glob, json
fs=sorted(glob.glob('/home/claude/vid/ref/f*.png')); F=[cv2.imread(f) for f in fs]
bg=cv2.imread('/home/claude/vid/bg.png').astype(int)
out=[]
for i,fr in enumerate(F):
    d=np.abs(fr.astype(int)-bg).sum(2)
    m=(d>45).astype(np.uint8)
    m=cv2.morphologyEx(m,cv2.MORPH_CLOSE,np.ones((5,5),np.uint8))
    n,lab,st,cen=cv2.connectedComponentsWithStats(m)
    if n<2: out.append(None); continue
    k=1+np.argmax(st[1:,cv2.CC_STAT_AREA])
    if st[k,cv2.CC_STAT_AREA]<3000: out.append(None); continue
    cm=(lab==k).astype(np.uint8)
    # fill holes
    ff=cm.copy()*255; h,w=ff.shape; mask=np.zeros((h+2,w+2),np.uint8); inv=ff.copy(); cv2.floodFill(inv,mask,(0,0),255); holes=cv2.bitwise_not(inv); filled=(ff|holes)
    x,y,bw,bh=st[k,0],st[k,1],st[k,2],st[k,3]
    top=filled[y:y+int(bh*.22),x:x+bw]; ys,xs=np.nonzero(top); hx=x+xs.mean() if len(xs) else x+bw/2
    out.append(dict(i=i,x=int(x),y=int(y),w=int(bw),h=int(bh),hx=float(hx),foot=int(y+bh)))
    cv2.imwrite(f'/home/claude/vid/ref/m{i:03d}.png',filled)
json.dump(out,open('/home/claude/vid/boxes.json','w'))
for o in out[::4]: print(o)
