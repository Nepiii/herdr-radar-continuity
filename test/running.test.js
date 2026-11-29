'use strict';

// `running`: the agent rests, something else runs on its pane. Two sources —
// the `activity` token herdr-projects writes (check, tests, review, qa, ci,
// merge, setup) and a job found under the pane in the process table — and one
// look: a braille motion of the kind that runs, in the agent spinner's dots. It must never pass for the agent working, and never for waiting on you.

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
    ...overrides,
  };
}

/* ------------------------------------------------------------- the token */

test('the snapshot reads the activity token, and only a plain word', async (t) => {
  t.mock.method(herdr, 'agentsAsync', async () => [
    { pane_id: 'w:p1', agent_status: 'idle', tokens: { activity: 'ci' } },
    { pane_id: 'w:p2', agent_status: 'idle', tokens: { activity: ' Tests ' } },
    { pane_id: 'w:p3', agent_status: 'idle', tokens: {} },
    { pane_id: 'w:p4', agent_status: 'idle', tokens: { activity: '' } },
    { pane_id: 'w:p5', agent_status: 'idle', tokens: { activity: 'rm -rf /; echo' } },
    { pane_id: 'w:p6', agent_status: 'idle', tokens: { activity: 42 } },
  ]);
  const entries = await state.snapshot();
  assert.deepEqual(
    entries.map((e) => e.activity),
    ['ci', 'tests', '', '', '', ''],
  );
});

/* ------------------------------------------------------------ precedence */

test('an idle agent with a check on its pane reads as running', (t) => {
  const frame = paneFrame(t);
  assert.equal(frame.displayFor(entry({ activity: 'check' }), 5000, []), 'running');
});

test('every kind of the contract reads as running, a new one too', (t) => {
  const frame = paneFrame(t);
  for (const kind of ['check', 'tests', 'review', 'qa', 'ci', 'merge', 'setup', 'wait']) {
    assert.equal(frame.displayFor(entry({ activity: kind }), 5000, []), 'running', kind);
  }
});

test('the agent at work outranks what runs beside it', (t) => {
  const frame = paneFrame(t);
  assert.equal(frame.displayFor(entry({ status: 'working', activity: 'ci' }), 5000, []), 'working');
});

test('a question outranks a running check: never read as running', (t) => {
  const frame = paneFrame(t);
  // Asked mid-work, so the mark is the kind that is held until answered.
  frame.displayFor(entry({ status: 'working' }), 4000, []);
  assert.equal(frame.displayFor(entry({ status: 'blocked', activity: 'check' }), 5000, []), 'blocked');
  // Still held after the screen loses the question's shape.
  assert.equal(frame.displayFor(entry({ status: 'idle', activity: 'check' }), 6000, []), 'blocked');
});

test('an unheld question still outranks a running check', (t) => {
  const frame = paneFrame(t);
  config.blockedHoldUntilAnswered = false;
  assert.equal(frame.displayFor(entry({ status: 'blocked', activity: 'check' }), 5000, []), 'blocked');
});

test('a held tick is covered while the check runs and comes back after', (t) => {
  const frame = paneFrame(t);
  frame.displayFor(entry({ status: 'working' }), 1000, []);
  assert.equal(frame.displayFor(entry(), 2000, []), 'done');
  assert.equal(frame.displayFor(entry({ activity: 'check' }), 3000, []), 'running');
  assert.equal(frame.displayFor(entry(), 4000, []), 'done', 'the unseen tick was dropped by the check');
});

test('the end of a run is not an agent turn: no spinner, no tick', (t) => {
  const frame = paneFrame(t);
  config.idleGraceMs = 2500;
  frame.displayFor(entry(), 1000, []);
  assert.equal(frame.displayFor(entry({ activity: 'ci' }), 2000, []), 'running');
  const after = frame.displayFor(entry(), 2100, []);
  assert.notEqual(after, 'working', 'the grace window took the check for a turn');
  assert.notEqual(after, 'done', 'the end of the check left a tick');
});

test('a running pane keeps its place in the order', (t) => {
  const frame = paneFrame(t);
  frame.lastWorkingAt.set(PANE, 0);
  frame.displayFor(entry({ activity: 'ci' }), 10 * 60000, []);
  const { minuteKey } = frame.sortKeys([entry()], new Map(), new Map());
  assert.equal(minuteKey(PANE), String(10).padStart(12, '0'));
});

