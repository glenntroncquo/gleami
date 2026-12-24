import type { CatalogProductOption, FicheContent, FicheVisitPage, TreatmentFicheDraftLine } from '@/lib/api/treatment-fiche';
import type { FicheVisit } from '@/lib/fiche-history';

export const VISITS_PER_PAGE = 10;

export type FicheLine = TreatmentFicheDraftLine & { key: string };

export type FicheSnapshot = {
  status: 'loading' | 'ready' | 'failed';
  save: 'idle' | 'saving' | 'saved' | 'failed';
  lines: FicheLine[];
  notes: string;
  /** Earlier visits with a fiche loaded so far, newest first. A cleared fiche still counts for paging. */
  visits: FicheVisit[];
  history: 'loading' | 'ready' | 'failed';
  hasMoreVisits: boolean;
  /** Filled-in fiches of all earlier visits, loaded or not. Null until known. */
  earlierFiches: number | null;
  /** Null until loaded. */
  catalog: CatalogProductOption[] | null;
  catalogFailed: boolean;
};

type FicheSessionDeps = {
  load: () => Promise<FicheContent | null>;
  loadVisits: (page: { offset: number; limit: number }) => Promise<FicheVisitPage>;
  countEarlierFiches: () => Promise<number>;
  loadCatalog: () => Promise<CatalogProductOption[]>;
  save: (draft: { notes: string; lines: TreatmentFicheDraftLine[] }) => Promise<void>;
  saveDelay?: number;
};

let keySeq = 0;

function withKey(line: TreatmentFicheDraftLine): FicheLine {
  keySeq += 1;
  return { ...line, key: `line-${keySeq}` };
}

/** Accepts a comma or a point. Null when there is no usable amount. */
export function parseQuantity(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed.replace(',', '.'));
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

/** Keeps digits and the first decimal separator while someone types. */
export function cleanQuantityInput(value: string): string {
  const [whole, ...decimals] = value.replace(/[^0-9.,]/g, '').split(/(?=[.,])/);
  if (decimals.length === 0) return whole ?? '';
  return `${whole}${decimals[0]}${decimals.slice(1).map((part) => part.slice(1)).join('')}`;
}

export function stepQuantity(value: string, unit: string, direction: 1 | -1): string {
  const step = ['ml', 'g', 'gr'].includes(unit.trim().toLowerCase()) ? 5 : 1;
  const next = Math.max(0, (parseQuantity(value) ?? 0) + direction * step);
  return next === 0 ? '' : String(Math.round(next * 100) / 100);
}

export function draftLinesFromFiche(fiche: FicheContent | null): TreatmentFicheDraftLine[] {
  return (fiche?.lines ?? []).map((line) => ({
    productId: line.product_id,
    productName: line.product_name,
    specification: line.specification ?? '',
    quantity: line.quantity == null ? '' : String(line.quantity),
    unit: line.unit ?? '',
    note: line.note ?? '',
  }));
}

export function formatAmount(line: Pick<TreatmentFicheDraftLine, 'quantity' | 'unit'>): string {
  const quantity = line.quantity.trim();
  return quantity ? [quantity, line.unit.trim()].filter(Boolean).join(' ') : '';
}

export function formatFormula(line: Pick<TreatmentFicheDraftLine, 'specification' | 'note'>): string {
  return [line.specification.trim(), line.note.trim()].filter(Boolean).join(' · ');
}

/** What was mixed, as one text. Older fiches kept a separate note per product. */
export function lineDetails(line: Pick<TreatmentFicheDraftLine, 'specification' | 'note'>): string {
  return line.note.trim() ? formatFormula(line) : line.specification;
}

/** Products from the client's earlier fiches that can still be picked, latest visit first. */
export function productsUsedBefore(products: CatalogProductOption[], visits: FicheVisit[]): CatalogProductOption[] {
  const byId = new Map(products.map((product) => [product.id, product]));
  const ids = new Set(visits.flatMap((visit) => visit.fiche?.lines.map((line) => line.product_id) ?? []));
  return [...ids].flatMap((id) => (id && byId.get(id)) || []);
}

export function sameProduct(
  a: Pick<TreatmentFicheDraftLine, 'productId' | 'productName'>,
  b: Pick<TreatmentFicheDraftLine, 'productId' | 'productName'>,
) {
  return a.productId || b.productId ? a.productId === b.productId : a.productName === b.productName;
}

export function hasSameFormula(lines: TreatmentFicheDraftLine[], candidate: TreatmentFicheDraftLine): boolean {
  return lines.some((line) => sameProduct(line, candidate) && line.specification.trim() === candidate.specification.trim());
}

export function lineHasDetails(line: TreatmentFicheDraftLine): boolean {
  return Boolean(line.specification.trim() || line.quantity.trim() || line.note.trim());
}

export type ProductLineGroup = {
  /** Null for products without a line. */
  id: string | null;
  name: string | null;
  products: CatalogProductOption[];
};

/** Catalog grouped by product line, products without a line last. */
export function groupProductsByLine(products: CatalogProductOption[], query = ''): ProductLineGroup[] {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const groups = new Map<string | null, ProductLineGroup>();
  for (const product of products) {
    const text = `${product.product_line?.name ?? ''} ${product.name ?? ''}`.toLowerCase();
    if (!terms.every((term) => text.includes(term))) continue;
    const id = product.product_line?.name ? product.product_line.id : null;
    const group = groups.get(id) ?? { id, name: id ? (product.product_line?.name ?? null) : null, products: [] };
    group.products.push(product);
    groups.set(id, group);
  }
  return [...groups.values()].sort((a, b) => {
    if (a.id === null || b.id === null) return a.id === b.id ? 0 : a.id === null ? 1 : -1;
    return (a.name ?? '').localeCompare(b.name ?? '');
  });
}

