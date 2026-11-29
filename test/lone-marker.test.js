'use strict';

// A managed block whose start or end marker went missing. The fixture is a
// real config.toml from before the switch to herdr-radar-continuity (a Mac's,
// 12/11/2026): an edit made outside the plugin between 28/10 and 31/10 took
// the line `# >>> herdr-radar sidebar block` away and left its end marker.
// Every check keyed on the start marker then read "no sidebar block": the
// daemon never refreshed it, and `configure` counted its tables as the
// user's. configure mends that one case — the sidebar start marker, back
// right before `[ui.sidebar.agents]` — and leaves every other lone marker
// alone, with a message that says what to fix by hand.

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

test.after(() => fs.rmSync(sandbox, { recursive: true, force: true }));

function write(text) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, text);
}

function count(text, needle) {
  return text.split(needle).length - 1;
}

function parses(t) {
  t.mock.method(herdr, 'configCheck', () => ({ parses: true, ok: true, output: 'config: ok' }));
}

// configure refused, and the file is exactly as it was, with no copy made.
function untouched(text, result) {
  assert.equal(result.ok, false, result.message);
  assert.match(result.message, /nothing was changed/);
  assert.equal(fs.readFileSync(file, 'utf8'), text);
  assert.deepEqual(fs.readdirSync(dir), ['config.toml']);
}

function body(block, marks) {
  return block.slice(marks.start.length + 1, -(marks.end.length + 1));
}

test('the fixture is the broken file: an end marker with no start', () => {
  assert.equal(count(BEFORE_SWITCH, '# >>> herdr-radar sidebar block'), 0);
  assert.equal(count(BEFORE_SWITCH, '# <<< herdr-radar sidebar block'), 1);
});

test('the sidebar start marker goes back right before [ui.sidebar.agents], and nothing else changes', () => {
  const text = managed.migrateMarkers(BEFORE_SWITCH);
  const result = managed.repairMarkers(text);
  assert.deepEqual(result.added, [SIDEBAR.start]);
  assert.deepEqual(result.unsure, []);
  assert.equal(result.text, text.replace('\n[ui.sidebar.agents]\n', `\n${SIDEBAR.start}\n[ui.sidebar.agents]\n`));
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

test('a mend Herdr cannot parse is undone', (t) => {
  write(BEFORE_SWITCH);
  t.mock.method(herdr, 'configCheck', () => ({ parses: false, ok: false, output: 'config parse error: x' }));
  assert.equal(managed.apply().ok, false);
  assert.equal(fs.readFileSync(file, 'utf8'), BEFORE_SWITCH);
});

test('a sidebar end marker under a table the block does not write is left alone', (t) => {
  const text = `[ui]\n\n[keys]\nnext_tab = 1\n${SIDEBAR.end}\n`;
  write(text);
  parses(t);
  untouched(text, managed.apply());
});

// The cases of both reviews (RDR-10): each one cost the user a line when the
// plugin guessed where a block ended. None is mended now.
const sidebar = managed.sidebarBlock('dark');
const tabBar = managed.block();
const theme = `${THEME.start}\n[theme.custom]\nactive_row_bg = "#414868"\n${THEME.end}`;
const REVIEWED = {
  'a sidebar block without its end, then a comment holding """ and [keys]': `[ui]\n\n${sidebar.replace(`\n${SIDEBAR.end}`, '')}\n\n# Exemple de délimiteur TOML : """\n[keys]\nnext_tab = "cmd+right"\n`,
  'a tab-bar block without its end, its array closed by "] # status items"': `[ui]\n${TAB_BAR.start}\n${body(tabBar, TAB_BAR).replace(/\n]$/, '\n] # status items')}\nprompt_new_tab_name = false\n\n[theme]\nname = "catppuccin"\n`,
  'a theme block without its end, then a colour of the user’s': `[ui]\n\n[theme]\nname = "catppuccin"\n\n${theme.replace(`\n${THEME.end}`, '')}\npanel_bg = "#112233"\n`,
  'a tab-bar block without its end, a comment between its two keys': `[ui]\n${TAB_BAR.start}\n${body(tabBar, TAB_BAR).replace('\ntab_bar_right = [', '\n# status items\ntab_bar_right = [')}\nprompt_new_tab_name = false\n\n[theme]\nname = "catppuccin"\n`,
};

for (const [name, text] of Object.entries(REVIEWED)) {
  test(`reviewed: ${name} — the file is not touched`, (t) => {
    write(text);
    parses(t);
    const result = managed.apply();
    untouched(text, result);
    assert.match(result.message, /add that line/);
  });
}

// The whole family: each block, each marker lost, beside each kind of line a
// user may have put around it. configure either mends the one case it mends
// — adding that single line, every other line kept in order — or changes
// nothing at all.
const NEIGHBOURS = [
  '',
  '# a note\n',
  '# a """ in a comment\n',
  "# a ''' in a comment\n",
  'mine = "#112233"\n',
  'panel_bg = "#112233"\n',
  '[keys]\nnext_tab = "cmd+right"\n',
  '# keys\n[keys]\nnext_tab = "cmd+right"\n',
  "[[keys.command]]\nkey = \"prefix+y\"\ncommand = '''\n[ui.sidebar.agents]\n'''\n",
];
const BLOCKS = {
  sidebar: [SIDEBAR, (before, after) => `[ui]\n\n[theme]\nname = "catppuccin"\n${before}\n${sidebar}\n${after}`],
  theme: [THEME, (before, after) => `[ui]\n\n[theme]\nname = "catppuccin"\n${before}\n${theme}\n${after}`],
  'tab-bar': [
    TAB_BAR,
    (before, after) => `[ui]\n${before.replace(/^\[[\s\S]*/, '')}${tabBar}\n${after}\n[theme]\nname = "x"\n`,
  ],
};

test('property: a lone marker is mended by one added line, or the file is left as it is', (t) => {
  parses(t);
  let cases = 0;
  for (const [name, [marks, make]] of Object.entries(BLOCKS)) {
    for (const lost of ['start', 'end']) {
      for (const before of NEIGHBOURS) {
        for (const after of NEIGHBOURS) {
          const whole = make(before, after);
          const text = whole.replace(`${marks[lost]}\n`, '');
          if (text === whole) continue;
          cases += 1;
          write(text);
          const result = managed.apply();
          const label = `${name}, ${lost} lost, before ${JSON.stringify(before)}, after ${JSON.stringify(after)}`;
          if (name === 'sidebar' && lost === 'start' && result.ok) {
            const mended = fs.readdirSync(dir).find((f) => f.startsWith('config.toml.bak-'));
            assert.equal(fs.readFileSync(path.join(dir, mended), 'utf8'), text, label);
            // Every line the user wrote around the block is still there.
            const now = fs.readFileSync(file, 'utf8');
            for (const line of `${before}${after}`.split('\n').filter(Boolean)) {
              assert.ok(now.includes(line), `${label}: lost ${line}`);
            }
          } else {
            untouched(text, result);
          }
        }
      }
    }
  }
  assert.ok(cases > 400, `only ${cases} cases`);
});
