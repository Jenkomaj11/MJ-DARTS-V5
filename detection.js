
/* MJ DARTS v5.1 - STABLE DETECTION */

let detectionRunning = false;
let detectionTimer = null;
let detectionReference = null;
let detectionPrevious = null;
let detectionMask = null;
let detectionRevision = 0;

let pendingHit = null;
let stableHit = null;
let stableCount = 0;
let quietFrames = 0;
let detectionStarted = 0;

let previousTick = 0;
let measuredFPS = 0;

let rejectedHit = false;
let waitingClear = false;
let emptyReference = null;

let warmupUntil = 0;
let clearFrames = 0;
let referenceReady = false;

let frameWidth = 0;
let frameHeight = 0;

let noiseFloor = 3;

const debugCanvas = $("debugCanvas");
const debugCtx = debugCanvas.getContext("2d");

function detectionState(s) {
    $("detectState").textContent = s;
}

function grayFrame(f) {
    const out = new Uint8Array(
        f.width*f.height
    );

    for (let i=0; i<out.length; i++) {
        const j = i*4;

        out[i] = Math.round(
            .299*f.data[j] +
            .587*f.data[j+1] +
            .114*f.data[j+2]
        );
    }

    return out;
}

function createMask(w,h) {
    const mask = new Uint8Array(w*h);

    for (let y=0; y<h; y++) {
        for (let x=0; x<w; x++) {
            const p = boardPosition(x,y);

            if (
                p &&
                Math.hypot(p.x,p.y)<=185
            ) {
                mask[y*w+x]=1;
            }
        }
    }

    return mask;
}

