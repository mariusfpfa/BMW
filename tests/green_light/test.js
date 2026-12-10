// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * apps/mariusfpfa_green_light, off the car:
 *   - green_light.js: "GO" for a green after a red while the car stands, from BMW's display or the camera, its codes
 *     learned (adapted from TheoneLT83/Cluster-apps tools/test_green_light.js), and the gong by name, else by number;
 *   - overlay.js: the light as alert layers on the cluster's map target and the HUD, against a stand-in client and
 *     against a stand-in cluster-render on a Unix socket (the real client and its messages);
 *   - service.js: the speed, the settings, Stop all and the test;
 *   - gongs.js, and the Gong sounds page's engine and service parts: what the car's gong request takes, trying a sound;
 *   - main.js: the screen draws, with the kit's runtime.
 *
 *   node tests/green_light/test.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const Module = require('module');

const ROOT = path.join(__dirname, '..', '..');
const APP = path.join(ROOT, 'apps', 'mariusfpfa_green_light');
const KIT = path.join(ROOT, 'kit', 'runtime');
const { GreenLight, foresightColour, gongForm, GONG_CALL, GONG_NUMBERS, GONG_REJECTS, QUIET_MS, LOOK_MS, GO_MS, RED_KEEP_MS, CAM_CONFIRM_MS, CAM_KEEP_MS,
    CAM_MIX_MS } = require(path.join(APP, 'green_light.js'));
const O = require(path.join(APP, 'overlay.js'));
const { createService, speedOf, SPEED_STALE_MS } = require(path.join(APP, 'service.js'));
const { Canvas } = require(path.join(KIT, 'canvas.js'));
const Gs = require(path.join(APP, 'gongs.js'));
const { GONG_HEARD } = require(path.join(APP, 'green_light.js'));

