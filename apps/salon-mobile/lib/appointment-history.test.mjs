import assert from 'node:assert/strict';
import { test } from 'node:test';
import { otherAppointments } from './appointment-history.ts';

const visits = [
  '2027-01-20T09:00:00',
  '2026-12-22T16:45:00',
  '2026-12-22T09:55:00',
  '2026-12-21T15:30:00',
  '2026-12-21T11:15:00',
  '2026-12-01T09:00:00',
].map((start) => ({ id: start, start }));
const others = (open) => otherAppointments(visits, { id: open, start: open }, '2026-12-22').map(({ start }) => start);

test('other appointments are today and later, soonest first, without the open one', () => {
  assert.deepEqual(others('2026-12-22T16:45:00'), ['2026-12-22T09:55:00', '2027-01-20T09:00:00']);
});

test('an older visit also lists the others of its own day', () => {
  assert.deepEqual(others('2026-12-21T15:30:00'), [
    '2026-12-21T11:15:00', '2026-12-22T09:55:00', '2026-12-22T16:45:00', '2027-01-20T09:00:00',
  ]);
});
