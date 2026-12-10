// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * gongs.js - the gong sounds this car's gong player takes, and a request for one of them.
 *
 * What the gong player (IGPCommand.requestGong) takes comes from the app's interface config, which the installer
 * writes from the car's own catalog: requestGong's fields, each { n: name, t: type, e: { NAME: number } for an enum }.
 * Nothing about the sounds is published; the one known to work is sound 208 of type SAMPLE_GONG, played once.
 *
 *   const d = describe(cfg)       -> { ok, why, fields: [{ name, type, values: [[NAME, n]] | null, range: [lo, hi] | null }] }
 *   const sel = start(d)          -> { identifier, type }: where the dials start (the known sound where it can)
 *   step(d, sel, 'identifier', 1) -> the next sound (enum: the next name; number: + 1, round at the type's ends)
 *   request(d, sel)               -> the requestGong values: the dials, the rest at their "nothing" (0), duration once
 */

const DIALS = ['identifier', 'type'];                 // what makes the sound: its number and its type
const KNOWN = { identifier: 208, type: 16 };          // the gong known to work (TheoneLT83's, alexp50's)
const ONCE = 'SINGLE';                                 // the duration that plays once: never a repeating one
const RANGES = { UInt8: [0, 255], UInt16: [0, 65535], UInt32: [0, 4294967295], Int8: [-128, 127], Int16: [-32768, 32767],
    Int32: [-2147483648, 2147483647], Boolean: [0, 1], Bool: [0, 1] };

/* requestGong's fields from the interface config, or why there are none. */
function describe(cfg) {
    if (!cfg) return { ok: false, why: 'The car\'s gong interface was not found', fields: [] };
    const m = cfg.methods && cfg.methods.requestGong, list = m && m.schema && m.schema.e;
    if (!Array.isArray(list)) return { ok: false, why: 'The car\'s gong interface has no requestGong', fields: [] };
    const fields = list.filter((f) => f && typeof f.n === 'string').map((f) => {
        const isEnum = f.t === 'Enum' && f.e && typeof f.e === 'object';
        const values = isEnum ? Object.keys(f.e).filter((k) => typeof f.e[k] === 'number').map((k) => [k, f.e[k]]).sort((a, b) => a[1] - b[1]) : null;
        return { name: f.n, type: String(f.t || '?'), values, range: isEnum ? null : RANGES[f.t] || null };
    });
    const odd = fields.filter((f) => f.name !== 'handle' && !f.values && !f.range);
    if (odd.length) return { ok: false, why: 'A field the page cannot fill: ' + odd.map((f) => f.name + ' (' + f.type + ')').join(', '), fields };
    const dur = fields.filter((f) => f.name === 'duration')[0];
    if (dur && dur.values && !dur.values.some((v) => v[0] === ONCE)) return { ok: false, why: 'No duration that plays once (' + ONCE + ')', fields };
    if (!DIALS.some((n) => fields.some((f) => f.name === n))) return { ok: false, why: 'No sound number or type in the request', fields };
    return { ok: true, why: null, fields };
}

const field = (d, name) => d.fields.filter((f) => f.name === name)[0] || null;

/* Where the dials start: the known sound, or the first there is. */
function start(d) {
    const sel = {};
    DIALS.forEach((n) => {
        const f = field(d, n);
        if (!f) return;
        if (f.values) {
            const known = f.values.filter((v) => v[1] === KNOWN[n])[0];
            sel[n] = (known || f.values[0] || [null])[0];
        } else {
            sel[n] = f.range && KNOWN[n] >= f.range[0] && KNOWN[n] <= f.range[1] ? KNOWN[n] : f.range ? f.range[0] : 0;
        }
    });
    return sel;
}

/* The selection with one dial moved by dir (1 or -1), round at the ends. */
function step(d, sel, name, dir) {
    const f = field(d, name), out = Object.assign({}, sel);
    if (!f) return out;
    if (f.values) {
        if (!f.values.length) return out;
        const i = f.values.map((v) => v[0]).indexOf(sel[name]), n = f.values.length;
        out[name] = f.values[((i < 0 ? 0 : i + dir) % n + n) % n][0];
    } else if (f.range) {
        const lo = f.range[0], hi = f.range[1], v = typeof sel[name] === 'number' ? sel[name] + dir : lo;
        out[name] = v > hi ? lo : v < lo ? hi : v;
    }
    return out;
}

/* A field's "nothing": an enum's name for 0 (else its lowest), a number's 0 (or its lowest when 0 is out of range). */
function rest(f) {
    if (f.values) {
        const zero = f.values.filter((v) => v[1] === 0)[0];
        return (zero || f.values[0] || [0])[0];
    }
    return f.range && (0 < f.range[0] || 0 > f.range[1]) ? f.range[0] : 0;
}

/* The values for requestGong (handle added by the caller): the dials as selected, the duration once, the rest 0. */
function request(d, sel) {
    const out = {};
    d.fields.forEach((f) => {
        if (f.name === 'handle') return;
        if (f.name === 'duration') out.duration = f.values ? ONCE : 0;
        else if (DIALS.indexOf(f.name) >= 0 && sel[f.name] !== undefined) out[f.name] = sel[f.name];
        else out[f.name] = rest(f);
    });
    return out;
}

/* A dial's value as words: an enum's name and number, or the number. */
function label(d, sel, name) {
    const f = field(d, name), v = sel[name];
    if (!f || v === undefined) return '-';
    if (!f.values) return String(v);
    const hit = f.values.filter((x) => x[0] === v)[0];
    return hit ? hit[0] + ' (' + hit[1] + ')' : String(v);
}

/* What a field takes, in words, at most max characters. */
function takes(f, max) {
    let s;
    if (f.name === 'handle') s = 'set by the app (' + f.type + ')';
    else if (f.values) s = f.values.length + ': ' + f.values.map((v) => v[0] + ' ' + v[1]).join(', ');
    else s = 'a number (' + f.type + (f.range ? ', ' + f.range[0] + ' to ' + f.range[1] : '') + ')';
    return max && s.length > max ? s.slice(0, max - 3) + '...' : s;
}

module.exports = { describe, start, step, request, label, takes, field, DIALS, KNOWN, ONCE, RANGES };
