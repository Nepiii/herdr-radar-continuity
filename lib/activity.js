'use strict';

// When each pane last did any work, persisted across animator restarts.
//
// Herdr reports what an agent is doing, never when it last did it — so `idle`
// covers both the session you glanced at a minute ago and the one abandoned
// two days back. They look identical in the sidebar, which is useless once you
// have twenty of them. The animator already watches every status transition,
// so it is the natural place to stamp a time; the only thing missing was
// somewhere to keep it, since the animator exits whenever nothing is animating.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { runtimeRoot, ensureDir } = require('./paths');

// One file per Herdr session, in the session's own runtime directory
// (lib/paths.js): every session shares the plugin's state directory, pane ids
// repeat from one session to the next (`w1:p1` in each), and each session runs
// its own daemon. One shared file showed a pane that never worked the rest of
// another session's pane, and a daemon that stopped wrote the file without
// the other session's stamps (RDR-9). The default session's runtime directory
// is the state directory itself, so its files stay where they always were.
const FILE = () => path.join(runtimeRoot, 'activity.json');

// Writing on every frame would mean a file write every 150ms for as long as an
// agent works. The value only has to survive the process, not every tick.
const WRITE_INTERVAL_MS = 5000;

let lastWrite = 0;

function load() {
  try {
    const raw = JSON.parse(fs.readFileSync(FILE(), 'utf8'));
    return new Map(Object.entries(raw).filter(([, at]) => typeof at === 'number'));
  } catch {
    return new Map();
  }
}

function save(map, now = Date.now(), { force = false } = {}) {
  if (!force && now - lastWrite < WRITE_INTERVAL_MS) return;
  lastWrite = now;
  try {
    ensureDir(runtimeRoot);
    fs.writeFileSync(FILE(), JSON.stringify(Object.fromEntries(map)), 'utf8');
  } catch {
    // Losing the stamps costs freshness shading, nothing more.
  }
}

// When each pane's current turn began, by pane, with the terminal it ran in:
// the duration a working row shows (lib/age.js). Kept on disk because a turn
// outlives the daemon — an update restarts it mid-turn, and a turn forty
// minutes in must not start again at zero. The terminal is kept because pane
// ids start over with each Herdr server and terminal ids never come back: a
// start is only trusted for the terminal it was taken in. Written when the
// daemon stops, one file per session like activity.json above.
const TURNS_FILE = () => path.join(runtimeRoot, 'turns.json');

function loadTurns() {
  try {
    const raw = JSON.parse(fs.readFileSync(TURNS_FILE(), 'utf8'));
    return new Map(
      Object.entries(raw).filter(
        ([, turn]) => turn && typeof turn.at === 'number' && typeof turn.terminal === 'string' && turn.terminal,
      ),
    );
  } catch {
    return new Map();
  }
}

function saveTurns(map) {
  try {
    ensureDir(runtimeRoot);
    fs.writeFileSync(TURNS_FILE(), JSON.stringify(Object.fromEntries(map)), 'utf8');
  } catch {
    // Losing them costs the working rows their figure until the next turn.
  }
}

function entries(dir) {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
}

function mtime(file) {
  try {
    return fs.statSync(file).mtimeMs;
  } catch {
    return null;
  }
}

// The last moment a session file records: the newest line carrying a
// `timestamp`. The file's own mtime lies here — reattaching a session appends
// timestamp-less marker lines (claude's `last-prompt`), so after a Herdr
// restart every transcript looks minutes old while the last real message is
// days older. Reads only the file's tail; a line the window cuts in half
// simply fails to parse and is skipped.
const TAIL_BYTES = 256 * 1024;

function lastActiveAt(file) {
  let tail;
  try {
    const fd = fs.openSync(file, 'r');
    try {
      const size = fs.fstatSync(fd).size;
      const length = Math.min(size, TAIL_BYTES);
      const buffer = Buffer.alloc(length);
      fs.readSync(fd, buffer, 0, length, size - length);
      tail = buffer.toString('utf8');
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return null;
  }
  const lines = tail.split('\n');
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    try {
      const at = Date.parse(JSON.parse(lines[i]).timestamp);
      if (Number.isFinite(at)) return at;
    } catch {
      // Not a full record; keep walking back.
    }
  }
  return mtime(file);
}

