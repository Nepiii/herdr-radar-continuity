'use strict';

// Which mark stands for which agent.
//
// The font variant uses Private Use Area codepoints from the bundled
// HerdrAgentIconsMax face; the text variant uses ordinary Unicode that renders
// in any terminal font. `auto` picks the font when the terminal can actually
// reach it, which on Linux means asking Fontconfig — macOS and Windows have no
// equivalent query, so there `auto` stays conservative and uses text. Set
// `variant = "font"` explicitly once the font is installed.

const { spawnSync } = require('node:child_process');
const config = require('./config');

const FONT_FAMILY = 'Herdr Agent Icons Max';

const PUA = {
  claude: '',
  codex: '',
  opencode: '',
  omp: '',
  cline: '',
  mastracode: '',
  kimi: '',
  kilo: '',
  maki: '',
  pi: '',
  hermes: '',
  cursor: '',
  copilot: '',
  deepseek: '',
  gemini: '',
  gpt: '',
  qwen: '',
  grok: '',
  agy: '',
  kiro: '',
  amp: '',
  devin: '',
  qodercli: '',
  glm: '',
  kimchi: '',
  muse: '',
  crush: '',
};

// The lifecycle marks live in our own font for the same reason the logos do:
// `✓ ○ ◌` are missing from plenty of monospace faces, and a terminal that falls
// back to a CJK face draws them at full width — a circle sized for a Han
// character sitting next to text that is not. Borrowed Unicode looked fine on
// Windows and oversized on macOS purely by luck of the fallback chain.
// The three idle tiers deliberately share ONE mark. They used to differ in
// shape as well as colour \u2014 filled disc, ring, dot \u2014 because shape survives
// where colour fails. That was written when the sidebar had no ordering and
// the tier was the only way to find a live session among thirty. Sorting by
// activity does that job now, so three shapes for one concept became noise:
// a column of identical marks with a colour gradient reads faster than three
// glyphs the eye must first learn. E1C4/E1C5 stay in the font, unused, so
// this is three lines to revert.
//
// The mark is the RING and not the dot because it shares its row with Herdr's
// cell separator, which is itself a middot \u2014 a dot that means "state" and a
// dot that means "next field" are the same handful of pixels. The ring is
// scaled down in font/codepoints.toml so it still reads as a marker beside
// the title rather than a bullet in front of it.
// `working` takes the same ring as the idle tiers rather than a spinner of
// its own: the motion is the braille frames in front of the title, and two
// things animating inside one entry fight each other. Its ring is painted in
// the brand colour, so the row still says "this one is busy" at a glance.
const STATE_PUA = {
  working: '',
  done: '\ue1c0',
  blocked: '\ue1c1',
  idle: '\ue1c2',
  unknown: '\ue1c3',
  idle_fresh: '\ue1c2',
  idle_stale: '\ue1c2',
};

// How many spinner steps one half of the blocked pulse lasts. Five is about
// three quarters of a second a side: slow enough to read as a heartbeat rather
// than a flicker, quick enough that a row waiting on an answer is noticed
// before the eye has finished the line.
const PULSE_STEPS = 5;

// The mark in front of a blocked row, pulsing.
//
// A question mark that never moves is a question mark you stop seeing. Blocked
// is the one state that costs something to ignore — the agent is stopped until
// a person answers — and it was the only event mark with no motion at all,
// sitting in a column beside the marks of rows that need nothing.
//
// Codex says the same thing in its terminal title, alternating `[ ! ]` with
// `[ . ]` while it waits, and that is the shape borrowed here: the loud mark
// and a quiet one take turns in one cell. Both halves are one cell wide, so
// nothing beside it shifts, and the colour never changes — the pulse reads as
// one mark breathing, not as two marks swapping.
function blockedFrame(step, variant = config.variant) {
  const quiet = Math.floor(step / PULSE_STEPS) % 2 === 1;
  return stateGlyph(quiet ? 'idle' : 'blocked', variant);
}

