'use strict';

// How long each row has been at what it shows, before its title (RDR-8): a
// working row since its agent's turn began, a running row since what runs
// began, every other row since the agent's last turn ended. Down to the
// second (`42s`, `3m07`, `1h12m05`, `2j 04h`, RDR-11), in a cell of its own that Herdr keeps on screen by
// shortening the title, and switched off with `show_durations = false`.

const test = require('node:test');
const assert = require('node:assert/strict');

const activity = require('../lib/activity');
const age = require('../lib/age');
const config = require('../lib/config');
const herdr = require('../lib/herdr');
const managed = require('../lib/managed-config');
const state = require('../lib/state');
const { BackgroundProbe, parseTable, elapsedMs } = require('../lib/background');
const { Frame } = require('../lib/frame');
const rowFit = require('../lib/row-fit');

const MIN = 60000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const NOW = 1795900000000;

function frameWith(t, { saved = new Map(), worked = new Map(), records = new Map(), width = 36 } = {}) {
  // The sidebar's width, which decides whether a figure fits beside a title.
  t.mock.method(rowFit, 'sidebarWidth', () => width);
  t.mock.method(activity, 'load', () => new Map(worked));
  t.mock.method(activity, 'save', () => {});
  t.mock.method(activity, 'loadTurns', () => new Map(saved));
  t.mock.method(activity, 'saveTurns', () => {});
  t.mock.method(activity, 'recover', () => null);
  // The agent CLI's own record of when its current turn began, by session.
  t.mock.method(activity, 'recoverTurn', (kind, session) => records.get(session) ?? null);
  const grace = config.idleGraceMs;
  config.idleGraceMs = 0;
  t.after(() => {
    config.idleGraceMs = grace;
  });
  return new Frame('test');
}

function entry(overrides = {}) {
  return {
    pane: 'w:p1',
    terminal: 'term_a',
    workspace: 'w',
    tab: 'w:t1',
    name: 'claude',
    title: 'Fix the parser',
    status: 'idle',
    activity: '',
    activitySince: null,
    ...overrides,
  };
}

// One frame for one pane, the way render runs it: display, then its start.
function step(frame, e, now) {
  const display = frame.displayFor(e, now, []);
  const kind = display === 'running' ? frame.runningKind(e) : '';
  return { display, since: frame.sinceFor(e, display, kind, now) };
}

/* ------------------------------------------------------------- the label */

test('the label goes down to the second: seconds, minutes, hours, days (RDR-11)', () => {
  const cases = [
    [0, '0s'],
    [999, '0s'],
    [42000, '42s'],
    [59999, '59s'],
    [-30000, '0s'],
    [MIN, '1m00'],
    [3 * MIN + 7000, '3m07'],
    [59 * MIN + 59999, '59m59'],
    [HOUR, '1h00m00'],
    [HOUR + 12 * MIN + 5000, '1h12m05'],
    [23 * HOUR + 59 * MIN + 59999, '23h59m59'],
    [DAY, '1j 00h'],
    [2 * DAY + 4 * HOUR + 59 * MIN, '2j 04h'],
    [12 * DAY + 23 * HOUR, '12j 23h'],
  ];
  for (const [ms, text] of cases) assert.equal(age.label(ms), text, String(ms));
});

test('no label for no answer: not a number, or begun well in the future', () => {
  for (const ms of [NaN, Infinity, null, undefined, '3m', -2 * MIN]) assert.equal(age.label(ms), null, String(ms));
});

test('a working or running row moves every second, past a day every hour', () => {
  const since = 7300;
  assert.equal(age.nextChange(since, since + 500, true), since + 1000);
  assert.equal(age.nextChange(since, since + 1000, true), since + 2000);
  assert.equal(age.nextChange(since, since + 5 * HOUR + 1, true), since + 5 * HOUR + 1000);
  assert.equal(age.nextChange(since, since + DAY + HOUR + 5, true), since + DAY + 2 * HOUR);
  assert.equal(age.nextChange(null, 0, true), null);
  assert.equal(age.shownAt(since, since + 3 * HOUR + 4321, true), since + 3 * HOUR + 4321, 'read at now');
});