// Where each agent CLI keeps its own record of a session, by Herdr's session
// id. The record is written by the CLI itself, so it predates this plugin and
// survives its restarts.
// Kilo Code keeps no per-session file it rewrites as the session runs: its
// record is a SQLite store, one row per session, holding the session's own
// last-updated time. That is a better answer than any file's mtime — it is the
// session's own record rather than a proxy — but reading it needs a driver,
// and this plugin ships no dependencies and supports Node 18, while
// `node:sqlite` only exists from 22.5. So it is used where the runtime has it
// and degrades to null where it does not: an absent answer leaves the pane a
// plain idle, which is radar's existing answer for a record it cannot read.
// A store-wide file mtime would be worse than nothing here — it would shade one
// stale pane fresh because a *different* Kilo pane happened to be busy.
const KILO_DB = () =>
  path.join(process.env.KILO_DATA_DIR ?? path.join(os.homedir(), '.local', 'share', 'kilo'), 'kilo.db');

// `readOnly` is honoured from Node 22.12 on the 22 line and 23.2 on the 23
// line. Before that the option is ignored and the store opens read-write with
// create — so a missing kilo.db would be created empty by a plugin that
// promised only to read. Those runtimes answer "no record" instead, and so
// does a prerelease build, whose version says nothing certain about it.
function sqliteReadsOnly(version = process.versions.node) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) return false;
  const [major, minor] = version.split('.').map(Number);
  if (major >= 24) return true;
  if (major === 23) return minor >= 2;
  return major === 22 && minor >= 12;
}

function kiloSessionUpdatedAt(sessionId) {
  if (!sqliteReadsOnly()) return null;
  // Never open what is not there: opening is how a store gets created.
  if (!fs.existsSync(KILO_DB())) return null;
  let DatabaseSync;
  try {
    ({ DatabaseSync } = require('node:sqlite'));
  } catch {
    return null; // Runtime without a built-in SQLite reader.
  }
  let db;
  try {
    // Read-only: a running Kilo keeps writing, and this only ever reads the
    // session row's own timestamp. The WAL is read with it, which is what
    // makes that timestamp the latest one rather than the last checkpoint.
    db = new DatabaseSync(KILO_DB(), { readOnly: true });
    const row = db.prepare('SELECT time_updated FROM session WHERE id = ? LIMIT 1').get(sessionId);
    const at = Number(row?.time_updated);
    // Kilo writes epoch milliseconds; a store that wrote seconds would still
    // be a 1970 timestamp, which no session can have, so treat that as absent.
    return Number.isFinite(at) && at > 1e11 ? at : null;
  } catch {
    return null;
  } finally {
    try {
      db?.close();
    } catch {
      // Closing a read-only handle cannot lose data.
    }
  }
}

const SESSION_RECORDS = {
  kilo: kiloSessionUpdatedAt,
  claude(sessionId) {
    const file = SESSION_FILES.claude(sessionId);
    return file ? lastActiveAt(file) : null;
  },
  codex(sessionId) {
    const file = SESSION_FILES.codex(sessionId);
    return file ? lastActiveAt(file) : null;
  },
};

// Where a CLI keeps the file of one session, or null.
const SESSION_FILES = {
  // ~/.claude/projects/<encoded-cwd>/<session-id>.jsonl. Claude Code moves the
  // whole directory with CLAUDE_CONFIG_DIR, and Codex below with CODEX_HOME.
  // The daemon sees the Herdr server's environment, so the variable counts
  // where Herdr was started, the same as KILO_DATA_DIR above.
  claude(sessionId) {
    const root = path.join(process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), '.claude'), 'projects');
    for (const dir of entries(root)) {
      const file = path.join(root, dir, `${sessionId}.jsonl`);
      if (fs.existsSync(file)) return file;
    }
    return null;
  },
  // ~/.codex/sessions/YYYY/MM/DD/rollout-<stamp>-<session-id>.jsonl
  codex(sessionId) {
    const root = path.join(process.env.CODEX_HOME ?? path.join(os.homedir(), '.codex'), 'sessions');
    for (const year of entries(root)) {
      for (const month of entries(path.join(root, year))) {
        const dayRoot = path.join(root, year, month);
        for (const day of entries(dayRoot)) {
          for (const name of entries(path.join(dayRoot, day))) {
            if (name.includes(sessionId)) return path.join(dayRoot, day, name);
          }
        }
      }
    }
    return null;
  },
};

// The records of a session file from its end, newest first, each parsed, for
// `pick` to answer on: a value ends the walk, undefined walks on. Read in
// windows from the end, because the record that starts a turn can sit
// megabytes back — every tool call and its output comes after it. A line cut
// by a window waits for the next window to complete it. Gives up past
// TURN_SCAN_BYTES: a turn that long has an answer worth less than the read.
const TURN_SCAN_BYTES = 32 * 1024 * 1024;

