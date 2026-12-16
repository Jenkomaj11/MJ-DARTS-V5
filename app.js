
/* MJ Darts v5.0 - Game Engine */

const $ = id => document.getElementById(id);

let players = [];
let current = 0;
let turnDarts = [];
let turnStart = 501;
let multiplier = 1;
let gameOver = true;
let turnClosed = false;
let busted = false;
let botTimer = null;
let gameToken = 0;

const sectors = [
    20, 1, 18, 4, 13,
    6, 10, 15, 2, 17,
    3, 19, 7, 16, 8,
    11, 14, 9, 12, 5
];

for (let i = 1; i <= 10; i++) {
    const option = document.createElement('option');
    option.value = i;
    option.textContent = `Level ${i}`;
    $('botLevel').appendChild(option);
}

$('botLevel').value = 3;

for (let i = 1; i <= 20; i++) {
    const button = document.createElement('button');
    button.textContent = i;
    button.onclick = () => addHit(i, multiplier);
    $('numberPad').appendChild(button);
}

function speak(text) {
    if (!$('voice').checked) return;
    if (!window.speechSynthesis) return;

    const msg = new SpeechSynthesisUtterance(text);
    msg.lang = 'en-GB';
    speechSynthesis.speak(msg);
}

function newGame() {
    clearTimeout(botTimer);
    gameToken++;

    if (typeof stopDetection === 'function') {
        stopDetection();
    }

    const start = Number($('startPoints').value);
    const bot = $('gameMode').value === 'bot';

    players = [
        {
            name: $('playerName').value || 'Maj',
            score: start,
            bot: false,
            thrown: 0,
            scored: 0,
            best: 0
        },
        {
            name: bot
                ? 'BOT ' + $('botLevel').value
                : $('opponentName').value || 'Igralec 2',
            score: start,
            bot,
            thrown: 0,
            scored: 0,
            best: 0
        }
    ];

    current = 0;
    turnDarts = [];
    turnStart = start;
    gameOver = false;
    turnClosed = false;
    busted = false;

    renderGame();
}

function setMultiplier(m) {
    multiplier = m;

    $('multiplierInfo').textContent =
        ['', 'Single', 'Double', 'Triple'][m];
}

function hitLabel(n, m) {
    if (!n) return 'MISS';
    if (n === 25) return m === 2 ? 'BULL' : '25';

    return ['', 'S', 'D', 'T'][m] + n;
}

function addHit(n, m, fromBot = false) {
    if (
        gameOver ||
        turnClosed ||
        !players.length ||
        turnDarts.length >= 3
    ) return false;

    if (players[current].bot && !fromBot) {
        return false;
    }

    if (
        !Number.isInteger(n) ||
        ![1, 2, 3].includes(m) ||
        n < 0 ||
        (n > 20 && n !== 25) ||
        (n === 25 && m === 3)
    ) return false;

    const p = players[current];
    const value = n * m;
    const remaining = p.score - value;
    const double = $('doubleOut').checked;

    turnDarts.push({
        n,
        m,
        value,
        label: hitLabel(n, m)
    });

    busted =
        remaining < 0 ||
        (double && remaining === 1) ||
        (double && remaining === 0 && m !== 2);

    if (busted) {
        p.score = turnStart;
        turnClosed = true;
        speak('Bust');
    } else {
        p.score = remaining;

        if (remaining === 0) {
            turnClosed = true;
            gameOver = true;
            recordTurn();
            speak('Game shot');
        } else if (turnDarts.length === 3) {
            turnClosed = true;
            speak(String(turnStart - p.score));
        }
    }

    renderGame();

    return true;
}

function undoDart() {
    if (!turnDarts.length || gameOver) return;
    if (players[current].bot) return;

    turnDarts.pop();

    players[current].score =
        turnStart -
        turnDarts.reduce((a, d) => a + d.value, 0);

    busted = false;
    turnClosed = false;

    if (typeof stopDetection === 'function') {
        stopDetection();
    }

    renderGame();
}

function recordTurn() {
    const p = players[current];
    const points = turnStart - p.score;

    p.thrown += turnDarts.length;
    p.scored += points;
    p.best = Math.max(p.best, points);
}

