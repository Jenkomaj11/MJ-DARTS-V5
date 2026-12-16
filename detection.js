
/* MJ Darts v5.0 - Smart Detection Engine */

let detectionRunning=false;
let detectionTimer=null;
let detectionReference=null;
let detectionPrevious=null;
let detectionMask=null;
let detectionRevision=0;
let pendingHit=null;
let stableHit=null;
let stableCount=0;
let quietFrames=0;
let detectionStarted=0;
let previousTick=0;
let measuredFPS=0;
let rejectedHit=false;
let waitingClear=false;
let emptyReference=null;

const debugCanvas=$('debugCanvas');
const debugCtx=debugCanvas.getContext('2d');

function detectionState(s) {
    $('detectState').textContent=s;
}

function grayFrame(f) {
    const out=new Uint8Array(f.width*f.height);

    for(let i=0;i<out.length;i++) {
        const j=i*4;

        out[i]=Math.round(
            .299*f.data[j]+
            .587*f.data[j+1]+
            .114*f.data[j+2]
        );
    }

    return out;
}

function createMask(w,h) {
    const mask=new Uint8Array(w*h);

    for(let y=0;y<h;y++) {
        for(let x=0;x<w;x++) {
            const p=boardPosition(x,y);

            if(p&&Math.hypot(p.x,p.y)<=185) {
                mask[y*w+x]=1;
            }
        }
    }

    return mask;
}

function compareFrames(a,b,threshold) {
    let light=0;
    let count=0;

    for(let i=0;i<a.length;i+=7) {
        if(!detectionMask[i]) continue;

        light+=b[i]-a[i];
        count++;
    }

    light/=Math.max(1,count);

    const binary=new Uint8Array(a.length);

    let changed=0;
    let noise=0;
    let pixels=0;

    for(let i=0;i<a.length;i++) {
        if(!detectionMask[i]) continue;

        const d=Math.abs(b[i]-a[i]-light);

        noise+=d;
        pixels++;

        if(d>=threshold) {
            binary[i]=1;
            changed++;
        }
    }

    return {
        binary,
        changed,
        light,
        mean:noise/Math.max(1,pixels),
        ratio:changed/Math.max(1,pixels)
    };
}

function showMask(binary,w,h) {
    if(debugCanvas.width!==w||
       debugCanvas.height!==h) {
        debugCanvas.width=w;
        debugCanvas.height=h;
    }

    const img=debugCtx.createImageData(w,h);

    for(let i=0;i<binary.length;i++) {
        const j=i*4;
        const v=binary[i]?255:0;

        img.data[j]=v;
        img.data[j+1]=v;
        img.data[j+2]=v;
        img.data[j+3]=255;
    }

    debugCtx.putImageData(img,0,0);
}

function findComponents(binary,w,h) {
    const visited=new Uint8Array(binary.length);
    const queue=new Int32Array(binary.length);
    const components=[];

    for(let i=0;i<binary.length;i++) {
        if(!binary[i]||visited[i]) continue;

        let head=0;
        let tail=1;

        queue[0]=i;
        visited[i]=1;

        const points=[];

        while(head<tail) {
            const p=queue[head++];
            const x=p%w;
            const y=Math.floor(p/w);

            points.push({x,y});

            for(let dy=-1;dy<=1;dy++) {
                for(let dx=-1;dx<=1;dx++) {
                    if(!dx&&!dy) continue;

                    const nx=x+dx;
                    const ny=y+dy;

                    if(
                        nx<0||nx>=w||
                        ny<0||ny>=h
                    ) continue;

                    const j=ny*w+nx;

                    if(binary[j]&&!visited[j]) {
                        visited[j]=1;
                        queue[tail++]=j;
                    }
                }
            }
        }

        if(points.length>=5&&points.length<=6000) {
            components.push(points);
        }
    }

    return components;
}

