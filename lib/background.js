'use strict';

// Whether something still runs in a pane whose agent is at rest: a script the
// agent sent to the background, or a job the pane's shell started with `&`.
//
// Herdr does not say. `pane.process_info` names the pane's shell and its
// FOREGROUND process group only, and a background job is by definition not
// in it: Claude Code runs every command in a shell of its own session, Codex
// the same, so an agent that left `npm run dev` running in the background has
// a foreground group of one — itself. What Herdr does give is the shell's pid,
// and from there the process table has the rest.
//
// Not every process under an agent is a job, though. Codex keeps a helper
// alive for the whole session (`codex-code-mode-host`), MCP servers live as
// long as their agent, and Claude Code holds a `caffeinate` while it works.
// None of those is "something the agent is waiting on", and a mark that is
// always on says nothing. What every agent does to run a command is start a
// shell with `-c` (Claude's `zsh -c source …`, Codex's `bash -lc …`), so a
// job is:
//
//   - outside the terminal's foreground group (the agent and its helpers in
//     that group, `caffeinate` among them, are the agent itself), and
//   - either a shell started with `-c` anywhere under the pane, or a direct
//     child of the pane's own shell (`sleep 600 &` typed at the prompt).
//
// Unix only: the table comes from `ps`, which Windows does not have. There
// the probe answers "nothing" and the rest of the plugin is unchanged.

const { execFile } = require('node:child_process');

const ipc = require('./ipc');

// How often the process table is read. One `ps` for every pane at once, so the
// cost does not grow with the panes; a background job runs for seconds at the
// least, and the daemon's heartbeat renders once a second anyway.
const PROBE_MS = 3000;

// A shell's name, with or without a path or a login dash, then a flag cluster
// holding `c` before the first word that is not a flag. `zsh -c`, `bash -lc`,
// `/bin/sh -ec`, `-zsh -c` all count; `zsh script.sh` and `zsh` do not.
const SHELL_C = /^-?(?:\S*\/)?(?:ba|z|da|k|fi|mk|tc|c)?sh\s+(?:-[a-zA-Z]+\s+)*-[a-zA-Z]*c[a-zA-Z]*(?:\s|$)/;

// A shell by name, with or without a path or a login dash: `-zsh`, `/bin/bash`.
const SHELL = /^-?(?:\S*\/)?(?:ba|z|da|k|fi|mk|tc|c)?sh(?:\s|$)/;

// `ps`'s elapsed time, `[[dd-]hh:]mm:ss`, in milliseconds. Null for anything
// else.
function elapsedMs(text) {
  const match = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/.exec(text ?? '');
  if (!match) return null;
  const [days, hours, minutes, seconds] = match.slice(1).map((part) => Number(part ?? 0));
  return (((days * 24 + hours) * 60 + minutes) * 60 + seconds) * 1000;
}

// One row of `ps -A -o pid=,ppid=,pgid=,stat=,etime=,command=`. Null for a
// line that is not one (a header, a blank). The elapsed column is optional,
// so a table read without it still parses: `elapsed` is then null.
function parseRow(line) {
  const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(?:((?:\d+-)?(?:\d+:)?\d+:\d+)\s+)?(.*)$/.exec(line);
  if (!match) return null;
  return {
    pid: Number(match[1]),
    ppid: Number(match[2]),
    pgid: Number(match[3]),
    stat: match[4],
    elapsed: elapsedMs(match[5]),
    command: match[6],
  };
}

function parseTable(text) {
  return String(text ?? '')
    .split('\n')
    .map(parseRow)
    .filter(Boolean);
}

// The jobs running under one pane, topmost only: a job's own children are
// part of it, not jobs of their own. `shellPid` and `foregroundPgid` come from
// Herdr's process info; `rows` from the process table.
function jobsUnder(rows, shellPid, foregroundPgid) {
  if (!shellPid) return [];
  const children = new Map();
  for (const row of rows) {
    if (!children.has(row.ppid)) children.set(row.ppid, []);
    children.get(row.ppid).push(row);
  }
  // A pane whose shell `exec`ed the agent has the agent as its "shell": its
  // direct children are then the agent's helpers, not jobs typed at a prompt.
  // That is told by the name: a process in that slot still called a shell is
  // a prompt, even holding the foreground itself — `sleep 600 &` typed there
  // puts the job in a group of its own and leaves the shell in front.
  const shell = rows.find((row) => row.pid === shellPid);
  const prompt = !shell || shell.pgid !== foregroundPgid || SHELL.test(shell.command);
  const jobs = [];
  const walk = (pid, depth) => {
    for (const row of children.get(pid) ?? []) {
      // A zombie is finished; it only waits for its parent to notice.
      const live = !row.stat.startsWith('Z');
      const background = row.pgid !== foregroundPgid;
      if (live && background && ((depth === 0 && prompt) || SHELL_C.test(row.command))) {
        jobs.push(row);
        continue;
      }
      walk(row.pid, depth + 1);
    }
  };
  walk(shellPid, 0);
  return jobs;
}

