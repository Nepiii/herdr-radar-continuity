'use strict';

// The stamps behind a row's duration belong to one Herdr session (RDR-9).
//
// Herdr gives every session the same plugin state directory, and each session
// runs its own daemon. With one activity.json and one turns.json for all of
// them, keyed by pane id alone, two things went wrong — both found by the
// RDR-8 review with two sessions whose panes shared an id (`w1:p1`):
//  - a conversation that never had a turn in session beta read the rest
//    duration of alpha's `w1:p1` (1h10 for a pane that never worked);
//  - beta's daemon stopping wrote turns.json with beta's turns only, and the
//    turn still under way in alpha lost its start.
//
// Each case runs real daemons' code in child processes, because the session
// is read from the environment once, when lib/paths.js loads.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');

// One step of one daemon of `session` ('' for the default one), sharing the
// plugin state directory `state`. `body` runs with `Frame`, `activity` and
// `NOW` in scope and prints its answer as JSON.
function asSession(state, session, body) {
  const config = path.join(state, 'config');
  const socket = session
    ? path.join(config, 'herdr', 'sessions', session, 'herdr.sock')
    : path.join(config, 'herdr', 'herdr.sock');
  const script = `
    const { Frame } = require(${JSON.stringify(path.join(ROOT, 'lib/frame'))});
    const activity = require(${JSON.stringify(path.join(ROOT, 'lib/activity'))});
    const NOW = 1795900000000;
    const answer = (() => { ${body} })();
    process.stdout.write(JSON.stringify(answer ?? null));
  `;
  const out = execFileSync(process.execPath, ['-e', script], {
    env: {
      ...process.env,
      HERDR_RADAR_STATE: path.join(state, 'plugin'),
      HERDR_SOCKET_PATH: socket,
      XDG_CONFIG_HOME: config,
      XDG_STATE_HOME: path.join(state, 'xdg-state'),
      HERDR_SESSION: session,
    },
    encoding: 'utf8',
  });
  return JSON.parse(out);
}

function scratch(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-session-stamps-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("a pane that never worked in one session does not read another session's rest", (t) => {
  const state = scratch(t);
  // alpha's w1:p1 worked an hour and ten minutes ago, and alpha stopped.
  asSession(
    state,
    'alpha',
    `const frame = new Frame('test');
     frame.lastWorkingAt.set('w1:p1', NOW - 70 * 60000);
     frame.flush();`,
  );
  // beta's own w1:p1 has never worked: it has no rest to show.
  const beta = asSession(state, 'beta', `return new Frame('test').lastWorkingAt.get('w1:p1') ?? null;`);
  assert.equal(beta, null);
  // alpha still has its own.
  const alpha = asSession(state, 'alpha', `return new Frame('test').lastWorkingAt.get('w1:p1') ?? null;`);
  assert.equal(alpha, 1795900000000 - 70 * 60000);
});

test("one session's daemon stopping keeps the start of a turn still under way in another", (t) => {
  const state = scratch(t);
  // alpha's w1:p1 is mid-turn, begun at 08:50, when alpha's daemon restarts.
  asSession(
    state,
    'alpha',
    `const frame = new Frame('test');
     frame.terminals.set('w1:p1', 'terminal_alpha');
     frame.turnStart.set('w1:p1', NOW - 70 * 60000);
     frame.flush();`,
  );
  // beta's daemon, with a w1:p1 of its own in another terminal, stops.
  asSession(
    state,
    'beta',
    `const frame = new Frame('test');
     frame.terminals.set('w1:p1', 'terminal_beta');
     frame.turnStart.set('w1:p1', NOW - 15 * 60000);
     frame.savedTurns.clear();
     frame.flush();`,
  );
  // alpha's next daemon still knows when its turn began.
  const kept = asSession(state, 'alpha', `return new Frame('test').savedTurns.get('w1:p1') ?? null;`);
  assert.deepEqual(kept, { at: 1795900000000 - 70 * 60000, terminal: 'terminal_alpha' });
});

test('the default session keeps reading the stamps it always had', (t) => {
  const state = scratch(t);
  // An install from before RDR-9: the stamps sit at the top of the plugin's
  // state directory, keyed by pane.
  fs.mkdirSync(path.join(state, 'plugin'), { recursive: true });
  fs.writeFileSync(path.join(state, 'plugin', 'activity.json'), JSON.stringify({ 'w1:p1': 1795800000000 }));
  fs.writeFileSync(
    path.join(state, 'plugin', 'turns.json'),
    JSON.stringify({ 'w1:p1': { at: 1795850000000, terminal: 'terminal_default' } }),
  );
  const read = asSession(
    state,
    '',
    `const frame = new Frame('test');
     return [frame.lastWorkingAt.get('w1:p1') ?? null, frame.savedTurns.get('w1:p1') ?? null];`,
  );
  assert.deepEqual(read, [1795800000000, { at: 1795850000000, terminal: 'terminal_default' }]);
});
