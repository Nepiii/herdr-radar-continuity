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
  for (const value of ['', 'jean; rm', 42, null, undefined]) {
    assert.equal(state.waitingOf({ waiting: value }), '', String(value));
  }
  assert.equal(state.waitingOf({}), '');
});

// One board writes the token on some panes and not on others: on those, the
// token's absence is the answer (nobody waits for you), not the words.
test('the token says who waits, and its absence says nobody', async (t) => {
  let seen = false;
  t.mock.method(state.waitingContract, 'seen', () => seen);
  t.mock.method(state.waitingContract, 'mark', () => {
    seen = true;
  });
  t.mock.method(herdr, 'agentsAsync', async () =>
    [
      // A failed review the coordinator settles: not you.
      ['review failed · 1 critical', 'coordinator'],
      // The board's check: not you.
      ['ready to approve', 'board'],
      // A real question for you, whatever the words.
      ['agent · working · 3m', 'jean'],
      // No token on a board that writes it: nobody waits for you.
      ['review failed · 1 critical', undefined],
      ['asks you · We keep the sand. · 3m ago', undefined],
      // A word the contract does not list yet: waiting, not on you.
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
      ['', false],
      ['', false],
      ['other', false],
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

/* ------------------------------------------- a board that speaks the token */

// The contract (herdr-projects docs/sidebar.md): an absent token means nobody
// waits for you, a conversation that ended on a statement included, though
// its words still say `asks you`. A board from before the token writes none
// at all, and its words are all there is. So once the board has written the
// token on any pane, the words are no longer read.
test('once the board writes the token, its words alone are no longer red', async (t) => {
  let seen = false;
  t.mock.method(state.waitingContract, 'seen', () => seen);
  t.mock.method(state.waitingContract, 'mark', () => {
    seen = true;
  });
  const agents = (list) => async () =>
    list.map(([label, waiting], i) => ({
      pane_id: `w:p${i}`,
      agent_status: 'idle',
      display_agent: label,
      tokens: waiting ? { waiting } : {},
    }));
  // Before any token: the words, as before.
  t.mock.method(herdr, 'agentsAsync', agents([['asks you · We keep the sand. · 3m ago']]));
  assert.deepEqual(
    (await state.snapshot()).map((e) => e.waitsForYou),
    [true],
  );
  // A token on one pane: the board speaks the contract.
  herdr.agentsAsync.mock.mockImplementation(
    agents([
      ['asks you · We keep the sand. · 3m ago'],
      ['board · checking', 'board'],
      ['asks you · Sand or pebbles? · 3m ago', 'jean'],
    ]),
  );
  assert.deepEqual(
    (await state.snapshot()).map((e) => e.waitsForYou),
    [false, false, true],
  );
  // And it stays so when no pane happens to carry one.
  herdr.agentsAsync.mock.mockImplementation(agents([['asks you · We keep the sand. · 3m ago']]));
  assert.deepEqual(
    (await state.snapshot()).map((e) => e.waitsForYou),
    [false],
  );
});

// "A value not in this list may come in a later version: show it as
// waiting, with no question mark."
test('a word the contract does not list yet reads as waiting on someone else', (t) => {
  assert.equal(state.waitingOf({ waiting: 'reviewer' }), 'other');
  assert.equal(state.waitingOf({ waiting: 'jean; rm' }), '');
  const frame = paneFrame(t);
  assert.equal(frame.displayFor(entry({ waiting: 'other' }), 5000, []), 'coordinator');
  assert.equal(frame.displayFor(entry({ waiting: 'other', status: 'blocked' }), 6000, []), 'coordinator');
});

/* ----------------------------------------- a red the board said, not held */

// Live, 29/11: PRJ-93 sat red while the board waited for GitHub's checks. Its
// red came from the board's words (`review failed`); the row published
// `state_blocked`, and the next frame read that back as a question the agent
// had asked, held until the agent works again — which a task waiting on CI
// does not. A red the board says is the board's to lift.
test('a red the board said is not held once the board says otherwise', (t) => {
  const frame = paneFrame(t);
  const board = { boardPane: true };
  assert.equal(frame.displayFor(entry({ ...board, waitsForYou: true }), 1000, []), 'blocked');
  // The row now publishes state_blocked; the board moves on to CI.
  const next = entry({ ...board, showing: 'blocked', activity: 'ci' });
  assert.equal(frame.displayFor(next, 2000, []), 'running');
  // Or to nothing at all: at rest, not red.
  const done = paneFrame(t);
  done.displayFor(entry({ ...board, waitsForYou: true }), 1000, []);
  assert.notEqual(done.displayFor(entry({ ...board, showing: 'blocked' }), 2000, []), 'blocked');
});

test('after a restart, a board pane does not take its old red back', (t) => {
  const frame = paneFrame(t);
  assert.equal(frame.displayFor(entry({ boardPane: true, showing: 'blocked', activity: 'ci' }), 1000, []), 'running');
  assert.notEqual(frame.displayFor(entry({ boardPane: true, showing: 'blocked' }), 2000, []), 'blocked');
});

test('a question Herdr saw on a pane the board does not own is still held', (t) => {
  const frame = paneFrame(t);
  assert.equal(frame.displayFor(entry({ showing: 'blocked' }), 1000, []), 'blocked');
  const live = paneFrame(t);
  live.displayFor(entry({ status: 'working' }), 1000, []);
  assert.equal(live.displayFor(entry({ boardPane: true, status: 'blocked' }), 2000, []), 'blocked');
  // Herdr's own question on a board pane holds through a detector blip.
  assert.equal(live.displayFor(entry({ boardPane: true, showing: 'blocked' }), 3000, []), 'blocked');
});

test('the snapshot says which panes the board writes', async (t) => {
  t.mock.method(state.waitingContract, 'seen', () => false);
  t.mock.method(state.waitingContract, 'mark', () => {});
  t.mock.method(herdr, 'agentsAsync', async () => [
    { pane_id: 'w:p0', agent_status: 'idle', display_agent: 'board · waiting for GitHub CI · 3m', tokens: {} },
    { pane_id: 'w:p1', agent_status: 'idle', display_agent: 'done', tokens: {} },
    { pane_id: 'w:p2', agent_status: 'idle', tokens: { activity: 'ci' } },
    { pane_id: 'w:p3', agent_status: 'idle', tokens: { waiting: 'board' } },
    // A vendor label names the agent, not a task.
    { pane_id: 'w:p4', agent_status: 'idle', display_agent: 'glm', tokens: {} },
    { pane_id: 'w:p5', agent_status: 'idle', tokens: {} },
  ]);
  assert.deepEqual(
    (await state.snapshot()).map((e) => e.boardPane),
    [true, true, true, true, false, false],
  );
});