// What runs on a pane while its agent rests, one motion per kind, in the same
// braille dots as the agent's own spinner. The motion is the whole mark: it
// says "under way" the way the spinner does, and its shape says what, so the
// row reads without colour. Kinds come from the `activity` token herdr-projects
// writes on a task's pane (check, tests, review, qa, ci, merge, setup) and from
// the process table (`background`, lib/background.js).
//
// Two braille cells wide, drawn on a grid of four rows by four columns of
// dots. Two cells give a motion room to travel — a bar can sweep, a dot can
// cross — where one cell can only turn, and that is the agent's spinner: a
// running row is never one cell, so it never passes for the agent working.
// Braille is in every monospace face and always one column per cell, so there
// is no font to rebuild and no terminal map to write.
//
// Each frame is a list of [row, column] dots. tools/check.js has no say here;
// test/running.test.js holds every kind to moving, to two cells, and to
// sharing no frame with another kind.
const DOT_BITS = [
  [0x01, 0x08],
  [0x02, 0x10],
  [0x04, 0x20],
  [0x40, 0x80],
];

function drawDots(dots) {
  const cells = [0, 0];
  for (const [row, column] of dots) cells[column >> 1] |= DOT_BITS[row][column & 1];
  return cells.map((bits) => String.fromCharCode(0x2800 + bits)).join('');
}

const column = (c, rows = [0, 1, 2, 3]) => rows.map((r) => [r, c]);
const line = (r) => [0, 1, 2, 3].map((c) => [r, c]);
// Frames 0..n of something that grows: frame i holds parts 0..i.
const growing = (n, part) =>
  Array.from({ length: n }, (_, i) => Array.from({ length: i + 1 }, (__, k) => part(k)).flat());

const RUNNING_SHAPES = {
  // The board runs the repo's check: a bar sweeping across and back, looking
  // the work over.
  check: [0, 1, 2, 3, 2, 1].map((c) => column(c)),
  // The same check counting tests: a bar filling up, left to right.
  tests: growing(4, (c) => column(c, [1, 2])),
  // A reviewer reads the work: a dot going along each line, line after line.
  review: [0, 1, 2].flatMap((r) => [0, 1, 2, 3].map((c) => [[r, c]])),
  // The QA: a star twinkling, its points taking turns.
  qa: [
    [
      [0, 0],
      [3, 3],
    ],
    [
      [1, 1],
      [2, 2],
    ],
    [
      [0, 3],
      [3, 0],
    ],
    [
      [1, 2],
      [2, 1],
    ],
  ],
  // GitHub's checks: a dash travelling down a pipeline, always the same way.
  ci: [0, 1, 2, 3].map((x) => [
    [1, x],
    [1, (x + 1) % 4],
  ]),
  // The merge: two lines coming together and going on as one.
  merge: [
    [
      [0, 0],
      [3, 0],
    ],
    [
      [0, 1],
      [3, 1],
    ],
    [
      [1, 2],
      [2, 2],
    ],
    [
      [1, 3],
      [2, 3],
    ],
  ],
  // The board sets the worktree up: a stack building from the ground.
  setup: growing(4, (k) => line(3 - k)),
  // A job in the background: a ball bouncing quietly along the floor.
  background: [0, 1, 2, 3, 2, 1].map((c) => [[3, c]]),
  // Any other word: a pulse, from the centre to the corners and back.
  other: [0, 1, 2, 3].map((i) =>
    i % 2 === 0
      ? [
          [1, 1],
          [2, 1],
          [1, 2],
          [2, 2],
        ]
      : [
          [0, 0],
          [0, 3],
          [3, 0],
          [3, 3],
        ],
  ),
};

const RUNNING_ANIMATIONS = Object.fromEntries(
  Object.entries(RUNNING_SHAPES).map(([kind, frames]) => [kind, frames.map(drawDots)]),
);

// The still frame of a kind, for the Spaces column, which is not animated: the
// one with the most dots, so the mark has the most of its shape to show.
const RUNNING_STILLS = Object.fromEntries(
  Object.entries(RUNNING_SHAPES).map(([kind, frames]) => {
    const fullest = frames.reduce((best, frame, i) => (frame.length > frames[best].length ? i : best), 0);
    return [kind, RUNNING_ANIMATIONS[kind][fullest]];
  }),
);

function animationOf(kind) {
  return kind !== 'other' && Object.hasOwn(RUNNING_ANIMATIONS, kind) ? kind : 'other';
}

// The lead of a running row at spinner step `step`: one frame of its kind's
// motion. It steps with the agent's spinner, at the same rate.
function runningFrame(kind, step) {
  const frames = RUNNING_ANIMATIONS[animationOf(kind)];
  return frames[step % frames.length];
}

function runningMark(kind) {
  return RUNNING_STILLS[animationOf(kind)];
}