function readTable() {
  return new Promise((resolve) => {
    execFile(
      'ps',
      ['-A', '-o', 'pid=,ppid=,pgid=,stat=,etime=,command='],
      { encoding: 'utf8', timeout: 3000, windowsHide: true, maxBuffer: 16 * 1024 * 1024 },
      (error, stdout) => resolve(error ? null : parseTable(stdout)),
    );
  });
}

async function processInfo(pane) {
  const reply = await ipc.call('pane.process_info', { pane_id: pane });
  const info = reply?.result?.process_info;
  if (!info || typeof info.shell_pid !== 'number') return null;
  return {
    shellPid: info.shell_pid,
    foregroundPgid: typeof info.foreground_process_group_id === 'number' ? info.foreground_process_group_id : null,
  };
}

class BackgroundProbe {
  constructor({ table = readTable, info = processInfo, platform = process.platform, every = PROBE_MS } = {}) {
    this.table = table;
    this.info = info;
    this.enabled = platform !== 'win32';
    this.every = every;
    this.at = -Infinity;
    // Panes with a job running, as of the last probe.
    this.busy = new Set();
    // pane -> the pids of the jobs the last probe found there. A job counts
    // once two probes in a row see the same pid: a shell that lives a second
    // (a hook at the end of a turn) is gone by the next one, and counting it
    // flashed the mark for nothing.
    this.seen = new Map();
    // pid -> when that job started, fixed the first time a probe sees it.
    // `ps` gives the elapsed time in whole seconds, read at its own moment;
    // working the start out again on every probe would move it by a second
    // either way and flip a duration across a minute for nothing.
    this.started = new Map();
    // pane -> when the oldest of its running jobs started, for the duration
    // a running row shows (lib/age.js).
    this.since = new Map();
    this.pending = null;
  }

  // When the oldest job running on `pane` started, or null when none runs or
  // the table gave no elapsed time.
  startOf(pane) {
    return this.since.get(pane) ?? null;
  }

  // Whether `pane` had a job running at the last probe. Panes not asked about
  // in that probe read as having none.
  has(pane) {
    return this.busy.has(pane);
  }

  // Re-read the table for `panes` (those whose agent is at rest) when the last
  // read is older than the interval. Never two reads at once: a slow `ps`
  // keeps the previous answer until it lands.
  async refresh(panes, now) {
    if (!this.enabled) return;
    if (panes.length === 0) {
      this.busy = new Set();
      this.seen = new Map();
      this.started = new Map();
      this.since = new Map();
      return;
    }
    if (now - this.at < this.every || this.pending) return this.pending ?? undefined;
    this.at = now;
    this.pending = this.probe(panes).finally(() => {
      this.pending = null;
    });
    return this.pending;
  }

  async probe(panes) {
    const [rows, infos] = await Promise.all([this.table(), Promise.all(panes.map((pane) => this.info(pane)))]);
    // A failed read keeps the last answer rather than clearing every mark.
    if (rows === null) return;
    const now = Date.now();
    const busy = new Set();
    const seen = new Map();
    const started = new Map();
    const since = new Map();
    panes.forEach((pane, index) => {
      const info = infos[index];
      if (!info) return;
      const jobs = jobsUnder(rows, info.shellPid, info.foregroundPgid);
      const pids = new Set(jobs.map((row) => row.pid));
      seen.set(pane, pids);
      for (const row of jobs) {
        const at = this.started.get(row.pid) ?? (row.elapsed === null ? null : now - row.elapsed);
        if (at !== null) started.set(row.pid, at);
      }
      const before = this.seen.get(pane);
      if (before && [...pids].some((pid) => before.has(pid))) {
        busy.add(pane);
        const starts = jobs.map((row) => started.get(row.pid)).filter((at) => typeof at === 'number');
        if (starts.length) since.set(pane, Math.min(...starts));
      }
    });
    this.busy = busy;
    this.seen = seen;
    this.started = started;
    this.since = since;
  }
}

module.exports = { BackgroundProbe, jobsUnder, parseTable, elapsedMs, SHELL, SHELL_C, PROBE_MS };
