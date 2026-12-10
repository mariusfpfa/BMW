// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/*
 * Adapted from TheoneLT83/Cluster-apps, apps/robertn_waze_cluster/app/green_light.js (GPL-3.0-or-later), Cluster
 * functions 0.9.154, so the alert runs as an app of its own beside Robert Nisipeanu's Maps on cluster. Changes:
 *   - no downloaded-map check (that app's light_map.js and its road_* modules are not here): `map` stays an option,
 *     and without it a camera light counts wherever the camera reports one;
 *   - the gong is asked for in the form the app's interface config names (enum names, duration SINGLE and type
 *     SAMPLE_GONG, as alexp50's Cluster Light Keeper found, or numbers); with none known by name, and by number only
 *     when the names are refused (_playGong).
 */
/**
 * green_light - the traffic light ahead, on the cluster and the HUD, while the car is at most SLOW_KMH: its colour (red,
 * red and yellow, yellow, green); a green after a red with "GO" and BMW's gong. Gone above SLOW_KMH.
 *
 * Two of the front camera's (KAFAS) sources, either enough:
 *   - TrafficSignDisplayControl.displayForesight, what BMW's own driver assistance shows: dispForesightEvent
 *     AMPEL_ROT (red), AMPEL_ROT_GELB (red and yellow), AMPEL_GELB (yellow), AMPEL_GRUEN... (green). On cars and
 *     countries where BMW shows traffic lights.
 *   - TrafficLightRecognitionFrontCameraLegacy.RecognitionTrafficLightCamera, the camera's own light objects, one
 *     report for each light in view (other lanes', turn arrows, the cross street's), each with its trafficLightID,
 *     its place (trafficLightPositionX ahead, Y to the left, metres) and whether it is an arrow. The light ahead is
 *     the one nearest the car's line among those reported within OBJECT_MS (ahead()): a plain light before an arrow,
 *     none more than ASIDE_M beside the car's line. Where the camera sends no usable place, the light ahead is the
 *     last one reported, a green kept for CAM_MIX_MS against the others.
 *     Its trafficLightColor codes are not documented and differ from car to car, so the car's set is a setting
 *     (codes()): 'auto' (default): learned on the car (learn()), until then only a code that is red in both sets
 *     (UNSURE: 0, 2 and 3 none, as either set's green or no light reads the other's red); 'a': RAW_GREEN (3) green, RAW_OFF
 *     (0) and RAW_NONE (15) no light; 'b': 2 green, 0 red, RAW_NONE (15) no light (a G12's, matched on the car by
 *     Raslin777's Road Sight). Any other lit code shows as red, a learned red and yellow as that. Each code seen is logged
 *     once and listed by seen().
 *     A camera light counts only while the car is slow, where the map (opts.map, if given) has a light ahead or
 *     has no word on it, once the same colour came again CAM_CONFIRM_MS or more after its first report (a glint, a
 *     car's lamp far ahead, is gone by then), and for CAM_KEEP_MS after its last report; none until the car has driven
 *     since start (a parked car's camera, just started, reports lights that are not there).
 *
 * Learning the codes (learn()): when the car moves off after standing at a light, the light ahead's code then is its
 * green and the code it showed while the car stood (STOOD_MS or longer) its red; a code between the two shown at most
 * BETWEEN_MS is its red and yellow. A code is taken once it has been seen so VOTES times more than any other, and kept
 * (o.learned) from start to start.
 * Values come as numbers, enum names or { value } objects (num()).
 *
 * Shown only while the car's speed is known and at most SLOW_KMH: the last light seen, within RED_KEEP_MS (a camera light CAM_KEEP_MS), unless the
 * car drove on (over SLOW_KMH for PASSED_MS) after it. A green within RED_KEEP_MS of a red: "GO" and the gong for
 * GO_MS (at most one each QUIET_MS), then the green alone. The gong: BMW's gong player (IGPCommand.requestGong), as
 * alexp50's Green Light Alert (bmw-apps, MIT) plays it.
 *
 *   const g = new GreenLight({ signals, log, speed: () => kmh, now, codes: () => 'auto', gong: () => true, learned: { get, set } });
 *   await g.start();     g.on('show', (s) => ...)   s: null, or { colour: 'red' | 'redyellow' | 'yellow' | 'green', go }
 *   g.shown() -> the same       g.found() -> true (a source answers), false (none did within LOOK_MS), null (looking)
 */
const EventEmitter = require('events');

const FORESIGHT = 'de.bmw.dass.driverassistanceapplications.TrafficSignDisplayControl';
const CAMERA = 'de.bmw.environmentalmodel.TrafficLightRecognitionFrontCameraLegacy';
const GONG = 'de.bmw.infotainment.gp.gongplayer.IGPCommand';
const EVENTS = { AMPEL_ROT: 12, AMPEL_ROT_GELB: 13, AMPEL_GELB: 14, AMPEL_GRUEN: 15, AMPEL_GRUEN_PULSIEREND: 16,
    AMPEL_GRUEN_SCHILD_RECHTS_OBEN: 17, AMPEL_GRUEN_SCHILD_RECHTS_UNTEN: 18 };
const RAW_OFF = 0, RAW_GREEN = 3, RAW_NONE = 15;
const CODES = { a: { green: RAW_GREEN, off: [RAW_OFF, RAW_NONE] }, b: { green: 2, off: [RAW_NONE] } };
const UNSURE = { green: null, off: [RAW_OFF, 2, RAW_GREEN, RAW_NONE] };
const CAM_CONFIRM_MS = 300;      // a camera colour counts once reported again this long after its first report
const CAM_KEEP_MS = 5000;         // and is shown this long after its last report
const CAM_MIX_MS = 1500;          // no place sent: a non-green camera object this soon after a green is another light in view
const OBJECT_MS = 1000;           // a light object counts this long after its last report
const ASIDE_M = 12;               // farther beside the car's line: another road's light
const FAR_M = 150;                // a place nearer than this (and farther than NEAR_M) ahead is usable
const NEAR_M = 0.5;
const NO_ARROW = [0, 255];        // trafficLightArrow: a plain light
const STOOD_MS = 4000;            // learning: the car stood this long at the red
const BETWEEN_MS = 3500;          // learning: a code shown at most this long between red and green is red and yellow
const VOTES = 2;                  // learning: a code is taken once seen so this many times more than any other
const RUNS_KEPT = 8;
const SLOW_KMH = 10;
const RED_KEEP_MS = 120000;
const GO_MS = 4000;
const QUIET_MS = 10000;
const LOOK_MS = 30000;
const TICK_MS = 500;
const PASSED_MS = 10000;           // over SLOW_KMH this long: driven past the light
const MOVED_KMH = 3;
// the gong as BMW's audio interface names its enums; GONG_NUMBERS as older builds sent it, tried when the names are refused
const GONG_CALL = { location: 0, identifier: 208, duration: 'SINGLE', type: 'SAMPLE_GONG', distance: 0, angle: 0 };
const GONG_NUMBERS = { location: 0, identifier: 208, duration: 0, type: 16, distance: 0, angle: 0 };
const GONG_TIMEOUT_MS = 2500;      // a gong request unanswered this long: timed out (it may well have played)
const GONG_REJECTS = 2;            // the names refused this many times in a row (no form known): numbers from then on
const GONG_HEARD = 'gongStatusChangeAndConfirmation';   // the gong player's answer (a broadcast)

/* The gong request's form from the app's interface config for IGPCommand (signals.loadConfig): 'names' when
 * requestGong's duration and type are enums with the names SINGLE and SAMPLE_GONG (as alexp50's Cluster Light Keeper
 * checks), 'numbers' when they are plain numbers, null when the config says neither. */
function gongForm(cfg) {
    const m = cfg && cfg.methods && cfg.methods.requestGong, fields = m && m.schema && m.schema.e;
    if (!Array.isArray(fields)) return null;
    const field = (n) => fields.filter((f) => f && f.n === n)[0];
    const d = field('duration'), t = field('type');
    if (!d || !t) return null;
    if (d.t === 'Enum' && t.t === 'Enum') return d.e && d.e.SINGLE === 0 && t.e && t.e.SAMPLE_GONG === 16 ? 'names' : null;
    return d.t !== 'Enum' && t.t !== 'Enum' ? 'numbers' : null;
}

/* The config names this (wherever its generator keeps broadcasts): asked for only then. */
function mentions(cfg, name) { try { return !!cfg && JSON.stringify(cfg).indexOf('"' + name + '"') >= 0; } catch (e) { return false; } }

/* A refused call that ran out of time (the gong player may have played it) rather than refused it. */
const timedOut = (e, ms) => ms >= GONG_TIMEOUT_MS - 250 || /time.?out|timed out/i.test(String(e && e.message || e));

/* An enum as the signal gives it (number, name, numeric text or { value }) -> its number, or null. */
function num(v, names) {
    if (typeof v === 'number') return isFinite(v) ? v : null;
    if (v && typeof v === 'object') return num(v.value !== undefined ? v.value : v._value, names);
    if (typeof v === 'string') {
        if (names && names[v] !== undefined) return names[v];
        const n = Number(v);
        return v.trim() !== '' && isFinite(n) ? n : null;
    }
    return null;
}

/* A dispForesightEvent (name, number or { value }) -> 'red' | 'redyellow' | 'yellow' | 'green' | null. */
function foresightColour(ev) {
    const n = num(ev, EVENTS);
    if (n === 12) return 'red';
    if (n === 13) return 'redyellow';
    if (n === 14) return 'yellow';
    if (n >= 15 && n <= 18) return 'green';
    return null;
}

class GreenLight extends EventEmitter {
    constructor(o) {
        super();
        this.signals = o.signals;
        this.log = o.log;
        this.speed = o.speed || (() => null);
        this.codes = o.codes || (() => 'auto');
        this.map = o.map || null;           // optional: ahead(now) -> true | false | null (a mapped light ahead)
        this.gongOn = o.gong || (() => true);   // the gong wanted now (a setting)
        this.store = o.learned || null;     // { get() -> learned codes, set(v) }: kept from start to start
        this.learned = this._read();        // { green, red: [], yellow: [] }, codes learned on this car
        this.votes = { green: {}, red: {}, yellow: {} };
        this.objects = new Map();           // trafficLightID -> { code, arrow, x, y, at }
        this.runs = [];                     // the light ahead's codes, oldest first: { code, from, to }
        this.stoodSince = null;             // the car stands still since
        this.placed = false;                // the camera sent a usable place (logged once)
        this.now = o.now || Date.now;
        this.redAt = -Infinity;    // when a light was last red (or red and yellow)
        this.last = null;          // { colour, at }: the last red, red and yellow or yellow light
        this.state = null;         // what is shown: null or { colour, go }
        this.fastSince = null;
        this.goUntil = 0;
        this.lastGo = -Infinity;
        this.rawSeen = [];
        this.moved = false;        // the car drove (over MOVED_KMH) since start: the camera's lights count from then
        this.timer = null;
        this.startedAt = null;
        this.foresight = null;     // the display's watch, available once its provider answers
        this.cameraUp = false;     // the camera's provider answered, or a light came
        this.cam = null;           // the camera's colour being confirmed: { colour, first, last }
        this.greenAt = -Infinity;  // when the camera last saw a green light object (other lights lose to a fresh green)
        this.gong = null;          // the gong player's proxy
        this.gongHandle = 80;
        this.gongUp = null;        // the gong player available (null: not known yet)
        this.gongForm = null;      // 'names' | 'numbers' from the interface config, null: not known
        this.gongRejected = 0;     // the names refused in a row
        this.gongConfig = null;    // the app's interface config for IGPCommand (the Gong sounds page reads it)
        this.gongHeard = null;     // the gong player's last confirmation: { at, value }
    }

    /* Started again after stop(): the tick runs again, on the watches made at the first start. */
    async start() {
        if (this.timer) return;
        this.timer = setInterval(() => this.tick(), TICK_MS);
        if (this.startedAt !== null) return;
        this.startedAt = this.now();
        const f = this.foresight = await this.signals.watch(FORESIGHT, '1', { displayForesight: (v) => this.light(foresightColour(v && v.dispForesightEvent)) }, this.log);
        if (f.error) this.log.warn('green light: BMW\'s traffic-light display: ' + f.error);
        try {
            const p = await this.signals.proxy(CAMERA, '1');
            await this.signals.on(p, 'RecognitionTrafficLightCamera', (v) => this.camera(v), this.log);
            if (this.signals.onAvailable) await this.signals.onAvailable(p, (on) => { if (on) this.cameraUp = true; });
        } catch (e) { this.log.warn('green light: the camera\'s traffic lights: ' + (e && e.message || e)); }
        try {
            this.gong = await this.signals.proxy(GONG, '1');
            if (this.signals.onAvailable) await this.signals.onAvailable(this.gong, (on) => { this.gongUp = on; });
        } catch (e) { this.log.warn('green light: the gong: ' + (e && e.message || e)); }
        try { this.gongConfig = this.signals.loadConfig ? this.signals.loadConfig(GONG) : null; } catch (e) { this.gongConfig = null; }
        this.gongForm = gongForm(this.gongConfig);
        // what the gong player says back (if this car's interface has it): shown on the Gong sounds page
        if (this.gong && mentions(this.gongConfig, GONG_HEARD)) {
            try { await this.signals.on(this.gong, GONG_HEARD, (v) => { this.gongHeard = { at: this.now(), value: v }; this.emit('gongHeard', v); }, this.log); }
            catch (e) { this.log.warn('green light: the gong player\'s answers: ' + (e && e.message || e)); }
        }
        if (this.gong) this.log.info('green light: the gong is asked for ' + (this.gongForm ? 'by ' + this.gongForm + ' (the interface config)' : 'by name first (the interface config says neither)'));
    }

    /* The camera's codes in use: { green, off: [], yellow: [] }. */
    table() {
        const pick = this.codes(), l = this.learned;
        if (pick === 'a' || pick === 'b') return Object.assign({ yellow: [] }, CODES[pick]);
        if (l.green === null) return Object.assign({ yellow: [] }, UNSURE);
        const off = [RAW_NONE].concat(l.red.indexOf(RAW_OFF) < 0 && l.yellow.indexOf(RAW_OFF) < 0 && l.green !== RAW_OFF ? [RAW_OFF] : []);
        return { green: l.green, off, yellow: l.yellow.slice() };
    }

    /* A code's colour under the codes in use: 'green', 'redyellow', 'red', or null (no light). */
    colourOf(code) {
        const set = this.table();
        if (code === null || set.off.indexOf(code) >= 0) return null;
        return code === set.green ? 'green' : set.yellow.indexOf(code) >= 0 ? 'redyellow' : 'red';
    }

    /* Each code with its lamp ('red', 'yellow', 'green'), for the Road page's light. */
    lamps() {
        const out = {}, set = this.table();
        [0, 1, 2, 3, 4, 5, 6, 7].forEach((c) => { const k = this.colourOf(c); if (k) out[c] = k === 'redyellow' ? 'yellow' : k; });
        if (set.green !== null) out[set.green] = 'green';
        return out;
    }

    /* One light object of the camera. */
    camera(v) {
        if (!v) return;
        this.cameraUp = true;
        const t = this.now(), id = num(v.trafficLightID), code = num(v.trafficLightColor);
        if (code === null || code === RAW_NONE) { if (id !== null) this.objects.delete(id); return; }
        // a parked car's camera, just started, can report a light that is not there: none counts before it drives
        if (!this._moved()) return;
        if (this.rawSeen.length < 16 && this.rawSeen.indexOf(code) < 0) {
            this.rawSeen.push(code);
            this.log.info('green light: camera colour code ' + code + ' (light ' + id + ', arrow ' + num(v.trafficLightArrow) + ')');
        }
        const x = num(v.trafficLightPositionX), y = num(v.trafficLightPositionY), arrow = num(v.trafficLightArrow);
        const placed = x !== null && y !== null && x > NEAR_M && x <= FAR_M && Math.abs(y) <= 60;
        if (placed && !this.placed) { this.placed = true; this.log.info('green light: the camera sends where its lights are'); }
        this.objects.set(id === null ? -1 : id, { code, arrow, x: placed ? x : null, y: placed ? y : null, at: t });
        // far lights (and lamps taken for them) are seen while driving: only a slow car's count
        if (!this._slow()) { this.cam = null; return; }
        const ahead = this.ahead(t);
        if (!ahead) return;
        this._run(ahead.code, t);
        const colour = this.colourOf(ahead.code);
        if (!colour) return;
        // no place sent: the camera's objects come one after another, the light ahead among other lanes' and arrows.
        // A non-green object seen while a green is still fresh is one of those others: keep the green.
        if (!ahead.placed) {
            if (colour === 'green') this.greenAt = t;
            else if (t - this.greenAt <= CAM_MIX_MS) return;
        }
        // the downloaded map knows the light: none where it has none ahead (a lamp, a sign taken for a light)
        if (this.map && this.map.ahead(t) === false) return;
        const c = this.cam && this.cam.colour === colour && t - this.cam.last <= CAM_KEEP_MS ? this.cam : (this.cam = { colour, first: t, last: t });
        c.last = t;
        if (t - c.first >= CAM_CONFIRM_MS) this.light(colour, 'camera');
    }

    /* The light ahead among the objects reported within OBJECT_MS: { code, placed }, or null. */
    ahead(t) {
        let best = null, last = null, lastLit = null;
        this.objects.forEach((o, id) => {
            if (t - o.at > OBJECT_MS) { this.objects.delete(id); return; }
            if (!last || o.at >= last.at) last = o;
            if (this.colourOf(o.code) && (!lastLit || o.at >= lastLit.at)) lastLit = o;
            if (o.x === null || Math.abs(o.y) > ASIDE_M) return;
            const plain = o.arrow === null || NO_ARROW.indexOf(o.arrow) >= 0;
            const score = Math.abs(o.y) + o.x * 0.02 + (plain ? 0 : 100);
            if (!best || score < best.score) best = { code: o.code, placed: true, score };
        });
        if (best) return best;
        const anyPlaced = [...this.objects.values()].some((o) => o.x !== null);
        const one = lastLit || last;
        return one && !anyPlaced ? { code: one.code, placed: false } : null;
    }

    /* The light ahead's codes as runs, for learning. */
    _run(code, t) {
        const r = this.runs[this.runs.length - 1];
        if (r && r.code === code && t - r.to <= 2000) { r.to = t; return; }
        this.runs.push({ code, from: t, to: t });
        while (this.runs.length > RUNS_KEPT) this.runs.shift();
    }

    /* The car moved off after standing: what the light ahead showed is learned from (see the top of this file). */
    learn(t) {
        const runs = this.runs, n = runs.length, go = runs[n - 1];
        if (!go || t - go.to > 1500) return;
        if (this.map && this.map.ahead(t) === false) return;
        let i = n - 2;
        const between = i >= 0 && runs[i].to - runs[i].from <= BETWEEN_MS && runs[i].code !== go.code ? runs[i--] : null;
        const red = i >= 0 ? runs[i] : null;
        if (!red || red.code === go.code || red.to - red.from < STOOD_MS || this.stoodSince === null || red.to < this.stoodSince) return;
        const vote = (kind, code) => { this.votes[kind][code] = (this.votes[kind][code] || 0) + 1; };
        vote('green', go.code); vote('red', red.code); if (between) vote('yellow', between.code);
        const winner = (kind) => {
            const v = this.votes[kind], codes = Object.keys(v).sort((a, b) => v[b] - v[a]);
            return codes.length && v[codes[0]] - (v[codes[1]] || 0) >= VOTES ? Number(codes[0]) : null;
        };
        const g = winner('green'), r = winner('red'), y = winner('yellow'), l = this.learned;
        const next = { green: g !== null ? g : l.green, red: l.red.slice(), yellow: l.yellow.slice() };
        if (r !== null && r !== next.green && next.red.indexOf(r) < 0) next.red.push(r);
        if (y !== null && y !== next.green && next.red.indexOf(y) < 0 && next.yellow.indexOf(y) < 0) next.yellow.push(y);
        if (JSON.stringify(next) === JSON.stringify(l)) return;
        this.learned = next;
        this.log.info('green light: learned the camera\'s codes: green ' + next.green + ', red ' + (next.red.join(' ') || '-') + ', red and yellow ' + (next.yellow.join(' ') || '-'));
        if (this.store) { try { this.store.set(next); } catch (e) { this.log.warn('green light: keeping the codes: ' + (e && e.message || e)); } }
    }

    _read() {
        const v = this.store ? this.store.get() : null, ok = (c) => typeof c === 'number' && c >= 0 && c < RAW_NONE;
        return v && typeof v === 'object' && ok(v.green)
            ? { green: v.green, red: (Array.isArray(v.red) ? v.red : []).filter(ok), yellow: (Array.isArray(v.yellow) ? v.yellow : []).filter(ok) }
            : { green: null, red: [], yellow: [] };
    }

    /* What was learned: { green, red, yellow } (green null: nothing yet). */
    codesLearned() { return this.learned; }

    /* The camera's colour codes seen since start, lit ones only (the set's no-light codes left out). */
    seen() { return this.rawSeen.slice(); }

    _moved() {
        const kmh = this.speed(), t = this.now();
        if (typeof kmh === 'number' && isFinite(kmh)) {
            if (kmh < 1) { if (this.stoodSince === null) this.stoodSince = t; }
            else if (kmh > MOVED_KMH && this.stoodSince !== null) { if (t - this.stoodSince >= STOOD_MS) this.learn(t); this.stoodSince = null; }
            if (kmh > MOVED_KMH) this.moved = true;
        }
        return this.moved;
    }

    _slow() { const kmh = this.speed(); return typeof kmh === 'number' && isFinite(kmh) && kmh <= SLOW_KMH; }

    /* A light's colour now. */
    light(colour, from) {
        const t = this.now();
        if (!colour) return;
        const wasRed = t - this.redAt <= RED_KEEP_MS;
        if (colour === 'red' || colour === 'redyellow') this.redAt = t;
        this.last = { colour, at: t, keep: from === 'camera' ? CAM_KEEP_MS : RED_KEEP_MS };
        if (colour === 'green' && wasRed && this._slow() && t - this.lastGo >= QUIET_MS) {
            this.redAt = -Infinity;
            this.lastGo = t;
            this.goUntil = t + GO_MS;
            this.log.info('green light: green after red');
            this._set({ colour: 'green', go: true });
            this._playGong();
            return;
        }
        if (colour !== 'green') this.goUntil = 0;
        this.tick();
    }

    /* What is shown now: faster than SLOW_KMH (or no speed known) nothing; the light forgotten once driven past it
     * (over SLOW_KMH for PASSED_MS) or seen long ago. */
    tick() {
        const t = this.now();
        this._moved();
        if (!this._slow()) {
            if (this.fastSince === null) this.fastSince = t;
            if (t - this.fastSince >= PASSED_MS) { this.last = null; this.redAt = -Infinity; }
            this.goUntil = 0;
            return this._set(null);
        }
        this.fastSince = null;
        if (t < this.goUntil) return null;
        const l = this.last;
        this._set(l && t - l.at <= l.keep ? { colour: l.colour, go: false } : null);
        return null;
    }

    _set(s) {
        const was = this.state;
        if (was === s || (was && s && was.colour === s.colour && was.go === s.go)) return null;
        this.state = s;
        this.emit('show', s);
        return null;
    }

    /* The gong: in the form the interface config names; with none known, by name, and by number only when the gong
     * player refused the names (not when it timed out: it may have played, and a second request would gong twice).
     * The numbers become the form only after GONG_REJECTS refusals in a row, so one bad moment does not decide it.
     * Nothing is asked while the gong player is known to be away. */
    _playGong() {
        if (!this.gong || !this.signals.call || !this.gongOn()) return Promise.resolve();
        if (this.gongUp === false) { this.log.warn('green light: gong: the gong player is not available'); return Promise.resolve(); }
        const warn = (e) => this.log.warn('green light: gong: ' + (e && e.message || e));
        const ask = (params) => {
            this.gongHandle = (this.gongHandle + 1) & 255;
            return Promise.resolve(this.signals.call(this.gong, 'requestGong', Object.assign({ handle: this.gongHandle }, params), GONG_TIMEOUT_MS));
        };
        const form = this.gongForm || (this.gongRejected >= GONG_REJECTS ? 'numbers' : 'names');
        const sent = Date.now();
        return ask(form === 'names' ? GONG_CALL : GONG_NUMBERS).then(() => {
            if (!this.gongForm && form === 'names') this.gongRejected = 0;
        }, (e) => {
            if (this.gongForm || form === 'numbers' || timedOut(e, Date.now() - sent)) return warn(e);
            this.gongRejected += 1;
            this.log.warn('green light: gong by name refused (' + (e && e.message || e) + '): asking with numbers');
            return ask(GONG_NUMBERS).catch(warn);
        });
    }

    /* The gong now, as at a green after red (the app's test button). */
    testGong() { return this._playGong(); }

    /* One gong as given (the Gong sounds page), whatever the gong setting: resolves to { ok, handle, result } or
     * { ok: false, handle, error, timedOut } (a request unanswered in time may well have played). */
    askGong(values) {
        if (!this.gong || !this.signals.call) return Promise.resolve({ ok: false, handle: null, error: 'the gong player is not reachable' });
        if (this.gongUp === false) return Promise.resolve({ ok: false, handle: null, error: 'the gong player is not available' });
        this.gongHandle = (this.gongHandle + 1) & 255;
        const handle = this.gongHandle, sent = Date.now();
        return Promise.resolve()
            .then(() => this.signals.call(this.gong, 'requestGong', Object.assign({ handle }, values), GONG_TIMEOUT_MS))
            .then((result) => ({ ok: true, handle, result }),
                (e) => ({ ok: false, handle, error: String(e && e.message || e), timedOut: timedOut(e, Date.now() - sent) }));
    }

    shown() { return this.state; }

    found() {
        if (this.cameraUp || (this.foresight && this.foresight.available)) return true;
        return this.startedAt !== null && this.now() - this.startedAt > LOOK_MS ? false : null;
    }

    stop() { clearInterval(this.timer); this.timer = null; }
}

module.exports = { GreenLight, foresightColour, num, gongForm, GONG_HEARD, RAW_GREEN, CODES, GONG_CALL, GONG_NUMBERS, GONG_REJECTS, CAM_CONFIRM_MS, CAM_KEEP_MS, CAM_MIX_MS, SLOW_KMH, GO_MS, QUIET_MS, LOOK_MS, RED_KEEP_MS,
    OBJECT_MS, ASIDE_M, STOOD_MS, BETWEEN_MS, VOTES };
