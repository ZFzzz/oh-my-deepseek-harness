"""Paint hand-held objects and airborne accents at the photographed character's current landmarks."""
from functools import lru_cache
from math import atan2, cos, degrees, pi, sin, tau
from PIL import Image, ImageDraw

S = 3
TILE = 120
MID = TILE / 2


def _fade(x):
    x = max(0, min(1, x))
    return x*x*(3-2*x)


def _window(t, start, end, ramp=.085):
    return _fade((t-start)/ramp)*_fade((end-t)/ramp)


def _between(a, b, t):
    return a[0]+t*(b[0]-a[0]), a[1]+t*(b[1]-a[1])


def _shift(p, dx=0, dy=0):
    return p[0]+dx, p[1]+dy


def _color(left, right, t):
    return tuple(round(a+(b-a)*t) for a,b in zip(left,right))


@lru_cache(maxsize=None)
def _model(name):
    img = Image.new('RGBA', (TILE*S, TILE*S))
    # Materials are shaded in object coordinates and rotate together with the object.
    def shape(points, top, base, bottom, ellipse=False, roundness=0):
        mask=Image.new('L', img.size)
        d=ImageDraw.Draw(mask)
        xy=[tuple(round((n+MID)*S) for n in point) for point in points]
        if ellipse:
            d.ellipse(xy,fill=255)
        elif roundness:
            d.rounded_rectangle(xy,radius=roundness*S,fill=255)
        else:
            d.polygon(xy,fill=255)
        box=mask.getbbox()
        fill=Image.new('RGBA', img.size)
        brush=ImageDraw.Draw(fill)
        span=max(1,box[3]-box[1]-1)
        for y in range(box[1],box[3]):
            t=(y-box[1])/span
            shade=_color(top,base,t/.34) if t<.34 else _color(base,bottom,(t-.34)/.66)
            brush.line((box[0],y,box[2],y),fill=shade)
        fill.putalpha(mask);img.alpha_composite(fill)

    def oval(box,top,base,bottom):
        shape((box[:2],box[2:]),top,base,bottom,ellipse=True)

    def rect(box,r,top,base,bottom):
        shape((box[:2],box[2:]),top,base,bottom,roundness=r)

    def line(points,color,width=2):
        xy=[tuple(round((n+MID)*S) for n in point) for point in points]
        ImageDraw.Draw(img).line(xy,fill=color,width=round(width*S),joint='curve')

    butter=(255,231,158); amber=(236,158,63); honey=(186,100,37)
    white=(255,250,228); cream=(250,228,191); biscuit=(208,163,104)
    pale=(191,228,213); teal=(94,171,156); jade=(47,114,113)
    blush=(255,195,180); rose=(230,121,116); wine=(173,78,83)
    green=(136,178,103); moss=(83,137,86); pine=(48,102,74)

    if name=='ball':
        oval((-22,-22,22,22),pale,teal,jade)
        shape(((-22,-5),(-17,-15),(-10,-19),(3,-21),(15,-17),(21,-9),(13,-11),(2,-10),(-11,-6),(-20,-1)),white,cream,biscuit)
        oval((-13,-16,-6,-11),white,cream,cream)
    elif name=='flower':
        line(((0,22),(1,8),(1,-12),(-1,-28)),pine,4)
        shape(((0,11),(-9,9),(-16,-1),(-7,-1),(-1,6)),green,moss,pine)
        shape(((1,3),(7,-7),(17,-10),(15,-3),(8,1)),green,moss,pine)
        for i in range(7):
            a=tau*i/7
            x,y=12*cos(a),-25+12*sin(a)
            oval((x-9,y-10,x+9,y+10),blush,rose,wine)
        oval((-8,-32,8,-17),butter,amber,honey)
        oval((-5,-29,-2,-26),white,butter,butter)
    elif name in ('gift','festival'):
        paper=(blush,rose,wine) if name=='festival' else (pale,teal,jade)
        shape(((-27,-11),(-8,-22),(29,-13),(10,-3)),*paper)
        shape(((-27,-11),(10,-3),(10,24),(-26,16)),*paper)
        shape(((10,-3),(29,-13),(29,15),(10,24)),paper[1],paper[1],paper[2])
        shape(((-15,-9),(-8,-7),(-8,21),(-15,19)),white,butter,amber)
        shape(((-15,-9),(3,-19),(11,-17),(-8,-7)),white,butter,amber)
        line(((-26,-7),(10,1),(28,-9)),paper[2],1.2)
        for flip in (-1,1):
            pts=[(0,-16),(flip*4,-26),(flip*15,-32),(flip*22,-30),(flip*22,-23),(flip*13,-18),(0,-16)]
            line(pts,amber,5);line([(x,y-1) for x,y in pts],butter,2)
        oval((-4,-20,5,-13),white,butter,amber)
    elif name=='cup':
        shape(((-17,-15),(-13,19),(-7,23),(11,23),(16,19),(19,-15)),pale,teal,jade)
        oval((-17,-19,19,-10),white,cream,biscuit)
        oval((-14,-17,16,-12),butter,amber,honey)
        oval((-7,0,7,13),white,cream,biscuit)
        shape(((-4,10),(-5,4),(-1,5),(1,1),(4,4),(2,9)),green,moss,pine)
    elif name=='rice':
        shape(((-21,14),(-22,6),(-16,-9),(-6,-21),(0,-24),(6,-23),(15,-12),(22,6),(21,16),(15,20),(-13,20)),white,cream,biscuit)
        shape(((-9,7),(6,7),(9,18),(6,20),(-10,20)),moss,pine,(40,77,68))
        for x,y in ((-9,-9),(4,-13),(13,0),(-14,6)):
            line(((x,y),(x+2,y-2)),biscuit,1.2)
    elif name=='bowl':
        oval((-28,-9,28,14),pale,teal,jade)
        shape(((-27,0),(-21,11),(-13,18),(12,18),(22,11),(27,0)),pale,teal,jade)
        oval((-14,13,14,20),teal,jade,jade)
        oval((-28,-8,28,4),white,cream,biscuit)
        for x,y in ((-18,-6),(18,-5),(-9,-9),(8,-9),(-14,-10),(-2,-13),(12,-9),(1,-6)):
            oval((x-7,y-3,x+7,y+4),white,white,cream)
    elif name=='broom':
        line(((0,-42),(0,30)),honey,6);line(((-1,-42),(-1,28)),amber,3)
        shape(((-5,22),(5,22),(17,51),(12,53),(6,51),(1,54),(-6,52),(-13,54),(-18,50)),butter,amber,honey)
        for x in (-13,-7,0,7,13):
            line(((x*.2,28),(x,49)),biscuit,1.3)
        line(((-7,28),(7,28)),rose,4)
    elif name=='purse':
        shape(((-10,-11),(-15,-21),(-6,-20),(-2,-24),(4,-20),(14,-23),(9,-11),(15,-6),(21,7),(18,18),(9,23),(-7,22),(-18,18),(-21,8),(-17,-4)),butter,amber,honey)
        line(((-10,-10),(11,-10)),wine,3)
        oval((-8,-2,8,14),white,butter,amber)
        shape(((0,0),(5,6),(0,12),(-4,6)),butter,amber,honey)
    elif name=='coin':
        oval((-8,-8,8,8),butter,amber,honey)
        oval((-6,-7,5,5),white,butter,amber)
        shape(((-1,-4),(2,-1),(-1,3),(-4,0)),amber,amber,honey)
    elif name in ('tablet','result'):
        rect((-23,-25,23,24),4,pale,teal,jade)
        rect((-19,-21,19,18),2,white,white,cream)
        oval((-2,20,2,22),cream,cream,cream)
        if name=='result':
            oval((-12,-13,12,11),pale,teal,jade)
            line(((-7,-2),(-2,4),(8,-7)),white,3)
        else:
            for y,w in [(-13,19),(-6,24),(1,14),(8,21)]:
                line(((-13,y),(-13+w,y)),teal,2.5)
    elif name=='pencil':
        shape(((-3,16),(-3,-22),(3,-22),(3,16),(0,24)),butter,amber,honey)
        shape(((-3,16),(3,16),(0,24)),white,cream,biscuit)
        shape(((-1.5,21),(1.5,21),(0,24)),pine,pine,pine)
        rect((-3,-24,3,-19),2,blush,rose,wine)
    elif name=='leaf':
        shape(((-15,8),(-15,1),(-8,-8),(0,-13),(16,-14),(13,-4),(8,5),(-2,10),(-12,11)),butter,amber,honey)
        line(((-18,15),(-3,4),(9,-6)),honey,2)
    elif name=='flake':
        for i in range(6):
            a=i*pi/3; ex,ey=9*cos(a),9*sin(a)
            line(((0,0),(ex,ey)),(210,241,244),2)
            for d in (-1,1):line(((ex*.63,ey*.63),(ex*.63+4*cos(a+d*.83),ey*.63+4*sin(a+d*.83))),white,1)
    elif name=='bulb':
        oval((-13,-20,13,6),butter,(255,207,78),amber)
        line(((-6,0),(-1,7),(2,-1),(7,0)),white,2)
        rect((-6,5,7,13),2,teal,jade,jade)
        for x,y in ((-19,-12),(-14,-25),(0,-30),(15,-24),(21,-12)):
            line(((x,y),(x*1.12,y*1.12)),butter,2)
    elif name=='sweat':
        shape(((0,-14),(9,0),(10,6),(6,11),(0,13),(-7,10),(-9,4),(-8,-2)),pale,(134,203,213),(70,151,176))
        line(((-5,3),(-4,6)),white,2)
    elif name=='bubble':
        d=ImageDraw.Draw(img)
        bounds=tuple(round((n+MID)*S) for n in (-16,-16,16,16))
        d.ellipse(bounds,fill=(167,226,226,54),outline=(176,232,231,210),width=2*S)
        d.arc(bounds,start=205,end=292,fill=(255,254,244,250),width=2*S)
        oval((-10,-11,-4,-8),white,white,cream)
    elif name=='spark':
        shape(((0,-10),(2,-3),(8,0),(2,2),(0,9),(-2,2),(-9,0),(-2,-2)),white,butter,amber)
    return img