test('a row at rest moves every second for a minute, then on the ten-second tick', () => {
  const since = NOW + 3700;
  assert.equal(age.nextChange(since, since + 30500, false), since + 31000, 'its first minute');
  // Past it, the wall clock's ten-second tick, the same for every row at rest.
  assert.equal(age.nextChange(since, since + 3 * MIN, false), NOW + 3 * MIN + 10000);
  assert.equal(age.nextChange(NOW - HOUR, NOW + 1, false), NOW + 10000);
  assert.equal(age.nextChange(since, since + 2 * DAY + 5, false), since + 2 * DAY + HOUR);
  // And it is read on that tick, so another row's spinner does not rewrite it
  // every second.
  assert.equal(age.shownAt(NOW - HOUR, NOW + 9999, false), NOW);
  assert.equal(age.shownAt(since, since + 30500, false), since + 30500, 'its first minute: at now');
  assert.equal(age.shownAt(since, since + MIN + 2000, false), since + MIN, 'never before the minute');
  assert.equal(age.label(age.shownAt(NOW - HOUR, NOW + 9999, false) - (NOW - HOUR)), '1h00m00');
});

test("only a millisecond stamp after 2001 is the board's start", () => {
  assert.equal(age.stamp('1795872904285'), 1795872904285);
  assert.equal(age.stamp(' 1795872904285 '), 1795872904285);
  assert.equal(age.stamp(1795872904285), 1795872904285);
  for (const value of ['0', '', '1795872904', 'abc', '1795872904285ms', '-1795872904285', undefined, null, {}]) {
    assert.equal(age.stamp(value), null, String(value));
  }
});

/* ---------------------------------------------------------- the snapshot */

test('the snapshot reads activity_since, and only beside an activity', async (t) => {
  t.mock.method(herdr, 'agentsAsync', async () => [
    { pane_id: 'w:p1', agent_status: 'idle', tokens: { activity: 'tests', activity_since: '1795872904285' } },
    { pane_id: 'w:p2', agent_status: 'idle', tokens: { activity: 'ci', activity_since: '0' } },
    { pane_id: 'w:p3', agent_status: 'idle', tokens: { activity_since: '1795872904285' } },
    { pane_id: 'w:p4', agent_status: 'idle', tokens: { activity: 'review' } },
  ]);
  const entries = await state.snapshot();
  assert.deepEqual(
    entries.map((e) => e.activitySince),
    [1795872904285, null, null, null],
  );
});

/* ----------------------------------------------------------- the starts */

test('a turn counts from when the agent started working', (t) => {
  const frame = frameWith(t);
  assert.equal(step(frame, entry(), NOW).since, null, 'never worked: nothing to count from');
  assert.deepEqual(step(frame, entry({ status: 'working' }), NOW + MIN), { display: 'working', since: NOW + MIN });
  assert.equal(step(frame, entry({ status: 'working' }), NOW + 5 * MIN).since, NOW + MIN, 'the start moved');
});

test('a rest counts from the end of the last turn', (t) => {
  const frame = frameWith(t);
  step(frame, entry(), NOW);
  step(frame, entry({ status: 'working' }), NOW + MIN);
  step(frame, entry({ status: 'working' }), NOW + 10 * MIN);
  const after = step(frame, entry(), NOW + 11 * MIN);
  assert.equal(after.display, 'done');
  assert.equal(after.since, NOW + 10 * MIN);
  frame.doneUntil.delete('w:p1');
  const stale = step(frame, entry(), NOW + 3 * DAY);
  assert.equal(stale.display, 'idle_stale');
  assert.equal(stale.since, NOW + 10 * MIN);
});

test('a question and the coordinator count from the end of the last turn too', (t) => {
  const frame = frameWith(t, { worked: new Map([['w:p1', NOW - HOUR]]) });
  assert.deepEqual(step(frame, entry({ status: 'blocked' }), NOW), { display: 'blocked', since: NOW - HOUR });
  const coordinator = step(frame, entry({ pane: 'w:p1', waiting: 'coordinator' }), NOW);
  assert.equal(coordinator.since, NOW - HOUR);
});