function estimateTip(points) {
    let cx=0,cy=0;

    for(const p of points) {
        cx+=p.x;
        cy+=p.y;
    }

    cx/=points.length;
    cy/=points.length;

    let xx=0,yy=0,xy=0;

    for(const p of points) {
        const x=p.x-cx;
        const y=p.y-cy;

        xx+=x*x;
        yy+=y*y;
        xy+=x*y;
    }

    const angle=.5*Math.atan2(2*xy,xx-yy);

    const ux=Math.cos(angle);
    const uy=Math.sin(angle);

    let min=Infinity,max=-Infinity;
    let sideMin=Infinity,sideMax=-Infinity;

    const projections=points.map(p=>{
        const x=p.x-cx;
        const y=p.y-cy;

        const t=x*ux+y*uy;
        const s=-x*uy+y*ux;

        min=Math.min(min,t);
        max=Math.max(max,t);

        sideMin=Math.min(sideMin,s);
        sideMax=Math.max(sideMax,s);

        return {t,s};
    });

    const length=max-min;
    const width=Math.max(1,sideMax-sideMin);

    if(length<5||length/width<1.2) {
        return null;
    }

    function endpoint(first) {
        const end=first?min:max;

        const group=projections.filter(p=>
            Math.abs(p.t-end)<=length*.2
        );

        let lo=Infinity;
        let hi=-Infinity;
        let sum=0;

        for(const p of group) {
            lo=Math.min(lo,p.s);
            hi=Math.max(hi,p.s);
            sum+=p.s;
        }

        const side=sum/Math.max(1,group.length);

        return {
            x:cx+ux*end-uy*side,
            y:cy+uy*end+ux*side,
            width:hi-lo
        };
    }

    const a=endpoint(true);
    const b=endpoint(false);

    const tip=a.width<=b.width?a:b;

    const confidence=
        Math.abs(a.width-b.width)/
        Math.max(1,a.width,b.width);

    return {
        x:tip.x,
        y:tip.y,
        confidence,
        quality:length*Math.min(5,length/width)
    };
}

function startDetection() {
    stopDetection();

    if(!cameraStream||!boardMatrix) {
        $('debugText').textContent=
            'Najprej vklopi kamero in kalibriraj tarčo.';
        return;
    }

    if(gameOver||players[current].bot) {
        $('debugText').textContent=
            'Začni igro in počakaj na potezo igralca.';
        return;
    }

    if(!window.confirm(
        'Ali je tarča prazna in kamera pri miru?'
    )) return;

    const f=captureFrame();

    if(!f) return;

    detectionMask=createMask(f.width,f.height);

    detectionReference=grayFrame(f);
    detectionPrevious=detectionReference.slice();
    emptyReference=detectionReference.slice();

    detectionRevision=cameraRevision;
    detectionRunning=true;
    pendingHit=null;
    stableHit=null;
    stableCount=0;
    quietFrames=0;
    previousTick=0;
    measuredFPS=0;
    detectionStarted=0;
    rejectedHit=false;
    waitingClear=false;

    detectionState('READY');

    detectionLoop();
}

function stopDetection() {
    detectionRunning=false;

    clearTimeout(detectionTimer);

    pendingHit=null;
    stableHit=null;
    stableCount=0;

    detectionState('STOP');
    $('fps').textContent='0';
}

function resetReference() {
    startDetection();
}

