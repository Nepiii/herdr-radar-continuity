'use strict';

// Each kind that runs wears a colour of its own (RDR-6): a review and a script
// left in the background used to share one teal. The colours are held here to
// what they promise — distinct, never red or green, readable on a light and on
// a dark panel — and the sidebar block to drawing them, which it does by value
// rules that read a colour mark carried in the value (lib/logos.js
// colourMarker).

const test = require('node:test');
const assert = require('node:assert/strict');

const palette = require('../lib/palette');
const logos = require('../lib/logos');
const managed = require('../lib/managed-config');
const state = require('../lib/state');

const KINDS = Object.keys(logos.RUNNING_ANIMATIONS);
const VARIANTS = ['light', 'dark'];

/* ------------------------------------------------------- colour science */

function linear(hex) {
  return [1, 3, 5].map((at) => {
    const c = parseInt(hex.slice(at, at + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
}

function contrast(a, b) {
  const lum = (hex) => {
    const [r, g, bl] = linear(hex);
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function oklab(hex) {
  const [r, g, b] = linear(hex);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function distance(a, b) {
  const [x, y] = [oklab(a), oklab(b)];
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}

function hue(hex) {
  const [, a, b] = oklab(hex);
  return ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
}

function chroma(hex) {
  const [, a, b] = oklab(hex);
  return Math.hypot(a, b);
}

// The panels the sidebar sits on: Herdr's light and dark built-ins.
const GROUNDS = {
  light: { panels: ['#ffffff', '#e1e2e7', '#eff1f5'], floor: 3.5 },
  dark: { panels: ['#1a1b26', '#24283b', '#1e1e2e'], floor: 4.5 },
};

/* ------------------------------------------------------------- palette */

test('every kind that runs has a colour, on both panels', () => {
  for (const variant of VARIANTS) {
    assert.deepEqual(Object.keys(palette.runningFor(variant)).sort(), [...KINDS].sort(), variant);
  }
});

test('the running colours read on their panel', () => {
  for (const variant of VARIANTS) {
    const { panels, floor } = GROUNDS[variant];
    for (const [kind, colour] of Object.entries(palette.runningFor(variant))) {
      for (const panel of panels) {
        assert.ok(contrast(colour, panel) >= floor, `${variant} ${kind} ${colour} on ${panel}`);
      }
    }
  }
});

test('no two kinds share a colour', () => {
  for (const variant of VARIANTS) {
    const colours = Object.entries(palette.runningFor(variant));
    for (let i = 0; i < colours.length; i += 1) {
      for (let j = i + 1; j < colours.length; j += 1) {
        const [a, ca] = colours[i];
        const [b, cb] = colours[j];
        assert.ok(distance(ca, cb) >= 0.085, `${variant}: ${a} ${ca} and ${b} ${cb} are too close`);
      }
    }
  }
});

// Red is waiting on you and green is done; a running row in either would read
// as that state.
test('no running colour is red or green', () => {
  for (const variant of VARIANTS) {
    const reserved = [palette.state.blocked, palette.state.done];
    for (const [kind, colour] of Object.entries(palette.runningFor(variant))) {
      const h = hue(colour);
      assert.ok(!(h < 45 || h > 350), `${variant} ${kind} ${colour} is red (hue ${Math.round(h)})`);
      assert.ok(!(h > 125 && h < 170), `${variant} ${kind} ${colour} is green (hue ${Math.round(h)})`);
      for (const other of reserved) {
        assert.ok(distance(colour, other) >= 0.08, `${variant} ${kind} ${colour} is too close to ${other}`);
      }
    }
  }
});

test('the coordinator colour is a neutral apart from every idle tier', () => {
  for (const variant of VARIANTS) {
    const colours = palette.stateFor(variant);
    const { panels, floor } = GROUNDS[variant];
    assert.ok(chroma(colours.coordinator) < 0.04, `${variant}: not a neutral`);
    for (const panel of panels) assert.ok(contrast(colours.coordinator, panel) >= floor, `${variant} on ${panel}`);
    for (const tier of ['idleFresh', 'idleNormal', 'idleStale', 'idle']) {
      assert.ok(distance(colours.coordinator, colours[tier]) >= 0.08, `${variant}: too close to ${tier}`);
    }
  }
});

/* ------------------------------------------------------------- markers */

test('each colour key has a mark of its own, invisible, and the prose has none', () => {
  const marks = logos.COLOUR_KEYS.map((key) => logos.colourMarker(key));
  assert.equal(new Set(marks).size, marks.length);
  for (const mark of marks) assert.match(mark, /^\u200b{2,}$/);
  assert.equal(logos.runningMarker('some-new-word'), logos.runningMarker('other'), 'an unknown word is other');
  // The group indent rides on one zero-width space: never a colour mark.
  for (const indent of state.INDENTS) assert.equal(/\u200b\u200b/.test(indent), false);
});

/* ------------------------------------------------------- sidebar rules */

// Pull a cell's colour and rules out of the generated block, the way Herdr
// reads them: the cell's own fg, then each `contains` rule in order.
function cellOf(block, token) {
  const at = block.lastIndexOf('{', block.indexOf(`token = "${token}"`));
  assert.ok(at !== -1, `no ${token} cell`);
  let end = at;
  for (let depth = 0; end < block.length; end += 1) {
    if (block[end] === '{') depth += 1;
    else if (block[end] === '}' && --depth === 0) break;
  }
  const text = block.slice(at, end + 1);
  const fg = /token = "[^"]+", fg = "(#[0-9a-f]{6})"/.exec(text)[1];
  const rules = [...text.matchAll(/\{ contains = "((?:\\u[0-9A-F]{4})+)", fg = "(#[0-9a-f]{6})" \}/g)].map((m) => ({
    contains: m[1].replace(/\\u([0-9A-F]{4})/g, (_, code) => String.fromCharCode(parseInt(code, 16))),
    fg: m[2],
  }));
  return { fg, rules };
}

function colourOf(cell, value) {
  return cell.rules.find((rule) => value.includes(rule.contains))?.fg ?? cell.fg;
}

const entry = { name: 'claude', title: 'Fix the parser' };

test('a running title and its icon wear the colour of their kind', () => {
  for (const variant of VARIANTS) {
    const block = managed.sidebarBlock(variant);
    const title = cellOf(block, '$title_running');
    const icon = cellOf(block, '$logo_run');
    assert.ok(title.rules.length > 0 && icon.rules.length > 0, variant);
    for (const kind of [...KINDS, 'some-new-word']) {
      const expected = palette.runningFor(variant)[kind] ?? palette.runningFor(variant).other;
      for (const indent of state.INDENTS) {
        for (const step of [0, 1, 5]) {
          const line = state.composeLine(entry, 'running', '', indent, step, '', kind);
          assert.equal(colourOf(title, line.titlePrefix + entry.title), expected, `${variant} ${kind} title`);
        }
        const line = state.composeLine(entry, 'running', '', indent, 0, '', kind);
        assert.equal(colourOf(icon, line.logo), expected, `${variant} ${kind} icon`);
      }
    }
  }
});

test('the Spaces idle cell colours what runs and the coordinator, and leaves idle alone', () => {
  for (const variant of VARIANTS) {
    const cell = cellOf(managed.sidebarBlock(variant), '$space_idle');
    const colours = palette.stateFor(variant);
    for (const kind of KINDS) {
      assert.equal(colourOf(cell, state.spaceMark('running', kind)), palette.runningFor(variant)[kind], kind);
    }
    assert.equal(colourOf(cell, state.spaceMark('coordinator')), colours.coordinator);
    for (const tier of ['idle_fresh', 'idle', 'idle_stale'])
      assert.equal(colourOf(cell, state.spaceMark(tier)), colours.idle);
  }
});

test('no cell carries more rules than Herdr takes', () => {
  for (const variant of VARIANTS) {
    const block = managed.sidebarBlock(variant);
    for (const token of ['$title_running', '$logo_run', '$space_idle']) {
      assert.ok(cellOf(block, token).rules.length <= 16, `${variant} ${token}`);
    }
  }
});
