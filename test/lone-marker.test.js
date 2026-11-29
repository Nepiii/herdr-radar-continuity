'use strict';

// A managed block whose start or end marker went missing. The fixture is a
// real config.toml from before the switch to herdr-radar-continuity (a Mac's,
// 12/11/2026): an edit made outside the plugin between 28/10 and 31/10 took
// the line `# >>> herdr-radar sidebar block` away and left its end marker.
// Every check keyed on the start marker then read "no sidebar block": the
// daemon never refreshed it, and `configure` counted its tables as the
// user's. configure now adds the missing marker line — and only that line —
// where it can be placed for sure, and touches nothing otherwise.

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

const dir = path.join(sandbox, 'config', 'herdr');
const file = path.join(dir, 'config.toml');
const BEFORE_SWITCH = fs.readFileSync(path.join(__dirname, 'fixtures', 'config-before-switch.toml'), 'utf8');
const SIDEBAR = identity.markers('sidebar');
const THEME = identity.markers('theme');
const TAB_BAR = identity.markers('tab-bar');
const KEYS = '# Exemple de délimiteur TOML : """\n[keys]\nnext_tab = "cmd+right"\n';

test.after(() => fs.rmSync(sandbox, { recursive: true, force: true }));

function write(text) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, text);
}

function count(text, needle) {
  return text.split(needle).length - 1;
}

// The mend only adds lines: take the added markers out and the input is back.
function mended(text) {
  const result = managed.repairMarkers(text);
  let back = result.text;
  for (const marker of result.added) back = back.replace(`${marker}\n`, '');
  assert.equal(back, text, 'the mend changed more than the marker lines');
  return result;
}

function parses(t) {
  t.mock.method(herdr, 'configCheck', () => ({ parses: true, ok: true, output: 'config: ok' }));
}

test('the fixture is the broken file: an end marker with no start', () => {
  assert.equal(count(BEFORE_SWITCH, '# >>> herdr-radar sidebar block'), 0);
  assert.equal(count(BEFORE_SWITCH, '# <<< herdr-radar sidebar block'), 1);
});

test('a lost start marker goes back right before the first table the block writes', () => {
  const { text, added, unsure } = mended(managed.migrateMarkers(BEFORE_SWITCH));
  assert.deepEqual(added, [SIDEBAR.start]);
  assert.deepEqual(unsure, []);
  assert.ok(text.includes(`\n${SIDEBAR.start}\n[ui.sidebar.agents]\n`));
});

test('configure mends the real file: a dated copy, both markers, the block current', (t) => {
  write(BEFORE_SWITCH);
  parses(t);
  const result = managed.apply();
  assert.equal(result.ok, true, result.message);
  assert.deepEqual(result.restored, [SIDEBAR.start]);
  assert.match(result.message, /marker restored/);
  const copies = fs.readdirSync(dir).filter((name) => name.startsWith('config.toml.bak-'));
  assert.equal(copies.length, 1);
  assert.equal(fs.readFileSync(path.join(dir, copies[0]), 'utf8'), BEFORE_SWITCH);
  const after = fs.readFileSync(file, 'utf8');
  for (const marks of [SIDEBAR, THEME, TAB_BAR]) {
    assert.equal(count(after, marks.start), 1, marks.start);
    assert.equal(count(after, marks.end), 1, marks.end);
  }
  for (const table of ['[ui.sidebar.agents]', '[ui.sidebar.agents.rows_by_agent]', '[ui.sidebar.spaces]']) {
    assert.equal(count(after, `\n${table}\n`), 1, table);
  }
  assert.equal(managed.sidebarOutdated(after), false);
  assert.ok(after.includes('token = "$age"'), 'the durations cell is still missing');
  assert.ok(after.includes('# <<< herdr-close-guard\n'));
  assert.ok(after.includes('[session]\nresume_agents_on_restore = true\n'));
});

test('a lost end marker goes right after the Spaces rows, before the next table', () => {
  const block = managed.sidebarBlock('dark');
  const text = `[ui]\n\n${block.replace(`\n${SIDEBAR.end}`, '')}\n\n${KEYS}`;
  const result = mended(text);
  assert.deepEqual(result.added, [SIDEBAR.end]);
  assert.ok(result.text.includes(`${block}\n\n${KEYS}`));
});

