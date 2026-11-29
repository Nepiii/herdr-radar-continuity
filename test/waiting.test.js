'use strict';

// Who a board task waits for (RDR-6). herdr-projects writes a `waiting` pane
// token beside `activity`: `jean`, `coordinator` or `board`, absent when
// nothing waits. Rows used to turn red with a question mark whenever the
// board's words said a task waited — a failed review the coordinator settles
// included. Now only a task that waits for you is red; one that waits for the
// coordinator has a state of its own; without the token nothing changes.

const test = require('node:test');
const assert = require('node:assert/strict');

const activity = require('../lib/activity');
const config = require('../lib/config');
const herdr = require('../lib/herdr');
const logos = require('../lib/logos');
const managed = require('../lib/managed-config');
const state = require('../lib/state');
const { Frame, SPIN_MS } = require('../lib/frame');

function paneFrame(t) {
  t.mock.method(activity, 'load', () => new Map());
  t.mock.method(activity, 'save', () => {});
  t.mock.method(activity, 'recover', () => null);
  const hold = config.blockedHoldUntilAnswered;
  const grace = config.idleGraceMs;
  const until = config.doneHoldUntilSeen;
  config.blockedHoldUntilAnswered = true;
  config.idleGraceMs = 0;
  config.doneHoldUntilSeen = true;
  t.after(() => {
    config.blockedHoldUntilAnswered = hold;
    config.idleGraceMs = grace;
    config.doneHoldUntilSeen = until;
  });
  return new Frame('test');
}

const PANE = 'w:p1';

function entry(overrides = {}) {
  return {
    pane: PANE,
    workspace: 'w',
    tab: 'w:t1',
    name: 'claude',
    title: 'Fix the parser',
    status: 'idle',
    activity: '',
    waiting: '',
    waitsForYou: false,
    ...overrides,
  };
}

/* ------------------------------------------------------------- the token */

test('the token is read strictly: three words, anything else is no token', () => {
  assert.equal(state.waitingOf({ waiting: 'jean' }), 'jean');
  assert.equal(state.waitingOf({ waiting: ' Coordinator ' }), 'coordinator');
  assert.equal(state.waitingOf({ waiting: 'board' }), 'board');
  for (const value of ['', 'you', 'jean; rm', 42, null, undefined]) {
    assert.equal(state.waitingOf({ waiting: value }), '', String(value));
  }
  assert.equal(state.waitingOf({}), '');
});

test('the token says who waits; only without it are the words read', async (t) => {
  t.mock.method(herdr, 'agentsAsync', async () =>
    [
      // A failed review the coordinator settles: not you.
      ['review failed · 1 critical', 'coordinator'],
      // The board's check: not you.
      ['ready to approve', 'board'],
      // A real question for you, whatever the words.
      ['agent · working · 3m', 'jean'],
      // No token: the words, as before.
      ['review failed · 1 critical', undefined],
      ['agent · working · 3m', undefined],
      // A value the contract does not name is no token.
      ['needs you', 'somebody'],
    ].map(([label, waiting], i) => ({
      pane_id: `w:p${i}`,
      agent_status: 'idle',
      display_agent: label,
      tokens: waiting === undefined ? {} : { waiting },
    })),
  );
  const entries = await state.snapshot();
  assert.deepEqual(
    entries.map((e) => [e.waiting, e.waitsForYou]),
    [
      ['coordinator', false],
      ['board', false],
      ['jean', true],
      ['', true],
      ['', false],
      ['', true],
    ],
  );
});

/* ---------------------------------------------------------- the display */

test('a task waiting for the coordinator has its own state, never red', (t) => {
  const frame = paneFrame(t);
  assert.equal(frame.displayFor(entry({ waiting: 'coordinator' }), 5000, []), 'coordinator');
  // Herdr reads a question off the screen: the board says it is not yours.
  assert.equal(frame.displayFor(entry({ waiting: 'coordinator', status: 'blocked' }), 6000, []), 'coordinator');
  // Something runs on the pane: the coordinator's move comes first.
  assert.equal(frame.displayFor(entry({ waiting: 'coordinator', activity: 'review' }), 7000, []), 'coordinator');
  // The agent at work outranks it.
  assert.equal(frame.displayFor(entry({ waiting: 'coordinator', status: 'working' }), 8000, []), 'working');
});

test('only a task waiting for you is red', (t) => {
  const frame = paneFrame(t);
  assert.equal(frame.displayFor(entry({ waiting: 'jean', waitsForYou: true }), 5000, []), 'blocked');
  assert.equal(frame.displayFor(entry({ waiting: 'jean', waitsForYou: true, activity: 'ci' }), 6000, []), 'blocked');
});

test('a held question goes when the board says it waits for someone else', (t) => {
  const frame = paneFrame(t);
  frame.displayFor(entry({ status: 'working' }), 1000, []);
  assert.equal(frame.displayFor(entry({ status: 'blocked' }), 2000, []), 'blocked');
  // Herdr's detector falls back to idle; the hold keeps it red, as before.
  assert.equal(frame.displayFor(entry(), 3000, []), 'blocked');
  // The board then says the coordinator settles it.
  assert.equal(frame.displayFor(entry({ waiting: 'coordinator' }), 4000, []), 'coordinator');
  // And once the board stops waiting, the hold is gone, not back.
  assert.notEqual(frame.displayFor(entry(), 5000, []), 'blocked');
});