let checks = 0;
const eq = (got, want, msg) => { checks += 1; assert.deepStrictEqual(got, want, msg); };
const log = { info() {}, warn() {}, error() {} };
const name = (s) => (s ? s.colour + (s.go ? ' GO' : '') : 'none');
const tick = () => new Promise((r) => setImmediate(r));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function engine() {
    eq([foresightColour('AMPEL_ROT'), foresightColour(13), foresightColour('AMPEL_GELB'), foresightColour('AMPEL_GRUEN_PULSIEREND'),
        foresightColour('STOPPSCHILD'), foresightColour({ value: 15 }), foresightColour('12')],
        ['red', 'redyellow', 'yellow', 'green', null, 'green', 'red'], 'BMW\'s traffic-light events, as numbers, names, text or { value }');

    let t = 0, kmh = 0, foresight = null, camera = null;
    const gongs = [];
    const signals = {
        watch: async (i, inst, h) => { foresight = h.displayForesight; return {}; },
        proxy: async () => ({}),
        on: async (p, n, fn) => { camera = fn; },
        call: async (p, m, v) => { gongs.push([m, v.identifier, v.duration, v.type]); },
    };
    const g = new GreenLight({ signals, log, speed: () => kmh, now: () => t, codes: () => 'a' });
    const steady = (v) => { for (let i = 0; i * 100 <= CAM_CONFIRM_MS; i++) { if (i) t += 100; camera(v); } };
    const shown = [];
    g.on('show', (s) => shown.push(name(s)));
    await g.start();
    clearInterval(g.timer);
    eq(g.found(), null, 'just started: still looking for the camera');
    t += LOOK_MS + 1;
    eq(g.found(), false, 'nothing answered: no traffic-light camera');
    t -= LOOK_MS + 1;
    camera({ trafficLightID: 61, trafficLightColor: 13 });
    eq(shown, [], 'not yet driven since start: the camera\'s light left out');
    foresight({ dispForesightEvent: 'AMPEL_GRUEN' });
    eq([shown, gongs], [['green'], []], 'a green without a red: green, no GO');
    kmh = 30; t += 500; g.tick();
    eq(shown[shown.length - 1], 'none', 'over 10 km/h: gone');
    foresight({ dispForesightEvent: 'AMPEL_ROT' });
    eq(shown[shown.length - 1], 'none', 'a red seen at 30 km/h: nothing yet');
    kmh = 9; t += 500; g.tick();
    eq(shown[shown.length - 1], 'red', 'slowing to 9 km/h toward it: red');
    kmh = 0; t += 20000; foresight({ dispForesightEvent: 'AMPEL_ROT_GELB' });
    eq(shown[shown.length - 1], 'redyellow', 'red and yellow');
    foresight({ dispForesightEvent: 'AMPEL_GRUEN' });
    await tick();
    eq([shown.slice(-1), gongs], [['green GO'], [['requestGong', 208, 'SINGLE', 'SAMPLE_GONG']]], 'green after red: GO and the gong, by name');
    t += GO_MS + 1; kmh = 6; g.tick();
    eq(shown[shown.length - 1], 'green', 'rolling off at 6 km/h after the GO: green');
    kmh = 12; t += 500; g.tick();
    eq(shown[shown.length - 1], 'none', 'past 10 km/h: gone');
    t += 10001; g.tick(); kmh = 5; t += 500; g.tick();
    eq(shown[shown.length - 1], 'none', 'slow again after driving on: the passed light forgotten');
    t += QUIET_MS + 1; kmh = 0;
    camera({ trafficLightID: 4, trafficLightColor: { value: 1 } });
    eq(shown[shown.length - 1], 'none', 'the camera\'s red reported once: not yet');
    steady({ trafficLightID: 4, trafficLightColor: { value: 1 } }); camera({ trafficLightID: 4, trafficLightColor: 15 });
    eq(g.found(), true, 'the camera\'s lights came: found');
    eq(shown[shown.length - 1], 'red', 'the camera\'s red, confirmed');
    steady({ trafficLightID: 5, trafficLightColor: 3 });
    eq(shown[shown.length - 1], 'green GO', 'the camera\'s green: GO');
    t += GO_MS + 1; g.tick();
    steady({ trafficLightID: 8, trafficLightColor: 1 }); t += 1000; steady({ trafficLightID: 8, trafficLightColor: 3 });
    eq(shown.slice(-2), ['red', 'green'], 'within the quiet time: green without a second GO');
    t += QUIET_MS + 1; steady({ trafficLightID: 30, trafficLightColor: 3 });
    t += 500; camera({ trafficLightID: 31, trafficLightColor: 2 }); t += 500; g.tick();
    eq(shown[shown.length - 1], 'green GO', 'a non-green object right after the green (GO, a red before it) is another light: no flicker to red');
    t += CAM_MIX_MS + 1; steady({ trafficLightID: 31, trafficLightColor: 2 });
    eq(shown[shown.length - 1], 'red', 'a non-green that outlasts the green: red');
    kmh = 40; t += 100; steady({ trafficLightID: 11, trafficLightColor: 1 }); kmh = 0; t += 100; g.tick();
    eq(shown[shown.length - 1], 'red', 'a light the camera saw at 40 km/h does not count');
    t += CAM_KEEP_MS + 1; g.tick();
    eq(shown[shown.length - 1], 'none', 'the camera\'s light no longer reported: gone');
    kmh = null; t += 500; g.tick();
    eq(shown[shown.length - 1], 'none', 'no speed known: nothing');
    kmh = 0; t += RED_KEEP_MS + 1; g.tick();
    eq(shown[shown.length - 1], 'none', 'a light seen long ago: gone');
    g.stop();

    // the light ahead among several, by place
    {
        let t2 = 0, kmh2 = 0, cam2 = null;
        const sig2 = { watch: async () => ({}), proxy: async () => ({}), on: async (p, n, fn) => { cam2 = fn; }, call: async () => {} };
        const g2 = new GreenLight({ signals: sig2, log, speed: () => kmh2, now: () => t2, codes: () => 'a' });
        const seen2 = [];
        g2.on('show', (s) => seen2.push(name(s)));
        await g2.start(); clearInterval(g2.timer);
        kmh2 = 20; g2.tick(); kmh2 = 0;
        const lights = (ahead, other, arrow) => [
            { trafficLightID: 1, trafficLightColor: ahead, trafficLightPositionX: 25, trafficLightPositionY: -1.5, trafficLightArrow: 0 },
            { trafficLightID: 2, trafficLightColor: other, trafficLightPositionX: 24, trafficLightPositionY: 4, trafficLightArrow: 0 },
            { trafficLightID: 3, trafficLightColor: arrow, trafficLightPositionX: 25, trafficLightPositionY: -0.5, trafficLightArrow: 2 },
            { trafficLightID: 4, trafficLightColor: 3, trafficLightPositionX: 40, trafficLightPositionY: 30, trafficLightArrow: 0 }];
        for (let i = 0; i < 6; i++) { t2 += 100; lights(1, 3, 3).forEach((o) => cam2(o)); }
        eq(seen2[seen2.length - 1], 'red', 'the light in front red, the next lane\'s and an arrow green, the cross street\'s green: red');
        eq(g2.ahead(t2).code, 1, 'the light ahead: the plain one nearest the car\'s line');
        g2.stop();
    }

    // learning a car's codes (red 0, green 2)
    {
        let t3 = 0, kmh3 = 0, cam3 = null;
        const sig3 = { watch: async () => ({}), proxy: async () => ({}), on: async (p, n, fn) => { cam3 = fn; }, call: async () => {} };
        const keep = [];
        const g3 = new GreenLight({ signals: sig3, log, speed: () => kmh3, now: () => t3, learned: { get: () => null, set: (v) => keep.push(v) } });
        await g3.start(); clearInterval(g3.timer);
        kmh3 = 20; g3.tick();
        const one = (code) => cam3({ trafficLightID: 7, trafficLightColor: code, trafficLightPositionX: 15, trafficLightPositionY: -1 });
        const stop = () => {
            kmh3 = 0; g3.tick();
            for (let i = 0; i < 80; i++) { t3 += 100; one(0); }
            for (let i = 0; i < 15; i++) { t3 += 100; one(1); }
            for (let i = 0; i < 20; i++) { t3 += 100; one(2); }
            kmh3 = 8; g3.tick(); t3 += 100; one(2); kmh3 = 30; t3 += 20000; g3.tick();
        };
        eq([0, 1, 2, 3, 6, 15].map((c) => g3.colourOf(c)), [null, 'red', null, null, 'red', null],
            'before learning: only a code red in both sets');
        stop();
        eq(keep.length, 0, 'once: not taken yet');
        stop();
        eq(g3.codesLearned(), { green: 2, red: [0], yellow: [1] }, 'twice: green 2, red 0, red and yellow 1');
        eq(keep[keep.length - 1], g3.codesLearned(), 'kept for the next start');
        const g4 = new GreenLight({ signals: sig3, log, speed: () => 0, now: () => 0, learned: { get: () => keep[keep.length - 1], set() {} } });
        eq(g4.colourOf(2), 'green', 'the next start: learned already');
        const g5 = new GreenLight({ signals: sig3, log, speed: () => 0, now: () => 0, codes: () => 'a', learned: { get: () => keep[keep.length - 1], set() {} } });
        eq([g5.colourOf(2), g5.colourOf(3)], ['red', 'green'], 'a set picked by hand wins');
        g3.stop();
    }

    // the gong's form from the interface config (as the installer writes it: methods.requestGong.schema.e)
    const enumField = (n, e) => ({ n, t: 'Enum', e });
    const cfgNames = { methods: { requestGong: { schema: { e: [{ n: 'handle', t: 'UInt8' }, enumField('duration', { SINGLE: 0, REPEAT: 1 }),
        enumField('type', { SAMPLE_GONG: 16 })] } } } };
    const cfgNumbers = { methods: { requestGong: { schema: { e: [{ n: 'duration', t: 'UInt8' }, { n: 'type', t: 'UInt8' }] } } } };
    eq([gongForm(cfgNames), gongForm(cfgNumbers), gongForm({ methods: {} }), gongForm(null),
        gongForm({ methods: { requestGong: { schema: { e: [enumField('duration', { ONCE: 0 }), enumField('type', { SAMPLE_GONG: 16 })] } } } })],
        ['names', 'numbers', null, null, null], 'the gong\'s form: names, numbers, or not known (an enum with other names)');

    // the gong
    {
        const gong = async (opts) => {
            const asked = [];
            let up = null;
            const sig = { watch: async () => ({}), proxy: async () => ({}), on: async () => {},
                onAvailable: async (p, fn) => { up = fn; },
                loadConfig: () => { if (opts.cfg) return opts.cfg; throw new Error('no config'); },
                call: async (p, m, v) => { asked.push(v.type); const e = opts.answer(v, asked.length); if (e) throw e; } };
            const gg = new GreenLight({ signals: sig, log, speed: () => 0, now: () => 0, gong: () => opts.on !== false });
            await gg.start(); clearInterval(gg.timer);
            return { gg, asked, up: (v) => up(v) };
        };
        const refuse = (v) => (typeof v.type === 'string' ? new Error('bad enum value') : null);
        let r = await gong({ cfg: cfgNames, answer: refuse });
        await r.gg.testGong();
        eq(r.asked, ['SAMPLE_GONG'], 'the config names the enums: by name only, no second try by number');
        r.gg.stop();
        r = await gong({ cfg: cfgNumbers, answer: () => null });
        await r.gg.testGong();
        eq(r.asked, [16], 'the config has numbers: by number');
        r.gg.stop();
        r = await gong({ answer: refuse });
        await r.gg.testGong();
        eq(r.asked, ['SAMPLE_GONG', 16], 'no config, the names refused: asked again by number');
        await r.gg.testGong();
        eq(r.asked, ['SAMPLE_GONG', 16, 'SAMPLE_GONG', 16], 'refused once: still the names first next time');
        await r.gg.testGong();
        eq(r.asked.slice(4), [16], 'refused ' + GONG_REJECTS + ' times in a row: the numbers at once');
        r.gg.stop();
        let n = 0;
        r = await gong({ answer: (v) => (typeof v.type === 'string' && ++n === 1 ? new Error('bad enum value') : null) });
        await r.gg.testGong(); await r.gg.testGong(); await r.gg.testGong();
        eq(r.asked, ['SAMPLE_GONG', 16, 'SAMPLE_GONG', 'SAMPLE_GONG'], 'a refusal once, then the names taken: the names stay');
        r.gg.stop();
        r = await gong({ answer: (v) => (typeof v.type === 'string' ? new Error('Request timed out') : null) });
        await r.gg.testGong();
        eq(r.asked, ['SAMPLE_GONG'], 'the names timed out (it may have played): no second gong by number');
        r.gg.stop();
        r = await gong({ answer: () => null });
        r.up(false);
        await r.gg.testGong();
        eq(r.asked, [], 'the gong player away: nothing asked');
        r.up(true);
        await r.gg.testGong();
        eq(r.asked, ['SAMPLE_GONG'], 'back: asked');
        r.gg.stop();
        r = await gong({ answer: () => null, on: false });
        await r.gg.testGong();
        eq(r.asked, [], 'the gong switched off: not asked');
        r.gg.stop();
        eq([GONG_CALL.duration, GONG_CALL.type, GONG_NUMBERS.duration, GONG_NUMBERS.type], ['SINGLE', 'SAMPLE_GONG', 0, 16], 'the two forms');
    }
}