function compareFrames(a,b,threshold) {
    let light = 0;
    let count = 0;

    for (let i=0; i<a.length; i+=8) {
        if (!detectionMask[i]) continue;

        light += b[i]-a[i];
        count++;
    }

    light /= Math.max(1,count);

    const binary = new Uint8Array(a.length);

    let changed = 0;
    let noise = 0;
    let pixels = 0;

    for (let i=0; i<a.length; i++) {
        if (!detectionMask[i]) continue;

        const d = Math.abs(
            b[i]-a[i]-light
        );

        noise += d;
        pixels++;

        if (d>=threshold) {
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

function cleanMask(binary,w,h) {
    const output = new Uint8Array(binary.length);

    for (let y=1; y<h-1; y++) {
        for (let x=1; x<w-1; x++) {
            const i = y*w+x;

            if (!binary[i]) continue;

            let neighbors = 0;

            for (let dy=-1; dy<=1; dy++) {
                for (let dx=-1; dx<=1; dx++) {
                    neighbors +=
                        binary[i+dy*w+dx];
                }
            }

            if (neighbors>=3) {
                output[i]=1;
            }
        }
    }

    return output;
}

function showMask(binary,w,h,tip=null) {
    if (
        debugCanvas.width!==w ||
        debugCanvas.height!==h
    ) {
        debugCanvas.width=w;
        debugCanvas.height=h;
    }

    const img = debugCtx.createImageData(w,h);

    for (let i=0; i<binary.length; i++) {
        const j=i*4;
        const v=binary[i]?255:0;

        img.data[j]=v;
        img.data[j+1]=v;
        img.data[j+2]=v;
        img.data[j+3]=255;
    }

    debugCtx.putImageData(img,0,0);

    if (tip) {
        debugCtx.strokeStyle="#00ff55";
        debugCtx.lineWidth=3;

        debugCtx.beginPath();
        debugCtx.arc(
            tip.x,tip.y,10,0,Math.PI*2
        );
        debugCtx.stroke();
    }
}

function findComponents(binary,w,h) {
    const visited = new Uint8Array(binary.length);
    const queue = new Int32Array(binary.length);

    const components = [];

    for (let i=0; i<binary.length; i++) {
        if (!binary[i] || visited[i]) continue;

        let head=0;
        let tail=1;

        queue[0]=i;
        visited[i]=1;

        const points=[];

        while (head<tail) {
            const p=queue[head++];
            const x=p%w;
            const y=Math.floor(p/w);

            points.push({x,y});

            for (let dy=-1; dy<=1; dy++) {
                for (let dx=-1; dx<=1; dx++) {
                    if (!dx&&!dy) continue;

                    const nx=x+dx;
                    const ny=y+dy;

                    if (
                        nx<0 || nx>=w ||
                        ny<0 || ny>=h
                    ) continue;

                    const j=ny*w+nx;

                    if (
                        binary[j] &&
                        !visited[j]
                    ) {
                        visited[j]=1;
                        queue[tail++]=j;
                    }
                }
            }
        }

        if (
            points.length>=6 &&
            points.length<=10000
        ) {
            components.push(points);
        }
    }

    return components;
}

function estimateTip(points) {
    let cx=0;
    let cy=0;

    for (const p of points) {
        cx+=p.x;
        cy+=p.y;
    }

    cx/=points.length;
    cy/=points.length;

    let xx=0;
    let yy=0;
    let xy=0;

    for (const p of points) {
        const x=p.x-cx;
        const y=p.y-cy;

        xx+=x*x;
        yy+=y*y;
        xy+=x*y;
    }

    const angle=.5*Math.atan2(
        2*xy,xx-yy
    );

    const ux=Math.cos(angle);
    const uy=Math.sin(angle);

    let min=Infinity;
    let max=-Infinity;

    let sideMin=Infinity;
    let sideMax=-Infinity;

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
    const width=Math.max(
        1,sideMax-sideMin
    );

    if (
        length<7 ||
        length/width<1.35
    ) return null;

    function endpoint(first) {
        const end=first?min:max;

        const group=projections.filter(p=>
            Math.abs(p.t-end)<=length*.2
        );

        let lo=Infinity;
        let hi=-Infinity;
        let sum=0;

        for (const p of group) {
            lo=Math.min(lo,p.s);
            hi=Math.max(hi,p.s);
            sum+=p.s;
        }

        const side=sum/Math.max(
            1,group.length
        );

        return {
            x:cx+ux*end-uy*side,
            y:cy+uy*end+ux*side,
            width:hi-lo
        };
    }

    const a=endpoint(true);
    const b=endpoint(false);

    const tip=a.width<=b.width?a:b;

    const score=scorePosition(
        tip.x,tip.y
    );

    if (!score || !score.n) return null;

    return {
        x:tip.x,
        y:tip.y,
        score,
        confidence:
            Math.abs(a.width-b.width)/
            Math.max(1,a.width,b.width),

        quality:
            length*Math.min(5,length/width)
    };
}

function startDetection() {
    stopDetection();

    if (!cameraStream || !boardMatrix) {
        $("debugText").textContent =
            "Najprej vklopi kamero in kalibriraj tarčo.";
        return;
    }

    if (
        gameOver ||
        players[current].bot
    ) {
        $("debugText").textContent =
            "Najprej začni igro.";
        return;
    }

    if (turnDarts.length) {
        $("debugText").textContent =
            "Zaznavanje zaženi na začetku poteze.";
        return;
    }

    if (!confirm(
        "Odstrani vse puščice. " +
        "Po potrditvi se 5 sekund ne dotikaj telefona."
    )) return;

    const f=captureFrame();

    if (!f) return;

    frameWidth=f.width;
    frameHeight=f.height;

    detectionMask=createMask(
        f.width,f.height
    );

    detectionPrevious=grayFrame(f);

    detectionReference=null;
    emptyReference=null;

    detectionRevision=cameraRevision;

    detectionRunning=true;
    referenceReady=false;

    pendingHit=null;
    stableHit=null;
    stableCount=0;
    quietFrames=0;
    clearFrames=0;

    previousTick=0;
    measuredFPS=0;
    detectionStarted=0;

    rejectedHit=false;
    waitingClear=false;

    noiseFloor=3;

    warmupUntil=performance.now()+5000;

    $("detectedHit").textContent="–";
    $("detectTime").textContent="–";

    detectionState("WAIT");

    detectionLoop();
}

function stopDetection() {
    detectionRunning=false;

    clearTimeout(detectionTimer);

    pendingHit=null;
    stableHit=null;
    stableCount=0;

    detectionState("STOP");

    $("fps").textContent="0";
}

function resetReference() {
    startDetection();
}

function detectionLoop() {
    if (!detectionRunning) return;

    const now=performance.now();

    try {
        if (
            cameraRevision!==detectionRevision ||
            !cameraStream ||
            !boardMatrix
        ) {
            throw Error(
                "Kamera spremenjena. Ponovi kalibracijo."
            );
        }

        if (previousTick) {
            const fps=1000/(now-previousTick);

            measuredFPS=measuredFPS
                ? measuredFPS*.8+fps*.2
                : fps;

            $("fps").textContent =
                measuredFPS.toFixed(1);
        }

        previousTick=now;

        if (gameOver) {
            stopDetection();
            detectionState("WIN");
            return;
        }

        const f=captureFrame();

        if (!f) return;

        if (
            f.width!==frameWidth ||
            f.height!==frameHeight
        ) {
            throw Error(
                "Ločljivost se je spremenila."
            );
        }

        const gray=grayFrame(f);

        const base=Number(
            $("sensitivity").value
        );

        const motion=compareFrames(
            detectionPrevious,
            gray,
            Math.max(15,base)
        );

        detectionPrevious=gray;

        const motionLimit=.025;

        if (motion.ratio<=motionLimit) {
            quietFrames++;

            noiseFloor =
                noiseFloor*.9+
                motion.mean*.1;

        } else {
            quietFrames=0;
        }

        const threshold=Math.max(
            base,
            Math.min(
                35,
                Math.round(noiseFloor*3+5)
            )
        );

        let lines=[
            `Ločljivost: ${f.width} × ${f.height}`,
            `FPS: ${measuredFPS.toFixed(1)}`,
            `Gibanje: ${(motion.ratio*100).toFixed(2)} %`,
            `Šum: ${motion.mean.toFixed(2)}`,
            `Prag: ${threshold}`,
            `Mirne slike: ${quietFrames}`
        ];

        $("debugText").textContent =
            lines.join("\n");

        if (!referenceReady) {
            detectionState("WAIT");

            const seconds=Math.max(
                0,
                Math.ceil(
                    (warmupUntil-now)/1000
                )
            );

            $("debugText").textContent +=
                `\nČakanje: ${seconds} s`;

            if (
                now>=warmupUntil &&
                quietFrames>=5
            ) {
                detectionReference=gray.slice();
                emptyReference=gray.slice();

                referenceReady=true;

                detectionState("READY");

                speak("Ready");
            }

            return;
        }

        if (pendingHit) {
            detectionState("HIT");
            return;
        }

        const diff=compareFrames(
            detectionReference,
            gray,
            threshold
        );

        $("debugText").textContent +=
            `\nSpremenjeni piksli: ${diff.changed}`+
            `\nSprememba: ${(diff.ratio*100).toFixed(2)} %`;

        if (
            waitingClear ||
            turnClosed ||
            players[current].bot
        ) {
            waitingClear=true;

            detectionState("CLEAR");

            const empty=compareFrames(
                emptyReference,
                gray,
                threshold
            );

            $("debugText").textContent +=
                `\nPrazna tarča: ${(empty.ratio*100).toFixed(2)} %`;

            if (
                empty.ratio<.0015 &&
                quietFrames>=3
            ) {
                clearFrames++;
            } else {
                clearFrames=0;
            }

            if (clearFrames>=5) {
                if (
                    turnClosed &&
                    !players[current].bot &&
                    !gameOver
                ) {
                    finishTurn();
                }

                if (
                    !players[current].bot &&
                    !turnClosed &&
                    !gameOver
                ) {
                    detectionReference=gray.slice();
                    emptyReference=gray.slice();

                    waitingClear=false;
                    clearFrames=0;
                    stableCount=0;
                    detectionStarted=0;

                    detectionState("READY");

                    speak("Ready");
                }
            }

            return;
        }

        if (rejectedHit) {
            if (diff.ratio<.0002) {
                rejectedHit=false;
            } else {
                detectionState("REMOVE");
                return;
            }
        }

        const clean=cleanMask(
            diff.binary,
            f.width,
            f.height
        );

        showMask(
            clean,
            f.width,
            f.height
        );

        if (quietFrames<3) {
            stableCount=0;
            stableHit=null;

            detectionState("MOTION");

            $("debugText").textContent +=
                "\nČakam, da se kamera umiri.";

            return;
        }

        if (diff.ratio>.18) {
            detectionState("ALIGN");

            $("debugText").textContent +=
                "\nVelika sprememba slike. " +
                "Preveri položaj kamere.";

            return;
        }

        if (diff.changed<8) {
            stableCount=0;
            stableHit=null;
            detectionStarted=0;

            detectionState("READY");
            return;
        }

        if (!detectionStarted) {
            detectionStarted=now;
        }

        const components=findComponents(
            clean,
            f.width,
            f.height
        );

        const candidates=components
            .map(estimateTip)
            .filter(Boolean)
            .sort(
                (a,b)=>b.quality-a.quality
            );

        $("debugText").textContent +=
            `\nKomponente: ${components.length}`+
            `\nKandidati: ${candidates.length}`;

        const tip=candidates[0];

        if (!tip) {
            stableCount=0;
            stableHit=null;

            detectionState("SEARCH");
            return;
        }

        showMask(
            clean,
            f.width,
            f.height,
            tip
        );

        if (
            stableHit &&
            Math.hypot(
                stableHit.x-tip.x,
                stableHit.y-tip.y
            )<=6
        ) {
            stableCount++;
        } else {
            stableCount=1;
        }

        stableHit=tip;

        $("debugText").textContent +=
            `\nStabilnost: ${stableCount}/3`+
            `\nOcena konice: ${Math.round(tip.confidence*100)} %`+
            `\nPredlagan zadetek: ${tip.score.label}`;

        if (stableCount<3) {
            detectionState("VERIFY");
            return;
        }

        pendingHit={
            ...tip,
            frame:gray.slice(),
            player:current,
            turn:turnDarts.length
        };

        $("detectedHit").textContent =
            `${tip.score.label} = ${tip.score.value}`;

        $("detectTime").textContent =
            Math.round(
                performance.now()-detectionStarted
            )+" ms";

        detectionState("HIT");

        if (
            $("autoConfirm").checked &&
            tip.confidence>=.8 &&
            candidates.length===1
        ) {
            confirmHit();
        } else {
            speak("Check score");
        }

    } catch(e) {
        stopDetection();

        detectionState("ERROR");

        $("debugText").textContent=e.message;

    } finally {
        if (detectionRunning) {
            detectionTimer=setTimeout(
                detectionLoop,
                Math.max(
                    30,
                    150-(performance.now()-now)
                )
            );
        }
    }
}

function correctHit(x,y) {
    if (!pendingHit) return;

    const score=scorePosition(x,y);

    if (!score) return;

    pendingHit.x=x;
    pendingHit.y=y;
    pendingHit.score=score;

    $("detectedHit").textContent =
        `${score.label} = ${score.value}`;
}

function confirmHit() {
    if (!pendingHit) return;

    if (
        pendingHit.player!==current ||
        pendingHit.turn!==turnDarts.length
    ) {
        stopDetection();
        return;
    }

    const hit=pendingHit;

    if (!addHit(
        hit.score.n,
        hit.score.m
    )) {
        stopDetection();
        return;
    }

    detectionReference=hit.frame.slice();

    pendingHit=null;
    stableHit=null;
    stableCount=0;
    detectionStarted=0;
    quietFrames=0;

    waitingClear=turnClosed;
    clearFrames=0;

    detectionState(
        waitingClear?"CLEAR":"READY"
    );
}

function rejectHit() {
    if (!pendingHit) return;

    pendingHit=null;
    stableHit=null;
    stableCount=0;
    rejectedHit=true;

    $("detectedHit").textContent =
        "Odstrani zavrnjeno puščico.";

    detectionState("REMOVE");
}

document.addEventListener(
    "visibilitychange",
    ()=>{
        if (document.hidden) {
            stopDetection();
        }
    }
);
