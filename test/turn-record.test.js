'use strict';

// When a turn already under way began, read from the agent CLI's own record of
// the session (RDR-9). A daemon that starts mid-turn, with no start kept by
// the one before, used to show that row with no duration until the next turn;
// the rest durations already came back from the same records (activity.recover).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const activity = require('../lib/activity');

const SESSION = '0b1c2d3e-aaaa-bbbb-cccc-1234567890ab';

function scratch(t, variable) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-turn-record-'));
  const before = process.env[variable];
  process.env[variable] = dir;
  t.after(() => {
    if (before === undefined) delete process.env[variable];
    else process.env[variable] = before;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

function claudeRecord(t, lines) {
  const dir = path.join(scratch(t, 'CLAUDE_CONFIG_DIR'), 'projects', '-Users-me-repo');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${SESSION}.jsonl`), lines.map((line) => JSON.stringify(line)).join('\n') + '\n');
}

const prompt = (timestamp, content, extra = {}) => ({
  type: 'user',
  timestamp,
  message: { role: 'user', content },
  ...extra,
});
const toolResult = (timestamp) => prompt(timestamp, [{ type: 'tool_result', tool_use_id: 't', content: 'ok' }]);
const assistant = (timestamp) => ({
  type: 'assistant',
  timestamp,
  message: { role: 'assistant', content: [{ type: 'text', text: 'working on it' }] },
});

test('claude: the turn began with the last prompt, past the tool results that followed it', (t) => {
  claudeRecord(t, [
    prompt('2026-11-29T08:00:00.000Z', 'an older turn'),
    assistant('2026-11-29T08:01:00.000Z'),
    prompt('2026-11-29T08:50:00.000Z', 'fix the parser'),
    assistant('2026-11-29T08:50:10.000Z'),
    toolResult('2026-11-29T08:51:00.000Z'),
    prompt('2026-11-29T08:52:00.000Z', [{ type: 'text', text: 'Base directory for this skill' }], { isMeta: true }),
    prompt('2026-11-29T08:53:00.000Z', 'a sub-agent prompt', { isSidechain: true }),
    prompt('2026-11-29T08:54:00.000Z', 'summary', { isCompactSummary: true }),
    assistant('2026-11-29T09:30:00.000Z'),
    toolResult('2026-11-29T09:31:00.000Z'),
  ]);
  assert.equal(activity.recoverTurn('claude', SESSION), Date.parse('2026-11-29T08:50:00.000Z'));
});

test('claude: a background task waking the agent starts a turn; an interruption marker does not', (t) => {
  claudeRecord(t, [
    prompt('2026-11-29T08:50:00.000Z', 'fix the parser'),
    prompt('2026-11-29T09:00:00.000Z', [{ type: 'text', text: '[Request interrupted by user]' }]),
    prompt('2026-11-29T09:05:00.000Z', '<task-notification> <task-id>b1</task-id>', {
      origin: { kind: 'task-notification' },
    }),
    toolResult('2026-11-29T09:06:00.000Z'),
    prompt('2026-11-29T09:07:00.000Z', '<local-command-stdout>Set model</local-command-stdout>'),
  ]);
  assert.equal(activity.recoverTurn('claude', SESSION), Date.parse('2026-11-29T09:05:00.000Z'));
});

test('claude: a prompt far back in a long turn is still found', (t) => {
  const filler = 'x'.repeat(4000);
  const lines = [prompt('2026-11-29T08:50:00.000Z', 'a long turn')];
  // About 2 MB of tool traffic after the prompt: well past one read's window.
  for (let i = 0; i < 500; i += 1) {
    lines.push(assistant('2026-11-29T09:00:00.000Z'));
    lines.push({ ...toolResult('2026-11-29T09:00:01.000Z'), filler });
  }
  claudeRecord(t, lines);
  assert.equal(activity.recoverTurn('claude', SESSION), Date.parse('2026-11-29T08:50:00.000Z'));
});

test('claude: no record, or no prompt in it, is no answer', (t) => {
  claudeRecord(t, [assistant('2026-11-29T08:50:00.000Z'), toolResult('2026-11-29T08:51:00.000Z')]);
  assert.equal(activity.recoverTurn('claude', SESSION), null);
  assert.equal(activity.recoverTurn('claude', 'no-such-session'), null);
  assert.equal(activity.recoverTurn('claude', ''), null);
  assert.equal(activity.recoverTurn('pi', SESSION), null, 'a CLI whose record we do not know');
});

function codexRecord(t, events) {
  const dir = path.join(scratch(t, 'CODEX_HOME'), 'sessions', '2026', '11', '29');
  fs.mkdirSync(dir, { recursive: true });
  const lines = events.map(([timestamp, type]) => JSON.stringify({ timestamp, type: 'event_msg', payload: { type } }));
  fs.writeFileSync(path.join(dir, `rollout-2026-11-29T08-00-00-${SESSION}.jsonl`), lines.join('\n') + '\n');
}

test('codex: the turn began at its last task_started', (t) => {
  codexRecord(t, [
    ['2026-11-29T08:00:00.000Z', 'task_started'],
    ['2026-11-29T08:10:00.000Z', 'task_complete'],
    ['2026-11-29T08:50:00.000Z', 'task_started'],
    ['2026-11-29T08:51:00.000Z', 'token_count'],
  ]);
  assert.equal(activity.recoverTurn('codex', SESSION), Date.parse('2026-11-29T08:50:00.000Z'));
});

test('codex: a record whose last turn ended says no turn is under way', (t) => {
  codexRecord(t, [
    ['2026-11-29T08:50:00.000Z', 'task_started'],
    ['2026-11-29T08:55:00.000Z', 'task_complete'],
  ]);
  assert.equal(activity.recoverTurn('codex', SESSION), null);
});
