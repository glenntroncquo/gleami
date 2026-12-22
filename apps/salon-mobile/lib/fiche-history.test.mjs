import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

registerHooks({
  resolve: (specifier, context, next) =>
    next(specifier.startsWith('@/') ? new URL(`../${specifier.slice(2)}.ts`, import.meta.url).href : specifier, context),
});
const { describeVisit, lastUseOfLine, visitAge } = await import('./fiche-history.ts');

const segment = (sequence, service, variant, staff = null) => ({
  sequence,
  service: { id: service, name: service },
  service_variant: { name: variant },
  staff: staff && { id: staff, first_name: staff, last_name: null },
});
const stored = (product_id, specification = null) => ({
  product_id, product_name: product_id, specification, quantity: null, unit: null, note: null, sort_order: 0,
});

test('a visit lists its treatments in order, without repeats', () => {
  const visit = describeVisit({
    id: '1',
    start: '2026-11-01T10:00:00',
    staff: { id: 'x', first_name: 'Owner', last_name: null },
    appointment_segment: [segment(2, 'Cut', 'Cut', 'Emma'), segment(1, 'Balayage', 'Long', 'Emma')],
  });
  assert.deepEqual(visit.treatments, ['Balayage · Long', 'Cut']);
  assert.deepEqual(visit.staff, ['Emma']);
});

test('a visit takes the color of its first treatment', () => {
  const colored = (sequence, name, color) => ({ sequence, service: { id: name, name, color }, service_variant: null });
  const color = (...segments) => describeVisit({ id: '1', start: '', appointment_segment: segments }).color;
  assert.equal(color(colored(2, 'Cut', 'orange'), colored(1, 'Balayage', 'violet')), '#8B5CF6');
  assert.equal(color({ sequence: 0, service: null, service_variant: null }, colored(1, 'Cut', 'orange')), '#F97316');
  assert.equal(color(), '#3B82F6');
});

test('a fiche without products or notes counts as not filled in', () => {
  const row = { id: '1', start: '2026-11-01T10:00:00' };
  assert.equal(describeVisit(row, { lines: [], notes: ' ' }).fiche, null);
  assert.notEqual(describeVisit(row, { lines: [], notes: 'Foils' }).fiche, null);
});

test('age reads in days, then weeks, months and years', () => {
  const age = (day) => visitAge(day, '2026-12-22');
  assert.deepEqual(age('2026-12-22'), { unit: 'today' });
  assert.deepEqual(age('2026-12-21'), { unit: 'yesterday' });
  assert.deepEqual(age('2026-12-09'), { unit: 'days', count: 13 });
  assert.deepEqual(age('2026-12-08'), { unit: 'weeks', count: 2 });
  assert.deepEqual(age('2026-09-29'), { unit: 'weeks', count: 12 });
  assert.deepEqual(age('2026-09-28'), { unit: 'months', count: 3 });
  assert.deepEqual(age('2024-12-20'), { unit: 'years', count: 2 });
  assert.equal(age('2026-12-23'), null);
});

test('last use skips visits without the product and matches second shades by position', () => {
  const visit = (id, lines) => describeVisit({ id, start: '' }, { lines, notes: null });
  const visits = [visit('new', [stored('b')]), visit('mid', [stored('a', '7/1'), stored('a', '8/0')]), visit('old', [stored('a', '5/0')])];
  const line = (key) => ({ key, productId: 'a', productName: 'a', specification: '', quantity: '', unit: '', note: '' });
  const lines = [line('1'), line('2'), line('3')];
  assert.equal(lastUseOfLine(visits, lines, '1').line.specification, '7/1');
  assert.equal(lastUseOfLine(visits, lines, '2').line.specification, '8/0');
  assert.equal(lastUseOfLine(visits, lines, '3'), null);
  assert.equal(lastUseOfLine(visits, lines, '1').visit.appointmentId, 'mid');
});
