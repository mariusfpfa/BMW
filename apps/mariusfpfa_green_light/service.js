// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * service - what the app does from the head unit's start, with its screen open or not (app.json "autostart"): the
 * car's speed, the traffic light (green_light.js) and its picture on the cluster and the HUD (overlay.js), as the
 * settings say.
 *
 *   const svc = createService({ signals, log, settings, dataDir, onPanic, canvas, Overlay, socketPath, now, testMs });
 *   await svc.ready;
 *   svc.status()   -> what the app's screen shows
 *   svc.test()     -> red, then green with "GO" and the gong, on the places switched on; null, or why not (Stop all,
 *                     the car moving)
 *   svc.gongs()    -> the Gong sounds page: what the car's gong request takes (gongs.js), the sound chosen, the last try
 *   svc.gongTry(dial, dir) -> move a dial ('identifier' | 'type', by dir) and play that sound once; no dial: the
 *                     chosen one again. null, or why not (Stop all, the car moving, no gong player, still asking)
 *   svc.close()
 *
 * Settings (app.json): showCluster, showHud (bool), clusterPlace ('middle' | 'left' | 'right'), gong (bool),
 * cameraCodes ('auto' | 'a' | 'b'). The camera's codes learned on the car are kept in dataDir/green-light-codes.json.
 * Stop all (any kit app's settings) hides the light and stops the gong until it ends.
 */
const fs = require('fs');
const path = require('path');
const { GreenLight } = require('./green_light.js');
const { Overlay: DefaultOverlay } = require('./overlay.js');
const gongs = require('./gongs.js');

const VEHICLE = 'de.bmw.infotainment.vehicle.Vehicle2';
const SPEED_FACTOR = 0.015625, SPEED_INVALID = 65535;     // statusCarSpeed2.speedVehicleCentreOfGravity -> km/h
const TEST_RED_MS = 2500, TEST_GREEN_MS = 4000;
const SPEED_POLL_MS = 1000;     // the speed read again this often (a field may notify only when it changes)
const SPEED_STALE_MS = 5000;    // with its provider up, a speed older than this is not known: no light shows
const TEST_MAX_KMH = 3;         // the test light only with the car standing (or its speed not known)

/* statusCarSpeed2 -> km/h, or null. */
function speedOf(v) {
    const raw = v && typeof v === 'object' ? v.speedVehicleCentreOfGravity : v;
    if (typeof raw !== 'number' || !isFinite(raw) || raw === SPEED_INVALID) return null;
    return raw * SPEED_FACTOR;
}

/* The learned codes kept in a file of the app's data. */
function codeStore(file, log) {
    return {
        get() { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return null; } },
        set(v) {
            const tmp = file + '.tmp';
            try { fs.writeFileSync(tmp, JSON.stringify(v)); fs.renameSync(tmp, file); } catch (e) { if (log) log.warn('green light: keeping the codes: ' + e); }
        },
    };
}