/* A stand-in ClusterRender: records what the overlay asks for. */
function fakeClient() {
    const rec = { made: [], sets: [], pixels: [], handlers: {}, inst: null };
    class Fake {
        constructor(app, sock) { rec.inst = this; this.app = app; this.sock = sock; this.targets = ''; }
        on(ev, fn) { rec.handlers[ev] = fn; }
        connect() {}
        close() { rec.closed = true; }
        image(o) { rec.made.push(o); return rec.made.length; }
        set(ref, o) { rec.sets.push([ref, o]); }
        pixels(ref, rects, px) { rec.pixels.push([ref, px.length]); return true; }
    }
    return { Fake, rec };
}

async function overlay() {
    const { Fake, rec } = fakeClient();
    const o = new O.Overlay({ log, Client: Fake, canvas: (w, h) => new Canvas(w, h) });
    const c = O.imageSize(O.CLUSTER), h = O.imageSize(O.HUD);
    eq(rec.made.map((m) => [m.target, m.klass, m.visible, m.iw, m.ih]), [['map', 'alert', false, c.w, c.h], ['hud', 'alert', false, h.w, h.h]],
        'two alert image layers, hidden: the cluster\'s map target and the HUD');
    eq(rec.inst.app, 'mariusfpfa_green_light', 'named for the app in the renderer\'s logs');
    rec.inst.targets = 'map:1088x480,panel:1920x720,hud:800x480';
    rec.handlers.ready();
    const vis = (ref) => { const s = rec.sets.filter((x) => x[0] === ref && 'visible' in x[1]); return s.length ? s[s.length - 1][1].visible : null; };
    o.show({ colour: 'red', go: false }, { cluster: true, hud: true, place: 'middle' });
    eq([rec.pixels.map((p) => p[0]), vis(1), vis(2)], [[1, 2], true, true], 'a red: drawn and shown on both');
    eq(rec.pixels[0][1], c.w * c.h * 4, 'the whole image, RGBA');
    o.show({ colour: 'red', go: false }, { cluster: true, hud: true, place: 'middle' });
    eq(rec.pixels.length, 2, 'the same light again: nothing sent again');
    o.show({ colour: 'green', go: true }, { cluster: true, hud: false, place: 'middle' });
    eq([rec.pixels.length, vis(1), vis(2)], [3, true, false], 'green GO with the HUD switched off: the cluster only');
    o.show({ colour: 'green', go: true }, { cluster: true, hud: false, place: 'right' });
    eq(rec.sets.filter((x) => x[0] === 1 && x[1].x !== undefined).pop()[1], O.clusterRect('right', { w: 1088, h: 480 }), 'top right on the cluster');
    o.show(null, { cluster: true, hud: true, place: 'right' });
    eq([vis(1), vis(2)], [false, false], 'no light: both hidden');
    rec.inst.targets = 'map:1088x480,panel:1920x720,hud:480x240';
    rec.handlers.ready();
    eq(rec.sets.filter((x) => x[0] === 2 && x[1].x !== undefined).pop()[1], { x: 224, y: 72, w: 33, h: 71 }, 'the F series HUD (480x240): laid out again, smaller');
    eq(O.targetSize('map:1088x480,hud:800x480', 'hud'), { w: 800, h: 480 }, 'target sizes from the hello');
    o.close();
    eq(rec.closed, true, 'closed');

    // the real client against a stand-in cluster-render: the hello, the layers and the frames on the socket
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mgl-'));
    const sockPath = path.join(dir, 'render.sock');
    const got = [];
    const server = net.createServer((s) => {
        let buf = Buffer.alloc(0);
        s.on('data', (d) => {
            buf = Buffer.concat([buf, d]);
            while (buf.length >= 4 && buf.length >= 4 + buf.readUInt32LE(0)) {
                const n = buf.readUInt32LE(0), type = buf[4], body = buf.slice(5, 4 + n);
                buf = buf.slice(4 + n);
                if (type === 0x4a) {
                    const m = JSON.parse(body.toString('utf8'));
                    got.push(m);
                    if (m.op === 'hello') {
                        const ev = Buffer.from(JSON.stringify({ ev: 'hello', proto: 1, backend: 'id7', targets: 'map:1088x480,panel:1920x720,hud:800x480' }));
                        const head = Buffer.alloc(5); head.writeUInt32LE(ev.length + 1, 0); head[4] = 0x4a;
                        s.write(Buffer.concat([head, ev]));
                    }
                } else if (type === 0x46) got.push({ frame: body.readUInt32LE(0), bytes: body.length - 14 - body.readUInt16LE(12) * 8 });
            }
        });
    });
    await new Promise((r) => server.listen(sockPath, r));
    const real = new O.Overlay({ log, socketPath: sockPath, canvas: (w, h) => new Canvas(w, h) });
    for (let i = 0; i < 50 && real.status().renderer !== 'connected'; i++) await wait(20);
    eq(real.status().renderer, 'connected', 'the real client connects and says hello');
    real.show({ colour: 'red', go: false }, { cluster: true, hud: true, place: 'middle' });
    await wait(100);
    const layers = got.filter((m) => m.op === 'layer');
    eq(layers.map((m) => [m.target, m.kind, m['class'], m.visible]), [['map', 'image', 'alert', 0], ['hud', 'image', 'alert', 0]], 'two hidden alert image layers on the socket');
    eq(got.filter((m) => m.frame).map((m) => m.bytes), [c.w * c.h * 4, h.w * h.h * 4], 'each light\'s pixels as one frame');
    eq(got.filter((m) => m.op === 'set' && m.visible !== undefined).map((m) => m.visible), [1, 1], 'then both shown');
    real.close();
    server.close();
}