test('a question held from an earlier daemon is dropped too', (t) => {
  const frame = paneFrame(t);
  assert.equal(frame.displayFor(entry({ showing: 'blocked', waiting: 'board' }), 1000, []), 'idle');
  assert.equal(
    frame.displayFor(entry({ showing: 'blocked' }), 2000, []),
    'blocked',
    'without the token it is re-adopted',
  );
});

test('a task the board is at reads as what runs, or as at rest, never red', (t) => {
  const frame = paneFrame(t);
  assert.equal(frame.displayFor(entry({ waiting: 'board', activity: 'check' }), 5000, []), 'running');
  assert.equal(
    frame.displayFor(entry({ waiting: 'board', activity: 'check', status: 'blocked' }), 6000, []),
    'running',
  );
  assert.equal(frame.displayFor(entry({ waiting: 'board', status: 'blocked' }), 7000, []), 'idle');
});

test('without the token nothing changes', (t) => {
  const frame = paneFrame(t);
  assert.equal(frame.displayFor(entry({ waitsForYou: true }), 5000, []), 'blocked');
  assert.equal(frame.displayFor(entry({ status: 'blocked' }), 6000, []), 'blocked');
});

test('an unseen tick is covered while the coordinator decides and comes back after', (t) => {
  const frame = paneFrame(t);
  frame.displayFor(entry({ status: 'working' }), 1000, []);
  assert.equal(frame.displayFor(entry(), 2000, []), 'done');
  assert.equal(frame.displayFor(entry({ waiting: 'coordinator' }), 3000, []), 'coordinator');
  assert.equal(frame.displayFor(entry(), 4000, []), 'done');
});

/* ---------------------------------------------------------------- drawing */

test('the coordinator row has its own mark, turning slowly, in its own colour', () => {
  const marks = new Set();
  for (let step = 0; step < logos.COORDINATOR_STEPS * 4; step += 1) {
    const line = state.composeLine(entry(), 'coordinator', '', '', step, '', '');
    assert.ok(line.titlePrefix.startsWith(logos.colourMarker('coordinator')), 'no colour mark');
    marks.add(line.titlePrefix.slice(logos.colourMarker('coordinator').length));
  }
  assert.deepEqual([...marks].sort(), ['◔ ', '◕ '].sort());
  // Slower than the question's pulse: the same mark for a whole beat.
  const at = (step) => state.composeLine(entry(), 'coordinator', '', '', step, '', '').titlePrefix;
  assert.equal(at(0), at(logos.COORDINATOR_STEPS - 1));
  assert.notEqual(at(0), at(logos.COORDINATOR_STEPS));
  assert.ok(logos.COORDINATOR_STEPS > logos.PULSE_STEPS);
  // Not the question mark, not a braille spinner; the vendor keeps its logo.
  const line = state.composeLine(entry(), 'coordinator', '', '', 0, '', '');
  assert.equal(/[?⠀-⣿]/.test(line.titlePrefix), false);
  assert.equal(line.logo, logos.logoFor('claude') ?? '');
  const tokens = state.stateTokens('coordinator', line, 'Fix the parser');
  assert.equal(tokens.title_coordinator, `${line.titlePrefix}Fix the parser`);
  assert.equal(tokens.title_blocked, null);
});

test('a coordinator row is repainted at the next half of its beat', (t) => {
  const frame = paneFrame(t);
  t.mock.method(herdr, 'reportMetadataAsync', async () => true);
  const deadlines = [];
  const keys = { minuteKey: () => null, wsKeys: new Map(), tabKeys: new Map() };
  frame.paneJobs(entry(), 'coordinator', { tabs: new Map(), keys, indent: '', spinStep: 0 }, 1000, deadlines, []);
  const beat = SPIN_MS * logos.COORDINATOR_STEPS;
  assert.deepEqual(deadlines, [beat]);
});

test('the Spaces column shows the coordinator under done, on the idle cell', () => {
  const order = state.SPACE_PRIORITY;
  assert.ok(order.indexOf('done') < order.indexOf('coordinator'));
  assert.ok(order.indexOf('coordinator') < order.indexOf('idle_fresh'));
  assert.equal(state.spaceToken('coordinator', 'claude'), 'space_idle');
  assert.equal(state.spaceMark('coordinator'), `${logos.colourMarker('coordinator')}◔`);
});

test('the sidebar draws the coordinator title, and an older block is rewritten', () => {
  for (const variant of ['light', 'dark']) {
    const block = managed.sidebarBlock(variant);
    assert.ok(block.includes('token = "$title_coordinator"'), variant);
    const text = `[ui]\n${block}\n`;
    assert.equal(managed.sidebarOutdated(text), false);
    const old = text.replace(/\{ token = "\$title_coordinator"[^}]*\},?\s*/g, '');
    assert.notEqual(old, text);
    assert.equal(managed.sidebarOutdated(old), true, variant);
  }
});