test('a turn under way before the daemon started counts from the start the last daemon kept', (t) => {
  const saved = new Map([['w:p1', { at: NOW - 40 * MIN, terminal: 'term_a' }]]);
  const frame = frameWith(t, { saved, records: new Map([['s1', NOW - 2 * HOUR]]) });
  assert.equal(step(frame, entry({ status: 'working', session: 's1' }), NOW).since, NOW - 40 * MIN);
});

test("with none kept, it counts from the agent's own record of the session (RDR-9)", (t) => {
  // A start kept for another terminal does not count: the pane id was handed
  // out again by a new Herdr server.
  const saved = new Map([['w:p2', { at: NOW - 40 * MIN, terminal: 'term_other' }]]);
  const frame = frameWith(t, { saved, records: new Map([['s1', NOW - 25 * MIN]]) });
  assert.equal(step(frame, entry({ status: 'working', session: 's1' }), NOW).since, NOW - 25 * MIN);
  assert.equal(step(frame, entry({ pane: 'w:p2', status: 'working', session: 's1' }), NOW).since, NOW - 25 * MIN);
  assert.equal(
    step(frame, entry({ pane: 'w:p1', status: 'working', session: 's1' }), NOW + 5 * MIN).since,
    NOW - 25 * MIN,
    'read once: the start holds',
  );
});

test('with no record either, it counts from when this daemon first saw it work', (t) => {
  const frame = frameWith(t);
  assert.equal(step(frame, entry({ status: 'working', session: 'unknown' }), NOW).since, NOW);
  assert.equal(step(frame, entry({ status: 'working', session: 'unknown' }), NOW + 3 * MIN).since, NOW);
});

test('a record that puts the start in the future counts from now', (t) => {
  const frame = frameWith(t, { records: new Map([['s1', NOW + HOUR]]) });
  assert.equal(step(frame, entry({ status: 'working', session: 's1' }), NOW).since, NOW);
});

test('a pane that turns up working after the first frame starts its turn then', (t) => {
  const frame = frameWith(t);
  frame.savedTurns.clear();
  frame.firstFrameDone = true;
  assert.equal(step(frame, entry({ pane: 'w:p9', status: 'working' }), NOW).since, NOW);
});

test('the starts kept for the next daemon are the known ones, with their terminal', (t) => {
  const frame = frameWith(t);
  frame.terminals = new Map([
    ['w:p1', 'term_a'],
    ['w:p2', 'term_b'],
  ]);
  step(frame, entry(), NOW);
  step(frame, entry({ status: 'working' }), NOW + MIN);
  step(frame, entry({ pane: 'w:p2', terminal: 'term_b', status: 'working' }), NOW + MIN);
  step(frame, entry({ pane: 'w:p3', terminal: '', status: 'working' }), NOW + MIN);
  // p2 was mid-turn on the first frame with no record: it counts from when
  // it was first seen, and the next daemon goes on from there rather than
  // jumping back to zero. p3 has no terminal to tie a start to.
  assert.deepEqual(Object.fromEntries(frame.turnsToKeep()), {
    'w:p1': { at: NOW + MIN, terminal: 'term_a' },
    'w:p2': { at: NOW + MIN, terminal: 'term_b' },
  });
});

test("a run counts from the board's stamp when it has one", (t) => {
  const frame = frameWith(t);
  const e = entry({ activity: 'tests', activitySince: NOW - 13 * MIN });
  assert.deepEqual(step(frame, e, NOW), { display: 'running', since: NOW - 13 * MIN });
});

test('a run with no stamp counts from when it was first seen, and starts over with a new kind', (t) => {
  const frame = frameWith(t);
  assert.equal(step(frame, entry({ activity: 'review' }), NOW).since, NOW);
  assert.equal(step(frame, entry({ activity: 'review' }), NOW + 5 * MIN).since, NOW);
  assert.equal(step(frame, entry({ activity: 'merge' }), NOW + 6 * MIN).since, NOW + 6 * MIN);
  step(frame, entry(), NOW + 7 * MIN);
  assert.equal(step(frame, entry({ activity: 'merge' }), NOW + 8 * MIN).since, NOW + 8 * MIN, 'a second run');
});

