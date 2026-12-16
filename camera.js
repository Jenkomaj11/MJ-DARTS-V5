
/* MJ Darts v5.0 - Camera & Calibration */

const video = $('video');
const cameraCanvas = $('cameraCanvas');
const cameraCtx = cameraCanvas.getContext('2d');

const frameCanvas = document.createElement('canvas');

const frameCtx = frameCanvas.getContext('2d', {
    willReadFrequently: true
});

let cameraStream = null;
let cameraAnimation = 0;
let calibrationPoints = [];
let calibrating = false;
let boardMatrix = null;
let cameraRevision = 0;

const calibrationNames = [
    'Sredina BULL',
    'Zunanji rob DOUBLE 20',
    'Zunanji rob DOUBLE 6',
    'Zunanji rob DOUBLE 3',
    'Zunanji rob DOUBLE 11'
];

async function startCamera() {
    stopCamera();

    try {
        cameraStream =
            await navigator.mediaDevices.getUserMedia({
                audio: false,
                video: {
                    facingMode: {
                        ideal: 'environment'
                    },
                    width: {ideal:3840},
                    height: {ideal:2160},
                    frameRate: {ideal:30}
                }
            });

        video.srcObject = cameraStream;

        await video.play();

        $('cameraStatus').textContent =
            `Kamera: ${video.videoWidth} × ${video.videoHeight}`;

        cameraLoop();

    } catch (e) {
        $('cameraStatus').textContent =
            'Napaka kamere: ' + e.message;
    }
}

function stopCamera() {
    if (typeof stopDetection === 'function') {
        stopDetection();
    }

    cancelAnimationFrame(cameraAnimation);

    if (cameraStream) {
        cameraStream.getTracks().forEach(t=>t.stop());
    }

    cameraStream = null;
    video.srcObject = null;

    boardMatrix = null;
    calibrationPoints = [];
    cameraRevision++;

    $('cameraStatus').textContent =
        'Kamera ni povezana.';
}

function captureFrame() {
    if (!cameraStream || video.readyState < 2) {
        return null;
    }

    const z = Number($('zoom').value);

    const sw = video.videoWidth / z;
    const sh = video.videoHeight / z;

    const sx = (video.videoWidth-sw)/2;
    const sy = (video.videoHeight-sh)/2;

    const k = Math.min(
        1, 960 / Math.max(sw,sh)
    );

    const w = Math.max(1,Math.round(sw*k));
    const h = Math.max(1,Math.round(sh*k));

    if (
        frameCanvas.width !== w ||
        frameCanvas.height !== h
    ) {
        frameCanvas.width = w;
        frameCanvas.height = h;
    }

    frameCtx.drawImage(
        video,
        sx,sy,sw,sh,
        0,0,w,h
    );

    return frameCtx.getImageData(0,0,w,h);
}

function cameraLoop() {
    if (!cameraStream) return;

    const f = captureFrame();

    if (f) {
        if (
            cameraCanvas.width !== f.width ||
            cameraCanvas.height !== f.height
        ) {
            cameraCanvas.width = f.width;
            cameraCanvas.height = f.height;
        }

        cameraCtx.drawImage(frameCanvas,0,0);

        drawCalibration();

        if (
            typeof pendingHit !== 'undefined' &&
            pendingHit
        ) {
            cameraCtx.strokeStyle = '#22ff66';
            cameraCtx.lineWidth = 3;

            cameraCtx.beginPath();
            cameraCtx.arc(
                pendingHit.x,
                pendingHit.y,
                8,0,Math.PI*2
            );
            cameraCtx.stroke();
        }
    }

    cameraAnimation =
        requestAnimationFrame(cameraLoop);
}

$('zoom').addEventListener('input',()=>{
    $('zoomValue').textContent =
        Number($('zoom').value).toFixed(1);

    boardMatrix = null;
    calibrationPoints = [];
    cameraRevision++;

    $('calibrationInfo').textContent =
        'Zoom spremenjen. Ponovno kalibriraj.';

    if (typeof stopDetection === 'function') {
        stopDetection();
    }
});

$('boardType').addEventListener('change',()=>{
    boardMatrix = null;
    calibrationPoints = [];
    cameraRevision++;

    $('calibrationInfo').textContent =
        'Profil spremenjen. Ponovno kalibriraj.';

    if (typeof stopDetection === 'function') {
        stopDetection();
    }
});

function beginCalibration() {
    if (!cameraStream) return;

    if (typeof stopDetection === 'function') {
        stopDetection();
    }

    calibrationPoints = [];
    boardMatrix = null;
    calibrating = true;
    cameraRevision++;

    $('calibrationInfo').textContent =
        'Pritisni: ' + calibrationNames[0];
}

cameraCanvas.addEventListener('pointerdown',e=>{
    const rect = cameraCanvas.getBoundingClientRect();

    const x = (e.clientX-rect.left) *
        cameraCanvas.width/rect.width;

    const y = (e.clientY-rect.top) *
        cameraCanvas.height/rect.height;

    if (calibrating) {
        if (calibrationPoints.length >= 5) return;

        calibrationPoints.push({x,y});

        $('calibrationInfo').textContent =
            calibrationPoints.length < 5
                ? 'Pritisni: ' +
                  calibrationNames[calibrationPoints.length]
                : 'Pritisni Shrani kalibracijo';

    } else if (
        typeof pendingHit !== 'undefined' &&
        pendingHit
    ) {
        correctHit(x,y);
    }
});