function createService(o) {
    const log = o.log, settings = o.settings, now = o.now || Date.now;
    const on = (key) => settings.get(key) !== false;
    const pick = () => { const c = settings.get('cameraCodes'); return c === 'a' || c === 'b' ? c : 'auto'; };
    let kmh = null, speedAt = 0, speedWatch = null, speedSeenUp = false, paused = false, testLight = null, testTimers = [], closed = false;
    // The speed now, or null: none yet, or stale. While its provider is up the watch reads it again every SPEED_POLL_MS,
    // so a speed not heard of for SPEED_STALE_MS then is stale; once the provider was up and has gone, so is the last
    // one. A provider that never said whether it is up (an older binding): the last speed, as nothing tells it is old.
    const speedNow = () => {
        if (kmh === null) return null;
        if (speedWatch && speedWatch.available) { speedSeenUp = true; return now() - speedAt > SPEED_STALE_MS ? null : kmh; }
        return speedWatch && speedSeenUp ? null : kmh;
    };

    const green = new GreenLight({ signals: o.signals, log, now,
        speed: speedNow,
        codes: pick,
        gong: () => on('gong') && !paused,
        learned: codeStore(path.join(o.dataDir || '.', 'green-light-codes.json'), log) });
    const Overlay = o.Overlay || DefaultOverlay;
    const overlay = new Overlay({ log, canvas: o.canvas, socketPath: o.socketPath });

    const endTest = () => { testTimers.forEach(clearTimeout); testTimers = []; testLight = null; };
    const apply = () => {
        if (closed) return;
        // a test running when Stop all comes or the car drives off: over at once
        if (testLight && (paused || speedNow() > TEST_MAX_KMH)) endTest();
        const light = testLight || (paused ? null : green.shown());
        overlay.show(light, { cluster: on('showCluster'), hud: on('showHud'), place: settings.get('clusterPlace') || 'middle' });
    };
    green.on('show', apply);
    if (settings.onChange) settings.onChange(apply);
    if (o.onPanic) o.onPanic((stop) => { paused = !!stop; apply(); });

    const ready = (async () => {
        const w = speedWatch = await o.signals.watch(VEHICLE, '1', { statusCarSpeed2: (v) => { kmh = speedOf(v); speedAt = now(); if (testLight) apply(); } }, log,
            { pollMs: SPEED_POLL_MS });
        if (w && w.error) log.warn('green light: the car\'s speed: ' + w.error + ' (without it no light shows)');
        await green.start();
        apply();
    })().catch((e) => log.error('green light: start: ' + (e && e.stack || e)));

    // the Gong sounds page: described from the gong player's config once the engine has read it
    let gongDesc = null, gongFrom, gongSel = {}, gongBusy = false, gongLast = null;
    const gongPage = () => {
        if (!gongDesc || gongFrom !== green.gongConfig) {
            gongFrom = green.gongConfig;
            gongDesc = gongs.describe(gongFrom);
            gongSel = gongs.start(gongDesc);
        }
        return gongDesc;
    };

    const api = {
        ready,
        green,
        overlay,
        pending: null,      // the last gong try's answer (a promise), for tests
        status() {
            return {
                speed: speedNow(), speedAt,
                found: green.found(),
                camera: green.cameraUp,
                display: !!(green.foresight && green.foresight.available),
                codes: pick(), learned: green.codesLearned(), seen: green.seen(),
                light: green.shown(),
                paused,
                testing: !!testLight,
                overlay: overlay.status(),
            };
        },
        /* The test light; refused (a reason returned) during Stop all or with the car moving. */
        test() {
            if (paused) return 'Stop all is on: no test light';
            const v = speedNow();
            if (v !== null && v > TEST_MAX_KMH) return 'Only with the car standing';
            endTest();
            const [redMs, greenMs] = o.testMs || [TEST_RED_MS, TEST_GREEN_MS];
            const step = (light, ms, then) => testTimers.push(setTimeout(() => { testLight = light; if (then) then(); apply(); }, ms));
            testLight = { colour: 'red', go: false };
            apply();
            step({ colour: 'green', go: true }, redMs, () => { if (on('gong') && !paused) green.testGong(); });
            step(null, redMs + greenMs);
            return null;
        },
        gongs() {
            const d = gongPage();
            return { ok: d.ok, why: d.why, fields: d.fields, desc: d, sel: Object.assign({}, gongSel), busy: gongBusy, last: gongLast,
                heard: green.gongHeard, up: green.gongUp, reachable: !!green.gong };
        },
        gongTry(dial, dir) {
            const d = gongPage();
            if (paused) return 'Stop all is on: no sound';
            const v = speedNow();
            if (v !== null && v > TEST_MAX_KMH) return 'Only with the car standing';
            if (!green.gong) return 'The gong player is not reachable';
            if (green.gongUp === false) return 'The gong player is not available now';
            if (!d.ok) return d.why;
            if (dial && !gongs.field(d, dial)) return 'This car\'s gong request has no ' + (dial === 'type' ? 'type' : 'sound number');
            if (gongBusy) return 'Still asking for the last sound';
            if (dial) gongSel = gongs.step(d, gongSel, dial, dir || 1);
            const sel = Object.assign({}, gongSel), values = gongs.request(d, sel);
            gongBusy = true;
            log.info('green light: gong sounds: asking for ' + JSON.stringify(values));
            api.pending = green.askGong(values).then((r) => {
                gongBusy = false;
                gongLast = { at: now(), sel, handle: r.handle, ok: r.ok, timedOut: !!r.timedOut, error: r.error || null, result: r.result };
                log.info('green light: gong sounds: ' + gongs.label(d, sel, 'identifier') + ' / ' + gongs.label(d, sel, 'type') + ': '
                    + (r.ok ? 'taken' + (r.result !== undefined ? ' (' + JSON.stringify(r.result) + ')' : '') : (r.timedOut ? 'no answer: ' : 'refused: ') + r.error));
                return gongLast;
            });
            return null;
        },
        close() {
            closed = true;
            endTest();
            green.stop();
            overlay.close();
        },
    };
    return api;
}

module.exports = { createService, speedOf, codeStore, TEST_RED_MS, TEST_GREEN_MS, SPEED_STALE_MS, TEST_MAX_KMH };
