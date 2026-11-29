'use strict';

// How long a row has been in what it shows, as a short label between its logo
// and its title, down to the second: `42s`, `3m07`, `1h12m05`, `2j 04h`.
// Jean (RDR-11): the seconds are what tell a turn that moves from one that is
// stuck, and under a minute he wants a figure too, not `<1m`.
//
// What the clock counts from depends on the state (lib/frame.js sinceFor): a
// working row from the start of the agent's turn, a running row from the start
// of what runs, every other row from the end of the agent's last turn.
//
// The label sits in a cell of its own in front of the title, in its own grey.
// Herdr has no right-aligned cell; after the title the figure sat flush with
// the panel's right edge, which in a narrow sidebar is where nobody looks
// (Jean, RDR-8). In front, every figure starts in the same column. Herdr
// takes the columns a figure needs from the title, so at a narrow width the
// figure is shortened or left out first (lib/row-fit.js). It is not padded to
// a width: the narrow sidebar would pay those columns from the title.
//
// How often it moves: a working or running row every second; it is repainted
// every spinner step already, so the seconds ride a write that happens anyway.
// A row at rest every second for its first minute, then every ten seconds of
// the wall clock, all such rows on the same tick, so the durations of a panel
// at rest move six times a minute and not once per row per second; past a
// day, every hour.

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
// The tick of a row at rest, past its first minute.
const REST_MS = 10 * SECOND;

const two = (n) => String(n).padStart(2, '0');

// `ms` elapsed, as the label. Null for no answer: not a number, or a clock
// that says the thing began in the future by more than a minute (a stamp from
// another machine's clock, say), where any figure would be invented. Less
// than that ahead reads as `0s`.
function label(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < -MINUTE) return null;
  const seconds = Math.floor(Math.max(0, ms) / SECOND);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m${two(seconds % 60)}`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h${two(minutes % 60)}m${two(seconds % 60)}`;
  return `${Math.floor(hours / 24)}j ${two(hours % 24)}h`;
}

// The moment a row's label is read at, for something begun at `since`: now
// for a working or running row and for any row in its first minute or past a
// day; for the rest, the last ten-second tick of the wall clock, never before
// the minute itself. Reading a row at rest on the tick is what keeps it from
// being rewritten every second while another row's spinner runs the frames.
function shownAt(since, now, active) {
  const age = now - since;
  if (active || age < MINUTE || age >= DAY) return now;
  return Math.max(Math.floor(now / REST_MS) * REST_MS, since + MINUTE);
}

// When the label for something begun at `since` next changes, after `now`:
// the next whole second of its age for a working or running row and for any
// row in its first minute, the next ten-second tick for a row at rest, the
// next whole hour past a day. The daemon sleeps to it, so an idle panel still
// moves on time.
function nextChange(since, now, active) {
  if (typeof since !== 'number' || !Number.isFinite(since)) return null;
  const age = Math.max(0, now - since);
  if (age >= DAY) return since + (Math.floor(age / HOUR) + 1) * HOUR;
  if (active || age < MINUTE) return since + (Math.floor(age / SECOND) + 1) * SECOND;
  return (Math.floor(now / REST_MS) + 1) * REST_MS;
}

// A start time someone else wrote, in milliseconds since 1970: the board's
// `activity_since` token. Only a plain run of digits that reads as a moment
// after 2001 counts — the board falls back to 0 when it has no stamp, and a
// value in seconds would read as 1970; either would show a duration of fifty
// years. Anything else is no answer.
function stamp(value) {
  const text = typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '';
  if (!/^\d{12,16}$/.test(text)) return null;
  const at = Number(text);
  return at > 1e12 ? at : null;
}

module.exports = { label, shownAt, nextChange, stamp, REST_MS };
