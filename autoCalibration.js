
/* MJ DARTS v5.1 - AUTO CALIBRATION */

let autoCalibrationBusy = false;

const autoButton = document.createElement("button");

autoButton.textContent = "AUTO CALIBRATION";
autoButton.className = "primary";
autoButton.onclick = autoCalibrate;

$("calibrationInfo").before(autoButton);

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function colorType(r, g, b) {
    if (
        r > 45 &&
        r > g * 1.35 &&
        r > b * 1.25
    ) return 1;

    if (
        g > 40 &&
        g > r * 1.15 &&
        g > b * 1.12
    ) return 2;

    return 0;
}

function solveEllipse(points) {
    const A = Array.from(
        {length: 5},
        () => Array(5).fill(0)
    );

    const B = Array(5).fill(0);

    for (const p of points) {
        const v = [
            p.x * p.x,
            p.x * p.y,
            p.y * p.y,
            p.x,
            p.y
        ];

        for (let i = 0; i < 5; i++) {
            B[i] += v[i];

            for (let j = 0; j < 5; j++) {
                A[i][j] += v[i] * v[j];
            }
        }
    }

    return solveLinear(A, B);
}

function ellipseGeometry(h) {
    const [a,b,c,d,e] = h;

    const det = 4*a*c-b*b;

    if (det <= 0) return null;

    const x = (b*e-2*c*d)/det;
    const y = (b*d-2*a*e)/det;

    const k =
        1-a*x*x-b*x*y-c*y*y-d*x-e*y;

    const angle = .5*Math.atan2(b,a-c);

    const co = Math.cos(angle);
    const si = Math.sin(angle);

    const l1 =
        a*co*co+b*co*si+c*si*si;

    const l2 =
        a*si*si-b*co*si+c*co*co;

    const r1 = Math.sqrt(k/l1);
    const r2 = Math.sqrt(k/l2);

    if (
        !Number.isFinite(r1) ||
        !Number.isFinite(r2)
    ) return null;

    return {x,y,r1,r2,angle};
}

function ellipseRadius(p, el) {
    const dx = p.x-el.x;
    const dy = p.y-el.y;

    const c = Math.cos(el.angle);
    const s = Math.sin(el.angle);

    return Math.hypot(
        (dx*c+dy*s)/el.r1,
        (-dx*s+dy*c)/el.r2
    );
}

function findBoard(frame) {
    const w = frame.width;
    const h = frame.height;
    const scale = Math.max(w,h);

    const points = [];

    for (let y=2; y<h-2; y+=2) {
        for (let x=2; x<w-2; x+=2) {
            const i = (y*w+x)*4;

            const type = colorType(
                frame.data[i],
                frame.data[i+1],
                frame.data[i+2]
            );

            if (type) {
                points.push({
                    x:(x-w/2)/scale,
                    y:(y-h/2)/scale,
                    type
                });
            }
        }
    }

    if (points.length < 150) {
        throw Error(
            "Premalo vidnih rdečih in zelenih polj."
        );
    }

    let best = null;
    let bestScore = 0;

    for (let attempt=0; attempt<220; attempt++) {
        const sample = [];

        for (let j=0; j<8; j++) {
            sample.push(
                points[
                    Math.floor(Math.random()*points.length)
                ]
            );
        }

        let el;

        try {
            el = ellipseGeometry(
                solveEllipse(sample)
            );
        } catch {
            continue;
        }

        if (!el) continue;

        const min = Math.min(el.r1,el.r2);
        const max = Math.max(el.r1,el.r2);

        if (
            min < .09 ||
            max > .65 ||
            min/max < .45 ||
            Math.abs(el.x) > .4 ||
            Math.abs(el.y) > .4
        ) continue;

        let outer = 0;
        let inside = 0;

        const coverage = new Set();

        for (let i=0; i<points.length; i+=3) {
            const p = points[i];
            const r = ellipseRadius(p,el);

            if (r > .94 && r < 1.06) {
                outer++;

                const a = Math.atan2(
                    p.y-el.y,
                    p.x-el.x
                );

                coverage.add(
                    Math.floor((a+Math.PI)*12/Math.PI)
                );
            }

            if (r > .56 && r < .67) inside++;
        }

        if (coverage.size < 16) continue;

        const score =
            outer + inside*.7 + coverage.size*8;

        if (score > bestScore) {
            bestScore = score;
            best = el;
        }
    }

    if (!best) {
        throw Error(
            "Tarče ni bilo mogoče zanesljivo najti."
        );
    }

    const outerPoints = points.filter(p => {
        const r = ellipseRadius(p,best);
        return r > .94 && r < 1.06;
    });

    try {
        const refined = ellipseGeometry(
            solveEllipse(outerPoints)
        );

        if (refined) best = refined;
    } catch {}

    function edge(angle) {
        const dx = Math.cos(angle);
        const dy = Math.sin(angle);

        const c = Math.cos(best.angle);
        const s = Math.sin(best.angle);

        const u = dx*c+dy*s;
        const v = -dx*s+dy*c;

        const r = 1.024/Math.hypot(
            u/best.r1,
            v/best.r2
        );

        return {
            x:(best.x+dx*r)*scale+w/2,
            y:(best.y+dy*r)*scale+h/2
        };
    }

    const center = {
        x:best.x*scale+w/2,
        y:best.y*scale+h/2
    };

    return [
        center,
        edge(-Math.PI/2),
        edge(0),
        edge(Math.PI/2),
        edge(Math.PI)
    ];
}

async function autoCalibrate() {
    if (autoCalibrationBusy) return;

    if (!cameraStream) {
        $("calibrationInfo").textContent =
            "Najprej vklopi kamero.";
        return;
    }

    autoCalibrationBusy = true;
    autoButton.disabled = true;

    stopDetection();

    try {
        const revision = cameraRevision;

        $("calibrationInfo").textContent =
            "Umakni roke. Čakam 4 sekunde.";

        await sleep(4000);

        if (revision !== cameraRevision) {
            throw Error("Kamera ali zoom sta se spremenila.");
        }

        $("calibrationInfo").textContent =
            "Samodejno iščem tarčo ...";

        await sleep(100);

        const frame = captureFrame();

        if (!frame) {
            throw Error("Kamera ni pripravljena.");
        }

        calibrationPoints = findBoard(frame);

        saveCalibration();

        if (!boardMatrix) {
            throw Error("Kalibracija ni uspela.");
        }

        $("calibrationInfo").textContent =
            "Samodejna kalibracija pripravljena. " +
            "Preveri modro mrežo in položaj sektorja 20.";

        speak("Calibration ready");

    } catch (e) {
        boardMatrix = null;

        $("calibrationInfo").textContent =
            e.message + " Uporabi ročno kalibracijo.";

    } finally {
        autoCalibrationBusy = false;
        autoButton.disabled = false;
    }
}
