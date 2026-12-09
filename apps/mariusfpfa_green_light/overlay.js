// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * overlay - the traffic light green_light.js shows ({ colour, go } or null), drawn on the instrument cluster and the
 * head-up display through cluster-render, the renderer Robert Nisipeanu's Maps on cluster installs. Each place is one
 * image layer of class "alert" (over the map), shown only while there is a light to show.
 *
 *   const o = new Overlay({ log, canvas: (w, h) => new Canvas(w, h) });   // opts.Client, opts.socketPath: for tests
 *   o.show(light, { cluster: true, hud: true, place: 'middle' });           // place on the cluster: middle, left, right
 *   o.status() -> { renderer, cluster, hud }   words for the app's screen
 *   o.close();
 *
 * The cluster's light is on the `map` target (1088x480, the middle of the cluster): it shows over the phone's map while
 * Maps on cluster shows it, and waits while BMW's own content holds that place (the layer never takes it from BMW).
 * The HUD's is on `hud`, laid out from the size the renderer says (800x480, or 480x240 on the F series HUD), and gives
 * way to BMW's pop-ups there as every app's layer does.
 *
 * The renderer's client: the copy the installed cluster-render carries (it matches the running service), else the
 * copy in this app (cluster_render_client.js, MPL-2.0).
 */
const path = require('path');

const INSTALLED_CLIENT = '/var/opt/cluster-render/current/cluster_render_client.js';
const APP_NAME = 'mariusfpfa_green_light';

const GREEN = '#25e05a', RED = '#ff3b30', AMBER = '#ffb020';
const LAMPS = [[RED, '#4a1414'], [AMBER, '#4a3e10'], [GREEN, '#123d1f']];
const LIT = { red: [0], redyellow: [0, 1], yellow: [1], green: [2] };

/* The picture: the light w x h, "GO" under it in goH more; drawn into an image of IMG_W x IMG_H. */
const CLUSTER = { w: 56, h: 150, goH: 34 };
const HUD = { w: 44, h: 112, goH: 26 };
const imageSize = (l) => ({ w: Math.round(l.w * 1.5), h: l.h + 4 + l.goH });

const MAP_W = 1088;
const CLUSTER_Y = 20, CLUSTER_SIDE = 150;      // from the top; left / right: this far in from the edge (clear of the dials)
const HUD_Y = 143 / 480;                       // the top of the light, as a share of the HUD's height

function loadClient(log) {
    for (const file of [INSTALLED_CLIENT, path.join(__dirname, 'cluster_render_client.js')]) {
        try {
            const m = require(file);
            if (m && m.ClusterRender) return m.ClusterRender;
        } catch (e) { /* next */ }
    }
    if (log) log.warn('green light overlay: no cluster-render client found');
    return null;
}

/* The light (s: { colour, go }) into a canvas of imageSize(l), the light centred, "GO" under it. */
function drawLight(cv, l, s) {
    const size = imageSize(l), x0 = (size.w - l.w) / 2, cx = size.w / 2;
    const lit = (s && LIT[s.colour]) || [];
    cv.clear([0, 0, 0, 0]);
    cv.roundRect(x0, 0, l.w, l.h, l.w * 0.3, '#0b0f14e6');
    cv.strokeRoundRect(x0, 0, l.w, l.h, l.w * 0.3, Math.max(1, l.w * 0.04), '#3a4450');
    const r = l.w * 0.33, step = l.h / 3;
    LAMPS.forEach((c, i) => {
        const cy = step * i + step / 2, on = lit.indexOf(i) >= 0;
        if (on) cv.circle(cx, cy, r * 1.3, c[0] + '55');       // glow
        cv.circle(cx, cy, r, on ? c[0] : c[1]);
    });
    if (s && s.go) cv.text('GO', cx, l.h + 4 + l.goH * 0.86, l.goH, GREEN, { font: 'bold', align: 'center', literal: true });
    return cv;
}

/* The pixels of a canvas as the renderer takes them (RGBA rows, straight alpha). */
const pixelsOf = (cv) => Buffer.from(cv.d.buffer, cv.d.byteOffset, cv.d.length);

/* A target's size from the renderer's hello ('map:1088x480,panel:1920x720,hud:800x480'), or null. */
function targetSize(targets, name) {
    const m = new RegExp('(?:^|,)' + name + ':(\\d+)x(\\d+)').exec(targets || '');
    return m ? { w: Number(m[1]), h: Number(m[2]) } : null;
}

