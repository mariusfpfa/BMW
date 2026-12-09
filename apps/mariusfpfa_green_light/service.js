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
 *   svc.test()     -> red, then green with "GO" and the gong, on the places switched on (the car parked)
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

const VEHICLE = 'de.bmw.infotainment.vehicle.Vehicle2';
const SPEED_FACTOR = 0.015625, SPEED_INVALID = 65535;     // statusCarSpeed2.speedVehicleCentreOfGravity -> km/h
const TEST_RED_MS = 2500, TEST_GREEN_MS = 4000;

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
    let kmh = null, speedAt = 0, paused = false, testLight = null, testTimers = [], closed = false;

    const green = new GreenLight({ signals: o.signals, log, now,
        speed: () => kmh,
        codes: pick,
        gong: () => on('gong') && !paused,
        learned: codeStore(path.join(o.dataDir || '.', 'green-light-codes.json'), log) });
    const Overlay = o.Overlay || DefaultOverlay;
    const overlay = new Overlay({ log, canvas: o.canvas, socketPath: o.socketPath });

    const apply = () => {
        if (closed) return;
        const light = testLight || (paused ? null : green.shown());
        overlay.show(light, { cluster: on('showCluster'), hud: on('showHud'), place: settings.get('clusterPlace') || 'middle' });
    };
    green.on('show', apply);
    if (settings.onChange) settings.onChange(apply);
    if (o.onPanic) o.onPanic((stop) => { paused = !!stop; apply(); });

    const ready = (async () => {
        const w = await o.signals.watch(VEHICLE, '1', { statusCarSpeed2: (v) => { kmh = speedOf(v); speedAt = now(); } }, log);
        if (w && w.error) log.warn('green light: the car\'s speed: ' + w.error + ' (without it no light shows)');
        await green.start();
        apply();
    })().catch((e) => log.error('green light: start: ' + (e && e.stack || e)));

    return {
        ready,
        green,
        overlay,
        status() {
            return {
                speed: kmh, speedAt,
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
        test() {
            testTimers.forEach(clearTimeout);
            const [redMs, greenMs] = o.testMs || [TEST_RED_MS, TEST_GREEN_MS];
            const step = (light, ms, then) => testTimers.push(setTimeout(() => { testLight = light; if (then) then(); apply(); }, ms));
            testLight = { colour: 'red', go: false };
            apply();
            step({ colour: 'green', go: true }, redMs, () => { if (on('gong') && !paused) green.testGong(); });
            step(null, redMs + greenMs);
        },
        close() {
            closed = true;
            testTimers.forEach(clearTimeout);
            green.stop();
            overlay.close();
        },
    };
}

module.exports = { createService, speedOf, codeStore, TEST_RED_MS, TEST_GREEN_MS };
