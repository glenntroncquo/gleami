import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  cleanQuantityInput,
  createFicheSession,
  ficheCount,
  groupProductsByLine,
  lineDetails,
  parseQuantity,
  productsUsedBefore,
  stepQuantity,
} from './fiche-draft.ts';

const draft = (productId, extra = {}) => ({
  productId, productName: productId ?? 'Gone', specification: '', quantity: '', unit: '', note: '', ...extra,
});
const stored = (product_id, extra = {}) => ({
  product_id, product_name: product_id ?? 'Gone', specification: null, quantity: null, unit: null, note: null, sort_order: 0, ...extra,
});
const fiche = (lines = [], notes = null) => ({ lines, notes });

function setup({ current = null, save, loadVisits, countEarlierFiches } = {}) {
  const saves = [];
  const session = createFicheSession({
    load: async () => current,
    loadVisits: loadVisits ?? (async () => ({ visits: [], hasMore: false })),
    countEarlierFiches: countEarlierFiches ?? (async () => 0),
    loadCatalog: async () => [],
    save: save ?? (async (value) => void saves.push(structuredClone(value))),
    saveDelay: 5,
  });
  return { session, saves };
}

test('lines come first alphabetically and products without a line come last', () => {
  const line = (id, name) => ({ id, name });
  const products = [
    { id: '1', name: 'Loose', product_line: null },
    { id: '2', name: '7/1', product_line: line('w', 'Wella') },
    { id: '3', name: 'Oil', product_line: line('k', 'Keune') },
    { id: '4', name: '8/0', product_line: line('w', 'Wella') },
  ];
  const shape = (query) => groupProductsByLine(products, query).map((g) => [g.name, g.products.map((p) => p.id)]);
  assert.deepEqual(shape(''), [['Keune', ['3']], ['Wella', ['2', '4']], [null, ['1']]]);
  assert.deepEqual(shape('wella'), [['Wella', ['2', '4']]]);
  assert.deepEqual(shape(' WELLA 7 '), [['Wella', ['2']]]);
  assert.deepEqual(shape('nothing'), []);
});

test('amounts accept commas and never turn into NaN', () => {
  assert.equal(parseQuantity('7,5'), 7.5);
  assert.equal(parseQuantity('.'), null);
  assert.equal(parseQuantity(''), null);
  assert.equal(cleanQuantityInput('7,5'), '7,5');
  assert.equal(cleanQuantityInput('-1a2.5.6'), '12.56');
  assert.equal(cleanQuantityInput(',5'), ',5');
  assert.equal(stepQuantity('', 'ml', 1), '5');
  assert.equal(stepQuantity('7,5', 'ml', 1), '12.5');
  assert.equal(stepQuantity('1', 'stuk', -1), '');
});

test('edits save together and keep lines whose product was deleted', async () => {
  const { session, saves } = setup({ current: fiche([stored(null), stored('a')]) });
  await session.reload();
  session.addLine(draft('b'));
  session.setNotes('35 min');
  assert.equal(await session.flush(), true);
  assert.equal(saves.length, 1);
  assert.deepEqual(saves[0].lines.map((line) => line.productId), [null, 'a', 'b']);
  assert.equal(saves[0].notes, '35 min');
  assert.equal(session.getSnapshot().save, 'saved');
});

test('nothing is written without an edit or after a failed load', async () => {
  const saves = [];
  let online = false;
  const session = createFicheSession({
    load: async () => {
      if (!online) throw new Error('offline');
      return fiche([stored('a')]);
    },
    loadVisits: async () => ({ visits: [], hasMore: false }),
    countEarlierFiches: async () => 0,
    loadCatalog: async () => [],
    save: async (value) => void saves.push(value),
  });
  await session.reload();
  assert.equal(session.getSnapshot().status, 'failed');
  session.addLine(draft('b'));
  await session.flush();
  assert.equal(saves.length, 0);
  online = true;
  await session.reload();
  await session.flush();
  assert.equal(session.getSnapshot().lines.length, 1);
  assert.equal(saves.length, 0);
});

