'use strict';

// Upstream wrote its managed blocks under the name `herdr-radar`; this fork
// writes them as `herdr-radar-continuity`. Every read of Herdr's config
// renames the old markers, so a refresh replaces upstream's blocks and
// `unconfigure` removes them, instead of leaving a second copy of each table
// beside the new one — TOML allows a table once.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const identity = require('../lib/identity');
const managed = require('../lib/managed-config');

function withConfig(text, fn) {
  const xdg = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-markers-'));
  fs.mkdirSync(path.join(xdg, 'herdr'));
  fs.writeFileSync(path.join(xdg, 'herdr', 'config.toml'), text);
  const before = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = xdg;
  try {
    return fn();
  } finally {
    if (before === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = before;
  }
}

test('blocks upstream wrote as herdr-radar read as this plugin’s own', () => {
  assert.equal(identity.NAME, 'herdr-radar-continuity');
  const old = identity.markers('tab-bar', 'herdr-radar');
  const report = withConfig(`[ui]\n${old.start}\ntab_bar_right = "x"\n${old.end}\n`, () => managed.inspect());
  assert.equal(report.state, 'installed');
  assert.ok(report.text.includes(identity.markers('tab-bar').start));
  assert.ok(!report.text.includes(`${old.start}\n`));
});

test('a block already named herdr-radar-continuity is left as it is', () => {
  const now = identity.markers('sidebar');
  const text = `[ui]\n${now.start}\n[ui.sidebar.agents]\n${now.end}\n`;
  const report = withConfig(text, () => managed.inspect());
  assert.equal(report.text, text);
});