/* Where the light goes on the cluster's map target (map: its size). */
function clusterRect(place, map) {
    const s = imageSize(CLUSTER), w = (map && map.w) || MAP_W;
    const x = place === 'left' ? CLUSTER_SIDE : place === 'right' ? w - CLUSTER_SIDE - s.w : Math.round((w - s.w) / 2);
    return { x, y: CLUSTER_Y, w: s.w, h: s.h };
}

/* Where it goes on the HUD (hud: its size), scaled with the HUD's height. */
function hudRect(hud) {
    const W = (hud && hud.w) || 800, H = (hud && hud.h) || 480, k = H / 480, s = imageSize(HUD);
    const w = Math.round(s.w * k), h = Math.round(s.h * k);
    return { x: Math.round((W - w) / 2), y: Math.round(HUD_Y * H), w, h };
}

class Overlay {
    constructor(o) {
        this.log = o.log;
        this.canvas = o.canvas;
        const Client = o.Client || loadClient(o.log);
        this.state = { renderer: Client ? 'connecting' : 'not installed', cluster: 'off', hud: 'off' };
        this.want = { light: null, cluster: false, hud: false, place: 'middle' };
        this.drawn = {};               // ref -> what its pixels show now
        this.vis = {};                 // ref -> shown now
        if (!Client) return;
        const cr = this.cr = new Client(APP_NAME, o.socketPath);
        const c = imageSize(CLUSTER), h = imageSize(HUD);
        const common = { klass: 'alert', z: 20, visible: false };
        this.clusterRef = cr.image(Object.assign({ target: 'map', iw: c.w, ih: c.h }, common, clusterRect('middle')));
        this.hudRef = cr.image(Object.assign({ target: 'hud', iw: h.w, ih: h.h }, common, hudRect(null)));
        this.vis[this.clusterRef] = false;
        this.vis[this.hudRef] = false;
        cr.on('ready', () => {
            this.state.renderer = 'connected';
            // the HUD's size can change between connections (the F series HUD is found after a while): laid out again.
            // The client makes the layers again with their last settings and pixels by itself.
            this._apply(true);
        });
        cr.on('disconnected', () => { this.state.renderer = 'reconnecting'; });
        cr.on('layer', (ref, st, reason) => {
            const k = ref === this.clusterRef ? 'cluster' : ref === this.hudRef ? 'hud' : null;
            if (k) this.state[k] = st + (reason ? ' (' + reason + ')' : '');
        });
        cr.on('refused', (op, ref, reason) => {
            if (this.log) this.log.warn('green light overlay: the renderer refused ' + op + ' ' + ref + ': ' + reason);
        });
        cr.on('quarantine', (reason) => { if (reason) this.state.renderer = 'kept off the display: ' + reason; });
        cr.connect();
    }

    /* What to show: light (null: nothing), opts { cluster, hud, place }. */
    show(light, opts) {
        this.want = { light: light || null, cluster: !!(opts && opts.cluster), hud: !!(opts && opts.hud),
            place: (opts && opts.place) || 'middle' };
        this._apply(false);
    }

    _apply(relayout) {
        if (!this.cr) return;
        const w = this.want, targets = this.cr.targets;
        const one = (ref, l, rect, on) => {
            if (!ref) return;
            if (relayout || rect) this.cr.set(ref, rect);
            if (on) {
                const key = w.light.colour + (w.light.go ? '-go' : '');
                if (this.drawn[ref] !== key) {
                    const s = imageSize(l);
                    this.cr.pixels(ref, null, pixelsOf(drawLight(this.canvas(s.w, s.h), l, w.light)));
                    this.drawn[ref] = key;
                }
            }
            if (this.vis[ref] !== !!on) { this.vis[ref] = !!on; this.cr.set(ref, { visible: !!on }); }
        };
        const place = clusterRect(w.place, targetSize(targets, 'map'));
        const moved = !this.at || this.at.x !== place.x;
        this.at = place;
        one(this.clusterRef, CLUSTER, relayout || moved ? place : null, !!(w.light && w.cluster));
        one(this.hudRef, HUD, relayout ? hudRect(targetSize(targets, 'hud')) : null, !!(w.light && w.hud));
    }

    status() { return Object.assign({}, this.state); }

    close() { if (this.cr) this.cr.close(); }
}

module.exports = { Overlay, drawLight, imageSize, clusterRect, hudRect, targetSize, CLUSTER, HUD, INSTALLED_CLIENT, APP_NAME };
