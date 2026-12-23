import type { ClientHistoryTimelineEntry } from "@/lib/api/client/queries/fetch-client-history";
import type { FicheVisit } from "@/lib/fiche/history";

export type HistoryPaymentState = "paid" | "partial" | "unpaid" | "refunded" | "unknown";

export function historyPaymentState(status: string | null): HistoryPaymentState {
  switch (status) {
    case "paid":
      return "paid";
    case "partial":
      return "partial";
    case "unpaid":
    case "pending":
    case "failed":
      return "unpaid";
    case "refunded":
      return "refunded";
    default:
      return "unknown";
  }
}

/** Pending, failed and canceled payments never reached the salon. */
export function isReceivedPayment(status: string | null | undefined): boolean {
  return !["pending", "failed", "canceled", "refunded"].includes(status ?? "");
}

export type ReceivedPayment = {
  amount_gross: number | null;
  status: string | null;
  refund: { amount: number; status: string }[] | null;
};

/** What the client really paid, after refunds. */
export function netReceived(payments: ReceivedPayment[]): number {
  return payments
    .filter((payment) => isReceivedPayment(payment.status))
    .reduce((sum, payment) => {
      const refunded = (payment.refund ?? [])
        .filter((refund) => refund.status === "succeeded")
        .reduce((total, refund) => total + Number(refund.amount), 0);
      return sum + Number(payment.amount_gross ?? 0) - refunded;
    }, 0);
}

/** A fiche without a visit, between the visits and sales. */
export type ProfileEntry =
  | ClientHistoryTimelineEntry
  | { type: "fiche"; sortDate: string; fiche: FicheVisit };

export function tookPlace(entry: ProfileEntry): boolean {
  return (
    entry.type === "appointment" &&
    !entry.appointment.is_canceled &&
    !["canceled", "no_show"].includes(entry.appointment.status ?? "")
  );
}

export type HistoryYear = { year: number; entries: ProfileEntry[] };

export type ProfileTimeline = {
  /** Visits still to come, the next one first. */
  upcoming: ProfileEntry[];
  /** Everything else, newest first, by year. */
  years: HistoryYear[];
  lastVisit: string | null;
};

export function arrangeTimeline(
  timeline: ClientHistoryTimelineEntry[],
  now: Date,
  { loose = [], hasMore = false }: { loose?: FicheVisit[]; hasMore?: boolean } = {},
): ProfileTimeline {
  const time = (entry: ProfileEntry) => new Date(entry.sortDate).getTime();
  const oldest = timeline.at(-1);
  const entries: ProfileEntry[] = [
    ...timeline,
    ...loose
      .map((fiche): ProfileEntry => ({ type: "fiche", sortDate: fiche.start, fiche }))
      // Older ones wait until the visits around them are loaded.
      .filter((entry) => !hasMore || !oldest || time(entry) >= time(oldest)),
  ].sort((a, b) => time(b) - time(a));
  const isUpcoming = (entry: ProfileEntry) =>
    tookPlace(entry) && new Date(entry.sortDate) > now;

  const past = entries.filter((entry) => !isUpcoming(entry));
  const years: HistoryYear[] = [];
  for (const entry of past) {
    const year = new Date(entry.sortDate).getFullYear();
    const current = years.at(-1);
    if (current?.year === year) current.entries.push(entry);
    else years.push({ year, entries: [entry] });
  }

  return {
    upcoming: entries.filter(isUpcoming).reverse(),
    years,
    lastVisit: past.find(tookPlace)?.sortDate ?? null,
  };
}