function undoCalibrationPoint() {
    if (!calibrating) return;

    calibrationPoints.pop();

    $('calibrationInfo').textContent =
        'Pritisni: ' +
        calibrationNames[calibrationPoints.length];
}

function solveLinear(a,b) {
    const n = b.length;

    for (let i=0;i<n;i++) {
        let pivot=i;

        for (let j=i+1;j<n;j++) {
            if (
                Math.abs(a[j][i]) >
                Math.abs(a[pivot][i])
            ) pivot=j;
        }

        [a[i],a[pivot]]=[a[pivot],a[i]];
        [b[i],b[pivot]]=[b[pivot],b[i]];

        const d=a[i][i];

        if (Math.abs(d)<1e-10) {
            throw Error('Neveljavne kalibracijske točke.');
        }

        for(let k=i;k<n;k++) a[i][k]/=d;

        b[i]/=d;

        for(let j=0;j<n;j++) {
            if(j===i) continue;

            const q=a[j][i];

            for(let k=i;k<n;k++) {
                a[j][k]-=q*a[i][k];
            }

            b[j]-=q*b[i];
        }
    }

    return b;
}

function homography(src,dst) {
    const a=[],b=[];

    for(let i=0;i<4;i++) {
        const {x,y}=src[i];
        const u=dst[i].x;
        const v=dst[i].y;

        a.push([x,y,1,0,0,0,-u*x,-u*y]);
        b.push(u);

        a.push([0,0,0,x,y,1,-v*x,-v*y]);
        b.push(v);
    }

    return solveLinear(a,b);
}

function project(h,x,y) {
    const d=h[6]*x+h[7]*y+1;

    return {
        x:(h[0]*x+h[1]*y+h[2])/d,
        y:(h[3]*x+h[4]*y+h[5])/d
    };
}

const boardCoordinates = [
    {x:0,y:-170},
    {x:170,y:0},
    {x:0,y:170},
    {x:-170,y:0}
];

let inverseBoardMatrix = null;

function saveCalibration() {
    if(calibrationPoints.length!==5) {
        $('calibrationInfo').textContent =
            'Potrebnih je vseh pet točk.';
        return;
    }

    try {
        const edges=calibrationPoints.slice(1);

        const h=homography(edges,boardCoordinates);

        const bull=project(
            h,
            calibrationPoints[0].x,
            calibrationPoints[0].y
        );

        const error=Math.hypot(bull.x,bull.y);

        if(!Number.isFinite(error)||error>15) {
            throw Error(
                'Preveliko odstopanje sredine. Ponovi kalibracijo.'
            );
        }

        boardMatrix=h;

        inverseBoardMatrix =
            homography(boardCoordinates,edges);

        calibrating=false;
        cameraRevision++;

        $('calibrationInfo').textContent =
            `Kalibracija aktivna. Odstopanje sredine: ${error.toFixed(1)} mm.`;

    } catch(e) {
        boardMatrix=null;
        $('calibrationInfo').textContent=e.message;
    }
}

function boardPosition(x,y) {
    if(!boardMatrix) return null;

    return project(boardMatrix,x,y);
}

function drawCalibration() {
    cameraCtx.fillStyle='#22ff66';

    calibrationPoints.forEach((p,i)=>{
        cameraCtx.beginPath();
        cameraCtx.arc(p.x,p.y,5,0,Math.PI*2);
        cameraCtx.fill();

        cameraCtx.fillText(
            String(i+1),p.x+8,p.y-8
        );
    });

    if(!boardMatrix||!inverseBoardMatrix) return;

    cameraCtx.strokeStyle='rgba(56,189,248,.65)';
    cameraCtx.lineWidth=1.5;

    for(const radius of [6.35,15.9,99,107,162,170]) {
        cameraCtx.beginPath();

        for(let i=0;i<=120;i++) {
            const a=i/120*Math.PI*2;

            const p=project(
                inverseBoardMatrix,
                Math.cos(a)*radius,
                Math.sin(a)*radius
            );

            if(i===0) cameraCtx.moveTo(p.x,p.y);
            else cameraCtx.lineTo(p.x,p.y);
        }

        cameraCtx.stroke();
    }

    for(let i=0;i<20;i++) {
        const a=(i*18-99)*Math.PI/180;

        const p=project(
            inverseBoardMatrix,
            Math.cos(a)*170,
            Math.sin(a)*170
        );

        const q=project(
            inverseBoardMatrix,
            Math.cos(a)*15.9,
            Math.sin(a)*15.9
        );

        cameraCtx.beginPath();
        cameraCtx.moveTo(q.x,q.y);
        cameraCtx.lineTo(p.x,p.y);
        cameraCtx.stroke();
    }
}

function scorePosition(x,y) {
    const p=boardPosition(x,y);

    if(!p) return null;

    const r=Math.hypot(p.x,p.y);

    let n=0,m=1;

    if(r<=6.35) {
        n=25;
        m=2;

    } else if(r<=15.9) {
        n=25;

    } else if(r<=170) {
        const angle=(
            Math.atan2(p.x,-p.y)*180/Math.PI+360
        )%360;

        n=sectors[Math.floor((angle+9)/18)%20];

        if(r>=162) m=2;
        else if(r>=99&&r<=107) m=3;
    }

    return {
        n,m,
        value:n*m,
        label:hitLabel(n,m)
    };
}
