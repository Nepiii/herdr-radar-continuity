> [!IMPORTANT]
> ## All credit goes to [@hhdebb](https://github.com/hhdebb)
>
> **herdr radar is the work of [@hhdebb](https://github.com/hhdebb)
> ([hhdebb/herdr-radar](https://github.com/hhdebb/herdr-radar)). All credit for the plugin goes
> to them.** This repository is a continuation by Jean ([@Nepiii](https://github.com/Nepiii)),
> because the original is no longer maintained by its author
> ([hhdebb/herdr-radar#73](https://github.com/hhdebb/herdr-radar/issues/73)).
>
> **What this continuation adds:**
>
> - the *running* state: a row shows, animated, what runs without the agent (a check, a review,
>   GitHub's checks, a job left in the background);
> - config carried over: on its first start it copies your `hhdebb.herdr-radar` settings.

<div align="center">

# herdr radar continuity

by [@hhdebb](https://github.com/hhdebb), continued by [@Nepiii](https://github.com/Nepiii)

**See every agent at a glance**

<img src="assets/banner.webp" alt="herdr radar continuity — see every agent at a glance" width="100%">

<a href="https://nodejs.org"><img src="https://img.shields.io/badge/node-%E2%89%A5%2018-0797ff?style=flat-square" alt="Node 18+"></a>
<a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-0797ff?style=flat-square" alt="MIT"></a>

<b>English</b> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.ja.md">日本語</a>

</div>

---

> [!NOTE]
> I prefer Herdr's TUI to herdr-app, which now has much of this built in, so I keep this plugin
> going. The MIT license and its copyright notice are kept as they are. Coming from
> `hhdebb.herdr-radar`? See [Switching from hhdebb/herdr-radar](#switching-from-hhdebbherdr-radar) first.

## What it is

A [Herdr](https://herdr.dev) plugin that turns the sidebar's Agents list into something you
can read: who is working, who is waiting on you, who has been parked for two hours — without
opening each one. It takes effect on install, writes only the display tokens the sidebar
shows, and never touches the agents themselves or your pane names.

## Why

With a dozen coding agents open, Herdr's own Agents list does not help: every session is a
line of the same grey text, `done` collapses into `idle` within seconds, and the one asking
you a question looks exactly like the one abandoned last Tuesday. You end up switching into
each pane to find out.

herdr radar continuity puts that information on the sidebar: a finished session keeps its tick until you
have looked, a question keeps its mark until you answer, sessions that have gone quiet fade,
sessions of one project sit under one header, and the busiest project sits on top.

## What you get

<img src="assets/sidebar.webp" alt="herdr radar continuity sidebar on a light and a dark desktop: groups, state marks, activity order" width="100%">

- **State does not slip away.** The tick stays until you focus the pane, the question mark
  stays until the agent works again, idle splits into three tiers by time since the last
  turn, and abandoned sessions dim as a whole row.
- **The list has structure.** Workspaces get headers, git worktrees hang under their repository
  as a tree, the panes of a split screen stay together, the busiest project sorts first, and
  the Spaces column takes the same colours.
- **The surroundings follow.** The tab bar shows the current directory, Herdr's theme switches
  with the desktop's light and dark, and one settings popup holds every option.

## Quick start

```sh
herdr plugin install Nepiii/herdr-radar-continuity
```

That is the whole install. On its first start the plugin finishes the rest itself: it writes
three managed blocks into Herdr's `config.toml` (fenced by marker comments, nothing outside
them is touched), installs the icon font into your user font directory (no admin rights
needed), and writes the codepoint map into Ghostty / kitty configs if they exist.

> [!IMPORTANT]
> Herdr starts plugins from its server at startup. If the sidebar has not changed after
> installing, start the daemon once:
> `herdr plugin action invoke nepiii.herdr-radar-continuity.state-start`.
> Restarting Herdr (`herdr server stop`, then `herdr`) works too, but it ends every process in
> every pane. New terminal windows pick up the font; some terminals need a full restart.

> [!IMPORTANT]
> **The running icons need a Nerd Font.** By default (`running_icons = "nerd"`) a row where
> something runs without the agent wears a [Nerd Font](https://www.nerdfonts.com) octicon in
> place of the vendor's logo; in a terminal font without those glyphs it shows as a box. No Nerd
> Font? Switch to plain Unicode marks: open the settings popup
> (`herdr plugin action invoke nepiii.herdr-radar-continuity.settings`) and set *running_icons*
> to `text`, or put `running_icons = "text"` in
> `$(herdr plugin config-dir nepiii.herdr-radar-continuity)/config.toml` and run
> `herdr plugin action invoke nepiii.herdr-radar-continuity.state-restart`. The worktree mark
> (`worktree_mark`) is a Nerd Font glyph too.

> [!NOTE]
> Requires Herdr 0.9.0+ and Node 18+. Tested on Windows 11 and macOS; Linux not yet.
> Terminals without a codepoint map (Windows Terminal, iTerm, Alacritty) and the tab bar not
> following `cd` on Windows are covered under *Troubleshooting*.

Two keys, optional — paste into `config.toml`. Both go through Herdr's prefix (`ctrl+b` by
default), so they cannot collide with anything running inside a pane:

```toml
[[keys.command]]
key = "prefix+a"
type = "plugin_action"
command = "nepiii.herdr-radar-continuity.view-flip"       # order: active <-> recent

[[keys.command]]
key = "prefix+comma"
type = "plugin_action"
command = "nepiii.herdr-radar-continuity.settings"        # settings popup
```

From a checkout instead of GitHub:

```sh
git clone https://github.com/Nepiii/herdr-radar-continuity.git
herdr plugin link ./herdr-radar-continuity
herdr plugin action invoke nepiii.herdr-radar-continuity.state-start
```

`plugin link` runs no build step; the daemon does the same setup on its first start, which is
what the third line is for.

### Update

On Herdr 0.9.4 and later:

```sh
herdr plugin update nepiii.herdr-radar-continuity
```

The daemon that is already running keeps the version it started with until Herdr restarts.
To switch to the new one now, restart just the daemon; your panes are not touched:

```sh
herdr plugin action invoke nepiii.herdr-radar-continuity.state-restart
```

### Switching from hhdebb/herdr-radar

This plugin's id is `nepiii.herdr-radar-continuity`, not `hhdebb.herdr-radar`, and Herdr keeps
each plugin's config and state in a directory named after its id
(`herdr plugin config-dir <id>`). Both plugins write the same sidebar, tab-bar and theme blocks
into Herdr's `config.toml`, so with both installed each one keeps overwriting the other's. Remove
the old one first — `unconfigure` before `uninstall`, because it needs the plugin installed to
run — then install this one:

```sh
herdr plugin action invoke hhdebb.herdr-radar.unconfigure
herdr plugin uninstall hhdebb.herdr-radar
herdr plugin install Nepiii/herdr-radar-continuity
herdr plugin action invoke nepiii.herdr-radar-continuity.state-start
```

- **Your settings come along.** `herdr plugin uninstall` leaves the old config directory in
  place, and on its first start this plugin copies
  `$(herdr plugin config-dir hhdebb.herdr-radar)/config.toml` into its own directory, if it has
  none yet. A `config.toml` already there is never overwritten.
- **Key bindings** you wrote by hand in Herdr's `config.toml` name the old id
  (`hhdebb.herdr-radar.view-flip`); change them to `nepiii.herdr-radar-continuity.…`.
- **The icon font** is the same file: there is no need to run the old plugin's `uninstall-font`.
- **What stays behind** is the old plugin's state (caches, logs, config backups) in
  `~/.local/state/herdr/plugins/hhdebb.herdr-radar` and its config directory; delete both by
  hand once you are settled.

### Or hand it to an agent

Paste this at a coding agent and it will do the install:

```text
Install the herdr-radar-continuity plugin for Herdr on this machine.

1. herdr plugin install Nepiii/herdr-radar-continuity
2. herdr plugin action invoke nepiii.herdr-radar-continuity.state-start
3. Check it took: `herdr plugin list` shows nepiii.herdr-radar-continuity as enabled, and
   `herdr agent list` shows a `sort_key` token on the panes that run an agent
   (that one is written whatever state a pane is in; the logo token's name
   changes with the state).

Do NOT run `herdr server stop`, and do not kill the Herdr process. That ends
every program in every pane, including whatever is running you. Nothing here
needs a restart: the plugin configures itself on first start, and new terminal
windows pick up the icon font on their own.

Needs Herdr 0.9.0 or newer and Node 18 or newer. If the marks come out as
boxes, the terminal has no codepoint map for them — that case and the rest are
covered under Troubleshooting at https://github.com/Nepiii/herdr-radar-continuity
```

## What the sidebar looks like

```
dashboard
  ⣟ ✳ 12m07 · Implement OAuth scopes          ← working: braille spinner, title in the vendor's colour
  ⠐⠂ ⊛ 4m32 · Add the retry header            ← running: what runs (CI) as icon and motion, in its own blue
  ◔ ✳ 2m10 · Tighten the cache keys           ← the coordinator decides: a slow clock, in a neutral grey
  ✓ ✳ 42s · Wire retry budget into dispa…     ← done: green tick, held until you look
  └─  feature/mc-13200                        ← a worktree under its repository
    ? Λ 6m20 · Which env file should I edit?  ← blocked: a pulsing red mark, it is asking you
billing
  ✳ 9m40 · Trace duplicate charges            ← idle: just stopped
  ✳ 2j 04h · Migrate invoices table           ← idle for two days: the whole row dims
```

One row per agent: logo, how long the row has been at what it shows, title, colour by state,
motion and marks in front of the title. Two
orders: `active` keeps the groups and ranks by activity at both levels; `recent` is a flat
list by activity — `prefix+a` flips between them. The whole panel can be handed back to
Herdr's own rendering from the settings popup.

### How long

Each row carries a short duration between its logo and its title, in the group header's grey, down
to the second: `42s`, `3m07`, `1h12m05`, and past a day `2j 04h` (days and hours). A working or
running row moves every second, without a click and in every window attached to the session, so a
turn whose seconds still go round is not stuck. A row at rest moves every second for its first
minute, then on every ten seconds of the clock (all rows at rest together), and past a day every
hour: on a panel at rest the durations move six times a minute, not once per row per second.
What it counts depends on the row:

| Row | Counts from |
| --- | --- |
| working | the start of the agent's turn |
| running | the start of what runs: the `activity_since` token the board writes beside `activity`, else the oldest background job's start as `ps` gives it, else when the plugin first saw it run |
| done, idle, stale, a question, the coordinator | the end of the agent's last turn |

The figure comes before the title so that a narrow sidebar shows it: Herdr has no right-aligned
cell, and after the title it sat at the panel's far edge, where it went unseen. Herdr shares a row's
columns between its cells by itself, so the plugin puts a figure in only where the title keeps at
least six columns of its own text (`Check…`), worked out from the sidebar's width (a width dragged
by hand, else `sidebar_width` in Herdr's config): whole, else shortened (`1h12m05` to `1h12`, then
`1h`; `3m07` to `3m`; `2j 04h` to `2j`), else not at all. At Herdr's narrowest sidebar (18
columns) that leaves most rows without one. A session reached over SSH does not see a width dragged on
the client's side: there, `sidebar_width` in that machine's config is the width counted, so set it
to the width you use to keep the seconds of a long turn.

A turn already under way when the plugin starts counts from the start the plugin's previous run
kept (an update restarts the daemon mid-turn without losing it), else from the agent's own record
of the session (Claude Code's last prompt, Codex's last `task_started`), else from when the plugin
first saw it work. A row with no recorded turn at all shows no figure. Each Herdr session keeps its
own record of turns, so two sessions whose panes share an id do not read each other's.
`show_durations = false` takes the figures off.

## What the colours mean

Two things are worth knowing about a row at a glance, and they are carried separately: the
**logo** says whose agent it is, the **title** says what that agent is doing. Neither reading
depends on the other.

The logo wears the vendor's own colour, and only ever the one the vendor publishes. A brand
that signs itself in black or white has no hue to borrow, so its mark is simply drawn in ink —
black on a light panel, white on a dark one — rather than in a colour this project invented for
it. Nothing about a row's state changes the logo.

The title carries the state, and shape carries it too, so the panel still reads without colour:

| State | Title | In front of it |
| --- | --- | --- |
| working | the vendor's colour | a braille spinner, turning |
| running | the colour of what runs (below) | what runs, then the same spinner, turning (below) |
| waiting on you | red | a question mark, pulsing |
| waiting for the coordinator | a neutral grey, firmer than idle | a clock face, turning slowly (`◔` `◕`) |
| done | green | a tick, held until you focus the pane |
| idle | the freshness scale, below | a ring |
| unknown | violet | a ring |

Green and red are semantic and outrank branding: they are there to pull the eye, so no vendor
colour is allowed to be either. A working title takes its vendor's hue rather than one shared
"busy" colour because with thirty rows on screen the hue is what separates one running session
from the next before any of them is read.

**Running is the agent at rest with something else under way.** The board's check, a review,
GitHub's checks, a script left in the background: none of them is the agent working, and none
of them is waiting on you, so the row says neither. It wears the icon of what runs where the
vendor's logo goes, and beside it plays a motion in the same braille dots as the working spinner,
two cells wide where the agent's is one. Each kind has its own icon and moves its own way, so the
row reads without colour:

| Icon | Motion | Colour | What runs | Comes from |
| --- | --- | --- | --- | --- |
| checklist | `⡇⠀ ⢸⠀ ⠀⡇ ⠀⢸` a bar sweeping across and back | teal | the board runs the repo's check | `activity = "check"` |
| beaker | `⠆⠀ ⠶⠀ ⠶⠆ ⠶⠶` a bar filling up | cerulean | the same check, counting tests | `activity = "tests"` |
| eye | `⠁⠀ ⠈⠀ ⠀⠁ ⠀⠈ ⠂⠀ …` a dot reading line by line | indigo | a reviewer is at work on it | `activity = "review"` |
| verified | `⠁⢀ ⠐⠄ ⡀⠈ ⠠⠂` a star twinkling | orchid | the QA is at work on it | `activity = "qa"` |
| GitHub | `⠒⠀ ⠐⠂ ⠀⠒ ⠂⠐` a dash travelling one way | blue | the merge waits for GitHub's checks | `activity = "ci"` |
| git-merge | `⡁⠀ ⢈⠀ ⠀⠆ ⠀⠰` two lines joining | raspberry | the board pushes, merges or waits for its turn to | `activity = "merge"` |
| tools | `⣀⣀ ⣤⣤ ⣶⣶ ⣿⣿` a stack building | amber | the board sets the task's worktree up | `activity = "setup"` |
| terminal | `⡀⠀ ⢀⠀ ⠀⡀ ⠀⢀` a ball bouncing on the floor | olive | a job still runs in the pane's background | the process table |
| pulse | `⠰⠆ ⡁⢈` a pulse | orange | any other `activity` word | `activity = "<word>"` |

Each kind has its own colour, on the title and on the icon, so a review and a script left in the
background no longer look alike. None is red or green — those mean waiting on you and done — and
each has a light-panel and a dark-panel value: every one clears 3.5:1 on a light panel and 4.5:1 on
a dark one, and no two of them sit close together (`test/running-colours.test.js` holds them to
it). Herdr colours a cell by its token's name or by what its value says, and the row has no room
for a name per kind, so the value carries a short run of zero-width spaces that names the kind,
which Herdr does not draw and the cell's rules read.

The icons are Nerd Font octicons (`U+F45E`, `U+F499`, `U+F441`, `U+F4A1`, `U+F408`, `U+F419`,
`U+F425`, `U+F489`, `U+F469`), the same bet the worktree mark makes on the terminal's font.
Without a Nerd Font set `running_icons = "text"`, which draws `⊡ ⊞ ◉ ⍟ ⊛ ⌥ ⌂ & ⋯` in the same
order, or `"none"`, which keeps the vendor's logo; the motion is there either way.

The order between states is fixed: an agent at work outranks what runs beside it, and a question
outranks everything, so a row waiting on you is never drawn as running. A board task that waits for you
(herdr-projects writes `ready to approve`, `plan ready`, `needs you`, `asks you`… as the first words of its
`display_agent`) reads as waiting on you too, whatever still runs in its pane. A tick that has not been
seen yet is covered while something runs and comes back when it ends — the agent finished, the board
is checking its work, and you still have not looked. What runs never waits for that tick to be seen:
Herdr counts one focused pane for the whole server, the one of the window clicked last, so a pane
shown in your other window would never be seen, and its run would show in one window only. A row the `activity` token marks keeps its
place near the top of the order and does not fade, whatever time the agent's last turn was.

Two sources feed it:

- **The `activity` pane token**, a contract open to any plugin or script; see
  [The `activity` contract](#the-activity-contract) below.
- **A job in the pane's background**, on macOS and Linux. Herdr's `pane process-info` names only
  the foreground process group, and a background job is never in it: Claude Code and Codex run
  every command in a shell of its own session. So the plugin reads the process table (`ps`, once
  every three seconds for all panes at once) under the pane's shell, and counts a process outside
  the foreground group that is either a shell started with `-c` — how every agent runs a command —
  or a job the pane's shell started itself (`npm run dev &`), once two reads in a row see it. Any
  other process under the agent is taken for one of its helpers and does not count: Codex's
  session host, an MCP server started as a plain program, `caffeinate`. A job of this kind has
  no one to clear it when it is forgotten, so it does not move the row up the order. Windows has no `ps`, so there only the token is read.

The Spaces column shows the kind's icon in the kind's colour, on the idle cell: that row is at
Herdr's limit of sixteen tokens, and a cell of its own would take a vendor's colour away.

**Waiting for the coordinator is not waiting on you.** herdr-projects writes a `waiting` token on a
task's pane, beside `activity`, that says who the task waits for:

| `waiting` | Who acts | The row |
| --- | --- | --- |
| `jean` | you: a question, a decision, a login | red, the pulsing question mark |
| `coordinator` | the board's coordinator: a failed review it settles, an approval it gives | a neutral grey, a clock face turning slowly |
| `board` | the board itself: a check, a review, CI, a merge | what runs (`activity`), or at rest; never red |
| another word | someone the contract does not list yet | as `coordinator`: waiting, with no question mark |
| absent | nobody: a conversation that ended on a statement, an agent at work | at rest, or Herdr's own question |
| never written | a board from before the token | as before: the board's words in `display_agent` |

With the token, it is the answer: a failed review the coordinator settles is no longer red, and a
question Herdr reads off the screen (a conversation that ended on a statement) is not red either when
the token names someone other than you. An agent at work still outranks it. The coordinator's mark
outranks what runs on the pane and covers an unseen tick until the coordinator is done; in the Spaces
column it ranks under an unseen tick and above idle, on the idle cell, in its grey. Any value other
than a plain word reads as no token. The board counts as writing the token once any of its panes has
carried one since the daemon started; until then its words are read as before.

**Idle is a gradient, not a state.** Once an agent stops, the only question left is how long
ago, so the title cools with the time since its last turn: the first 15 minutes read as just
stopped, then plain text out to two hours, after which the whole row dims — logo, marks and all
— and sinks to the bottom of its group. Both thresholds are settings
(`activity_fresh_minutes`, `activity_stale_minutes`). All three tiers draw the same ring, and
colour alone says which one: a mark that changed shape as it aged would have to be learned
three times.

A pane that was already open before this plugin started has no stamp of its own, so its last
turn is recovered from the session's own record where the CLI keeps one — Claude's and Codex's
transcripts, and for Kilo Code the session's own `time_updated` row in `~/.local/share/kilo/kilo.db`.
That last one needs a Node whose built-in `node:sqlite` really opens a store read-only — 22.12
or newer, 23.2 or newer on the 23 line; on an older runtime the pane reads as plain idle, which is
the answer for an agent whose record cannot be followed. The store is opened read-only and only its own row is read: a
store-wide timestamp is not used, because it would shade a stale pane fresh whenever a different
Kilo pane happened to be busy.

The Spaces column takes the same vendor colours, so a workspace running Claude and one running
Gemini are told apart there too.

### The `activity` contract

Any plugin, script or tool that runs work on behalf of an agent's pane can make that row read as
running. Nothing is registered and nothing is specific to one plugin: herdr-projects (a task board
for Herdr) is one user of it, and the `check` … `setup` words above are simply the ones it writes.

- **Set it** when the work starts, on the agent's pane:
  `herdr pane report-metadata <pane-id> --source <your-source> --token activity=<word>`
  (inside a pane, `$HERDR_PANE_ID` is that pane's id). Any `--source` is read.
- **Clear it** when the work ends, from the same source: `--clear-token activity`. Nothing clears
  it for you: a token left behind keeps the row running.
- **The value** is one word. It is trimmed and lower-cased, then must match
  `[a-z][a-z0-9_-]*`, up to 32 characters; anything else reads as nothing, so a stray value cannot
  light a row up. The word picks the icon and the motion from the table above; a word the table
  does not list still reads as running, with the pulse and `⋯`. The word itself is never printed.
- **What it does to the row:** the vendor's logo gives way to the kind's icon and motion, the row
  keeps its place near the top of the order and does not fade. An agent at work, or a question
  waiting on you, still wins over it.
- **`activity_since`**, beside it, says when the work began, in milliseconds since 1970 (UTC):
  the row's duration counts from it (*How long*, above). Optional; without it, or with a value that
  is not such a stamp (`0`, seconds), the duration counts from when the plugin first saw the word.
  Clear it with `activity`.

## Which agents it knows

Twenty-seven vendors have a mark of their own:

<!-- prettier-ignore -->
| | | | |
| --- | --- | --- | --- |
| <img src="assets/marks/amp.svg" width="15" align="top"> Amp | <img src="assets/marks/agy.svg" width="15" align="top"> Antigravity | <img src="assets/marks/claude.svg" width="15" align="top"> Claude Code | <img src="assets/marks/cline.svg" width="15" align="top"> Cline |
| <img src="assets/marks/codex.svg" width="15" align="top"> Codex | <img src="assets/marks/copilot.svg" width="15" align="top"> Copilot | <img src="assets/marks/crush.svg" width="15" align="top"> Crush | <img src="assets/marks/cursor.svg" width="15" align="top"> Cursor |
| <img src="assets/marks/deepseek.svg" width="15" align="top"> DeepSeek | <img src="assets/marks/devin.svg" width="15" align="top"> Devin | <img src="assets/marks/gemini.svg" width="15" align="top"> Gemini | <img src="assets/marks/glm.svg" width="15" align="top"> GLM |
| <img src="assets/marks/gpt.svg" width="15" align="top"> GPT | <img src="assets/marks/grok.svg" width="15" align="top"> Grok | <img src="assets/marks/hermes.svg" width="15" align="top"> Hermes | <img src="assets/marks/kilo.svg" width="15" align="top"> Kilo |
| <img src="assets/marks/kimchi.svg" width="15" align="top"> Kimchi | <img src="assets/marks/kimi.svg" width="15" align="top"> Kimi | <img src="assets/marks/kiro.svg" width="15" align="top"> Kiro | <img src="assets/marks/maki.svg" width="15" align="top"> Maki |
| <img src="assets/marks/mastracode.svg" width="15" align="top"> Mastra | <img src="assets/marks/muse.svg" width="15" align="top"> Muse | <img src="assets/marks/omp.svg" width="15" align="top"> Oh My Pi | <img src="assets/marks/opencode.svg" width="15" align="top"> OpenCode |
| <img src="assets/marks/pi.svg" width="15" align="top"> Pi | <img src="assets/marks/qodercli.svg" width="15" align="top"> Qoder | <img src="assets/marks/qwen.svg" width="15" align="top"> Qwen | |

Herdr detects two more — Droid and Letta — and neither publishes a mark this project can use.
Those rows behave like any other — state, colour, ordering, grouping — they just wear the
generic mark instead of one of their own. A pull request adding either is welcome; the marks
for Antigravity and Kiro arrived that way.

Anything else Herdr recognises is shown the same way: the generic mark, a colour of its own,
and everything else intact.

### When the process name is not the vendor

A GLM session runs the stock `claude` binary against an Anthropic-compatible endpoint, so
Herdr detects `claude` — correctly, and always will. The same is true of any wrapper around
a known binary. Detection cannot see through that, and neither can this plugin: what the
pane is doing is known only to whoever started it.

So let the wrapper say so. Herdr keeps a display-only field for exactly this, and one line
before the `exec` fills it in:

```sh
herdr pane report-metadata "$HERDR_PANE_ID" --source user:cglm --display-agent glm
exec claude "$@"
```

The row then wears the GLM mark and name. `--clear-display-agent` takes it back. A value
this plugin does not recognise is ignored rather than blanking the row, so a human label
such as `Claude: auth` still leaves the Claude mark in place.

## Settings

`prefix+,` opens the settings popup: `↑↓` select, `←→` change, `↵` edit a text value, `r`
reset to default, `s` save and apply, `q` close. Saving rewrites only the changed lines of
the config file and restarts the daemon.

| Option | Default | Does |
| --- | --- | --- |
| `agents_panel` | `plugin` | this plugin's panel, or `herdr` for Herdr's own |
| `order` | `active` | `active` grouped by activity / `recent` flat / `off` Herdr's order |
| `variant` | `auto` | logos from the icon font (`font`), plain Unicode (`text`), or `none`; `auto` picks `font` once the plugin's font is installed, whether or not the terminal can map it (see *Troubleshooting*) |
| `done_hold` | `until_seen` | keep the tick until the pane is focused, or a number of seconds |
| `blocked_hold` | `true` | keep the question mark until the agent works again |
| `idle_grace_seconds` | `2.5` | idle must persist this long to count as a finished turn |
| `activity_fresh_minutes` | `15` | how long after the last turn a pane still reads as fresh |
| `activity_stale_minutes` | `120` | how long without a turn before the row dims |
| `group_indent` | `2` | spaces per tree level; `0` keeps headers and gaps but draws no tree lines; use `prefix+a` for the flat list |
| `show_durations` | `true` | end each row on how long it has been at it: the turn, what runs, or the rest since the last turn |
| `group_gap` | `true` | a blank row between groups |
| `split_corner` | `false` | hang the other panes of a split screen off the first with a `├─` corner |
| `multi_machine` | `false` | put the machine's name after each workspace header, `web · Machine-One`, for sessions on saved SSH machines; set it on each machine, since each one names its own |
| `machine_label` | `""` | the name `multi_machine` shows; empty uses the hostname |
| `reorder_workspaces` | `false` | make Herdr's workspace indices follow the plugin's activity order |
| `row_label` | `title` | what names an agent row: `title`, `tab` (the tab's name) or `both`; replaces `show_tab` |
| `trim_group_prefix` | `true` | drop the workspace name from a title when the header above already shows it |
| `worktree_mark` | `U+F418` | the mark on a worktree header, needs a Nerd Font; empty for none |
| `running_icons` | `nerd` | the icon of what runs without the agent: `nerd` octicons, `text` plain Unicode, `none` keeps the vendor's logo |
| `follow_appearance` | `true` | switch Herdr's theme with the desktop's light/dark |
| `colors.active_row_bg_light` | `#b9cdf2` | selected-row fill for a light theme; empty keeps the theme's own |
| `colors.active_row_bg_dark` | `#414868` | selected-row fill for a dark theme |

`row_label` picks what names an agent row. `title` is the session's own title,
`tab` is the name of the tab it runs in, and `both` puts the tab name in front of
the title — what `show_tab = true` did, which still reads as `both`. Pick `tab`
when you name tabs after their sessions, so the name is not written twice. A
tab-only row keeps its title when the tab was never named (Herdr labels such a
tab with its number).

Set `reorder_workspaces = true` to make Herdr's actual workspace order follow the plugin's
most-active-first order, so the Spaces list reads in the same order as the Agents panel and
the indexed jump lands on the row you are looking at. Worktree families stay together;
workspaces with nothing running keep their relative order at the end, and the reorder stops
while the panel is handed back to Herdr's own order. It is off by default because it changes
the global Spaces order, which every connected client sees, and because the order then moves
as you work — the number that reaches a project today is not the one that reaches it tomorrow.

Herdr leaves the workspace jump **unbound by default** — `switch_tab` ships as `prefix+1..9`,
the workspace one does not ship at all — so bind it before expecting the keys to do anything:

```toml
[keys]
switch_workspace = "prefix+shift+1..9"
```

The first two are live state; the rest live in
`$(herdr plugin config-dir nepiii.herdr-radar-continuity)/config.toml` and can be edited by hand —
then `state-restart`. The file appears the first time the popup saves; before
that, create it with the keys above (booleans unquoted: `group_gap = false`).

Both this file and Herdr's `config.toml` can be symlinks into a dotfiles repository: the
popup and `configure` write through the link to its target, so the link stays in place. (A
link whose target is missing is written over, as a plain file.)

## Troubleshooting

Start with `herdr plugin log list --plugin nepiii.herdr-radar-continuity --limit 20`: every plugin command
leaves its output and errors there.

<details>
<summary><b>Font installed, logos still show as boxes or question marks</b></summary>

The terminal has not reloaded its fonts. Open a new window; if that is not enough, quit the
terminal and reopen it. macOS keeps an extra cache: `killall fontd fontworker`, then reopen.
</details>

<details>
<summary><b>A logo or status mark renders as a random CJK character</b></summary>

Another font claimed the same Private Use Area — CJK fonts often do. The terminal must map the
codepoints to `Herdr Agent Icons Max`; adding it as a fallback family is not enough. Ghostty /
kitty: `herdr plugin action invoke nepiii.herdr-radar-continuity.install-font` writes the map. Other
terminals: map `U+E1A0–U+E1BA` and `U+E1C0–U+E1C5` by hand. Terminals with no codepoint map
(Windows Terminal, iTerm, Alacritty) have two ways out: use `dist/JetBrainsMonoHerdr-Regular.ttf`
as the terminal font — JetBrains Mono with the icons patched in — or set `variant = "text"`
(`prefix+,`), which draws every mark in plain Unicode. `variant = "auto"` cannot make this
choice for you: it sees that the font is installed, not whether the terminal maps it.

On Ghostty, `ghostty +show-face` is the only command that says whether the map resolved;
`+show-config` and `+list-fonts` pass either way. The map written by v1.3.7 and earlier was
inert — it quoted the family name, so run the install action once more.
</details>

<details>
<summary><b>Nothing changed after installing</b></summary>

The daemon is not running: `herdr plugin action invoke nepiii.herdr-radar-continuity.state-start`. If it
still does not, read that command's output in the plugin log
(`herdr plugin log list --plugin nepiii.herdr-radar-continuity --limit 20`). The usual causes: no
Node 18+ on the PATH Herdr sees, no `[ui]` table in `config.toml` for the managed block to
attach to. A table the plugin writes that is already in your file is not one: see the next entry.
</details>

<details>
<summary><b>A toast says a block was skipped, or <code>configure failed (exit 1)</code></b></summary>

Your `config.toml` already has a `[theme.custom]` or `[ui.sidebar.*]` table — as a header, a
dotted key (`custom.name = …` under `[theme]`) or an inline table. The plugin writes those
tables itself, and TOML allows each table once, so the block that would collide stays out and
the rest installs: without the sidebar block the Agents panel is Herdr's own; without the theme
block your theme keeps its colours. To have the plugin's, delete your table and run the
configure action again, then put any keys the block does not set back inside it. Older
versions refused the whole install instead, with the reason only in the plugin log
(`herdr plugin log list --plugin nepiii.herdr-radar-continuity --limit 20`).
</details>

<details>
<summary><b>Changed a setting, nothing happened</b></summary>

The daemon reads its config at start. `s` in the settings popup restarts it; after a hand edit,
`state-restart`. Editing the three managed blocks in `config.toml` directly
does not stick — the next `configure` writes them back.
</details>

<details>
<summary><b>The tab bar path disappeared, or shows in one workspace only</b></summary>

Herdr drops the whole status area when it is one column too wide rather than truncating it.
Lower the `HERDR_RADAR_TABBAR_MAX` environment variable (default 48) or narrow the sidebar. Or
Herdr's client and server versions differ (`restart_needed: yes` in `herdr status`):
`herdr server stop` and reopen.
</details>

<details>
<summary><b>On Windows the tab bar shows the directory a pane started in</b></summary>

Herdr cannot follow `cd` on Windows. Source `shell/herdr-osc7.zsh` / `.bash` from your
`~/.zshrc` or `~/.bashrc` so the shell reports it; applies to panes opened afterwards.
</details>

<details>
<summary><b>The settings popup closes at once</b></summary>

On Windows, `herdr plugin pane open` needs `--cwd <plugin directory>`; without it Herdr hands
the pane an extended-length path Git Bash cannot enter. The bound `prefix+,` already passes it.
</details>

<details>
<summary><b>The agent is asking me something, but there is no question mark</b></summary>

The plugin does no detection of its own; it mirrors Herdr's verdict. Herdr recognises
`blocked` from the shape of the dialog on screen and treats anything it does not recognise as
idle. `herdr agent explain <pane> --verbose` shows which rules matched.
</details>

## Uninstall

In this order — `unconfigure` stops the daemon, clears every token it wrote and removes the
managed blocks, and it needs the plugin still installed to be invoked at all:

```sh
herdr plugin action invoke nepiii.herdr-radar-continuity.unconfigure
herdr plugin action invoke nepiii.herdr-radar-continuity.uninstall-font
herdr plugin uninstall nepiii.herdr-radar-continuity
```

What stays is the state directory with its config backups,
`~/.local/state/herdr/plugins/nepiii.herdr-radar-continuity` (`%LOCALAPPDATA%\herdr\plugins\...` on
Windows); delete it by hand if you want nothing left.

## How it works

One resident daemon, woken by Herdr's event stream, takes a snapshot from `herdr agent list`
each frame and writes only states, groups and sort keys as sidebar tokens. No network; outside
Herdr's config and its own state directory it reads two things: a session's own record — the
tail of its transcript, or for Kilo Code its row in Kilo's store — to give panes older than the
plugin a last-activity time, and on macOS and Linux the process table (`ps`), to see a job
running in a pane's background. Like every Herdr plugin
it runs as your user and Herdr does not sandbox it — read `herdr-plugin.toml` and `bin/` before
installing if that matters to you.

## License and credits

MIT, see [LICENSE](LICENSE); its copyright notice is kept as it is. This is a fork of
[hhdebb/herdr-radar](https://github.com/hhdebb/herdr-radar) by [@hhdebb](https://github.com/hhdebb):
the plugin up to 1.5.2 is theirs and that of the contributors credited in [CHANGELOG.md](CHANGELOG.md);
this fork adds the running state on top. herdr-radar was itself forked from [qintmb/herdr-icon-agent-ui](https://github.com/qintmb/herdr-icon-agent-ui),
which contributed the icon font and the one-codepoint-per-logo idea. Vendor marks in the font
belong to their owners; sources in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
`dist/JetBrainsMonoHerdr-Regular.ttf` is JetBrains Mono modified and renamed under the SIL OFL
1.1; the license text ships as `dist/OFL.txt`.
