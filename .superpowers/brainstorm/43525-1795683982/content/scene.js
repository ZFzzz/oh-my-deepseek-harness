'use strict';
const preview = !window.pet;
if (preview) document.body.classList.add('preview');
const canvas = document.querySelector('canvas');
const ctx = canvas.getContext('2d');
const output = document.querySelector('output');
const bubble = document.querySelector('#message');
const stages = {walk:'散步',play:'投纸飞机',morph:'化龙',rise:'腾云',sky:'布云行雨',land:'收雨返航',restore:'变回人形'};
const clamp = (n,min,max) => Math.min(max,Math.max(min,n));
const smooth = n => { n=clamp(n,0,1); return n*n*(3-2*n); };
const lerp = (a,b,k) => a+(b-a)*k;
const images = {};
let W,H,scale,state='walk',elapsed=0,x=0,y=0,direction=1,angle=0;
let origin,landing,skyTime=0,paused=false,ready=false,groundTime=0,nextStorm=14,walkTime=4,drawScale=1;
let lastTime=0,speechTime=0,flightClock=0;
function resize(){
    W=innerWidth; H=innerHeight;
    const dpr=Math.min(devicePixelRatio,2);
    canvas.width=Math.round(W*dpr);canvas.height=Math.round(H*dpr);
    ctx.setTransform(dpr,0,0,dpr,0,0);
    scale=Math.min(.94,W/490,H/385);
    x=clamp(x||W*.49,95*scale,W-95*scale);
}
resize();
addEventListener('resize',resize);
function setStage(value){
    state=value;elapsed=0;output.textContent=stages[value];
    window.pet?.report({state,paused});
}
function startMorph(){
    if(!['walk','play'].includes(state))return;
    origin={x,y:H-6,dir:direction};
    setStage('morph');
}
function returnHome(){
    if(state==='morph'){const progress=elapsed/3.4;setStage('restore');elapsed=(1-progress)*3.4;return;}
    if(!['rise','sky'].includes(state))return;
    landing={x,y,angle,drawScale,dir:direction};
    setStage('land');
}
function command({action,text}){
    if(action==='say'){
        bubble.textContent=text;bubble.hidden=false;speechTime=4;
    }else if(action==='pause'||action==='resume'){
        paused=action==='pause';window.pet?.report({state,paused});
    }else if(action==='transform'||action==='rain')startMorph();
    else if(action==='return')returnHome();
    else if(['walk','play'].includes(action)&&['walk','play'].includes(state)){
        walkTime=4;setStage(action);
    }
}
for(const btn of document.querySelectorAll('button')) btn.onclick=()=>command({action:btn.dataset.action});
window.pet?.onCommand(command);
function pose(clip,t,loop=false){
    const meta=clips[clip];
    const f=loop?Math.floor(t*meta.frames)%meta.frames:Math.round(clamp(t,0,1)*(meta.frames-1));
    ctx.save();ctx.translate(x,y);ctx.rotate(angle);ctx.scale(direction*drawScale,drawScale);
    ctx.drawImage(images[clip],(f%meta.cols)*meta.width,Math.floor(f/meta.cols)*meta.height,
        meta.width,meta.height,-meta.width/2,-meta.height,meta.width,meta.height);
    ctx.restore();
}
function sparks(t){
    const strength=Math.sin(Math.PI*clamp(t,0,1));
    if(strength<.01)return;
    ctx.save();
    for(let i=0;i<58;i++){
        const p=(t*1.9+i*.618)%1;
        const theta=p*10.8+t*6+i*.021;
        const radius=(22+40*Math.sin(p*Math.PI))*scale;
        const sx=x+Math.cos(theta)*radius;
        const sy=y-18*scale-245*p*scale+Math.sin(theta)*10*scale;
        ctx.fillStyle='rgba(255,220,140,'+(strength*(1-p)*.93)+')';
        ctx.beginPath();ctx.arc(sx,sy,(1+i%3)*scale,0,Math.PI*2);ctx.fill();
    }
    ctx.restore();
}
const clouds=Array.from({length:28},(_,i)=>({x:(i*.618)%1,y:24+i%4*9,r:49+i%6*10}));
function weather(t,strength){
    if(strength<.01)return;
    for(const cloud of clouds){
        const cx=cloud.x*W+Math.sin(t*.3+cloud.x)*24;
        ctx.save();ctx.translate(cx,cloud.y);ctx.scale(1,.43);
        const g=ctx.createRadialGradient(0,0,0,0,0,cloud.r);
        g.addColorStop(0,'rgba(102,137,148,'+(strength*.28)+')');g.addColorStop(1,'rgba(126,161,168,0)');
        ctx.fillStyle=g;ctx.fillRect(-cloud.r,-cloud.r,cloud.r*2,cloud.r*2);ctx.restore();
    }
    ctx.lineWidth=1;ctx.strokeStyle='rgba(79,142,169,'+(strength*.62)+')';ctx.beginPath();
    for(let i=0;i<Math.min(440,W*.31);i++){
        const speed=315+i%9*27;
        const ry=(i*71.1+t*speed)%(H+40)-20;
        const rx=((i*133.721+W*30-ry*.105-t*22)%W+W)%W;
        ctx.moveTo(rx,ry);ctx.lineTo(rx-1.7,ry+10+i%9);
    }
    ctx.stroke();
}
function paper(t){
    if(t<.56||t>.95)return;
    const p=(t-.56)/.39;
    ctx.save();ctx.translate(x+direction*(62+p*165)*scale,y-(180+54*Math.sin(p*3.1))*scale);
    ctx.scale(direction*scale,scale);ctx.fillStyle='#fffdf0';ctx.beginPath();ctx.moveTo(-8,-3);ctx.lineTo(13,-5);ctx.lineTo(-4,6);ctx.closePath();ctx.fill();ctx.restore();
}
function update(dt){
    elapsed+=dt;
    const ground=H-6;
    if(state==='walk'||state==='play'){
        groundTime+=dt;y=ground;angle=0;drawScale=scale;
        if(state==='walk'){
            x+=direction*63*scale*dt;
            if(x<92*scale||x>W-92*scale){direction=x<W/2?1:-1;x=clamp(x,92*scale,W-92*scale);}
            pose('walk',elapsed/1.08,true);
            if(elapsed>=walkTime)setStage('play');
        }else{
            pose('play',elapsed/3.1);paper(elapsed/3.1);
            if(elapsed>=3.1){walkTime=3+Math.random()*4;setStage('walk');}
        }
        if(groundTime>=nextStorm)startMorph();
    }else if(state==='morph'||state==='restore'){
        const k=clamp(elapsed/3.4,0,1),p=state==='restore'?1-k:k;
        y=ground;angle=0;drawScale=scale;
        pose('morph',p);sparks(p);
        if(k===1){
            if(state==='morph'){flightClock=0;setStage('rise');}
            else{groundTime=0;nextStorm=preview?24:42+Math.random()*60;setStage('walk');}
        }
    }else{
        flightClock+=dt;
        const flightScale=Math.min(scale*1.35,W*.71/360);
        const mid=W/2, amplitude=Math.max(0,mid-183*flightScale-5);
        const top=clamp(75+105*flightScale,100,H*.55);
        if(state==='rise'){
            const k=smooth(elapsed/2.4);
            x=lerp(origin.x,mid,k)+origin.dir*Math.sin(k*Math.PI)*Math.min(amplitude*.35,75);
            y=lerp(ground,top,k);drawScale=lerp(scale,flightScale,k);
            angle=-direction*.45*Math.sin(k*Math.PI);
            if(k===1){skyTime=0;setStage('sky');}
        }else if(state==='sky'){
            skyTime=elapsed;
            const phase=elapsed*.47;
            x=mid+origin.dir*Math.sin(phase)*amplitude;
            direction=Math.cos(phase)*origin.dir>=0?1:-1;
            y=top-15*Math.sin(phase*2);angle=-direction*.055*Math.cos(phase*2);
            weather(flightClock,smooth(elapsed/2));
            if(elapsed>=13.4)returnHome();
        }else{
            const k=smooth(elapsed/2.8);
            x=lerp(landing.x,origin.x,k);y=lerp(landing.y,ground,k);
            angle=lerp(landing.angle,0,k)+direction*.25*Math.sin(Math.PI*k);
            drawScale=lerp(landing.drawScale,scale,k);
            weather(flightClock,smooth(skyTime/2)*(1-k));
            if(k===1){direction=origin.dir;setStage('restore');}
        }
        pose('flight',flightClock/1.45,true);
    }
    if(speechTime>0){
        speechTime-=dt;bubble.style.left=clamp(x,8,W-bubble.offsetWidth-8)+'px';
        bubble.style.top=clamp(y-290*drawScale,5,H-50)+'px';if(speechTime<=0)bubble.hidden=true;
    }
}
function tick(now){
    const dt=lastTime?Math.min(.08,(now-lastTime)/1000):0;
    if(!paused&&now-lastTime>=1000/36){lastTime=now;ctx.clearRect(0,0,W,H);update(dt);}
    if(paused)lastTime=now;
    requestAnimationFrame(tick);
}
Promise.all(Object.keys(clips).map(async name=>{
    const image=new Image();image.src=name+'.webp';await image.decode();images[name]=image;
})).then(()=>{ready=true;setStage('walk');requestAnimationFrame(tick);}).catch(e=>{
    bubble.hidden=false;bubble.textContent='动画素材加载失败';console.error(e);window.pet?.report({state:'error',paused:false});
});