function walkBack(file, pick) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    let end = fs.fstatSync(fd).size;
    const stop = Math.max(0, end - TURN_SCAN_BYTES);
    // Bytes, not text: a window can cut a character in two as well as a line.
    let carry = Buffer.alloc(0);
    while (end > stop) {
      const length = Math.min(TAIL_BYTES, end - stop);
      const buffer = Buffer.alloc(length);
      fs.readSync(fd, buffer, 0, length, end - length);
      end -= length;
      let data = Buffer.concat([buffer, carry]);
      // The first line may begin in the window before this one.
      const cut = end > 0 ? data.indexOf(0x0a) : -1;
      if (end > 0 && cut === -1) {
        carry = data;
        continue;
      }
      carry = cut === -1 ? Buffer.alloc(0) : data.subarray(0, cut);
      data = cut === -1 ? data : data.subarray(cut + 1);
      const lines = data.toString('utf8').split('\n');
      for (let i = lines.length - 1; i >= 0; i -= 1) {
        let record;
        try {
          record = JSON.parse(lines[i]);
        } catch {
          continue;
        }
        const answer = pick(record);
        if (answer !== undefined) return answer;
      }
    }
    return null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function timeOf(record) {
  const at = Date.parse(record?.timestamp);
  return Number.isFinite(at) ? at : null;
}

// Text a Claude Code user record carries that is not someone asking: the
// marker left by an interrupted turn, and a local command's own output.
const NOT_A_PROMPT = /^\s*(?:\[Request interrupted|<local-command-)/;

// Whether a Claude Code record is what starts a turn: a prompt, a slash
// command, or a background task waking the agent. Not a tool's result (the
// turn's own traffic), not a line Claude Code adds for itself (`isMeta`: a
// skill's text, a caveat), not a sub-agent's prompt, not a compaction summary.
function claudeTurnStart(record) {
  if (record?.type !== 'user' || record.isMeta || record.isSidechain || record.isCompactSummary) return false;
  const content = record.message?.content;
  if (typeof content === 'string') return !NOT_A_PROMPT.test(content);
  if (!Array.isArray(content) || content.length === 0) return false;
  if (content.every((part) => part?.type === 'tool_result')) return false;
  const text = content.find((part) => part?.type === 'text')?.text ?? '';
  return !NOT_A_PROMPT.test(text);
}

const TURN_RECORDS = {
  claude(file) {
    return walkBack(file, (record) => (claudeTurnStart(record) ? timeOf(record) : undefined));
  },
  // Codex marks both ends of a turn. A record whose newest mark ends one has
  // no turn under way, whatever the screen says: no answer, not an old start.
  codex(file) {
    return walkBack(file, (record) => {
      if (record?.type !== 'event_msg') return undefined;
      const type = record.payload?.type;
      if (type === 'task_started') return timeOf(record);
      if (type === 'task_complete' || type === 'turn_aborted') return null;
      return undefined;
    });
  },
};

// When the turn under way in a session began, from the CLI's own record of
// it: for a pane already working when the daemon started, with no start kept
// by the daemon before it (RDR-9). Null when the CLI keeps no record we know
// of, or the record names no turn under way. Kilo's store keeps no per-turn
// time this reads, so Kilo has none.
function recoverTurn(kind, sessionId) {
  if (!sessionId || !TURN_RECORDS[kind]) return null;
  const file = SESSION_FILES[kind](sessionId);
  return file ? TURN_RECORDS[kind](file) : null;
}

// A stamp for a pane this plugin has never seen work, recovered from the
// session's own file. Sessions older than the plugin would otherwise all read
// as plain idle forever — no stamp, no shade — when most of them are exactly
// the abandoned ones the stale tier exists for. Returns null when the CLI
// keeps no record we know of, or the record cannot be found: no evidence stays
// neutral rather than guessing.
function recover(kind, sessionId) {
  if (!sessionId) return null;
  return SESSION_RECORDS[kind]?.(sessionId) ?? null;
}

// How stale an idle pane is, as a suffix on the idle state name. Panes with no
// stamp at all read as ordinary idle rather than stale: an agent this plugin
// has never seen work is not evidence of neglect, it is evidence of a restart.
function freshness(lastAt, config, now = Date.now()) {
  if (typeof lastAt !== 'number') return 'idle';
  const age = now - lastAt;
  if (age <= config.activityFreshMs) return 'idle_fresh';
  if (age >= config.activityStaleMs) return 'idle_stale';
  return 'idle';
}

module.exports = { load, save, loadTurns, saveTurns, freshness, recover, recoverTurn, sqliteReadsOnly };
