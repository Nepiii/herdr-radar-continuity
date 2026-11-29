'use strict';

// Whether a row's duration fits beside its title (lib/row-fit.js, RDR-9): the
// columns Herdr gives each cell, and the width it draws the sidebar at.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const rowFit = require('../lib/row-fit');

test('columns are counted the way Herdr counts them', () => {
  assert.equal(rowFit.columns('Fix the parser'), 14);
  assert.equal(rowFit.columns('​  '), 3, 'a zero-width space, two spaces, a private-use logo');
  assert.equal(rowFit.columns('⠂⠁ '), 3, 'braille spinner');
  assert.equal(rowFit.columns('提交'), 4);
  assert.equal(rowFit.columns('🎉 ok'), 5);
  assert.equal(rowFit.columns('é'), 1, 'a combining accent');
  assert.equal(rowFit.columns(null), 0);
});

test("the title's columns follow Herdr's round: one each, then one at a time", () => {
  // logo 3, figure 3, title 25 in 15 columns: 6 go to two separators, each
  // cell gets 1, and the 6 left go round until the logo and figure are full.
  assert.equal(rowFit.lastCellColumns([3, 3, 25], 15), 3);
  assert.equal(rowFit.lastCellColumns([3, 25], 15), 9, 'without the figure');
  assert.equal(rowFit.lastCellColumns([3, 3, 25], 40), 25, 'room for all of it');
  assert.equal(rowFit.lastCellColumns([3, 3, 25], 8), 0, 'not even a column each');
  assert.equal(rowFit.lastCellColumns([0, 3, 3, 25], 15), 3, 'an empty cell takes nothing');
});

test('a figure goes in whole, shortened, or not at all', () => {
  const row = { before: ['', '​  '], lead: '', title: 'Fix the parser' };
  assert.equal(rowFit.fitAge('1h12', { ...row, width: 22 }), '1h12');
  assert.equal(rowFit.fitAge('1h12', { ...row, width: 20 }), '1h');
  assert.equal(rowFit.fitAge('1h12', { ...row, width: 18 }), null);
  assert.equal(rowFit.fitAge('1h12m05', { ...row, width: 25 }), '1h12m05');
  assert.equal(rowFit.fitAge('1h12m05', { ...row, width: 22 }), '1h12', 'the seconds go first');
  assert.equal(rowFit.fitAge('1h12m05', { ...row, width: 20 }), '1h', 'then the minutes');
  assert.equal(rowFit.fitAge('3m07', { ...row, width: 20 }), '3m');
  assert.equal(rowFit.fitAge('42s', { ...row, width: 18 }), null, 'no shorter form');
  assert.equal(rowFit.fitAge('13m', { ...row, width: 18 }), null, 'no shorter form');
  assert.equal(rowFit.fitAge('2j', { ...row, title: 'Fix', width: 18 }), '2j', 'a short title keeps all of itself');
  assert.equal(rowFit.fitAge('3m', { ...row, title: '', width: 18 }), '3m', 'no title to protect');
  assert.equal(rowFit.fitAge(null, { ...row, width: 36 }), null);
  assert.equal(rowFit.fitAge('3m', { ...row, width: undefined }), '3m', 'no width known: as before');
});

test('what rides in front of the title does not count as the title', () => {
  const row = { before: ['', '​  '], title: 'Checks GitHub de la PR' };
  assert.equal(rowFit.fitAge('13m', { ...row, lead: '', width: 23 }), '13m');
  assert.equal(rowFit.fitAge('13m', { ...row, lead: '⠂⠁ ', width: 23 }), null);
  assert.equal(rowFit.fitAge('13m', { ...row, lead: '⠂⠁ ', width: 26 }), '13m');
});

test('the short forms, one step at a time (RDR-11)', () => {
  assert.equal(rowFit.shortLabel('1h12m05'), '1h12');
  assert.equal(rowFit.shortLabel('1h12'), '1h');
  assert.equal(rowFit.shortLabel('23h59'), '23h');
  assert.equal(rowFit.shortLabel('3m07'), '3m');
  assert.equal(rowFit.shortLabel('59m59'), '59m');
  assert.equal(rowFit.shortLabel('2j 04h'), '2j');
  for (const label of ['42s', '0s', '3m', '1h', '2j', null])
    assert.equal(rowFit.shortLabel(label), null, String(label));
});

test("Herdr's preferences file is named by an FNV-1a hash of the client socket", () => {
  // Published FNV-1a 64-bit vectors.
  assert.equal(rowFit.fnv1a64(''), 'cbf29ce484222325');
  assert.equal(rowFit.fnv1a64('a'), 'af63dc4c8601ec8c');
  const file = rowFit.preferencesFile(path.join('/home/u/.config/herdr/sessions/agents', 'herdr.sock'));
  const client = path.join('/home/u/.config/herdr/sessions/agents', 'herdr-client.sock');
  assert.equal(path.basename(file), `local-${rowFit.fnv1a64(client)}.json`);
  assert.equal(path.basename(path.dirname(file)), 'client-shell');
  assert.equal(rowFit.preferencesFile(''), null);
});

test('the width: dragged by hand, else the config, clamped to its bounds', () => {
  const read = (preferences, config) => rowFit.readWidth({ preferences, config });
  assert.equal(read(null, null), 26, "Herdr's default");
  assert.equal(read(null, '[ui]\nsidebar_width = 30\n'), 30);
  assert.equal(read('{"sidebar_width": 36}', '[ui]\nsidebar_width = 30\n'), 36, 'a drag wins');
  assert.equal(read('{"sidebar_section_split": 0.4}', '[ui]\nsidebar_width = 30\n'), 30, 'no drag');
  assert.equal(read('{"sidebar_width": 12}', null), 18, 'below the minimum');
  assert.equal(read('{"sidebar_width": 50}', null), 36, 'above the maximum');
  assert.equal(read(null, '[ui]\nsidebar_width = 10\nsidebar_min_width = 12\n'), 12);
  assert.equal(read(null, '[ui]\nsidebar_width = 50\nsidebar_max_width = 40\n'), 40);
  assert.equal(
    read(null, '[ui]\nsidebar_width = 50\nsidebar_min_width = 40\nsidebar_max_width = 20\n'),
    36,
    'bounds the wrong way round',
  );
  assert.equal(read('not json', '[other]\nsidebar_width = 30\n'), 26, 'a key of another table');
});
