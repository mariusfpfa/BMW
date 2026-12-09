// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/* Draws apps/mariusfpfa_green_light/icon.png (140 x 140, the car's app list): a traffic light, green lit, and "GO".
 *   node tests/green_light/make_icon.js */
const fs = require('fs');
const path = require('path');
const { Canvas } = require('../../kit/runtime/canvas');

const cv = new Canvas(140, 140).clear([0, 0, 0, 0]);
cv.roundRect(4, 4, 132, 132, 30, '#121820');
cv.roundRect(20, 14, 46, 112, 14, '#05080b');
[['#4a1414', 0], ['#4a3e10', 1], ['#25e05a', 2]].forEach(([c, i]) => {
    if (i === 2) cv.circle(43, 33 + i * 37, 21, '#25e05a44');
    cv.circle(43, 33 + i * 37, 15, c);
});
cv.text('GO', 102, 84, 36, '#25e05a', { font: 'bold', align: 'center', literal: true });
const out = path.join(__dirname, '..', '..', 'apps', 'mariusfpfa_green_light', 'icon.png');
fs.writeFileSync(out, cv.png());
console.log('wrote ' + out);
