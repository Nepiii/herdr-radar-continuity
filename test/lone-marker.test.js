'use strict';

// A managed block whose start or end marker went missing. The fixture is a
// real config.toml from before the switch to herdr-radar-continuity (a Mac's,
// 12/11/2026): an edit made outside the plugin between 28/10 and 31/10 took
// the line `# >>> herdr-radar sidebar block` away and left its end marker.
// Every check keyed on the start marker then read "no sidebar block": the
// daemon never refreshed it, and `configure` counted its tables as the
// user's and kept the plugin's own rows out. The block is mended on read
// instead, wherever its edges can still be told from the tables it declares.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-lone-marker-'));
process.env.HERDR_RADAR_STATE = path.join(sandbox, 'state');
process.env.XDG_CONFIG_HOME = path.join(sandbox, 'config');

const test = require('node:test');
const assert = require('node:assert/strict');

const herdr = require('../lib/herdr');
const identity = require('../lib/identity');
const managed = require('../lib/managed-config');

const file = path.join(sandbox, 'config', 'herdr', 'config.toml');
const BEFORE_SWITCH = fs.readFileSync(path.join(__dirname, 'fixtures', 'config-before-switch.toml'), 'utf8');
const SIDEBAR = identity.markers('sidebar');
const THEME = identity.markers('theme');
const TAB_BAR = identity.markers('tab-bar');

test.after(() => fs.rmSync(sandbox, { recursive: true, force: true }));

function write(text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

function count(text, needle) {
  return text.split(needle).length - 1;
}

test('the fixture is the broken file: an end marker with no start', () => {
  assert.equal(count(BEFORE_SWITCH, '# >>> herdr-radar sidebar block'), 0);
  assert.equal(count(BEFORE_SWITCH, '# <<< herdr-radar sidebar block'), 1);
});

test('a sidebar block that lost its start marker gets it back on read', () => {
  write(BEFORE_SWITCH);
  const { text } = managed.inspect();
  assert.equal(count(text, SIDEBAR.start), 1);
  assert.equal(count(text, SIDEBAR.end), 1);
  assert.ok(text.includes(`\n${SIDEBAR.start}\n[ui.sidebar.agents]\n`), 'the marker is not right above the block');
  // Nothing else moved: the repair is that one line.
  assert.equal(text.replace(`${SIDEBAR.start}\n`, ''), managed.migrateMarkers(BEFORE_SWITCH));
  // And the checks keyed on it see the block again: this one has no `$age`
  // cell, so the daemon's start-up check now asks for a rewrite.
  assert.equal(managed.sidebarOutdated(text), true);
  assert.deepEqual(managed.foreignTables(text), []);
});

test('configure rewrites the mended block in place, with both markers', (t) => {
  write(BEFORE_SWITCH);
  t.mock.method(herdr, 'configCheck', () => ({ parses: true, ok: true, output: 'config: ok' }));
  const result = managed.apply();
  assert.equal(result.ok, true, result.message);
  assert.deepEqual(result.skipped, []);
  const after = fs.readFileSync(file, 'utf8');
  for (const marks of [SIDEBAR, THEME, TAB_BAR]) {
    assert.equal(count(after, marks.start), 1, marks.start);
    assert.equal(count(after, marks.end), 1, marks.end);
  }
  // TOML allows a table once: the refreshed block replaced the old one.
  for (const table of ['[ui.sidebar.agents]', '[ui.sidebar.agents.rows_by_agent]', '[ui.sidebar.spaces]']) {
    assert.equal(count(after, `\n${table}\n`), 1, table);
  }
  assert.equal(managed.sidebarOutdated(after), false);
  assert.ok(after.includes('token = "$age"'), 'the durations cell is still missing');
  // The user's own tables are untouched.
  assert.ok(after.includes('# <<< herdr-close-guard\n'));
  assert.ok(after.includes('[session]\nresume_agents_on_restore = true\n'));
});

test('a sidebar block that lost its end marker gets it back before the next table', () => {
  const block = managed.sidebarBlock('dark');
  const text = `[ui]\n\n${block.replace(`\n${SIDEBAR.end}`, '')}\n\n# my keys\n[keys]\nnext_tab = "cmd+right"\n`;
  write(text);
  const mended = managed.inspect().text;
  assert.ok(mended.includes(`${block}\n\n# my keys\n[keys]\n`), mended.slice(-200));
});

test('the theme block is mended both ways', () => {
  const body = '[theme.custom]\nactive_row_bg = "#414868"';
  write(`[ui]\n\n${body}\n${THEME.end}\n\n[keys]\n`);
  assert.ok(managed.inspect().text.includes(`${THEME.start}\n${body}\n${THEME.end}\n`));
  write(`[ui]\n\n${THEME.start}\n${body}\n\n[keys]\n`);
  assert.ok(managed.inspect().text.includes(`${THEME.start}\n${body}\n${THEME.end}\n\n[keys]\n`));
});

test('the tab-bar block is mended both ways', () => {
  const block = managed.block();
  const body = block.slice(TAB_BAR.start.length + 1, -(TAB_BAR.end.length + 1));
  write(`[ui]\n${body}\n${TAB_BAR.end}\nprompt_new_tab_name = false\n`);
  assert.ok(managed.inspect().text.includes(`[ui]\n${block}\nprompt_new_tab_name = false\n`));
  write(`[ui]\n${TAB_BAR.start}\n${body}\nprompt_new_tab_name = false\n`);
  assert.ok(managed.inspect().text.includes(`[ui]\n${block}\nprompt_new_tab_name = false\n`));
});

test('a lone marker whose block cannot be told apart is left alone', () => {
  // The end marker sits under a table the block never declares: there is
  // nothing to fence, and guessing would take the user's table in.
  const text = `[ui]\n\n[keys]\nnext_tab = "cmd+right"\n${SIDEBAR.end}\n`;
  write(text);
  assert.equal(managed.inspect().text, text);
  // A start marker in front of someone else's table, likewise.
  const other = `[ui]\n\n${SIDEBAR.start}\n[keys]\nnext_tab = "cmd+right"\n`;
  write(other);
  assert.equal(managed.inspect().text, other);
});

test('a block with both markers is left as it is', () => {
  const text = `[ui]\n\n${managed.block()}\n\n${managed.sidebarBlock('light')}\n`;
  write(text);
  assert.equal(managed.inspect().text, text);
});
