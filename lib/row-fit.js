'use strict';

// Whether a row's duration fits beside its title (RDR-9).
//
// Herdr shares a row's columns between its cells by itself, and a cell has no
// priority or minimum to say which one gives way. Read in its source (0.9.5,
// ui/sidebar.rs resolved_token_spans): every cell with text gets one column,
// then the columns left go round the cells one at a time until each is full
// or none are left. A three-column duration is full long before the title, so
// at the sidebar's minimum width (18) the duration took the title's last
// columns and left it a lone `…` (RDR-8 review, F1).
//
// So the duration goes in only where the title keeps a readable part of
// itself, worked out the way Herdr will draw it: whole, else shortened
// (`1h12m05` to `1h12`, then `1h`), else not at all. That takes the width the
// sidebar is drawn at, which Herdr does not report; it is rebuilt from what
// Herdr itself reads (sidebarWidth below).

const fs = require('node:fs');
const path = require('node:path');

const { herdrConfigPath, herdrStateDir } = require('./paths');
const { tableRaw } = require('./toml-blocks');

// What a duration leaves the title at the least: this many columns of its own
// text, the `…` included (`Check…`), past whatever rides in front of it (the
// spinner, a tab label), or the whole text when it is shorter.
const MIN_TITLE_COLUMNS = 6;

// Columns Herdr takes from the sidebar before a row's cells: the divider on
// its right edge, the scrollbar when the list overflows (counted always: a
// panel worth narrowing is a long one, and one column too many only drops a
// figure early), then the row's own lead — one column on an entry's first
// row, three on the rows under it (agent_sidebar.rs render_agent_row).
const DIVIDER = 1;
const SCROLLBAR = 1;
const FIRST_ROW_LEAD = 1;
const NEXT_ROW_LEAD = 3;
// Herdr's separator between two cells.
const SEPARATOR = 3;

// Columns a string takes on screen, the way Herdr counts them (unicode-width):
// none for a zero-width or combining mark, two for a wide East Asian
// character or an emoji, one for the rest — a private-use logo glyph
// included.
const ZERO =
  /[\u0300-\u036f\u0483-\u0489\u0591-\u05bd\u0610-\u061a\u064b-\u065f\u0e31\u0e34-\u0e3a\u0e47-\u0e4e\u1ab0-\u1aff\u1dc0-\u1dff\u200b-\u200f\u2028-\u202e\u2060-\u2064\u20d0-\u20ff\ufe00-\ufe0f\ufe20-\ufe2f\ufeff]/u;
const WIDE =
  /[\u1100-\u115f\u231a\u231b\u2329\u232a\u23e9-\u23ec\u23f0\u23f3\u25fd\u25fe\u2614\u2615\u2648-\u2653\u267f\u2693\u26a1\u26aa\u26ab\u26bd\u26be\u26c4\u26c5\u26ce\u26d4\u26ea\u26f2\u26f3\u26f5\u26fa\u26fd\u2705\u270a\u270b\u2728\u274c\u274e\u2753-\u2755\u2757\u2795-\u2797\u27b0\u27bf\u2b1b\u2b1c\u2b50\u2b55\u2e80-\u303e\u3041-\u33ff\u3400-\u4dbf\u4e00-\u9fff\ua000-\ua4cf\ua960-\ua97f\uac00-\ud7a3\uf900-\ufaff\ufe10-\ufe19\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6\u{16fe0}-\u{18aff}\u{1b000}-\u{1b2ff}\u{1f004}\u{1f0cf}\u{1f18e}\u{1f191}-\u{1f19a}\u{1f200}-\u{1f251}\u{1f300}-\u{1f64f}\u{1f680}-\u{1f6ff}\u{1f7e0}-\u{1f7eb}\u{1f90c}-\u{1f9ff}\u{1fa70}-\u{1faff}\u{20000}-\u{3fffd}]/u;

function columns(text) {
  let width = 0;
  for (const ch of String(text ?? '')) {
    if (ZERO.test(ch)) continue;
    width += WIDE.test(ch) ? 2 : 1;
  }
  return width;
}

// The columns Herdr gives the LAST of `cells` (the title), given the columns
// the cells share. Every cell with text gets one; the rest go round the cells
// one at a time while any is short of its text. Zero when the cells do not
// even get one column each, where Herdr starts dropping cells instead.
function lastCellColumns(cellWidths, room) {
  const widths = cellWidths.filter((width) => width > 0);
  if (widths.length === 0) return 0;
  const separators = SEPARATOR * (widths.length - 1);
  let left = room - separators - widths.length;
  if (left < 0) return 0;
  const budgets = widths.map(() => 1);
  let grew = true;
  while (left > 0 && grew) {
    grew = false;
    for (let index = 0; index < widths.length && left > 0; index += 1) {
      if (budgets[index] < widths[index]) {
        budgets[index] += 1;
        left -= 1;
        grew = true;
      }
    }
  }
  return budgets[budgets.length - 1];
}

