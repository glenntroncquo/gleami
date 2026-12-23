import assert from 'node:assert/strict';
import { test } from 'node:test';

const { addScan, createScanGate, resolveUnknown, scannedUnits, stockChanges, unscannedInStock } = await import('./stock-scan.ts');

const item = (variantId, onHand) => [variantId, { variantId, productId: `p-${variantId}`, name: variantId, onHand, isDefault: true }];
const known = (id) => ({ code: `code-${id}`, variantId: id });

test('without continuous scanning, every scan waits for a tap', () => {
  const gate = createScanGate();
  assert.equal(gate.accept('a', 0, false), true);
  assert.equal(gate.accept('a', 5000, false), false);
  assert.equal(gate.accept('b', 5000, false), false);
  gate.release();
  assert.equal(gate.accept('a', 5100, false), true);
});

test('continuous scanning keeps counting a barcode that stays in view', () => {
  const gate = createScanGate();
  let counted = 0;
  for (let now = 0; now <= 4000; now += 100) if (gate.accept('a', now, true)) counted += 1;
  assert.equal(counted, 6);
  assert.equal(gate.accept('b', 4000, true), true);
});

test('the last product does not count again right after a pause', () => {
  const gate = createScanGate();
  gate.accept('a', 0, true);
  gate.resume(60_000);
  assert.equal(gate.accept('a', 60_500, true), false);
  assert.equal(gate.accept('b', 60_500, true), true);
});

test('scans add up and the last one comes first', () => {
  const lines = ['a', 'b', 'a'].reduce((all, id) => addScan(all, known(id)), []);
  assert.deepEqual(lines.map((l) => [l.id, l.quantity]), [['a', 2], ['b', 1]]);
});

test('linking an unknown barcode merges it with a product already scanned', () => {
  let lines = addScan([], known('a'));
  lines = addScan(addScan(lines, { code: 'x', variantId: null }), { code: 'x', variantId: null });
  assert.equal(scannedUnits(lines), 1);
  lines = resolveUnknown(lines, 'x', 'a');
  assert.deepEqual(lines.map((l) => [l.id, l.variantId, l.quantity]), [['a', 'a', 3]]);
});

test('a delivery adds, a count replaces, and what stays the same is left out', () => {
  const catalog = new Map([item('a', 12), item('b', 1), item('c', 4), item('d', 0)]);
  const lines = addScan(addScan([], known('a')), known('b'));
  const summary = (mode) => stockChanges(lines, catalog, mode).map((c) => [c.item.name, c.from, c.to]);
  assert.deepEqual(summary('new'), [['b', 1, 2], ['a', 12, 13]]);
  assert.deepEqual(summary('actual'), [['a', 12, 1]]);
  assert.deepEqual(unscannedInStock(lines, catalog).map((i) => i.name), ['c']);
});