function detectionLoop() {
    if(!detectionRunning) return;

    const now=performance.now();

    try {
        if(
            cameraRevision!==detectionRevision||
            !cameraStream||
            !boardMatrix
        ) {
            throw Error('Ponovno kalibriraj tarčo.');
        }

        if(previousTick) {
            const f=1000/(now-previousTick);

            measuredFPS=measuredFPS
                ? measuredFPS*.8+f*.2
                : f;

            $('fps').textContent=
                measuredFPS.toFixed(1);
        }

        previousTick=now;

        if(pendingHit) return;

        const f=captureFrame();

        if(!f) return;

        const gray=grayFrame(f);

        if(gray.length!==detectionMask.length) {
            throw Error('Ločljivost kamere se je spremenila.');
        }

        const base=Number($('sensitivity').value);

        const motion=compareFrames(
            detectionPrevious,gray,base
        );

        detectionPrevious=gray;

        const threshold=base+
            Math.min(10,Math.round(motion.mean));

        const diff=compareFrames(
            detectionReference,gray,threshold
        );

        const lines=[
            `Ločljivost: ${f.width} × ${f.height}`,
            `Prag: ${threshold}`,
            `Spremenjeni piksli: ${diff.changed}`,
            `Gibanje: ${(motion.ratio*100).toFixed(2)} %`,
            `Sprememba svetlobe: ${diff.light.toFixed(1)}`,
            `Šum: ${motion.mean.toFixed(2)}`
        ];

        $('debugText').textContent=lines.join('\n');

        if(waitingClear||turnClosed||players[current].bot) {
            waitingClear=true;

            const empty=compareFrames(
                emptyReference,gray,base
            );

            detectionState('CLEAR');

            if(
                !turnClosed&&
                !players[current].bot&&
                !gameOver&&
                empty.ratio<.001&&
                motion.ratio<.002
            ) {
                detectionReference=gray.slice();
                waitingClear=false;
                stableCount=0;
                detectionStarted=0;

                detectionState('READY');
            }

            return;
        }

        if(gameOver) {
            stopDetection();
            return;
        }

        if(rejectedHit) {
            if(diff.ratio<.0002) {
                rejectedHit=false;
            } else {
                detectionState('REMOVE');
                return;
            }
        }

        if(motion.ratio>.008) {
            quietFrames=0;
            stableCount=0;
            stableHit=null;

            detectionState('MOTION');

            return;
        }

        quietFrames++;

        if(diff.changed<6) {
            detectionStarted=0;
            stableCount=0;
            stableHit=null;

            detectionState('READY');

            return;
        }

        if(!detectionStarted) {
            detectionStarted=now;
        }

        if(diff.ratio>.15) {
            detectionState('LIGHT');

            $('debugText').textContent+=
                '\nPrevelika sprememba slike.';

            return;
        }

        if(quietFrames<2) return;

        showMask(diff.binary,f.width,f.height);

        const parts=findComponents(
            diff.binary,f.width,f.height
        );

        const candidates=parts
            .map(estimateTip)
            .filter(Boolean)
            .sort((a,b)=>b.quality-a.quality);

        $('debugText').textContent+=
            `\nKomponente: ${parts.length}`+
            `\nKandidati: ${candidates.length}`;

        const tip=candidates[0];

        if(!tip) {
            stableCount=0;
            stableHit=null;

            detectionState('SEARCH');

            return;
        }

        if(
            stableHit&&
            Math.hypot(
                stableHit.x-tip.x,
                stableHit.y-tip.y
            )<=7
        ) {
            stableCount++;
        } else {
            stableCount=1;
        }

        stableHit=tip;

        $('debugText').textContent+=
            `\nStabilnost: ${stableCount}/2`+
            `\nOcena konice: ${
                Math.round(tip.confidence*100)
            } %`;

        if(stableCount<2) {
            detectionState('VERIFY');
            return;
        }

        const score=scorePosition(tip.x,tip.y);

        if(!score) return;

        pendingHit={
            ...tip,
            score,
            frame:gray,
            player:current,
            turn:turnDarts.length
        };

        $('detectedHit').textContent=
            `${score.label} = ${score.value}`;

        $('detectTime').textContent=
            Math.round(
                performance.now()-detectionStarted
            )+' ms';

        detectionState('HIT');

        if(
            $('autoConfirm').checked&&
            tip.confidence>=.8&&
            score.n>0
        ) {
            confirmHit();
        }

    } catch(e) {
        stopDetection();

        detectionState('ERROR');

        $('debugText').textContent=e.message;

    } finally {
        if(detectionRunning) {
            detectionTimer=setTimeout(
                detectionLoop,
                Math.max(
                    0,120-(performance.now()-now)
                )
            );
        }
    }
}

function correctHit(x,y) {
    if(!pendingHit) return;

    const score=scorePosition(x,y);

    if(!score) return;

    pendingHit.x=x;
    pendingHit.y=y;
    pendingHit.score=score;

    $('detectedHit').textContent=
        `${score.label} = ${score.value}`;
}

function confirmHit() {
    if(!pendingHit) return;

    if(
        pendingHit.player!==current||
        pendingHit.turn!==turnDarts.length
    ) {
        pendingHit=null;
        stopDetection();
        return;
    }

    const h=pendingHit;

    if(!addHit(h.score.n,h.score.m)) {
        stopDetection();
        return;
    }

    detectionReference=h.frame.slice();

    pendingHit=null;
    stableHit=null;
    stableCount=0;
    detectionStarted=0;
    quietFrames=0;

    waitingClear=turnClosed;

    detectionState(
        waitingClear?'CLEAR':'READY'
    );
}

function rejectHit() {
    if(!pendingHit) return;

    pendingHit=null;
    stableHit=null;
    stableCount=0;
    rejectedHit=true;

    $('detectedHit').textContent=
        'Odstrani zavrnjeno puščico.';

    detectionState('REMOVE');
}

document.addEventListener(
    'visibilitychange',()=>{
        if(document.hidden) stopDetection();
    }
);