// The duration this row can carry: `label` itself, a shorter form of it, or
// null when even that would cut the title below its readable part.
//  - `width`: the sidebar's width (sidebarWidth);
//  - `nextRow`: whether the row sits under a header row of its own entry,
//    which Herdr leads with three columns instead of one;
//  - `before`: the values of the cells in front of the duration (the corner,
//    the logo), as written;
//  - `lead`: what rides in front of the title's text in its cell;
//  - `title`: the title's text.
function fitAge(label, { width, nextRow = false, before = [], lead = '', title = '' }) {
  if (!label) return null;
  if (typeof width !== 'number' || !Number.isFinite(width)) return label;
  const room = width - DIVIDER - SCROLLBAR - (nextRow ? NEXT_ROW_LEAD : FIRST_ROW_LEAD);
  const titleWidth = columns(lead) + columns(title);
  if (titleWidth === 0) return label;
  const need = columns(lead) + Math.min(columns(title), MIN_TITLE_COLUMNS);
  const widths = before.map(columns);
  for (let candidate = label; candidate; candidate = shortLabel(candidate)) {
    if (lastCellColumns([...widths, columns(candidate), titleWidth], room) >= need) return candidate;
  }
  return null;
}

// The label one step shorter, the seconds or the smaller unit dropped:
// `1h12m05` as `1h12`, `1h12` as `1h`, `3m07` as `3m`, `2j 04h` as `2j`; null
// for a label with no shorter form (`42s`, `3m`, `1h`, `2j`).
function shortLabel(label) {
  const text = label ?? '';
  const match = /^(\d+h\d\d)m\d\d$/.exec(text) ?? /^(\d+[hm])\d\d$/.exec(text) ?? /^(\d+j) \d\dh$/.exec(text);
  return match ? match[1] : null;
}

/* ------------------------------------------------------- sidebar width */

// The width Herdr draws the sidebar at, rebuilt from what its client reads
// (0.9.5, client/shell/config.rs layout and preferences.rs):
//  1. a width dragged by hand, which the client keeps in its preferences
//     file for this session's endpoint;
//  2. else `ui.sidebar_width` in config.toml (26 when absent);
//  3. clamped to `ui.sidebar_min_width` .. `ui.sidebar_max_width` (18 .. 36,
//     and those two again when they are the wrong way round).
// A client attached over SSH keeps its preferences on its own machine, so
// there the config's width is the answer. Files are read again only when
// they change; the daemon asks on every frame.
const DEFAULT_WIDTH = 26;
const DEFAULT_MIN = 18;
const DEFAULT_MAX = 36;

// Herdr names the client's preferences file by an FNV-1a hash of the client
// socket's path, which sits beside the session's API socket.
function fnv1a64(text) {
  let hash = 0xcbf29ce484222325n;
  for (const byte of Buffer.from(text)) {
    hash ^= BigInt(byte);
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return hash.toString(16).padStart(16, '0');
}

function preferencesFile(socket = process.env.HERDR_SOCKET_PATH) {
  if (!socket) return null;
  const client = path.join(path.dirname(socket), 'herdr-client.sock');
  return path.join(herdrStateDir(), 'client-shell', `local-${fnv1a64(client)}.json`);
}

function readWidth({ preferences, config }) {
  let manual = null;
  try {
    const saved = JSON.parse(preferences ?? 'null')?.sidebar_width;
    if (Number.isInteger(saved) && saved > 0) manual = saved;
  } catch {
    // No preferences: no width dragged by hand.
  }
  const setting = (key, fallback) => {
    const raw = config ? tableRaw(config, 'ui', key) : null;
    const value = raw === null ? NaN : Number(raw);
    return Number.isInteger(value) && value >= 0 ? value : fallback;
  };
  let min = setting('sidebar_min_width', DEFAULT_MIN);
  let max = setting('sidebar_max_width', DEFAULT_MAX);
  if (min > max) [min, max] = [DEFAULT_MIN, DEFAULT_MAX];
  const width = manual ?? setting('sidebar_width', DEFAULT_WIDTH);
  return Math.min(Math.max(width, min), max);
}

const cache = { key: null, width: DEFAULT_WIDTH };

function stamp(file) {
  try {
    const stat = fs.statSync(file);
    return `${stat.mtimeMs}:${stat.size}`;
  } catch {
    return '-';
  }
}

function sidebarWidth() {
  const files = { preferences: preferencesFile(), config: herdrConfigPath() };
  const key = `${files.preferences}=${stamp(files.preferences)}|${stamp(files.config)}`;
  if (cache.key === key) return cache.width;
  const read = (file) => {
    try {
      return file ? fs.readFileSync(file, 'utf8') : null;
    } catch {
      return null;
    }
  };
  cache.width = readWidth({ preferences: read(files.preferences), config: read(files.config) });
  cache.key = key;
  return cache.width;
}

module.exports = {
  columns,
  lastCellColumns,
  fitAge,
  shortLabel,
  fnv1a64,
  preferencesFile,
  readWidth,
  sidebarWidth,
  MIN_TITLE_COLUMNS,
};
