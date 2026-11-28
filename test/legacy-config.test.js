'use strict';

// The plugin id changed from hhdebb.herdr-radar to the fork's own id, and
// Herdr keys a plugin's config directory by its id
// (<config root>/plugins/config/<id>). Without a hand-over, the settings
// chosen under the old id stay behind in a directory nothing reads any more,
// and the new install quietly runs on defaults. The first load under the new
// id takes the old config.toml over, once, and never overwrites one the new
// id already has.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const identity = require('../lib/identity');

const ROOT = path.join(__dirname, '..');

function layout() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-legacy-'));
  const configs = path.join(root, 'plugins', 'config');
  const legacy = path.join(configs, 'hhdebb.herdr-radar');
  const current = path.join(configs, identity.PLUGIN_ID);
  fs.mkdirSync(legacy, { recursive: true });
  return { root, legacy, current };
}

// lib/config reads its file at require time, so each case loads it fresh.
function loadIn(dir) {
  const run = spawnSync(
    process.execPath,
    ['-e', `process.stdout.write(JSON.stringify(require(${JSON.stringify(path.join(ROOT, 'lib/config'))}).raw))`],
    { env: { ...process.env, HERDR_PLUGIN_CONFIG_DIR: dir }, encoding: 'utf8' },
  );
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout);
}

test('the old id is listed as a previous id, and differs from the new one', () => {
  assert.ok(identity.LEGACY_PLUGIN_IDS.includes('hhdebb.herdr-radar'));
  assert.notEqual(identity.PLUGIN_ID, 'hhdebb.herdr-radar');
});

test('a config.toml left under the old id is taken over on first load', () => {
  const { legacy, current } = layout();
  fs.writeFileSync(path.join(legacy, 'config.toml'), 'running_icons = "text"\n');
  assert.equal(loadIn(current).running_icons, 'text');
  assert.equal(fs.readFileSync(path.join(current, 'config.toml'), 'utf8'), 'running_icons = "text"\n');
  // The old file stays: uninstalling the old plugin is the user's step.
  assert.ok(fs.existsSync(path.join(legacy, 'config.toml')));
});

test('a config.toml the new id already has is never overwritten', () => {
  const { legacy, current } = layout();
  fs.mkdirSync(current, { recursive: true });
  fs.writeFileSync(path.join(legacy, 'config.toml'), 'running_icons = "text"\n');
  fs.writeFileSync(path.join(current, 'config.toml'), 'running_icons = "nerd"\n');
  assert.equal(loadIn(current).running_icons, 'nerd');
  assert.equal(fs.readFileSync(path.join(current, 'config.toml'), 'utf8'), 'running_icons = "nerd"\n');
});

test('nothing under the old id leaves the new id on defaults, with no file made', () => {
  const { current } = layout();
  assert.deepEqual(loadIn(current), {});
  assert.equal(fs.existsSync(path.join(current, 'config.toml')), false);
});

test('a directory that is the old id itself is not copied onto itself', () => {
  const { legacy } = layout();
  fs.writeFileSync(path.join(legacy, 'config.toml'), 'row_label = "tab"\n');
  assert.equal(loadIn(legacy).row_label, 'tab');
});
