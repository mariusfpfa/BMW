// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * Green Light - the traffic light ahead on the instrument cluster and the head-up display while the car waits at it,
 * and "GO" with BMW's gong when it turns green after red. An app of its own (id mariusfpfa_green_light), beside Robert
 * Nisipeanu's Maps on cluster: it draws through the cluster-render that app installed and changes nothing of it.
 *
 * Runs from the head unit's start (app.json "autostart"): service.js. The screen shows what it found and has a test;
 * the Gong sounds page (GONGS) lists what the car's gong player takes and plays one sound at a time while parked.
 */
const mgu = require('./kit/mgu');
const G = require('./kit/gauges');
const { Canvas } = require('./kit/canvas');
const { createService } = require('./service');
const gongs = require('./gongs');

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
const cut = (s, n) => (s.length > n ? s.slice(0, n - 3) + '...' : s);
/* The last gong try in words, with its colour. */
function triedWords(g) {
    const l = g.last;
    if (!l) return ['Each button plays one sound, once', null];
    const what = 'Sound ' + gongs.label(g.desc, l.sel, 'identifier') + ', ' + gongs.label(g.desc, l.sel, 'type');
    if (l.ok) return [cut(what + ': the car took it', 52), GREEN];
    if (l.timedOut) return [cut(what + ': no answer (it may have played)', 52), AMBER];
    return [cut('Refused: ' + l.error, 52), RED];
}
/* The gong player's last answer, as it came. */
function heardWords(g) {
    if (!g.reachable) return 'Gong player: not reachable';
    if (g.up === false) return 'Gong player: not available now';
    if (!g.heard) return 'Gong player: nothing heard back yet';
    let v;
    try { v = JSON.stringify(g.heard.value); } catch (e) { v = String(g.heard.value); }
    return cut('Gong player said: ' + v, 62);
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

        const idle = (screen) => async function () {
            const t = ctx.theme(), cv = ctx.canvas(W, H).clear(t.bg);
            G.frame(cv, t, ['Green light'], 0, [{ text: 'Not running', color: RED }]);
            G.panel(cv, t, 24, 54, 1552, 458, 'The green light is not running');
            cv.text('It did not start with the head unit: the app is in safe mode after failed starts, or its start failed.', 54, 150, 24, t.text);
            cv.text('Restart the head unit. If this stays, save the app\'s log and report it.', 54, 196, 24, t.dim);
            await ui.image(screen + '_GFX', cv);
        };
        if (!svc) {
            ['BTN_TEST', 'BTN_G_PLAY', 'BTN_G_NEXT', 'BTN_G_PREV', 'BTN_G_TYPE'].forEach((b) => ui.onClick(b, () => {}));
            ui.onClick('BTN_GONGS', () => ui.open('GONGS'));
            ctx.loop('MAIN', 1, idle('MAIN'));
            ctx.loop('GONGS', 1, idle('GONGS'));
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

        // the Gong sounds page: what the car's gong request takes, left; the sound chosen and the last try, right
        async function renderGongs() {
            const t = ctx.theme(), cv = ctx.canvas(W, H).clear(t.bg), g = svc.gongs(), s = svc.status();
            G.frame(cv, t, ['Gong sounds'], 0, [s.paused ? { text: 'Stopped', color: RED } : g.busy ? { text: 'Asking', color: AMBER } : null]);
            G.panel(cv, t, 24, 54, 920, 458, 'What your car\'s gong request takes');
            if (!g.fields.length) cv.text(g.why || 'Not known', 54, 150, 22, t.dim);
            else {
                const rows = g.fields.slice(0, 9), rowH = Math.min(50, Math.floor(392 / rows.length));
                G.table(cv, t, 48, 108, 872, [{ label: '', w: 190 }, { label: '', w: 682 }],
                    rows.map((f) => [f.name, f.name === 'duration' && f.values ? cut(gongs.takes(f, 200), 44) + '  (always ' + gongs.ONCE + ')' : gongs.takes(f, 66)]),
                    { rowH, size: 20 });
            }
            G.panel(cv, t, 964, 54, 612, 458, 'Try a sound');
            if (!g.ok) {
                cv.text(cut(g.why || 'Not known', 46), 990, 150, 22, t.text);
                cv.text('Nothing can be played from this page.', 990, 190, 20, t.dim);
            } else {
                cv.text('Sound number', 990, 142, 20, t.dim);
                cv.text(gongs.label(g.desc, g.sel, 'identifier'), 1550, 144, 28, t.text, { font: 'bold', align: 'right' });
                cv.text('Type', 990, 182, 20, t.dim);
                cv.text(cut(gongs.label(g.desc, g.sel, 'type'), 30), 1550, 184, 28, t.text, { font: 'bold', align: 'right' });
                // the list the buttons step through: the sound numbers' names if the car names them, else the types
                const dial = ['identifier', 'type'].filter((n) => { const f = gongs.field(g.desc, n); return f && f.values && f.values.length; })[0];
                if (dial) {
                    const f = gongs.field(g.desc, dial), names = f.values.map((v) => v[0]), at = Math.max(0, names.indexOf(g.sel[dial]));
                    const first = Math.max(0, Math.min(at - 2, f.values.length - 6));
                    cv.text((dial === 'type' ? 'Types' : 'Sounds') + ' (' + f.values.length + ')', 990, 222, 20, t.dim);
                    f.values.slice(first, first + 6).forEach((v, i) => {
                        const y = 232 + i * 30, here = first + i === at;
                        if (here) cv.roundRect(984, y, 572, 28, 8, '#25e05a33');
                        cv.text((here ? '> ' : '  ') + cut(v[0], 34), 996, y + 21, 20, here ? t.text : t.dim);
                        cv.text(String(v[1]), 1546, y + 21, 20, here ? t.text : t.dim, { align: 'right' });
                    });
                } else cv.text('Next / Previous: the sound number up or down by one', 990, 232, 18, t.dim);
                const tried = triedWords(g);
                cv.text(tried[0], 990, 450, 21, tried[1] || t.dim);
                cv.text(heardWords(g), 990, 486, 18, t.dim);
            }
            if (Date.now() < noticeUntil) { cv.roundRect(430, 430, 740, 64, 18, '#171f29ee'); cv.text(notice, 800, 471, 22, t.text, { align: 'center' }); }
            await ui.image('GONGS_GFX', cv);
        }
        const say = (no) => { if (no) { notice = no; noticeUntil = Date.now() + 3500; } };

        ui.onClick('BTN_TEST', () => {
            const no = svc.test();
            notice = no || 'Test: red, then green with GO and the gong';
            noticeUntil = Date.now() + (no ? 3500 : 6500);
        });
        ui.onClick('BTN_GONGS', () => ui.open('GONGS'));
        ui.onClick('BTN_G_PLAY', () => say(svc.gongTry(null)));
        ui.onClick('BTN_G_NEXT', () => say(svc.gongTry('identifier', 1)));
        ui.onClick('BTN_G_PREV', () => say(svc.gongTry('identifier', -1)));
        ui.onClick('BTN_G_TYPE', () => say(svc.gongTry('type', 1)));
        if (ctx.onTab) ctx.onTab(() => {});
        ctx.loop('MAIN', 2, render);
        ctx.loop('GONGS', 2, renderGongs);
    },
});