// A gong interface config as the installer might write it for IGPCommand (a guess: nothing about it is published).
const enumOf = (n, e) => ({ n, t: 'Enum', e });
const CAR = { methods: { requestGong: { schema: { e: [
    enumOf('location', { FRONT_LEFT: 1, NONE: 0, FRONT_RIGHT: 2 }),
    { n: 'identifier', t: 'UInt16' },
    enumOf('duration', { SINGLE: 0, REPEAT: 1, CONTINUOUS: 2 }),
    enumOf('type', { SAMPLE_GONG: 16, SYNTH_GONG: 17, BEEP: 3 }),
    { n: 'distance', t: 'UInt8' },
    { n: 'angle', t: 'Int16' },
    { n: 'handle', t: 'UInt8' },
] } } }, events: { gongStatusChangeAndConfirmation: { schema: { e: [{ n: 'handle', t: 'UInt8' }] } } } };

async function gongPage() {
    // gongs.js: what the request takes
    const d = Gs.describe(CAR);
    eq([d.ok, d.fields.map((f) => f.name)], [true, ['location', 'identifier', 'duration', 'type', 'distance', 'angle', 'handle']], 'the request\'s fields, in order');
    eq(Gs.field(d, 'type').values, [['BEEP', 3], ['SAMPLE_GONG', 16], ['SYNTH_GONG', 17]], 'an enum\'s names, by number');
    eq(Gs.field(d, 'identifier').range, [0, 65535], 'a number\'s range from its type');
    let sel = Gs.start(d);
    eq(sel, { identifier: 208, type: 'SAMPLE_GONG' }, 'starts at the sound known to work');
    eq(Gs.request(d, sel), { location: 'NONE', identifier: 208, duration: 'SINGLE', type: 'SAMPLE_GONG', distance: 0, angle: 0 },
        'the request: the dials, played once, the rest at nothing (no handle: the engine adds it)');
    sel = Gs.step(d, sel, 'type', 1);
    eq(sel.type, 'SYNTH_GONG', 'next type');
    eq(Gs.step(d, sel, 'type', 1).type, 'BEEP', 'past the last type: the first');
    eq([Gs.step(d, sel, 'identifier', 1).identifier, Gs.step(d, sel, 'identifier', -1).identifier], [209, 207], 'the sound number up and down');
    eq([Gs.step(d, { identifier: 65535 }, 'identifier', 1).identifier, Gs.step(d, { identifier: 0 }, 'identifier', -1).identifier], [0, 65535],
        'round at the number\'s ends');
    eq([Gs.label(d, sel, 'type'), Gs.label(d, sel, 'identifier'), Gs.label(d, sel, 'angle')], ['SYNTH_GONG (17)', '208', '-'], 'the dials in words');
    eq([Gs.takes(Gs.field(d, 'type')), Gs.takes(Gs.field(d, 'identifier')), Gs.takes(Gs.field(d, 'handle')), Gs.takes(Gs.field(d, 'type'), 12)],
        ['3: BEEP 3, SAMPLE_GONG 16, SYNTH_GONG 17', 'a number (UInt16, 0 to 65535)', 'set by the app (UInt8)', '3: BEEP 3...'], 'what a field takes, in words');
    const named = Gs.describe({ methods: { requestGong: { schema: { e: [enumOf('identifier', { CHIME_B: 209, CHIME_A: 208, CHIME_0: 1 }), enumOf('duration', { SINGLE: 0 })] } } } });
    eq([Gs.start(named), Gs.step(named, Gs.start(named), 'identifier', 1).identifier], [{ identifier: 'CHIME_A' }, 'CHIME_B'],
        'sounds the car names: from the known one, by name');
    const plain = Gs.describe({ methods: { requestGong: { schema: { e: ['location', 'identifier', 'duration', 'type', 'distance', 'angle', 'handle'].map((n) => ({ n, t: 'UInt8' })) } } } });
    eq(Gs.request(plain, Gs.start(plain)), { location: 0, identifier: 208, duration: 0, type: 16, distance: 0, angle: 0 }, 'all numbers: the numbers known to work');
    eq([Gs.describe(null).ok, Gs.describe(null).why], [false, 'The car\'s gong interface was not found'], 'no config');
    eq(Gs.describe({ methods: {} }).ok, false, 'no requestGong');
    eq(Gs.describe({ methods: { requestGong: { schema: { e: [enumOf('duration', { REPEAT: 1 }), { n: 'identifier', t: 'UInt8' }] } } } }).why,
        'No duration that plays once (SINGLE)', 'never a sound that repeats: no duration to play once, nothing played');
    eq(Gs.describe({ methods: { requestGong: { schema: { e: [{ n: 'where', t: 'Struct' }, { n: 'identifier', t: 'UInt8' }] } } } }).why,
        'A field the page cannot fill: where (Struct)', 'a field it cannot fill');

    // the engine: the config kept, the gong player's answers, one gong as given
    const subs = [], asked = [];
    let heard = null, up = null, answer = () => null;
    const sig = { watch: async () => ({}), proxy: async () => ({}), loadConfig: () => CAR,
        on: async (p, n, fn) => { subs.push(n); if (n === GONG_HEARD) heard = fn; },
        onAvailable: async (p, fn) => { up = fn; },
        call: async (p, m, v) => { asked.push(v); const e = answer(v); if (e) throw e; return { accepted: v.handle }; } };
    let t = 5;
    const g = new GreenLight({ signals: sig, log, speed: () => 0, now: () => t, gong: () => false });
    await g.start(); clearInterval(g.timer);
    eq([g.gongConfig === CAR, subs.indexOf(GONG_HEARD) >= 0], [true, true], 'the config kept; the gong player\'s answers listened to');
    heard({ handle: 81, status: 'PLAYING' });
    eq(g.gongHeard, { at: 5, value: { handle: 81, status: 'PLAYING' } }, 'its answer kept');
    let r = await g.askGong({ identifier: 209, type: 'BEEP' });
    eq([r.ok, asked[0].identifier, asked[0].type, typeof asked[0].handle, r.result], [true, 209, 'BEEP', 'number', { accepted: asked[0].handle }],
        'one gong as given, with a handle, whatever the gong setting');
    answer = () => new Error('invalid enum value');
    r = await g.askGong({ identifier: 1 });
    eq([r.ok, r.error, r.timedOut], [false, 'invalid enum value', false], 'refused: why');
    answer = () => new Error('Request timed out');
    r = await g.askGong({ identifier: 1 });
    eq([r.ok, r.timedOut], [false, true], 'no answer in time: may have played');
    up(false);
    const n = asked.length;
    r = await g.askGong({ identifier: 1 });
    eq([r.ok, asked.length], [false, n], 'the gong player away: not asked');
    g.stop();
    const subs2 = [];
    const g2 = new GreenLight({ signals: Object.assign({}, sig, { loadConfig: () => ({ methods: CAR.methods }), on: async (p, n2) => { subs2.push(n2); } }), log, speed: () => 0, now: () => 0 });
    await g2.start(); clearInterval(g2.timer);
    eq(subs2.indexOf(GONG_HEARD), -1, 'a config without the answers: not asked for');
    g2.stop();

    // the service: trying sounds while parked
    const kmh = 0;
    let release = null;
    const calls = [];
    let reply = () => Promise.resolve();
    const S = { showCluster: true, showHud: true, clusterPlace: 'middle', gong: false, cameraCodes: 'auto' };
    let panic = null, gongUp = null;
    const signals = {
        watch: async (iface, inst, h) => { if (h.statusCarSpeed2) setImmediate(() => h.statusCarSpeed2({ speedVehicleCentreOfGravity: kmh * 64 })); return {}; },
        proxy: async () => ({}), on: async () => {}, onAvailable: async (p, fn) => { gongUp = fn; }, loadConfig: () => CAR,
        call: (p, m, v) => { calls.push(v); return reply(v); },
    };
    class FakeOverlay { show() {} status() { return { renderer: 'connected', cluster: 'hidden', hud: 'hidden' }; } close() {} }
    const svc = createService({ signals, log, settings: { get: (k) => S[k], onChange() {} }, dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'mgl-')),
        onPanic: (fn) => { panic = fn; }, Overlay: FakeOverlay, canvas: () => null });
    await svc.ready; await tick();
    clearInterval(svc.green.timer);
    let pg = svc.gongs();
    eq([pg.ok, pg.sel, pg.last, pg.busy], [true, { identifier: 208, type: 'SAMPLE_GONG' }, null, false], 'the page: the known sound chosen, nothing tried');
    eq(svc.gongTry(null), null, 'Play');
    await svc.pending;
    const sent = (v) => [v.identifier, v.type, v.duration, v.location];
    eq([calls.length, sent(calls[0]), typeof calls[0].handle], [1, [208, 'SAMPLE_GONG', 'SINGLE', 'NONE'], 'number'], 'the chosen sound, once (the gong setting off does not matter here)');
    eq([svc.gongs().last.ok, svc.gongs().last.sel], [true, { identifier: 208, type: 'SAMPLE_GONG' }], 'the car took it');
    svc.gongTry('identifier', 1); await svc.pending;
    svc.gongTry('type', 1); await svc.pending;
    svc.gongTry('identifier', -1); await svc.pending;
    eq(calls.slice(1).map(sent), [[209, 'SAMPLE_GONG', 'SINGLE', 'NONE'], [209, 'SYNTH_GONG', 'SINGLE', 'NONE'], [208, 'SYNTH_GONG', 'SINGLE', 'NONE']],
        'Next sound, Next type, Previous sound: each plays at once');
    reply = () => new Promise((res) => { release = res; });
    eq(svc.gongTry('identifier', 1), null, 'a slow answer');
    eq([svc.gongTry('identifier', 1), svc.gongs().busy, svc.gongs().sel.identifier], ['Still asking for the last sound', true, 209],
        'while asking: nothing more, and the choice stays');
    await tick(); release(); await svc.pending;
    eq(svc.gongs().busy, false, 'answered');
    reply = () => Promise.reject(new Error('invalid enum value'));
    svc.gongTry(null); await svc.pending;
    eq([svc.gongs().last.ok, svc.gongs().last.error], [false, 'invalid enum value'], 'refused: kept for the page');
    reply = () => Promise.resolve();
    const before = calls.length;
    panic(true);
    eq(svc.gongTry(null), 'Stop all is on: no sound', 'Stop all: no sound');
    panic(false);
    eq(calls.length, before, 'nothing asked');
    svc.close();

    const svc2 = createService({ signals: Object.assign({}, signals, { watch: async (i, n2, h) => { if (h.statusCarSpeed2) setImmediate(() => h.statusCarSpeed2({ speedVehicleCentreOfGravity: 20 * 64 })); return {}; } }),
        log, settings: { get: (k) => S[k], onChange() {} }, dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'mgl-')), Overlay: FakeOverlay, canvas: () => null });
    await svc2.ready; await tick();
    clearInterval(svc2.green.timer);
    eq(svc2.gongTry(null), 'Only with the car standing', 'driving: no sound');
    gongUp(false);
    eq(svc2.gongs().up, false, 'the gong player\'s state for the page');
    svc2.close();
    const svc3 = createService({ signals: Object.assign({}, signals, { loadConfig: () => ({ methods: {} }) }), log, settings: { get: (k) => S[k], onChange() {} },
        dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'mgl-')), Overlay: FakeOverlay, canvas: () => null });
    await svc3.ready;
    clearInterval(svc3.green.timer);
    eq([svc3.gongs().ok, svc3.gongTry(null)], [false, 'The car\'s gong interface has no requestGong'], 'nothing it can play: says why');
    svc3.close();
    const svc4 = createService({ signals: Object.assign({}, signals, { proxy: async () => { throw new Error('no car'); } }), log, settings: { get: (k) => S[k], onChange() {} },
        dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'mgl-')), Overlay: FakeOverlay, canvas: () => null });
    await svc4.ready;
    clearInterval(svc4.green.timer);
    eq(svc4.gongTry(null), 'The gong player is not reachable', 'no gong player');
    svc4.close();
}