// Review RDR-1, major 2: a board task that waits for Jean (`ready to approve`,
// `needs you`, …) says so in `display_agent`, with no `activity` token. Herdr
// reports it idle. It must read as waiting on you, whatever still runs in the
// pane, and never as running.
test('the snapshot reads a board task that waits for you', async (t) => {
  t.mock.method(herdr, 'agentsAsync', async () =>
    [
      'ready to approve · 1m ago',
      'needs you · Stopped without a summary',
      'asks you · Sand or pebbles? · 3m ago',
      'asks for your OK · Need your OK · 2m ago',
      'Needs a login',
      'went wrong · The check failed: 2 tests · 3m ago',
      'review failed · 1 critical',
      'pick one',
      // Review 5: a plan that waits for Jean's OK (herdr-projects words::PLAN),
      // and an attempt that passed its check, waiting for Jean to pick it.
      'plan ready · Can I build? · 1m ago',
      'passed its check',
      'agent · working · 3m',
      'board · checking · 31/47 tests',
      'glm',
      undefined,
    ].map((label, i) => ({ pane_id: `w:p${i}`, agent_status: 'idle', display_agent: label, tokens: {} })),
  );
  const entries = await state.snapshot();
  assert.deepEqual(
    entries.map((e) => e.waitsForYou),
    [true, true, true, true, true, true, true, true, true, true, false, false, false, false],
  );
});

test('a task waiting for you reads as waiting on you, even with a job in the pane', (t) => {
  const frame = paneFrame(t);
  frame.background.busy = new Set([PANE]);
  for (const now of [5000, 6000, 7000]) {
    assert.equal(frame.displayFor(entry({ waitsForYou: true }), now, []), 'blocked');
  }
  // Even if a stray token were left on it, the wait wins.
  assert.equal(frame.displayFor(entry({ waitsForYou: true, activity: 'ci' }), 8000, []), 'blocked');
  // The agent working again is the answer.
  assert.equal(frame.displayFor(entry({ waitsForYou: true, status: 'working' }), 9000, []), 'working');
  // Once the board no longer says it waits (and the tick of that turn is
  // seen), the job shows again.
  assert.equal(frame.displayFor(entry({ focused: true }), 10000, []), 'running');
});

test('a task waiting for you is drawn as waiting on you, never with a running motion', (t) => {
  const frame = paneFrame(t);
  frame.background.busy = new Set([PANE]);
  const waiting = entry({ waitsForYou: true });
  const display = frame.displayFor(waiting, 5000, []);
  const kind = display === 'running' ? frame.runningKind(waiting) : '';
  const tokens = state.stateTokens(display, state.composeLine(waiting, display, '', '', 0, '', kind), waiting.title);
  assert.ok(tokens.state_blocked);
  assert.equal(tokens.state_running, null);
  assert.equal(tokens.logo_run, null);
});

test('a job in the background reads as running when no token says more', (t) => {
  const frame = paneFrame(t);
  frame.background.busy = new Set([PANE]);
  assert.equal(frame.displayFor(entry(), 5000, []), 'running');
  assert.equal(frame.runningKind(entry()), 'background');
  assert.equal(frame.runningKind(entry({ activity: 'review' })), 'review', 'the board word lost to ps');
});

// RDR-4: Herdr reports one focused pane for the whole server, the one of the
// client last clicked. A pane shown in another window is never `focused`, so
// a job that waited for the tick to be seen showed in one window only, and
// only after a click. What runs must show without anyone looking, as the
// states of origin do: the job covers the tick, which comes back after.
test('a job in the background covers the unseen tick, and the tick comes back after', (t) => {
  const frame = paneFrame(t);
  frame.displayFor(entry({ status: 'working' }), 1000, []);
  frame.background.busy = new Set([PANE]);
  assert.equal(frame.displayFor(entry(), 2000, []), 'running', 'the tick hid the job until the pane was clicked');
  frame.background.busy = new Set();
  assert.equal(frame.displayFor(entry(), 3000, []), 'done', 'the job dropped the unseen tick');
});

// The same frame sequence, once with the pane focused and once without: the
// tokens published for a running pane must not depend on which client was
// clicked last.
test('what a job publishes does not depend on the focus', (t) => {
  const published = (focused) => {
    const frame = paneFrame(t);
    frame.displayFor(entry({ status: 'working' }), 1000, []);
    frame.background.busy = new Set([PANE]);
    const now = 2000;
    const shown = entry({ focused });
    const display = frame.displayFor(shown, now, []);
    const kind = display === 'running' ? frame.runningKind(shown) : '';
    const step = Math.floor(now / SPIN_MS);
    return state.stateTokens(display, state.composeLine(shown, display, '', '', step, '', kind), shown.title);
  };
  const unfocused = published(false);
  assert.ok(unfocused.title_running, 'an unfocused pane lost its running title');
  assert.ok(unfocused.logo_run, 'an unfocused pane lost the terminal icon');
  assert.deepEqual(unfocused, published(true));
});

// A dev server the agent left running never ends. Covering the tick is fine;
// pinning the row to the top is not.

