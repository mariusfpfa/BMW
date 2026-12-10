// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * Green Light - the traffic light ahead on the instrument cluster and the head-up display while the car waits at it,
 * and "GO" with BMW's gong when it turns green after red. An app of its own (id mariusfpfa_green_light), beside Robert
 * Nisipeanu's Maps on cluster: it draws through the cluster-render that app installed and changes nothing of it.
 *
 * Runs from the head unit's start (app.json "autostart"): service.js. The screen shows what it found and has a test.
 */
const mgu = require('./kit/mgu');
const G = require('./kit/gauges');
const { Canvas } = require('./kit/canvas');
const { createService } = require('./service');

const W = 1600, H = 520;
const GREEN = '#25e05a', RED = '#ff3b30', AMBER = '#ffb020';
const LAMPS = [[RED, '#4a1414'], [AMBER, '#4a3e10'], [GREEN, '#123d1f']];
const LIT = { red: [0], redyellow: [0, 1], yellow: [1], green: [2] };

async function background(bg) {
    return createService({ signals: bg.signals, log: bg.log, settings: bg.settings, dataDir: bg.dataDir, onPanic: bg.onPanic,
        canvas: (w, h) => new Canvas(w, h) });
}

/* Words for the screen. */
function cameraWords(s) {
    if (s.camera) return ['Found', GREEN];
    if (s.display) return ['Not reporting (BMW\'s light display is used)', AMBER];
    return s.found === false ? ['Not found (30 s)', RED] : ['Looking...', null];
}
function codesWords(s) {
    if (s.codes === 'a') return 'Green 3 (set)';
    if (s.codes === 'b') return 'Green 2, red 0 (set)';
    const l = s.learned;
    if (!l || l.green === null) return 'Learning: stop at a red light, then drive off on green';
    return 'Learned: green ' + l.green + (l.red.length ? ', red ' + l.red.join(' ') : '') + (l.yellow.length ? ', red-yellow ' + l.yellow.join(' ') : '');
}
const lightWords = (l) => !l ? 'None' : (l.colour === 'redyellow' ? 'Red and yellow' : l.colour[0].toUpperCase() + l.colour.slice(1)) + (l.go ? ', GO' : '');

function drawLight(cv, x, y, w, h, light) {
    const lit = (light && LIT[light.colour]) || [], r = w * 0.33, step = h / 3;
    cv.roundRect(x, y, w, h, w * 0.3, '#0b0f14');
    LAMPS.forEach((c, i) => cv.circle(x + w / 2, y + step * i + step / 2, r, lit.indexOf(i) >= 0 ? c[0] : c[1]));
    if (light && light.go) cv.text('GO', x + w / 2, y + h + 52, 44, GREEN, { font: 'bold', align: 'center', literal: true });
}

mgu.run({
    background,
    async start(ctx) {
        const { ui } = ctx;
        // The service is made at the start in the background (impl.background). Without it the kit is in safe mode
        // (failed starts in a row: no background work) or the start failed: the screen says so and runs nothing.
        const svc = ctx.background || null;
        let notice = '', noticeUntil = 0;

        async function idle() {
            const t = ctx.theme(), cv = ctx.canvas(W, H).clear(t.bg);
            G.frame(cv, t, ['Green light'], 0, [{ text: 'Not running', color: RED }]);
            G.panel(cv, t, 24, 54, 1552, 458, 'The green light is not running');
            cv.text('It did not start with the head unit: the app is in safe mode after failed starts, or its start failed.', 54, 150, 24, t.text);
            cv.text('Restart the head unit. If this stays, save the app\'s log and report it.', 54, 196, 24, t.dim);
            await ui.image('MAIN_GFX', cv);
        }
        if (!svc) {
            ui.onClick('BTN_TEST', () => {});
            ctx.loop('MAIN', 1, idle);
            return;
        }

        async function render() {
            const t = ctx.theme(), cv = ctx.canvas(W, H).clear(t.bg), s = svc.status(), ov = s.overlay;
            G.frame(cv, t, ['Green light'], 0, [s.paused ? { text: 'Stopped', color: RED } : s.testing ? { text: 'Test', color: AMBER } : null]);
            G.panel(cv, t, 24, 54, 360, 458, 'Now');
            drawLight(cv, 144, 110, 120, 300, s.light);
            cv.text(lightWords(s.light), 204, 492, 22, t.dim, { align: 'center' });
            G.panel(cv, t, 404, 54, 1172, 458, 'What the app sees');
            const cam = cameraWords(s);
            const kmh = typeof s.speed === 'number' ? Math.round(s.speed) + ' km/h' : 'unknown';
            G.table(cv, t, 428, 108, 1124, [{ label: '', w: 380 }, { label: '', w: 744 }], [
                ['Front camera\'s traffic lights', { text: cam[0], color: cam[1] || t.text }],
                ['BMW\'s traffic-light display', s.display ? 'Available' : 'Not available'],
                ['Camera colour codes', codesWords(s)],
                ['Codes seen since start', s.seen.length ? s.seen.join(' ') : '-'],
                ['Speed', kmh + ' (shows at 10 km/h or less)'],
                ['On the cluster / HUD', (ctx.settings.get('showCluster') !== false ? ov.cluster : 'switched off') + ' / ' + (ctx.settings.get('showHud') !== false ? ov.hud : 'switched off')],
                ['Renderer (cluster-render)', ov.renderer],
            ], { rowH: 50, size: 21 });
            if (Date.now() < noticeUntil) { cv.roundRect(430, 430, 740, 64, 18, '#171f29ee'); cv.text(notice, 800, 471, 22, t.text, { align: 'center' }); }
            await ui.image('MAIN_GFX', cv);
        }

        ui.onClick('BTN_TEST', () => {
            const no = svc.test();
            notice = no || 'Test: red, then green with GO and the gong';
            noticeUntil = Date.now() + (no ? 3500 : 6500);
        });
        if (ctx.onTab) ctx.onTab(() => {});
        ctx.loop('MAIN', 2, render);
    },
});
