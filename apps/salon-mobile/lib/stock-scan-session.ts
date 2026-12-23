import React from 'react';

import type { CountItem, StocktakeMode } from '@/lib/api/stock';
import type { ScanLine, StockCatalog } from '@/lib/stock-scan';

export type StockScanSession = {
  mode: StocktakeMode;
  lines: ScanLine[];
  /** Null until the products are loaded. */
  catalog: StockCatalog | null;
  /** Makes sure one delivery is never added twice. */
  deliveryKey: string;
};

const newSession = (): StockScanSession => ({
  mode: 'new',
  lines: [],
  catalog: null,
  deliveryKey: `receive:${Date.now()}:${Math.random().toString(36).slice(2)}`,
});

/** The scan in progress. The camera and the check are separate routes, so it lives outside both. */
let session = newSession();
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export function startStockScan() {
  session = newSession();
}

export function updateStockScan(change: (current: StockScanSession) => Partial<StockScanSession>) {
  session = { ...session, ...change(session) };
  listeners.forEach((listener) => listener());
}

export const updateLines = (change: (lines: ScanLine[]) => ScanLine[]) => updateStockScan(({ lines }) => ({ lines: change(lines) }));

export const setCatalogItems = (items: CountItem[]) =>
  updateStockScan(() => ({ catalog: new Map(items.map((item) => [item.variantId, item])) }));

export const addCatalogItem = (item: CountItem) =>
  updateStockScan(({ catalog }) => ({ catalog: new Map(catalog).set(item.variantId, item) }));

export const restoreLine = (id: string) =>
  updateLines((lines) => lines.map((line) => (line.id === id ? { ...line, skipped: false } : line)));

export const useStockScan = () => React.useSyncExternalStore(subscribe, () => session, () => session);