// The icon of what runs, drawn where the vendor's logo goes while it runs, with
// the motion beside it: the icon says what, the motion says that it is under
// way. Octicons from a Nerd Font by default — the worktree mark already bets on
// one being the terminal's font (lib/config.js worktreeMark), and Herdr's own
// sidebar draws the same family. `running_icons = "text"` swaps in plain
// Unicode marks for a terminal without one (each narrow and in JetBrains Mono
// and Menlo), "none" keeps the vendor's logo.
const RUNNING_ICONS = {
  nerd: {
    check: '\uf45e', // octicon checklist
    tests: '\uf499', // octicon beaker
    review: '\uf441', // octicon eye
    qa: '\uf4a1', // octicon verified
    ci: '\uf408', // octicon mark-github: GitHub's checks
    merge: '\uf419', // octicon git-merge
    setup: '\uf425', // octicon tools
    background: '\uf489', // octicon terminal
    other: '\uf469', // octicon pulse
  },
  text: {
    check: '⊡',
    tests: '⊞',
    review: '◉',
    qa: '⍟',
    ci: '⊛',
    merge: '⌥',
    setup: '⌂',
    background: '&',
    other: '⋯',
  },
};

// '' when icons are switched off.
function runningIcon(kind, style = config.runningIcons) {
  const icons = RUNNING_ICONS[style];
  return icons ? icons[animationOf(kind)] : '';
}

// Which colour a running row wears, said inside the value itself.
//
// Herdr styles a cell by its token's NAME, or by what its value says (a rule:
// `contains`, first match wins). A name per kind is out of reach: the agent
// row is near Herdr's sixteen-token ceiling, and nine kinds would take it far
// past. And nothing in a running title says which kind it is — the braille
// frames do, but some forty of them, against sixteen rules a cell. So the
// value carries a mark of its own: a run of zero-width spaces, two for the
// first key, one more for each after. Herdr keeps a zero-width space (the
// group indent already rides on one) and draws nothing for it, and a title
// has no reason to hold a run of them. The cells match the longest run first
// (lib/managed-config.js colourRules), so a shorter run never catches a longer
// one. `other` has a key too: the Spaces cell it shares is idle's, whose own
// colour is the idle grey.
const COLOUR_KEYS = ['check', 'tests', 'ci', 'review', 'qa', 'merge', 'setup', 'background', 'other', 'coordinator'];

function colourMarker(key) {
  const at = COLOUR_KEYS.indexOf(key);
  return at === -1 ? '' : '\u200b'.repeat(at + 2);
}

// The mark of a running kind, `other`'s for a word with no motion of its own.
function runningMarker(kind) {
  return colourMarker(animationOf(kind));
}

// How many spinner steps one half of the coordinator's beat lasts: twice the
// question's, so the two never read as the same pulse.
const COORDINATOR_STEPS = 10;

// The mark in front of a row whose task waits for the board's coordinator:
// somebody other than you is about to act. A clock face filling and emptying,
// slowly — it is not asking anything, so it does not pulse like the question,
// and it is one cell, so it never passes for what runs. A mark set in the
// settings stays still.
function coordinatorFrame(step, variant = config.variant) {
  const chosen = stateGlyph('coordinator', variant);
  if (config.userGlyph('coordinator')) return chosen;
  return Math.floor(step / COORDINATOR_STEPS) % 2 === 1 ? '\u25d5' : chosen;
}

const TEXT = {
  claude: '§',
  codex: 'Λ',
  opencode: '◇',
  omp: 'Π',
  cline: '∇',
  mastracode: '∑',
  kimi: '✨',
  kilo: '♟',
  maki: '✳',
  pi: 'π',
  hermes: '☪',
  cursor: '◆',
  copilot: '⊙',
  deepseek: '≋',
  gemini: '✦',
  gpt: '✺',
  qwen: 'Ϙ',
  grok: '✖',
  agy: '△',
  kiro: 'Ω',
  amp: 'Ʌ',
  devin: 'ꓓ',
  qodercli: 'Ǫ',
  glm: 'Ƶ',
  kimchi: 'Ķ',
  muse: '∞',
  crush: '♥',
};

