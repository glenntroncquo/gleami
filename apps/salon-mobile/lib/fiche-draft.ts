import type { TreatmentFicheDraftLine } from '@/lib/api/treatment-fiche';

export const FICHE_DRAFT_EVENTS = {
  addProduct: 'ficheDraft:addProduct',
  updateLine: 'ficheDraft:updateLine',
} as const;

let draftLines: TreatmentFicheDraftLine[] = [];

export function setFicheDraftLines(lines: TreatmentFicheDraftLine[]) {
  draftLines = lines;
}

export function getFicheDraftLine(index: number): TreatmentFicheDraftLine | null {
  return draftLines[index] ?? null;
}

export function updateFicheDraftLine(index: number, line: TreatmentFicheDraftLine) {
  draftLines = draftLines.map((item, lineIndex) => (lineIndex === index ? line : item));
}

export function getFicheDraftLineCount() {
  return draftLines.length;
}
