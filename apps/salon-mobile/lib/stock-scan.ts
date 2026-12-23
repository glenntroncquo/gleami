import type { CountItem, StocktakeMode } from '@/lib/api/stock';

/** One scanned product, or one barcode nobody knows yet (`variantId` is null). */
export type ScanLine = {
  id: string;
  code: string | null;
  variantId: string | null;
  quantity: number;
  skipped: boolean;
};

export type StockCatalog = Map<string, CountItem>;

export type StockChange = { line: ScanLine; item: CountItem; from: number; to: number };

/** Sent by the link sheet. No item means the barcode was skipped. */
export const STOCK_LINK_EVENT = 'stock-link-result';
export type StockLinkResult = { code: string; item: CountItem | null };

/** Sent once the scan is booked, so the camera page closes together with the check. */
export const STOCK_SAVED_EVENT = 'stock-scan-saved';

/** With continuous scanning, how often a barcode that stays in view counts again. */
export const REPEAT_MS = 800;
const CAMERA_START_MS = 1500;

/**
 * The camera reports a barcode over and over while it is in view. Normally one
 * scan is let through and the rest wait for `release`. With `continuous`, a
 * barcode keeps counting at a steady pace for as long as it is held in view.
 */
export function createScanGate() {
  const lastCounted = new Map<string, number>();
  let lastCode: string | null = null;
  let waiting = false;
  return {
    accept(code: string, now: number, continuous: boolean) {
      if (waiting) return false;
      const previous = lastCounted.get(code);
      if (continuous && previous != null && now - previous < REPEAT_MS) return false;
      waiting = !continuous;
      lastCounted.set(code, now);
      lastCode = code;
      return true;
    },
    release() {
      waiting = false;
    },
    /** After a pause the last product is probably still in front of the camera. */
    resume(now: number) {
      if (lastCode) lastCounted.set(lastCode, now + CAMERA_START_MS);
    },
  };
}

export const roundQuantity = (value: number) => Math.round(value * 1000) / 1000;
export const formatQuantity = (value: number) => String(roundQuantity(value)).replace('.', ',');

/** Adds one piece. The product scanned last always comes first. */
export function addScan(lines: ScanLine[], scan: { code: string; variantId: string | null }): ScanLine[] {
  const id = scan.variantId ?? `unknown:${scan.code}`;
  const existing = lines.find((line) => line.id === id);
  const line = existing
    ? { ...existing, quantity: roundQuantity(existing.quantity + 1) }
    : { id, code: scan.code, variantId: scan.variantId, quantity: 1, skipped: false };
  return [line, ...lines.filter((other) => other.id !== id)];
}

/** Moves what was scanned under an unknown barcode to the product it belongs to. */
export function resolveUnknown(lines: ScanLine[], code: string, variantId: string): ScanLine[] {
  const unknown = lines.find((line) => !line.variantId && line.code === code);
  if (!unknown) return lines;
  const existing = lines.find((line) => line.variantId === variantId);
  const resolved: ScanLine = {
    id: variantId,
    code,
    variantId,
    quantity: roundQuantity((existing?.quantity ?? 0) + unknown.quantity),
    skipped: false,
  };
  return lines.flatMap((line) => (line === unknown ? [resolved] : line === existing ? [] : [line]));
}

export function stockAfter(mode: StocktakeMode, onHand: number, quantity: number) {
  return mode === 'new' ? roundQuantity(onHand + quantity) : quantity;
}

export function stockChanges(lines: ScanLine[], catalog: StockCatalog, mode: StocktakeMode): StockChange[] {
  return lines.flatMap((line) => {
    const item = line.variantId ? catalog.get(line.variantId) : undefined;
    if (!item) return [];
    const to = stockAfter(mode, item.onHand, line.quantity);
    return to === item.onHand ? [] : [{ line, item, from: item.onHand, to }];
  });
}

/** Products that were not scanned but do have stock, so counting them as zero changes them. */
export function unscannedInStock(lines: ScanLine[], catalog: StockCatalog): CountItem[] {
  const scanned = new Set(lines.map((line) => line.variantId));
  return [...catalog.values()].filter((item) => item.onHand !== 0 && !scanned.has(item.variantId));
}

export function scannedUnits(lines: ScanLine[]) {
  return roundQuantity(lines.reduce((sum, line) => (line.variantId ? sum + line.quantity : sum), 0));
}