@lru_cache(maxsize=192)
def _scaled_model(name,pixels):
    return _model(name).resize((pixels,pixels),Image.Resampling.LANCZOS)


def _paste(canvas,name,pos,scale=1,angle=0,alpha=1):
    if scale<.02 or alpha<.01:
        return
    pixels=max(1,round(TILE*scale))
    tile=_scaled_model(name,pixels)
    if angle:
        tile=tile.rotate(angle,Image.Resampling.BICUBIC)
    if alpha<.998:
        if not angle:
            tile=tile.copy()
        tile.putalpha(tile.getchannel('A').point(lambda c: round(c*alpha)))
    canvas.alpha_composite(tile,(round(pos[0]-pixels/2),round(pos[1]-pixels/2)))


def _line(canvas,points,color,width):
    # Only allocate the bounding rectangle of the strand for antialiasing.
    x=min(p[0] for p in points)-width; y=min(p[1] for p in points)-width
    w=round(max(p[0] for p in points)-x+width)+2
    h=round(max(p[1] for p in points)-y+width)+2
    tile=Image.new('RGBA',(w*2,h*2))
    coords=[(round((px-x)*2),round((py-y)*2)) for px,py in points]
    ImageDraw.Draw(tile).line(coords,fill=color,width=round(width*2),joint='curve')
    canvas.alpha_composite(tile.resize((w,h),Image.Resampling.LANCZOS),(round(x),round(y)))