test('a job in the background counts from when it started, as ps says', (t) => {
  const frame = frameWith(t);
  frame.background.busy = new Set(['w:p1']);
  frame.background.since = new Map([['w:p1', NOW - 2 * HOUR]]);
  assert.deepEqual(step(frame, entry(), NOW), { display: 'running', since: NOW - 2 * HOUR });
  frame.background.since = new Map();
  assert.equal(step(frame, entry(), NOW + MIN).since, NOW, 'without an elapsed time, when it was first seen');
});

/* --------------------------------------------------------- the process table */

test("ps's elapsed time reads in every form it takes, and its column is optional", () => {
  assert.equal(elapsedMs('00:05'), 5000);
  assert.equal(elapsedMs('12:05'), (12 * 60 + 5) * 1000);
  assert.equal(elapsedMs('01:02:03'), 3723000);
  assert.equal(elapsedMs('05-15:57:58'), ((5 * 24 + 15) * 3600 + 57 * 60 + 58) * 1000);
  assert.equal(elapsedMs('abc'), null);
  const [withTime, without] = parseTable(
    ['  120   110   120 Ss   01:02:03 /bin/zsh -c x', '  121   110   120 S    sleep 600'].join('\n'),
  );
  assert.equal(withTime.elapsed, 3723000);
  assert.equal(withTime.command, '/bin/zsh -c x');
  assert.equal(without.elapsed, null);
  assert.equal(without.command, 'sleep 600');
});

test("a job's start is fixed once, so the second ps reads cannot jitter it", async (t) => {
  let elapsed = '10:00';
  const probe = new BackgroundProbe({
    platform: 'darwin',
    every: 0,
    table: async () =>
      parseTable(['  100     1   100 Ss   99:00 -zsh', `  311   100   311 S    ${elapsed} sleep 600`].join('\n')),
    info: async () => ({ shellPid: 100, foregroundPgid: 100 }),
  });
  t.mock.method(Date, 'now', () => NOW);
  await probe.refresh(['a'], 0);
  assert.equal(probe.startOf('a'), null, 'not a job before the second sighting');
  elapsed = '10:01';
  t.mock.method(Date, 'now', () => NOW + 2000);
  await probe.refresh(['a'], 10);
  assert.equal(probe.has('a'), true);
  assert.equal(probe.startOf('a'), NOW - 10 * MIN, 'the start of the first sighting, not the second');
  await probe.refresh([], 20);
  assert.equal(probe.startOf('a'), null);
});

/* --------------------------------------------------------------- the row */

test('the figure goes on its own token, and a clear takes it off', async (t) => {
  const line = state.composeLine(entry(), 'idle', '', '', 0);
  assert.equal(state.stateTokens('idle', line, 'Fix the parser', '3m').age, '3m');
  assert.equal(state.stateTokens('idle', line, 'Fix the parser').age, null);
  const sent = [];
  t.mock.method(herdr, 'reportMetadataAsync', async (_pane, _source, tokens) => {
    sent.push(tokens);
    return true;
  });
  await state.clearState('test', 'w:p1');
  assert.ok(sent.some((tokens) => 'age' in tokens && tokens.age === null));
});

function paint(t, frame, since, now, { e = entry(), display = 'idle', kind = '', indent = '', nextRow = false } = {}) {
  const sent = [];
  t.mock.method(herdr, 'reportMetadataAsync', async (_pane, _source, tokens) => {
    sent.push(tokens);
    return true;
  });
  const keys = { minuteKey: () => null, wsKeys: new Map(), tabKeys: new Map() };
  const deadlines = [];
  const jobs = [];
  frame.paneJobs(
    e,
    display,
    { tabs: new Map(), keys, indent, spinStep: 0, since, kind, nextRow },
    now,
    deadlines,
    jobs,
  );
  return Promise.all(jobs).then(() => ({ sent, deadlines }));
}

// The figure the pane got, or null for none.
const ageSent = (sent) => sent.map((tokens) => tokens.age).find((value) => value !== undefined) ?? null;

test('a row at rest shows its figure and wakes the daemon when it changes', async (t) => {
  const frame = frameWith(t);
  const { sent, deadlines } = await paint(t, frame, NOW - 72 * MIN - 1000, NOW);
  assert.ok(
    sent.some((tokens) => tokens.age === '1h12m01'),
    'read on the ten-second tick',
  );
  assert.ok(deadlines.includes(NOW + 10000), 'no wake for the next tick');
});