/** Fiches the client has up to and including this visit. Null until known. */
export function ficheCount(snapshot: FicheSnapshot): number | null {
  if (snapshot.earlierFiches === null || snapshot.status !== 'ready') return null;
  return snapshot.earlierFiches + (snapshot.lines.length > 0 || snapshot.notes.trim() ? 1 : 0);
}

export const EMPTY_FICHE: FicheSnapshot = {
  status: 'loading',
  save: 'idle',
  lines: [],
  notes: '',
  visits: [],
  history: 'loading',
  hasMoreVisits: false,
  earlierFiches: null,
  catalog: null,
  catalogFailed: false,
};

/**
 * The fiche of one visit while it is being edited. The fiche tab and its
 * sheets read the same session, and every edit saves itself.
 */
export function createFicheSession({
  load,
  loadVisits,
  countEarlierFiches,
  loadCatalog,
  save,
  saveDelay = 800,
}: FicheSessionDeps) {
  let snapshot = EMPTY_FICHE;
  let historyRequest = 0;
  let countRequest = 0;
  let revision = 0;
  let savedRevision = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let saving: Promise<boolean> | null = null;
  const listeners = new Set<() => void>();

  const set = (patch: Partial<FicheSnapshot>) => {
    snapshot = { ...snapshot, ...patch };
    listeners.forEach((listener) => listener());
  };

  const saveUntilClean = async () => {
    while (savedRevision !== revision) {
      const target = revision;
      set({ save: 'saving' });
      try {
        await save({ notes: snapshot.notes, lines: snapshot.lines });
        savedRevision = target;
      } catch {
        set({ save: 'failed' });
        return false;
      }
    }
    if (snapshot.save === 'saving') set({ save: 'saved' });
    return true;
  };

  /** Writes pending edits now. Resolves to false when they could not be saved. */
  const flush = (): Promise<boolean> => {
    if (timer) clearTimeout(timer);
    timer = null;
    saving ??= saveUntilClean().finally(() => {
      saving = null;
    });
    return saving;
  };

  const edit = (patch: Partial<Pick<FicheSnapshot, 'lines' | 'notes'>>) => {
    // Saving replaces the whole fiche, so an edit before the stored one is known would erase it.
    if (snapshot.status !== 'ready') return;
    revision += 1;
    set({ ...patch, save: 'saving' });
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void flush(), saveDelay);
  };

  const reloadCatalog = async () => {
    set({ catalogFailed: false });
    try {
      set({ catalog: await loadCatalog() });
    } catch {
      set({ catalogFailed: true });
    }
  };

  const requestVisits = async (offset: number, limit: number) => {
    const request = ++historyRequest;
    set({ history: 'loading' });
    try {
      const page = await loadVisits({ offset, limit });
      if (request !== historyRequest) return;
      set({
        visits: [...snapshot.visits.slice(0, offset), ...page.visits],
        hasMoreVisits: page.hasMore,
        history: 'ready',
      });
    } catch {
      if (request === historyRequest) set({ history: 'failed' });
    }
  };

  const reloadCount = async () => {
    const request = ++countRequest;
    try {
      const earlierFiches = await countEarlierFiches();
      if (request === countRequest) set({ earlierFiches });
    } catch {
      // Only a badge: without a count it stays as it was.
    }
  };

  /** Refreshes every visit already on screen, so the list never shrinks under someone's finger. */
  const reloadVisits = async () => {
    await Promise.all([requestVisits(0, Math.max(VISITS_PER_PAGE, snapshot.visits.length)), reloadCount()]);
  };

  const loadMoreVisits = async () => {
    if (snapshot.history === 'loading') return;
    await (snapshot.visits.length === 0 ? reloadVisits() : requestVisits(snapshot.visits.length, VISITS_PER_PAGE));
  };

  const reload = async () => {
    if (!(await flush())) return;
    const startRevision = revision;
    if (snapshot.status === 'failed') set({ status: 'loading' });
    try {
      const fiche = await load();
      if (revision !== startRevision) return;
      set({ status: 'ready', notes: fiche?.notes ?? '', lines: draftLinesFromFiche(fiche).map(withKey) });
    } catch {
      if (snapshot.status !== 'ready') set({ status: 'failed' });
    }
  };

  return {
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    reload,
    reloadCatalog,
    reloadVisits,
    loadMoreVisits,
    flush,
    setNotes: (notes: string) => edit({ notes }),
    addLine: (line: TreatmentFicheDraftLine) => edit({ lines: [...snapshot.lines, withKey(line)] }),
    updateLine: (key: string, patch: Partial<TreatmentFicheDraftLine>) =>
      edit({ lines: snapshot.lines.map((line) => (line.key === key ? { ...line, ...patch } : line)) }),
    removeLine: (key: string) => edit({ lines: snapshot.lines.filter((line) => line.key !== key) }),
    removeProduct: (productId: string) =>
      edit({ lines: snapshot.lines.filter((line) => line.productId !== productId) }),
    /** Adds what is missing from an earlier visit. Nothing already filled in changes. */
    copyFiche: (fiche: FicheContent) => {
      const missing = draftLinesFromFiche(fiche).filter((line) => !hasSameFormula(snapshot.lines, line));
      const notes = snapshot.notes.trim() ? snapshot.notes : (fiche.notes ?? '');
      if (missing.length === 0 && notes === snapshot.notes) return;
      edit({ lines: [...snapshot.lines, ...missing.map(withKey)], notes });
    },
  };
}

export type FicheSession = ReturnType<typeof createFicheSession>;
