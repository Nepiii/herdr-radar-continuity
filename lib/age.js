'use strict';

// How long a row has been in what it shows, as a short label after its title:
// `<1m`, `3m`, `1h12`, `2j`.
//
// What the clock counts from depends on the state (lib/frame.js sinceFor): a
// working row from the start of the agent's turn, a running row from the start
// of what runs, every other row from the end of the agent's last turn.
//
// The label sits in a cell of its own after the title, because Herdr has no
// right-aligned cell and no detail row here: it shortens the title with `…`
// to keep a later cell on screen, so the duration is never what gets cut, and
// on every title long enough to be shortened it lands flush with the panel's
// right edge. Measured on Herdr 0.9.5 with a narrow sidebar. It is not padded
// to a width: a shortened title puts it flush whatever its width, and padding
// a short one only opens a gap a narrow sidebar takes back from the title.

const MINUTE = 60000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// `ms` elapsed, as the label. Null for no answer: not a number, or a clock
// that says the thing began in the future by more than a minute (a stamp from
// another machine's clock, say), where any figure would be invented.
function label(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < -MINUTE) return null;
  if (ms < MINUTE) return '<1m';
  if (ms < HOUR) return `${Math.floor(ms / MINUTE)}m`;
  if (ms < DAY) return `${Math.floor(ms / HOUR)}h${String(Math.floor((ms % HOUR) / MINUTE)).padStart(2, '0')}`;
  return `${Math.floor(ms / DAY)}j`;
}

// When the label for something begun at `since` next changes, after `now`:
// the next whole minute of its age below a day, the next whole day after. The
// daemon sleeps to it, so an idle panel still turns `3m` into `4m` on time.
function nextChange(since, now) {
  if (typeof since !== 'number' || !Number.isFinite(since)) return null;
  const age = Math.max(0, now - since);
  if (age < DAY) return since + (Math.floor(age / MINUTE) + 1) * MINUTE;
  return since + (Math.floor(age / DAY) + 1) * DAY;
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

module.exports = { label, nextChange, stamp };