test('a working row shows its seconds and wakes the daemon at the next one (RDR-11)', async (t) => {
  const frame = frameWith(t);
  const working = { e: entry({ status: 'working' }), display: 'working' };
  const first = await paint(t, frame, NOW - 3 * MIN - 7400, NOW, working);
  assert.equal(ageSent(first.sent), '3m07');
  assert.ok(first.deadlines.includes(NOW + 600), 'no wake for 3m08');
  const next = await paint(t, frame, NOW - 3 * MIN - 7400, NOW + 600, working);
  assert.equal(ageSent(next.sent), '3m08', 'a second later, without a click');
});

test('a row at rest is not rewritten between its ticks', async (t) => {
  const frame = frameWith(t);
  const since = NOW - 20 * MIN - 3000;
  assert.equal(ageSent((await paint(t, frame, since, NOW)).sent), '20m03');
  assert.equal((await paint(t, frame, since, NOW + 4000)).sent.length, 0, 'same tick: nothing sent');
  assert.equal(ageSent((await paint(t, frame, since, NOW + 10000)).sent), '20m13');
});

test("at the sidebar's narrowest the figure gives way to the title (RDR-9)", async (t) => {
  // The RDR-8 review's row: the board's CI, thirteen minutes in, under its
  // workspace header. At 18 columns Herdr gave the title a lone `…`.
  const ci = { e: entry({ activity: 'ci', title: 'Checks GitHub de la PR' }), display: 'running', kind: 'ci' };
  const member = { ...ci, indent: state.INDENTS[1] };
  for (const [width, expected] of [
    [18, null],
    [22, null],
    [26, '13m00'],
    [36, '13m00'],
  ]) {
    const frame = frameWith(t, { width });
    assert.equal(ageSent((await paint(t, frame, NOW - 13 * MIN, NOW, member)).sent), expected, `width ${width}`);
  }
});

test('a figure too long for the row is shortened before it goes', async (t) => {
  const rest = { indent: state.INDENTS[1] };
  for (const [width, expected] of [
    [18, null],
    [20, '1h'],
    [22, '1h12'],
    [25, '1h12m00'],
  ]) {
    const frame = frameWith(t, { width });
    assert.equal(ageSent((await paint(t, frame, NOW - 72 * MIN, NOW, rest)).sent), expected, `width ${width}`);
  }
});

test("a row under its entry's header has two columns less", async (t) => {
  // Herdr leads it with three columns instead of one.
  const frame = frameWith(t, { width: 20 });
  assert.equal(ageSent((await paint(t, frame, NOW - 72 * MIN, NOW, { nextRow: false })).sent), '1h12');
  assert.equal(ageSent((await paint(t, frame, NOW - 72 * MIN, NOW, { nextRow: true })).sent), '1h');
});

test('show_durations = false draws no figure', async (t) => {
  const frame = frameWith(t);
  const on = config.showDurations;
  config.showDurations = false;
  t.after(() => {
    config.showDurations = on;
  });
  const { sent } = await paint(t, frame, NOW - 72 * MIN, NOW);
  assert.ok(sent.length > 0);
  assert.ok(sent.every((tokens) => (tokens.age ?? null) === null));
});

test('the sidebar draws the figure between the logo and the title, within the row limit', () => {
  for (const variant of ['light', 'dark']) {
    const block = managed.sidebarBlock(variant);
    const row = block.split('\n').find((text) => text.startsWith('rows = '));
    assert.ok(row.indexOf('token = "$age"') > row.indexOf('token = "$logo_run"'), variant);
    assert.ok(row.indexOf('token = "$age"') < row.indexOf('token = "$title_working"'), variant);
    assert.equal(managed.blockOverLimit(`[ui]\n${block}\n`), false, variant);
  }
});

test('a block from before the figure is outdated and gets rewritten', () => {
  const text = `[ui]\n${managed.sidebarBlock('light')}\n`;
  assert.equal(managed.sidebarOutdated(text), false);
  const old = text.replace(/,?\s*\{ token = "\$age"[^}]*\}/g, '');
  assert.notEqual(old, text, 'the fixture did not remove the cell');
  assert.equal(managed.sidebarOutdated(old), true);
});