@lru_cache(maxsize=2)
def _pillow(skin):
    """Soft piped cushion viewed nearly edge-on beneath the reclining cheek."""
    width,height=174,67
    result=Image.new('RGBA',(width*S,height*S))
    rose=skin=='lumei'
    colors=((255,222,212),(237,166,159),(166,104,107)) if rose else ((224,244,221),(151,197,176),(94,142,135))
    def curve(points,closed=False):
        if closed:
            control=[points[-1],*points,points[0],points[1]]
        else:
            control=[points[0],*points,points[-1]]
        path=[]
        for p,a,b,q in zip(control,control[1:],control[2:],control[3:]):
            for j in range(10):
                t=j/10
                path.append(tuple(round(S*.5*(2*x+(-k+y)*t+(2*k-5*x+4*y-z)*t*t+(-k+3*x-3*y+z)*t**3))
                                  for k,x,y,z in zip(p,a,b,q)))
        path.append(path[0] if closed else tuple(round(c*S) for c in points[-1]))
        return path
    outline=curve([(6,18),(10,8),(28,11),(66,10),(105,10),(139,12),(165,8),
                   (163,21),(168,36),(170,48),(159,55),(131,54),(91,58),(47,56),(21,55),
                   (7,60),(8,44),(4,31)],True)
    mask=Image.new('L',result.size)
    ImageDraw.Draw(mask).polygon(outline,fill=255)
    fill=Image.new('RGBA',result.size)
    d=ImageDraw.Draw(fill)
    for y in range(height*S):
        u=min(1,max(0,(y/S-8)/50))
        shade=_color(colors[0],colors[1],u/.55) if u<.55 else _color(colors[1],colors[2],(u-.55)/.45)
        d.line((0,y,width*S,y),fill=shade)
    fill.putalpha(mask)
    result.alpha_composite(fill)
    d=ImageDraw.Draw(result)
    for pts,color,thickness in [
            ([(8,43),(15,47),(31,46),(67,49),(106,49),(145,46),(164,44)],colors[2],1),
            ([(8,41),(16,44),(32,43),(68,46),(106,46),(145,43),(165,42)],colors[0],1.6),
            ([(11,16),(18,21),(29,23)],colors[1],1.2),
            ([(164,14),(156,20),(147,22)],colors[1],1.2),
            ([(12,52),(22,49),(30,48)],colors[1],1),
            ([(165,52),(155,48),(150,47)],colors[1],1)]:
        d.line(curve(pts),fill=color,width=round(thickness*S),joint='curve')
    return result