// What an agent is called, for the rows whose own terminal title never says.
//
// Most agents write their name into the title and the row simply shows it —
// `Claude Code`, `grok`. The ones below leave the title to the shell, which
// fills it with the working directory, so the row reads `notes` under a group
// header that already says `notes`, or `~/src/notes: agy - agy`. The name
// goes in instead (see lib/state.js), which is the one thing those rows were
// missing and the logo beside them cannot spell.
//
// Keyed by the id Herdr reports, which is why Antigravity is `agy` here and
// in every other table, and why this table is where that abbreviation is
// turned back into something readable.
const DISPLAY = {
  claude: 'Claude Code',
  codex: 'Codex',
  opencode: 'OpenCode',
  omp: 'Oh My Pi',
  cline: 'Cline',
  mastracode: 'Mastra',
  kimi: 'Kimi',
  kilo: 'Kilo',
  maki: 'Maki',
  pi: 'Pi',
  hermes: 'Hermes',
  cursor: 'Cursor',
  copilot: 'Copilot',
  deepseek: 'DeepSeek',
  gemini: 'Gemini',
  gpt: 'GPT',
  qwen: 'Qwen',
  grok: 'grok',
  agy: 'Antigravity',
  kiro: 'Kiro',
  amp: 'Amp',
  devin: 'Devin',
  qodercli: 'Qoder',
  glm: 'GLM',
  kimchi: 'Kimchi',
  muse: 'Muse',
  crush: 'Crush',
};

let fontChecked = false;
let fontPresent = false;

function fontAvailable() {
  if (fontChecked) return fontPresent;
  fontChecked = true;
  // The copy this plugin installed itself (bin/install-font.js) counts on
  // every platform; fontconfig below is the only other oracle, Linux-only.
  try {
    if (require('./font').isInstalled()) return (fontPresent = true);
  } catch {
    // Fall through to fontconfig.
  }
  try {
    const result = spawnSync('fc-match', ['--format', '%{family}\n', FONT_FAMILY], {
      encoding: 'utf8',
      timeout: 3000,
      windowsHide: true,
    });
    fontPresent =
      result.status === 0 &&
      String(result.stdout)
        .split(/[\n,]/)
        .some((name) => name.trim() === FONT_FAMILY);
  } catch {
    fontPresent = false;
  }
  return fontPresent;
}

// Which of the two glyph tables is in play. `auto` asks whether the icon font
// is actually installed; every other value is taken at its word.
function resolveVariant(variant = config.variant) {
  if (variant === 'none') return 'none';
  return variant === 'auto' ? (fontAvailable() ? 'font' : 'text') : variant;
}

// vendor -> the exact string this machine will publish for it. The sidebar
// block matches on these values (managed-config colours `$logo` by rule), so
// the block and the daemon have to read the table through the same door.
function glyphs(variant = config.variant) {
  const resolved = resolveVariant(variant);
  if (resolved === 'none') return {};
  return { ...(resolved === 'font' ? PUA : TEXT) };
}

// The mark for `agent`, or null when this agent has none. Agents Herdr detects
// but this plugin has no mark for are left unmarked rather than given a
// stand-in that would read as the wrong vendor.
function logoFor(agent, variant = config.variant) {
  if (!agent || !(agent in PUA) || variant === 'none') return null;
  const resolved = resolveVariant(variant);
  return resolved === 'font' ? PUA[agent] : TEXT[agent];
}

// What to call `agent`, or null when this plugin has no name for it — the
// same rule the marks follow: an agent we do not recognise is left as Herdr
// reported it rather than given a stand-in.
function nameFor(agent) {
  return DISPLAY[agent] ?? null;
}

// The mark for a lifecycle state. An explicit config choice always wins;
// otherwise the variant decides, exactly as it does for logos. `none` is not
// honoured here — a state line with no state mark is not a state line.
function stateGlyph(state, variant = config.variant) {
  const chosen = config.userGlyph(state);
  if (chosen) return chosen;
  const resolved = resolveVariant(variant);
  // A state the face has no mark for falls back to its text mark rather than
  // to nothing: a missing glyph swallows the whole state line, and a pane with
  // no state line renders as a bare title at the margin — which reads as a
  // group header. That is how idle_fresh painted a second workspace title.
  if (resolved === 'font' && STATE_PUA[state]) return STATE_PUA[state];
  return config.STATIC_GLYPH[state];
}

module.exports = {
  logoFor,
  nameFor,
  blockedFrame,
  PULSE_STEPS,
  coordinatorFrame,
  COORDINATOR_STEPS,
  COLOUR_KEYS,
  colourMarker,
  runningMarker,
  runningMark,
  runningFrame,
  runningIcon,
  RUNNING_ICONS,
  RUNNING_ANIMATIONS,
  glyphs,
  resolveVariant,
  stateGlyph,
  STATE_PUA,
  PUA,
  TEXT,
  DISPLAY,
  FONT_FAMILY,
  fontAvailable,
};