test('a job in the background does not move the row up the order', (t) => {
  const frame = paneFrame(t);
  frame.lastWorkingAt.set(PANE, 0);
  frame.background.busy = new Set([PANE]);
  frame.displayFor(entry(), 10 * 60000, []);
  const { minuteKey } = frame.sortKeys([entry()], new Map(), new Map());
  assert.equal(minuteKey(PANE), String(0).padStart(12, '0'));
});

test('a frame through render() draws the running title and the Spaces mark', async (t) => {
  const frame = paneFrame(t);
  const view = require('../lib/view');
  t.mock.method(view, 'mode', () => null);
  t.mock.method(herdr, 'panelGrouped', () => false);
  t.mock.method(herdr, 'agentsAsync', async () => [
    {
      pane_id: PANE,
      tab_id: 'w:t1',
      workspace_id: 'w',
      terminal_id: 'term',
      agent: 'claude',
      agent_status: 'idle',
      terminal_title_stripped: 'Fix the parser',
      tokens: { activity: 'ci' },
    },
  ]);
  t.mock.method(herdr, 'tabsAsync', async () => [{ tab_id: 'w:t1', label: '1' }]);
  t.mock.method(herdr, 'workspacesAsync', async () => [{ workspace_id: 'w', label: 'radar' }]);
  const panes = [];
  t.mock.method(herdr, 'reportMetadataAsync', async (_pane, _source, tokens) => {
    panes.push(tokens);
    return true;
  });
  const spaces = [];
  t.mock.method(herdr, 'reportWorkspaceMetadataAsync', async (_ws, _source, tokens) => {
    spaces.push(tokens);
    return true;
  });
  t.mock.method(frame.workspaceOrder, 'sync', async () => {});
  t.mock.method(frame, 'groupJobs', async () => {});
  t.mock.method(frame.background, 'refresh', async () => {});

  await frame.render(SPIN_MS * 10);

  const title = panes.map((tokens) => tokens.title_running).find(Boolean);
  // Behind the kind's colour mark, which the cell's rules read.
  assert.equal(title, `${logos.runningMarker('ci')}${logos.runningFrame('ci', 10)} Fix the parser`);
  // The kind's icon takes the logo's place, on a token of its own.
  const icon = panes.map((tokens) => tokens.logo_run).find(Boolean);
  assert.equal(icon, logos.runningMarker('ci') + logos.runningIcon('ci'));
  assert.equal(
    panes.some((tokens) => tokens.title_working),
    false,
  );
  const space = spaces.find((tokens) => tokens.space_idle !== undefined && tokens.space_idle !== null);
  assert.equal(space?.space_idle, logos.runningMarker('ci') + logos.runningIcon('ci'));
});

/* -------------------------------------------------------------- the look */

// Each kind is its own motion in braille dots, two cells wide: a sweep for
// the check, a bar filling for tests, a reader going line by line for a
// review, a twinkle for the QA, a conveyor for CI, two dots joining for a
// merge, a stack building for setup, a ball bouncing for a background job.
// The motion IS the mark, so without colour a row still says what runs, and
// two cells against the agent's one keep it from passing for the agent.
const KINDS = ['check', 'tests', 'review', 'qa', 'ci', 'merge', 'setup', 'background'];
const BRAILLE = /^[⠀-⣿]{2}$/;

test('every kind moves, in two braille cells', () => {
  for (const kind of [...KINDS, 'deploy']) {
    const frames = logos.RUNNING_ANIMATIONS[kind] ?? logos.RUNNING_ANIMATIONS.other;
    assert.ok(frames.length >= 4, `${kind}: too few frames to read as motion`);
    for (const frame of frames) assert.match(frame, BRAILLE, kind);
    for (let i = 0; i < frames.length; i += 1) {
      assert.notEqual(frames[i], frames[(i + 1) % frames.length], `${kind} stands still at step ${i}`);
    }
  }
});

test('no two kinds share a motion, nor any frame of one', () => {
  const owner = new Map();
  for (const [kind, frames] of Object.entries(logos.RUNNING_ANIMATIONS)) {
    for (const frame of new Set(frames)) {
      assert.equal(owner.has(frame), false, `${kind} and ${owner.get(frame)} both draw ${frame}`);
      owner.set(frame, kind);
    }
  }
});

test('a running row leads with its kind animation, a step per spinner step', () => {
  for (const kind of KINDS) {
    const frames = logos.RUNNING_ANIMATIONS[kind];
    for (const step of [0, 1, frames.length]) {
      const prefix = state.composeLine(entry(), 'running', '', '', step, '', kind).titlePrefix;
      assert.equal(prefix, `${logos.runningMarker(kind)}${frames[step % frames.length]} `, `${kind} at step ${step}`);
    }
  }
});

