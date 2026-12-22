import {
  draftLinesFromFiche,
  hasSameFormula,
  type FicheCatalogProduct,
  type FicheContent,
  type FicheDraftLine,
} from "./draft";
import type { FicheVisit } from "./history";

export const VISITS_PER_PAGE = 10;

export type FicheLine = FicheDraftLine & { key: string };

/** The visit the fiche belongs to. */
export type OpenVisit = FicheVisit & {
  clientId: string | null;
  companyId: string;
  locationId: string | null;
};

export type FicheVisitPage = { visits: FicheVisit[]; hasMore: boolean };

export type FicheSnapshot = {
  status: "loading" | "ready" | "failed";
  save: "idle" | "saving" | "saved" | "failed";
  /** Null until loaded. */
  visit: OpenVisit | null;
  lines: FicheLine[];
  notes: string;
  /** Earlier visits loaded so far, newest first. */
  visits: FicheVisit[];
  history: "loading" | "ready" | "failed";
  hasMoreVisits: boolean;
  /** Filled-in fiches of all earlier visits, loaded or not. Null until known. */
  earlierFiches: number | null;
  /** Null until loaded. */
  catalog: FicheCatalogProduct[] | null;
  catalogFailed: boolean;
};

type FicheSessionDeps = {
  load: () => Promise<OpenVisit>;
  loadVisits: (
    visit: OpenVisit,
    page: { offset: number; limit: number },
  ) => Promise<FicheVisitPage>;
  countEarlierFiches: (visit: OpenVisit) => Promise<number>;
  loadCatalog: (visit: OpenVisit) => Promise<FicheCatalogProduct[]>;
  save: (draft: { notes: string; lines: FicheDraftLine[] }) => Promise<void>;
  saveDelay?: number;
};

export const EMPTY_FICHE: FicheSnapshot = {
  status: "loading",
  save: "idle",
  visit: null,
  lines: [],
  notes: "",
  visits: [],
  history: "loading",
  hasMoreVisits: false,
  earlierFiches: null,
  catalog: null,
  catalogFailed: false,
};

let keySeq = 0;

function withKey(line: FicheDraftLine): FicheLine {
  keySeq += 1;
  return { ...line, key: `line-${keySeq}` };
}

/** Fiches the client has up to and including this visit. Null until known. */
export function ficheCount(snapshot: FicheSnapshot): number | null {
  if (snapshot.earlierFiches === null || snapshot.status !== "ready") return null;
  const filledIn = snapshot.lines.length > 0 || snapshot.notes.trim();
  return snapshot.earlierFiches + (filledIn ? 1 : 0);
}

/** The fiche of one visit while it is being edited. Every edit saves itself. */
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
      set({ save: "saving" });
      try {
        await save({ notes: snapshot.notes, lines: snapshot.lines });
        savedRevision = target;
      } catch (error) {
        console.error("Saving the fiche failed:", error);
        set({ save: "failed" });
        return false;
      }
    }
    if (snapshot.save === "saving") set({ save: "saved" });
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

  const edit = (patch: Partial<Pick<FicheSnapshot, "lines" | "notes">>) => {
    // Saving replaces the whole fiche, so an edit before the stored one is known would erase it.
    if (snapshot.status !== "ready") return;
    revision += 1;
    set({ ...patch, save: "saving" });
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void flush(), saveDelay);
  };

  const requestVisits = async (offset: number, limit: number) => {
    const { visit } = snapshot;
    if (!visit) return;
    const request = ++historyRequest;
    set({ history: "loading" });
    try {
      const page = await loadVisits(visit, { offset, limit });
      if (request !== historyRequest) return;
      set({
        visits: [...snapshot.visits.slice(0, offset), ...page.visits],
        hasMoreVisits: page.hasMore,
        history: "ready",
      });
    } catch (error) {
      console.error("Loading earlier visits failed:", error);
      if (request === historyRequest) set({ history: "failed" });
    }
  };

  /** Refreshes every visit already on screen, so the list never shrinks while reading. */
  const reloadVisits = () =>
    requestVisits(0, Math.max(VISITS_PER_PAGE, snapshot.visits.length));

  const loadMoreVisits = async () => {
    if (snapshot.history === "loading") return;
    await requestVisits(snapshot.visits.length, VISITS_PER_PAGE);
  };

  const reloadCatalog = async () => {
    if (!snapshot.visit) return;
    set({ catalogFailed: false });
    try {
      set({ catalog: await loadCatalog(snapshot.visit) });
    } catch (error) {
      console.error("Loading fiche products failed:", error);
      set({ catalogFailed: true });
    }
  };

  /** Loads the visit with its fiche, and the count shown on the tab. */
  const reload = async () => {
    if (!(await flush())) return;
    const startRevision = revision;
    if (snapshot.status === "failed") set({ status: "loading" });
    try {
      const visit = await load();
      if (revision !== startRevision) return;
      const otherClient = snapshot.visit && snapshot.visit.clientId !== visit.clientId;
      set({
        status: "ready",
        visit,
        notes: visit.fiche?.notes ?? "",
        lines: draftLinesFromFiche(visit.fiche).map(withKey),
        ...(otherClient ? { visits: [], earlierFiches: null } : null),
      });
      const earlierFiches = await countEarlierFiches(visit).catch(() => null);
      // Only a badge: without a count it stays as it was.
      if (earlierFiches !== null && snapshot.visit === visit) set({ earlierFiches });
    } catch (error) {
      console.error("Loading the fiche failed:", error);
      if (snapshot.status !== "ready") set({ status: "failed" });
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
    addLine: (line: FicheDraftLine) => edit({ lines: [...snapshot.lines, withKey(line)] }),
    updateLine: (key: string, patch: Partial<FicheDraftLine>) =>
      edit({
        lines: snapshot.lines.map((line) => (line.key === key ? { ...line, ...patch } : line)),
      }),
    removeLine: (key: string) =>
      edit({ lines: snapshot.lines.filter((line) => line.key !== key) }),
    removeProduct: (productId: string) =>
      edit({ lines: snapshot.lines.filter((line) => line.productId !== productId) }),
    /** Adds what is missing from an earlier visit. Nothing already filled in changes. */
    copyFiche: (fiche: FicheContent) => {
      const missing = draftLinesFromFiche(fiche).filter(
        (line) => !hasSameFormula(snapshot.lines, line),
      );
      const notes = snapshot.notes.trim() ? snapshot.notes : (fiche.notes ?? "");
      if (missing.length === 0 && notes === snapshot.notes) return;
      edit({ lines: [...snapshot.lines, ...missing.map(withKey)], notes });
    },
  };
}

export type FicheSession = ReturnType<typeof createFicheSession>;