test('an edit during a save is saved after it, in order', async () => {
  const saves = [];
  let release;
  const { session } = setup({
    save: (value) => {
      saves.push(value.notes);
      return saves.length === 1 ? new Promise((resolve) => { release = resolve; }) : Promise.resolve();
    },
  });
  await session.reload();
  session.setNotes('one');
  const done = session.flush();
  session.setNotes('two');
  release();
  assert.equal(await done, true);
  assert.deepEqual(saves, ['one', 'two']);
});

test('a failed save keeps the draft through a reload and can be retried', async () => {
  let online = false;
  const { session } = setup({ save: async () => { if (!online) throw new Error('offline'); } });
  await session.reload();
  session.setNotes('keep me');
  assert.equal(await session.flush(), false);
  await session.reload();
  assert.equal(session.getSnapshot().notes, 'keep me');
  assert.equal(session.getSnapshot().save, 'failed');
  online = true;
  assert.equal(await session.flush(), true);
});

test('copying a visit adds what is missing and keeps what was filled in', async () => {
  const earlier = fiche([stored('a', { specification: '7/1', quantity: 30 }), stored('b', { quantity: 10 })], 'Foils');
  const { session } = setup();
  await session.reload();
  session.addLine(draft('a', { specification: '7/1', quantity: '45' }));
  session.copyFiche(earlier);
  session.copyFiche(earlier);
  const { lines, notes } = session.getSnapshot();
  assert.deepEqual(lines.map((line) => [line.productId, line.quantity]), [['a', '45'], ['b', '10']]);
  assert.equal(notes, 'Foils');
  await session.flush();
});

test('history pages append, and a refresh keeps every loaded visit', async () => {
  const all = Array.from({ length: 23 }, (_, index) => ({ appointmentId: String(index) }));
  const requests = [];
  let online = true;
  const { session } = setup({
    loadVisits: async ({ offset, limit }) => {
      requests.push([offset, limit]);
      if (!online) throw new Error('offline');
      return { visits: all.slice(offset, offset + limit), hasMore: all.length > offset + limit };
    },
  });
  await session.reloadVisits();
  await session.loadMoreVisits();
  online = false;
  await session.loadMoreVisits();
  assert.equal(session.getSnapshot().history, 'failed');
  assert.equal(session.getSnapshot().visits.length, 20);
  online = true;
  await session.loadMoreVisits();
  assert.deepEqual(session.getSnapshot().visits, all);
  assert.equal(session.getSnapshot().hasMoreVisits, false);
  await session.reloadVisits();
  assert.deepEqual(requests.at(-1), [0, 23]);
  assert.equal(session.getSnapshot().visits.length, 23);
});

test('the count covers every earlier fiche plus this one once it is filled in', async () => {
  let online = true;
  const { session } = setup({
    countEarlierFiches: async () => {
      if (!online) throw new Error('offline');
      return 14;
    },
  });
  assert.equal(ficheCount(session.getSnapshot()), null);
  await session.reload();
  assert.equal(ficheCount(session.getSnapshot()), null);
  await session.reloadVisits();
  assert.equal(ficheCount(session.getSnapshot()), 14);
  session.setNotes('  ');
  assert.equal(ficheCount(session.getSnapshot()), 14);
  session.addLine(draft('a'));
  assert.equal(ficheCount(session.getSnapshot()), 15);
  online = false;
  await session.reloadVisits();
  assert.equal(ficheCount(session.getSnapshot()), 15);
  await session.flush();
});

test('an old separate note shows in the one details field', () => {
  assert.equal(lineDetails(draft('a', { specification: '7/1 + 6%', note: 'uitgroei' })), '7/1 + 6% · uitgroei');
  assert.equal(lineDetails(draft('a', { note: 'uitgroei' })), 'uitgroei');
  // Typed text stays exactly as typed, or a space at the end could never be entered.
  assert.equal(lineDetails(draft('a', { specification: '7/1 ' })), '7/1 ');
});

test('products used before come latest visit first, once, and only while they can be picked', () => {
  const products = ['a', 'b', 'c'].map((id) => ({ id, name: id }));
  const visits = [{ fiche: fiche([stored('b'), stored(null), stored('gone')]) }, { fiche: null }, { fiche: fiche([stored('a'), stored('b')]) }];
  assert.deepEqual(productsUsedBefore(products, visits).map((product) => product.id), ['b', 'a']);
});
