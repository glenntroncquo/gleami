type Treatment = { variantId: string; minutes: number };

/** How long staff made a visit; only holds for the treatments it was set for. */
export type VisitLength = { variants: string; minutes: number };

const variantsOf = (treatments: Treatment[]) =>
  treatments.map((treatment) => treatment.variantId).join();

const minutesOf = (treatments: Treatment[]) =>
  treatments.reduce((sum, treatment) => sum + treatment.minutes, 0);

/** Null when the last treatment would not even have started by then. */
export function visitLength(
  treatments: Treatment[],
  minutes: number,
): VisitLength | null {
  if (treatments.length === 0 || minutes <= minutesOf(treatments.slice(0, -1))) return null;
  return { variants: variantsOf(treatments), minutes };
}

/** The length set by staff, when it differs from what the treatments add up to. */
export function customMinutes(
  treatments: Treatment[],
  length: VisitLength | null,
): number | null {
  return length &&
    length.variants === variantsOf(treatments) &&
    length.minutes !== minutesOf(treatments)
    ? length.minutes
    : null;
}

export function visitMinutes(treatments: Treatment[], length: VisitLength | null): number {
  return customMinutes(treatments, length) ?? minutesOf(treatments);
}

/** Minutes from one "HH:mm" to another on the same day; negative when it is earlier. */
export function minutesBetween(from: string, to: string): number {
  const [start, end] = [from, to].map((time) => {
    const [hours, minutes] = time.split(":").map(Number);
    return hours * 60 + minutes;
  });
  return end - start;
}
