import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findLineByName, withLine } from './product-lines.ts';

const line = (id, name, is_active = true) => ({ id, name, is_active });

test('a name is taken whatever its case or spacing', () => {
  const lines = [line('1', 'Nuance'), line('2', 'This Is  Brazil', null), line('3', 'THIS IS BRAZIL'), line('4', null)];
  assert.equal(findLineByName(lines, ' nuance ').id, '1');
  assert.equal(findLineByName(lines, 'this is brazil').id, '3');
  assert.equal(findLineByName(lines, 'Nuance Pro'), null);
  assert.equal(findLineByName([line('5', 'Old', null)], 'old').id, '5');
});

test('a new line lands in its alphabetical place and is never listed twice', () => {
  const lines = [line('1', 'Keune'), line('2', 'Wella')];
  const added = withLine(lines, line('3', 'Nuance'));
  assert.deepEqual(added.map((item) => item.id), ['1', '3', '2']);
  assert.deepEqual(withLine(added, line('3', 'Nuance')).map((item) => item.id), ['1', '3', '2']);
});