// The icon in the logo's place, the motion beside it: what runs, at a glance.
// Nerd Font octicons by default (the worktree mark already bets on one), the
// Unicode marks with `running_icons = "text"`, nothing with "none".
test('a running row wears the kind icon where the logo goes', (t) => {
  const style = config.runningIcons;
  t.after(() => {
    config.runningIcons = style;
  });
  config.runningIcons = 'nerd';
  const icons = new Set();
  for (const kind of KINDS) {
    const line = state.composeLine(entry(), 'running', '', '', 0, '', kind);
    const icon = line.logo.slice(logos.runningMarker(kind).length);
    assert.equal(line.logo, logos.runningMarker(kind) + logos.runningIcon(kind), kind);
    assert.match(icon, /^[\uf400-\uf4ff]$/, `${kind}: not an octicon`);
    icons.add(icon);
  }
  assert.equal(icons.size, KINDS.length, 'two kinds share an icon');
  config.runningIcons = 'text';
  const text = new Set(KINDS.map((kind) => logos.runningIcon(kind)));
  assert.equal(text.size, KINDS.length, 'two kinds share a text mark');
  for (const mark of text) assert.equal(/[\ue000-\uf8ff]/.test(mark), false, 'a text mark needs a special font');
  config.runningIcons = 'none';
  const bare = state.composeLine(entry(), 'running', '', '', 0, '', 'ci');
  assert.equal(bare.logo, logos.logoFor('claude') ?? '', 'with no icon the vendor logo stays');
});

test('the icon goes on its own logo token, the vendor logo is cleared', () => {
  const line = state.composeLine(entry(), 'running', '', '', 0, '', 'ci');
  const tokens = state.stateTokens('running', line, 'Fix the parser');
  assert.equal(tokens.logo_run, line.logo);
  assert.equal(tokens.logo, null);
  assert.equal(tokens.logo_working, null);
});

test('an unknown kind is under way with a neutral motion, never its raw word', () => {
  const line = state.composeLine(entry(), 'running', '', '', 0, '', 'deploy');
  assert.equal(line.titlePrefix, `${logos.runningMarker('other')}${logos.RUNNING_ANIMATIONS.other[0]} `);
  assert.equal(line.titlePrefix.includes('deploy'), false);
});

test('running publishes its own title token and the plain logo', () => {
  const line = state.composeLine(entry(), 'running', '', '', 0, '', 'ci');
  const tokens = state.stateTokens('running', line, 'Fix the parser');
  assert.equal(tokens.title_running, `${line.titlePrefix}Fix the parser`);
  assert.equal(tokens.title_working, null, 'a running row painted as the agent working');
  assert.equal(tokens.logo_working, null);
  assert.ok(tokens.logo_run);
});

test('the sidebar block draws the running title, within the row limit', () => {
  for (const variant of ['light', 'dark']) {
    const block = managed.sidebarBlock(variant);
    assert.ok(block.includes('token = "$title_running"'), variant);
    assert.ok(block.includes('token = "$logo_run"'), variant);
  }
});

test('a block from before running is outdated and gets rewritten', () => {
  const block = managed.sidebarBlock('light');
  const text = `[ui]\n${block}\n`;
  assert.equal(managed.sidebarOutdated(text), false);
  const old = text.replace(/\{ token = "\$title_running"[^}]*\},?\s*/g, '');
  assert.notEqual(old, text, 'the fixture did not remove the cell');
  assert.equal(managed.sidebarOutdated(old), true);
  assert.equal(managed.sidebarOutdated('[ui]\n'), false, 'no block is the native panel, not an old one');
  const noIcon = text.replace(/\{ token = "\$logo_run"[^}]*\},?\s*/g, '');
  assert.notEqual(noIcon, text);
  assert.equal(managed.sidebarOutdated(noIcon), true, 'a block with no icon cell kept');
});

test('the Spaces mark names the kind, on a cell that exists', () => {
  // The icon: the Spaces column is not animated.
  assert.equal(state.spaceMark('running', 'ci'), logos.runningMarker('ci') + logos.runningIcon('ci'));
  assert.ok(state.SPACE_TOKENS.includes(state.spaceToken('running', 'claude')));
  const order = state.SPACE_PRIORITY;
  assert.ok(order.indexOf('blocked') < order.indexOf('running'));
  assert.ok(order.indexOf('working') < order.indexOf('running'));
  assert.ok(order.indexOf('running') < order.indexOf('done'));
});

test('a running pane is repainted at the next spinner step', async (t) => {
  const frame = paneFrame(t);
  t.mock.method(herdr, 'reportMetadataAsync', async () => true);
  const deadlines = [];
  frame.paneJobs(
    entry(),
    'running',
    {
      tabs: new Map(),
      keys: { minuteKey: () => null, wsKeys: new Map(), tabKeys: new Map() },
      indent: '',
      spinStep: 0,
      kind: 'ci',
    },
    1000,
    deadlines,
    [],
  );
  assert.ok(deadlines.includes((Math.floor(1000 / SPIN_MS) + 1) * SPIN_MS));
});
