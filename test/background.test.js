'use strict';

// lib/background.js: whether a job still runs in a pane whose agent rests.
// Herdr names only the foreground process group, so the probe reads the
// process table under the pane's shell. It must find a script an agent left
// in the background and never count the helpers an agent keeps alive.

const test = require('node:test');
const assert = require('node:assert/strict');

const { BackgroundProbe, jobsUnder, parseTable, SHELL_C } = require('../lib/background');

// A table shaped like the live panes this was written against: a Claude Code
// pane with a background script, a Codex pane whose helper lives all session,
// and a Claude Code pane holding only `caffeinate` in its foreground group.
const TABLE = parseTable(
  [
    '  100     1   100 Ss   -zsh',
    '  110   100   110 S+   /Users/x/.local/bin/claude --resume abc',
    '  120   110   120 Ss   /bin/zsh -c source /Users/x/.claude/shell-snapshots/snap.sh && python guet.py',
    '  121   120   120 S    python guet.py 900',
    '  130   110   110 S+   caffeinate -i -t 300',
    '  200     1   200 Ss   -zsh',
    '  210   200   210 S+   /opt/codex/bin/codex --sandbox danger-full-access',
    '  220   210   220 S    /opt/codex/bin/codex-code-mode-host --listen grpc+stdio://',
    '  300     1   300 Ss   -zsh',
    '  310   300   310 S+   claude',
    '  311   300   311 S    sleep 600',
    '  312   310   312 Z    (zsh)',
    '  400     1   410 Ss   claude',
    '  401   400   401 S    node mcp-server.js',
  ].join('\n'),
);

test('a script the agent left in the background is a job', () => {
  assert.deepEqual(
    jobsUnder(TABLE, 100, 110).map((row) => row.pid),
    [120],
  );
});

test("Codex's session helper is not a job", () => {
  assert.deepEqual(jobsUnder(TABLE, 200, 210), []);
});

test('caffeinate and the agent itself, in the foreground group, are not jobs', () => {
  const table = TABLE.filter((row) => row.pid !== 120 && row.pid !== 121);
  assert.deepEqual(jobsUnder(table, 100, 110), []);
});

test('a job typed at the prompt with & is a job; a zombie is not', () => {
  assert.deepEqual(
    jobsUnder(TABLE, 300, 310).map((row) => row.pid),
    [311],
  );
});

// Review RDR-1, major 1: a pane whose own shell holds the foreground (no
// agent process in front of it) and a job started there with `&`. Measured in
// Herdr 0.9.5: shell and foreground group 28097, the job 28134 in group 28134,
// its parent the shell.
test('a job started with & while the shell holds the foreground is a job', () => {
  const table = parseTable(['28097     1 28097 Ss+  -zsh', '28134 28097 28134 S    python3 child.py'].join('\n'));
  assert.deepEqual(
    jobsUnder(table, 28097, 28097).map((row) => row.pid),
    [28134],
  );
  const bare = parseTable(['28097     1 28097 Ss+  /bin/bash', '28135 28097 28135 S    sleep 600'].join('\n'));
  assert.deepEqual(
    jobsUnder(bare, 28097, 28097).map((row) => row.pid),
    [28135],
  );
});

test('a shell that exec-ed its agent does not count its helpers as jobs', () => {
  assert.deepEqual(jobsUnder(TABLE, 400, 410), []);
});

test('which command lines are a shell running a command', () => {
  for (const line of [
    '/bin/zsh -c source x',
    'bash -lc "npm test"',
    '/bin/sh -ec make',
    '-zsh -c ls',
    'zsh -l -c ls',
  ]) {
    assert.ok(SHELL_C.test(line), line);
  }
  for (const line of ['zsh', '-zsh', 'zsh script.sh', 'node mcp.js -c x', 'bashful -c x', 'fish']) {
    assert.equal(SHELL_C.test(line), false, line);
  }
});

test('the probe reads ps once for every pane, at most every interval', async () => {
  let reads = 0;
  const probe = new BackgroundProbe({
    platform: 'darwin',
    every: 3000,
    table: async () => {
      reads += 1;
      return TABLE;
    },
    info: async (pane) =>
      ({ a: { shellPid: 100, foregroundPgid: 110 }, b: { shellPid: 200, foregroundPgid: 210 } })[pane] ?? null,
  });
  await probe.refresh(['a', 'b', 'c'], 0);
  assert.equal(reads, 1);
  await probe.refresh(['a', 'b', 'c'], 3000);
  assert.equal(reads, 2);
  assert.equal(probe.has('a'), true);
  assert.equal(probe.has('b'), false);
  assert.equal(probe.has('c'), false, 'a pane Herdr has no process info for');
  await probe.refresh(['a', 'b'], 4000);
  assert.equal(reads, 2, 'read again inside the interval');
  await probe.refresh(['a', 'b'], 6000);
  assert.equal(reads, 3);
});

test('a shell seen in one probe only is not a job yet', async () => {
  // A hook at the end of a turn lives a second: one probe sees it, the next
  // does not. Counting it would flash the mark for nothing.
  let table = TABLE;
  const probe = new BackgroundProbe({
    platform: 'darwin',
    every: 0,
    table: async () => table,
    info: async () => ({ shellPid: 100, foregroundPgid: 110 }),
  });
  await probe.refresh(['a'], 0);
  assert.equal(probe.has('a'), false, 'a job counted on first sight');
  table = TABLE.filter((row) => row.pid !== 120 && row.pid !== 121);
  await probe.refresh(['a'], 10);
  assert.equal(probe.has('a'), false);
  table = TABLE;
  await probe.refresh(['a'], 20);
  assert.equal(probe.has('a'), false, 'a new sighting counted as the second one');
  await probe.refresh(['a'], 30);
  assert.equal(probe.has('a'), true);
});

test('a failed ps keeps the last answer', async () => {
  let table = TABLE;
  const probe = new BackgroundProbe({
    platform: 'linux',
    every: 0,
    table: async () => table,
    info: async () => ({ shellPid: 100, foregroundPgid: 110 }),
  });
  await probe.refresh(['a'], 0);
  await probe.refresh(['a'], 5);
  table = null;
  await probe.refresh(['a'], 10);
  assert.equal(probe.has('a'), true);
});

test('on Windows the probe reads nothing and finds nothing', async () => {
  let reads = 0;
  const probe = new BackgroundProbe({
    platform: 'win32',
    table: async () => {
      reads += 1;
      return TABLE;
    },
    info: async () => ({ shellPid: 100, foregroundPgid: 110 }),
  });
  await probe.refresh(['a'], 0);
  assert.equal(reads, 0);
  assert.equal(probe.has('a'), false);
});