// Review RDR-10, critical: the `"""` in that comment was read as a string
// opening, which hid `[keys]`, and configure deleted the table.
test('a comment holding a string delimiter does not take the next table in', (t) => {
  const block = managed.sidebarBlock('dark');
  write(`[ui]\n\n${block.replace(`\n${SIDEBAR.end}`, '')}\n\n${KEYS}`);
  parses(t);
  const result = managed.apply();
  assert.equal(result.ok, true, result.message);
  const after = fs.readFileSync(file, 'utf8');
  assert.ok(after.includes(KEYS), 'the [keys] table was lost');
  assert.equal(count(after, SIDEBAR.end), 1);
});

// Review RDR-10, major: a comment after the closing bracket left the end
// marker out while configure said "refreshed".
test('a closing bracket with a comment still ends the tab-bar block', (t) => {
  const block = managed.block();
  const body = block.slice(TAB_BAR.start.length + 1, -(TAB_BAR.end.length + 1)).replace(/\n]$/, '\n] # status items');
  const text = `[ui]\n${TAB_BAR.start}\n${body}\nprompt_new_tab_name = false\n\n[theme]\nname = "catppuccin"\n`;
  assert.ok(mended(text).text.includes(`${body}\n${TAB_BAR.end}\nprompt_new_tab_name = false\n`));
  write(text);
  parses(t);
  assert.equal(managed.apply().ok, true);
  const after = fs.readFileSync(file, 'utf8');
  assert.equal(count(after, TAB_BAR.start), 1);
  assert.equal(count(after, TAB_BAR.end), 1);
  assert.ok(after.includes('prompt_new_tab_name = false'));
});

test('the theme block is mended both ways', () => {
  const body = '[theme.custom]\nactive_row_bg = "#414868"';
  assert.ok(
    mended(`[ui]\n\n${body}\n${THEME.end}\n\n[keys]\n`).text.includes(`${THEME.start}\n${body}\n${THEME.end}\n`),
  );
  assert.ok(
    mended(`[ui]\n\n${THEME.start}\n${body}\n# mine\nfoo = 1\n\n[keys]\n`).text.includes(
      `${THEME.start}\n${body}\n${THEME.end}\n# mine\nfoo = 1\n`,
    ),
  );
});

test('the tab-bar block is mended both ways, and never takes a user key in', () => {
  const block = managed.block();
  const body = block.slice(TAB_BAR.start.length + 1, -(TAB_BAR.end.length + 1));
  assert.ok(mended(`[ui]\nmine = 1\n${body}\n${TAB_BAR.end}\n`).text.includes(`mine = 1\n${block}\n`));
  assert.ok(mended(`[ui]\n${TAB_BAR.start}\n${body}\nmine = 1\n`).text.includes(`${block}\nmine = 1\n`));
  // A user key between the block's keys and its end marker: unsure.
  assert.deepEqual(managed.repairMarkers(`[ui]\n${body}\nmine = 1\n${TAB_BAR.end}\n`).unsure, [TAB_BAR.start]);
});

test('a marker that cannot be placed for sure: nothing written, and the message says what to do', (t) => {
  const text = `[ui]\n\n${SIDEBAR.start}\n[keys]\nnext_tab = "cmd+right"\n`;
  assert.deepEqual(managed.repairMarkers(text).unsure, [SIDEBAR.end]);
  assert.deepEqual(managed.repairMarkers(`[ui]\n\n[keys]\nnext_tab = 1\n${SIDEBAR.end}\n`).unsure, [SIDEBAR.start]);
  write(text);
  parses(t);
  const result = managed.apply();
  assert.equal(result.ok, false);
  assert.match(result.message, /nothing was changed/);
  assert.ok(result.message.includes(SIDEBAR.end));
  assert.equal(fs.readFileSync(file, 'utf8'), text);
  assert.deepEqual(fs.readdirSync(dir), ['config.toml']);
});

test('a mend Herdr cannot parse is undone', (t) => {
  write(BEFORE_SWITCH);
  t.mock.method(herdr, 'configCheck', () => ({ parses: false, ok: false, output: 'config parse error: x' }));
  assert.equal(managed.apply().ok, false);
  assert.equal(fs.readFileSync(file, 'utf8'), BEFORE_SWITCH);
});

test('blocks with both markers are left as they are', () => {
  const text = `[ui]\n\n${managed.block()}\n\n${managed.sidebarBlock('light')}\n`;
  assert.deepEqual(managed.repairMarkers(text), { text, added: [], unsure: [] });
});