async function service() {
    let speedFn = null, foresight = null, panic = null, changed = null;
    const gongs = [];
    const signals = {
        watch: async (iface, inst, h) => { if (h.statusCarSpeed2) speedFn = h.statusCarSpeed2; if (h.displayForesight) foresight = h.displayForesight; return {}; },
        proxy: async () => ({}), on: async () => {}, onAvailable: async () => {},
        call: async (p, m, v) => { gongs.push(v.type); },
    };
    const S = { showCluster: true, showHud: true, clusterPlace: 'middle', gong: true, cameraCodes: 'auto' };
    const settings = { get: (k) => S[k], onChange: (fn) => { changed = fn; } };
    const shows = [];
    class FakeOverlay { constructor() {} show(l, o) { shows.push([name(l), o.cluster, o.hud, o.place]); } status() { return { renderer: 'connected', cluster: 'shown', hud: 'shown' }; } close() {} }
    eq([speedOf({ speedVehicleCentreOfGravity: 640 }), speedOf({ speedVehicleCentreOfGravity: 65535 }), speedOf(null)], [10, null, null], 'the speed signal in km/h');
    const svc = createService({ signals, log, settings, dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'mgl-')), onPanic: (fn) => { panic = fn; },
        Overlay: FakeOverlay, canvas: () => null, testMs: [30, 30] });
    await svc.ready;
    clearInterval(svc.green.timer);
    speedFn({ speedVehicleCentreOfGravity: 0 });
    foresight({ dispForesightEvent: 'AMPEL_ROT' });
    eq(shows[shows.length - 1], ['red', true, true, 'middle'], 'a red while standing: on the cluster and the HUD');
    S.showHud = false; S.clusterPlace = 'left'; changed('showHud', false);
    eq(shows[shows.length - 1], ['red', true, false, 'left'], 'settings changed: applied at once');
    panic(true);
    eq(shows[shows.length - 1][0], 'none', 'Stop all: hidden');
    foresight({ dispForesightEvent: 'AMPEL_GRUEN' });
    await tick();
    eq([shows[shows.length - 1][0], gongs], ['none', []], 'Stop all: no light and no gong');
    panic(false);
    eq(svc.status().paused, false, 'Stop all ended');
    svc.test();
    eq(shows[shows.length - 1][0], 'red', 'test: red first');
    await wait(45);
    eq([shows[shows.length - 1][0], gongs], ['green GO', ['SAMPLE_GONG']], 'test: then green GO and the gong');
    await wait(40);
    eq(svc.status().testing, false, 'test: over');
    const st = svc.status();
    eq([st.speed, st.codes, st.display], [0, 'auto', false], 'status for the screen');
    panic(true);
    eq(svc.test(), 'Stop all is on: no test light', 'Stop all: no test');
    eq(shows[shows.length - 1][0], 'none', 'Stop all: the test light not shown');
    panic(false);
    speedFn({ speedVehicleCentreOfGravity: 640 });
    eq(svc.test(), 'Only with the car standing', 'driving: no test');
    speedFn({ speedVehicleCentreOfGravity: 0 });
    eq(svc.test(), null, 'standing: the test runs');
    eq(shows[shows.length - 1][0], 'red', 'test running');
    panic(true);
    eq([shows[shows.length - 1][0], svc.status().testing], ['none', false], 'Stop all during a test: over at once');
    await wait(80);
    eq([shows[shows.length - 1][0], gongs.length], ['none', 1], 'and no green or gong after');
    panic(false);
    svc.test();
    speedFn({ speedVehicleCentreOfGravity: 640 });
    eq([shows[shows.length - 1][0] === name(svc.green.shown()), svc.status().testing], [true, false], 'driving off during a test: over at once, back to the real light');
    svc.close();

    // the speed goes stale: the provider up and no reading for SPEED_STALE_MS, or the provider gone
    {
        let t = 1000, sf = null;
        const sw = { available: true };
        const sig = Object.assign({}, signals, { watch: async (iface, inst, h) => { if (h.statusCarSpeed2) { sf = h.statusCarSpeed2; return sw; } return {}; } });
        const s2 = createService({ signals: sig, log, settings, dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'mgl-')), now: () => t,
            Overlay: FakeOverlay, canvas: () => null });
        await s2.ready;
        clearInterval(s2.green.timer);
        sf({ speedVehicleCentreOfGravity: 0 });
        eq(s2.status().speed, 0, 'a fresh speed');
        t += SPEED_STALE_MS;
        eq(s2.status().speed, 0, 'still fresh at the limit');
        t += 1;
        eq(s2.status().speed, null, 'no reading for longer: not known');
        sf({ speedVehicleCentreOfGravity: 0 });
        eq(s2.status().speed, 0, 'read again: known');
        sw.available = false;
        eq(s2.status().speed, null, 'the provider gone: not known');
        s2.close();
        const s3 = createService({ signals, log, settings, dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'mgl-')), now: () => t,
            Overlay: FakeOverlay, canvas: () => null });
        await s3.ready;
        clearInterval(s3.green.timer);
        speedFn({ speedVehicleCentreOfGravity: 0 });
        t += 60000;
        eq(s3.status().speed, 0, 'an older binding that never says whether it is up: the last speed');
        s3.close();
    }
}