def _bedding(canvas,clip,u,anchors,skin):
    if clip=='sleep-loop':
        rest=1
    elif clip=='sleep-in':
        rest=_fade((u-.05)/.75)
    elif clip=='sleep-out':
        rest=1-_fade((u-.10)/.63)
    else:
        rest=_fade((u-.03)/.27)*_fade((.99-u)/.29)
    show=_fade((rest-.11)/.58)
    if show<.005:
        return
    neck,top=anchors['head'],anchors['top']
    side=-1 if skin=='lumei' else 1
    length=((top[0]-neck[0])**2+(top[1]-neck[1])**2)**.5
    width=round(length*.99)
    breath=.5*(1-cos(tau*u))*rest
    height=round(width*(.35-.074*rest+.014*breath))
    pillow=_pillow(skin).resize((width,height),Image.Resampling.LANCZOS)
    if show<.998:
        pillow.putalpha(pillow.getchannel('A').point(lambda value:round(value*show)))
    x=round(neck[0]+.57*(top[0]-neck[0])+side*(15+93*(1-rest))-width/2)
    y=521-height
    pillow.alpha_composite(canvas.crop((x,y,x+width,y+height)))
    canvas.paste(pillow,(x,y))


def draw(canvas,clip,u,anchors,skin):
    """Composite props onto a 960x540 RGBA frame using final hand and mouth positions."""
    if clip in ('sleep-in','sleep-loop','sleep-out','nap'):
        _bedding(canvas,clip,u,anchors,skin)
        return
    active=_window(u,.035,.975)
    if not active or clip not in _CLIPS:
        return
    left,right=anchors['handL'],anchors['handR']
    mouth,top=anchors['mouth'],anchors['top']
    # All dimensions scale with the portrait height after animation and camera fit.
    height=abs(anchors['ground'][1]-top[1])
    size=max(.68,min(1.46,height/345))
    def prop(name,point,scale=1,angle=0,opacity=1):
        _paste(canvas,name,point,scale*size,angle,active*opacity)
    if clip=='toss':
        origin,target=left,right
        t=0
        for start,end,outward in ((.22,.42,True),(.42,.62,False),(.62,.80,True)):
            origin,target=(left,right) if outward else (right,left)
            t=max(0,min(1,(u-start)/(end-start)))
            if u<=end:break
        x,y=_between(origin,target,t)
        arc=4*t*(1-t)
        prop('ball',(x,y-14*size-max(48*size,min(y-top[1]+14*size,145*size))*arc),
             .84,95*(t if origin==left else 1-t))
    elif clip=='flower':
        a=12+11*sin(tau*u)
        grip=_shift(right,2*size,-13*size)
        prop('flower',grip,1.27,a)
    elif clip in ('gift','festival'):
        show=_window(u,.30,.83,.13)
        # The box is supported by the nearer paw, with its ribbon above the wrist.
        support=left if skin=='lumei' else right
        direction=1 if support==left else -1
        pos=_shift(support,direction*22*size,-11*size)
        prop(clip,pos,1.24,(-6+8*show)*direction)
        if clip=='festival':
            for i in range(3):
                a=(i-1)*1.12
                prop('spark',_shift(pos,cos(a-1.6)*46*size,sin(a-1.6)*46*size),.52,0,show*(.65+.3*cos(u*tau*3+i)))
    elif clip=='sweep':
        floor=anchors['ground'][1]-3*size
        sway=sin(tau*2*max(0,min(1,(u-.22)/.60)))
        bottom=right[0]+(22+24*sway)*size,floor
        pole=_between(right,bottom,.75)
        _line(canvas,[right,pole],(170,116,62,round(255*active)),5*size)
        _line(canvas,[_shift(right,-size,0),_shift(pole,-size,0)],(232,178,111,round(255*active)),1.5*size)
        # Local positive Y runs down the brush. Position its bristles on the floor.
        a=degrees(atan2(bottom[0]-right[0],bottom[1]-right[1]))
        brushsize=min(1.1,max(.62,(bottom[1]-right[1])/(67*size)))
        tip_y=53*brushsize*size
        prop('broom',_shift(bottom,-sin(a*pi/180)*tip_y,-cos(a*pi/180)*tip_y),brushsize,a)
    elif clip=='drink':
        support=left if skin=='lumei' else right
        sip=_window(u,.28,.77,.13)
        center=_shift(support,3*size,-10*size)
        rim=_shift(center,0,-15*size)
        end=_between(_shift(rim,7*size,-17*size),mouth,sip)
        _line(canvas,[rim,_shift(rim,6*size,-13*size),end],(115,164,102,round(255*active)),3*size)
        prop('cup',center,1,-8*sip)
    elif clip in ('snack','feed-bowl','feed-ball'):
        present=_window(u,.24,.80,.14)
        bowl=clip=='feed-bowl'
        if bowl:
            center=_shift(left,8*size,-7*size)
            prop('bowl',center,1.10,3*sin(u*tau))
        source=_shift(left if not bowl else center,3*size,-15*size)
        bite=_between(source,_shift(mouth,0,8*size),present)
        # The serving sticks remain in the moving paw as their tips lift the food.
        for off in (-2.,2.):
            length=max(.1,((right[0]-bite[0])**2+(right[1]-bite[1])**2)**.5)
            dx,dy=(right[1]-bite[1])/length,(bite[0]-right[0])/length
            _line(canvas,[_shift(right,dx*off*size,dy*off*size),_shift(bite,dx*off*.3*size,dy*off*.3*size)],
                  (164,108,62,round(active*255)),2.6*size)
        remaining=1-.42*_fade((u-.52)/.18)
        prop('rice',bite,(.43 if bowl else .82)*remaining,8*present)
    elif clip=='bubble':
        for i,start in enumerate((.29,.42,.55)):
            t=max(0,min(1,(u-start)/.36))
            if 0<t<1:
                prop('bubble',_shift(mouth,(14+84*t)*size,(-3-92*t)*size),(.26+.65*t)*(1+.16*i),0,sin(pi*t)**.64)
    elif clip in ('autumn','snow'):
        name='leaf' if clip=='autumn' else 'flake'
        for i in range(4):
            t=(u+i*.23)%1
            if i==0:
                # The largest drifting particle reaches the offered paw as it lifts.
                phase=max(0,min(1,(u-.09)/.56))
                at=_between(_shift(top,78*size,12*size),_shift(right,0,-9*size),phase)
                at=_shift(at,16*size*sin(tau*phase),0)
                alpha=_window(u,.08,.83)
            else:
                side=1 if i%2 else -1
                at=_shift(top,side*(111+24*sin(tau*t+i))*size,(9+t*height*.78/size)*size)
                alpha=sin(pi*t)
            prop(name,at,.89 if i==0 else .62,23+31*sin(tau*t+i),alpha)
    elif clip.startswith('balance-'):
        rank=('balance-full','balance-rich','balance-good','balance-count','balance-low','balance-empty').index(clip)
        pos=_shift(right,-6*size,-10*size)
        prop('purse',pos,1.03,8*sin(u*tau*3) if rank<4 else 34+8*sin(u*tau*4))
        for i in range(5-rank):
            t=(u*1.8+.18*i)%1
            coin=_between(_shift(pos,0,-15*size),_shift(left,0,-5*size),t)
            prop('coin',_shift(coin,0,-48*size*4*t*(1-t)),.91,30*t,sin(pi*t)*_window(u,.16,.88))
    elif clip in ('work-type','work-result'):
        result=clip=='work-result'
        center=_shift(left,14*size,-13*size)
        prop('result' if result else 'tablet',center,1.24,7 if result else -8)
        if not result:
            # Keep the stylus under the working paw, pointed toward the screen.
            angle=degrees(atan2(center[0]-right[0],center[1]-right[1]))
            prop('pencil',right,1,angle)
    elif clip in ('work-think','chat-think'):
        think=_window(u,.58,.94,.12)
        side=-1 if skin=='lumei' else 1
        prop('bulb',_shift(top,side*91*size,26*size),1,side*8,think)
    elif clip=='work-error':
        alarm=_window(u,.14,.87)
        prop('sweat',_shift(top,91*size,(48+34*u)*size),.97,-14,alarm)
    elif clip=='work-success':
        for i,side in enumerate((-1,1)):
            shine=_window(u,.24,.80)
            prop('spark',_shift(left if side<0 else right,20*size*side,-19*size),
                 .88,8*sin(u*tau*2+i),shine)


_CLIPS=frozenset(('toss','flower','gift','festival','sweep','drink','snack','feed-bowl',
                  'feed-ball','bubble','snow','autumn','work-type','work-result','work-error',
                  'work-think','chat-think','work-success','balance-full','balance-rich',
                  'balance-good','balance-count','balance-low','balance-empty'))