function finishTurn(fromBot = false) {
    if (gameOver || !players.length) return;
    if (players[current].bot && !fromBot) return;

    recordTurn();

    current = (current + 1) % players.length;

    turnDarts = [];
    turnStart = players[current].score;
    turnClosed = false;
    busted = false;

    renderGame();

    if (players[current].bot) {
        runBot();
    }
}

function checkoutOptions(score) {
    const hits = [];

    for (let n = 1; n <= 20; n++) {
        for (let m = 1; m <= 3; m++) {
            hits.push({
                n, m,
                value: n * m,
                label: hitLabel(n, m)
            });
        }
    }

    hits.push({n:25,m:1,value:25,label:'25'});
    hits.push({n:25,m:2,value:50,label:'BULL'});

    hits.sort((a,b) => b.value - a.value);

    const doubles = hits.filter(h => h.m === 2);

    for (const d of doubles) {
        if (d.value === score) return [d];
    }

    for (const a of hits) {
        for (const d of doubles) {
            if (a.value + d.value === score) {
                return [a,d];
            }
        }
    }

    for (const a of hits) {
        for (const b of hits) {
            for (const d of doubles) {
                if (a.value+b.value+d.value === score) {
                    return [a,b,d];
                }
            }
        }
    }

    return [];
}

function botHit() {
    const level = Number($('botLevel').value);
    const score = players[current].score;

    const route = checkoutOptions(score);

    if (route.length && route.length <= 3-turnDarts.length) {
        if (Math.random() < .12 + level * .075) {
            return route[0];
        }
    }

    const r = Math.random();

    if (r < .025 + level * .055) {
        return {n:20,m:3};
    }

    if (r < .35 + level * .055) {
        return {n:20,m:1};
    }

    const values = [1,5,12,18,9,20,0];

    return {
        n: values[Math.floor(Math.random()*values.length)],
        m: 1
    };
}

function runBot() {
    const token = gameToken;

    function throwNext() {
        if (
            token !== gameToken ||
            gameOver ||
            !players[current].bot
        ) return;

        if (turnClosed) {
            botTimer = setTimeout(
                () => finishTurn(true), 700
            );
            return;
        }

        const hit = botHit();

        addHit(hit.n, hit.m, true);

        if (!gameOver) {
            botTimer = setTimeout(throwNext, 650);
        }
    }

    botTimer = setTimeout(throwNext, 800);
}

function renderGame() {
    const board = $('scoreboard');
    board.replaceChildren();

    players.forEach((p,i) => {
        const card = document.createElement('div');
        card.className =
            'player' + (i===current ? ' active' : '');

        const name = document.createElement('div');
        name.textContent = p.name;

        const score = document.createElement('strong');
        score.textContent = p.score;

        const average = document.createElement('small');

        average.textContent = 'AVG ' + (
            p.thrown
                ? (p.scored/p.thrown*3).toFixed(2)
                : '0.00'
        );

        card.append(name,score,average);
        board.appendChild(card);
    });

    if (!players.length) return;

    $('turnInfo').textContent = gameOver
        ? 'Zmagovalec: ' + players[current].name
        : busted
        ? 'BUST – končaj potezo'
        : turnClosed
        ? 'Končaj potezo'
        : 'Na potezi: ' + players[current].name;

    $('dartSlots').replaceChildren();

    for (let i=0;i<3;i++) {
        const span = document.createElement('span');

        span.textContent =
            turnDarts[i]?.label || '–';

        $('dartSlots').appendChild(span);
    }

    $('turnTotal').textContent =
        turnStart - players[current].score;

    const score = players[current].score;

    const route =
        !gameOver && score > 1 && score <= 170
            ? checkoutOptions(score)
            : [];

    $('checkout').textContent = route.length
        ? 'Checkout: ' + route.map(h=>h.label).join(' → ')
        : '';

    $('statistics').replaceChildren();

    for (const p of players) {
        const line = document.createElement('p');

        line.textContent =
            `${p.name} | Puščice: ${p.thrown}` +
            ` | Najboljši met: ${p.best}` +
            ` | Povprečje: ${
                p.thrown
                    ? (p.scored/p.thrown*3).toFixed(2)
                    : '0.00'
            }`;

        $('statistics').appendChild(line);
    }
}

newGame();