async function screen() {
    // main.js with the kit's runtime: mgu.run stood in for, the rest real
    let impl = null;
    const load = Module._load;
    Module._load = function (req, parent, isMain) {
        if (req === './kit/mgu') return { run(a) { impl = a; } };
        if (req.startsWith('./kit/')) return load.call(this, path.join(KIT, req.slice(6)), parent, isMain);
        return load.call(this, req, parent, isMain);
    };
    require(path.join(APP, 'main.js'));
    Module._load = load;
    const { Recorder } = require(path.join(KIT, 'record'));
    const themes = require(path.join(KIT, 'themes'));
    const spec = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8'));
    const S = {};
    spec.settings.forEach((s) => { S[s.key] = s.default; });
    const signals = { watch: async () => ({ error: 'no car here' }), proxy: async () => { throw new Error('no car here'); }, on: async () => {}, call: async () => {} };
    let texts = [], images = 0;
    const shot = (w, h) => { const cv = new Recorder(w, h), text = cv.text.bind(cv); texts = []; cv.text = (s2, ...a) => { texts.push(String(s2)); return text(s2, ...a); }; return cv; };
    // the app's screens on a background: { frames: screen -> draw, clicks, opened, gfx: images drawn by name }
    const open = async (background) => {
        const o = { frames: {}, clicks: {}, opened: [], gfx: [] };
        await impl.start({
            background, settings: { get: (k) => S[k] }, theme: () => themes.theme('m_tricolour'), onTab() {},
            ui: { image: async (n) => { images += 1; o.gfx.push(n); }, onClick: (b, fn) => { o.clicks[b] = fn; }, open: (n) => { o.opened.push(n); } },
            loop: (n, fps, fn) => { o.frames[n] = fn; },
            canvas: shot,
        });
        return o;
    };
    const bg = await impl.background({ signals, log, settings: { get: (k) => S[k], onChange() {} }, dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'mgl-')), onPanic() {} });
    await bg.ready;
    let sc = await open(bg);
    await sc.frames.MAIN();
    eq([images, sc.gfx], [1, ['MAIN_GFX']], 'the screen draws');
    eq(['Front camera\'s traffic lights', 'Camera colour codes', 'Renderer (cluster-render)'].every((x) => texts.indexOf(x) >= 0), true, 'its rows');
    eq(texts.indexOf('Learning: stop at a red light, then drive off on green') >= 0, true, 'codes still to learn');
    eq(Object.keys(sc.clicks).sort(), ['BTN_GONGS', 'BTN_G_NEXT', 'BTN_G_PLAY', 'BTN_G_PREV', 'BTN_G_TYPE', 'BTN_TEST'], 'its buttons (Settings is the kit\'s)');
    sc.clicks.BTN_TEST();
    await sc.frames.MAIN();
    eq(texts.indexOf('Test: red, then green with GO and the gong') >= 0, true, 'the test says what it does');
    eq(texts.some((x) => /is$/.test(x)), false, 'no line cut off');
    sc.clicks.BTN_GONGS();
    eq(sc.opened, ['GONGS'], 'Gong sounds opens its page');
    await sc.frames.GONGS();
    eq([sc.gfx[sc.gfx.length - 1], texts.indexOf('The car\'s gong interface was not found') >= 0, texts.indexOf('Nothing can be played from this page.') >= 0],
        ['GONGS_GFX', true, true], 'the page without the gong player\'s interface: says so');
    sc.clicks.BTN_G_PLAY();
    await sc.frames.GONGS();
    eq(texts.indexOf('The gong player is not reachable') >= 0, true, 'Play: why not');
    bg.close();

    // the page with a gong player: its request's fields, the types, a sound tried
    const played = [];
    const sig2 = Object.assign({}, signals, { proxy: async () => ({}), loadConfig: () => CAR, onAvailable: async () => {},
        call: async (p, m, v) => { played.push([v.identifier, v.type]); } });
    const bg2 = await impl.background({ signals: sig2, log, settings: { get: (k) => S[k], onChange() {} }, dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'mgl-')), onPanic() {} });
    await bg2.ready;
    sc = await open(bg2);
    await sc.frames.GONGS();
    eq(['location', 'identifier', 'duration', 'type', 'handle', '3: BEEP 3, SAMPLE_GONG 16, SYNTH_GONG 17', 'a number (UInt16, 0 to 65535)'].every((x) => texts.indexOf(x) >= 0), true,
        'what the request takes');
    eq(texts.some((x) => /^3: SINGLE 0, REPEAT 1, CONTINUOUS 2 +\(always SINGLE\)$/.test(x)), true, 'the duration: always once');
    eq(['Sound number', '208', 'SAMPLE_GONG (16)', 'Types (3)', '> SAMPLE_GONG', '  BEEP', 'Each button plays one sound, once', 'Gong player: nothing heard back yet']
        .every((x) => texts.indexOf(x) >= 0), true, 'the sound chosen and the list of types');
    sc.clicks.BTN_G_NEXT();
    await bg2.pending;
    await sc.frames.GONGS();
    eq([played, texts.indexOf('209') >= 0, texts.indexOf('Sound 209, SAMPLE_GONG (16): the car took it') >= 0], [[[209, 'SAMPLE_GONG']], true, true], 'Next sound: played, and said');
    sc.clicks.BTN_G_TYPE();
    await bg2.pending;
    sc.clicks.BTN_G_PREV();
    await bg2.pending;
    sc.clicks.BTN_G_PLAY();
    await bg2.pending;
    eq(played.slice(1), [[209, 'SYNTH_GONG'], [208, 'SYNTH_GONG'], [208, 'SYNTH_GONG']], 'Next type, Previous sound, Play');
    bg2.green.gongHeard = { at: 0, value: { handle: 84, status: 'FINISHED' } };
    await sc.frames.GONGS();
    eq(texts.indexOf('Gong player said: {"handle":84,"status":"FINISHED"}') >= 0, true, 'the gong player\'s answer, as it came');
    eq(texts.some((x) => x.length > 72), false, 'no line too long for its place');
    bg2.close();

    // safe mode, or the background failed: no ctx.background, nothing built, the screen says so
    let built = 0;
    const Ov = require(path.join(APP, 'overlay.js')).Overlay;
    const proto = Ov.prototype.show;
    Ov.prototype.show = function () { built += 1; return proto.apply(this, arguments); };
    sc = await open(undefined);
    await sc.frames.MAIN();
    Ov.prototype.show = proto;
    eq([texts.some((x) => x.indexOf('safe mode') >= 0), built], [true, 0], 'safe mode: says so, starts nothing');
    await sc.frames.GONGS();
    eq(sc.gfx[sc.gfx.length - 1], 'GONGS_GFX', 'safe mode: the gong page too');
    eq(spec.autostart === true && spec.requires['cluster-render'] !== undefined && spec.mguHmi.join() === 'ID7', true,
        'app.json: starts with the head unit, needs cluster-render, iDrive 7');
}

(async () => {
    await engine();
    await overlay();
    await service();
    await gongPage();
    await screen();
    console.log('green light: ' + checks + ' checks pass');
    process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
