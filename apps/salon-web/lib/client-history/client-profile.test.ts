import type { ClientHistoryTimelineEntry } from "@/lib/api/client/queries/fetch-client-history";
import { describeLooseFiche } from "@/lib/fiche/history";
import { arrangeTimeline, historyPaymentState, netReceived, type ProfileEntry } from "./client-profile";

function assertEqual(actual: unknown, expected: unknown, message: string) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(
      `${message}\n  expected: ${JSON.stringify(expected)}\n  actual:   ${JSON.stringify(actual)}`,
    );
  }
}

const visit = (id: string, start: string, status = "scheduled") =>
  ({
    type: "appointment",
    sortDate: start,
    appointment: { id, start, status, is_canceled: status === "canceled" },
  }) as ClientHistoryTimelineEntry;
const sale = (id: string, date: string) =>
  ({ type: "order", sortDate: date, order: { id, date } }) as ClientHistoryTimelineEntry;
const ids = (entries: ProfileEntry[]) =>
  entries.map((entry) =>
    entry.type === "order"
      ? entry.order.id
      : entry.type === "fiche"
        ? entry.fiche.id
        : entry.appointment.id,
  );

const arranged = arrangeTimeline(
  [
    visit("later", "2027-02-01T10:00:00"),
    visit("called-off", "2027-01-20T10:00:00", "canceled"),
    visit("next", "2027-01-10T10:00:00"),
    sale("shampoo", "2026-12-20T10:00:00"),
    visit("missed", "2026-12-10T10:00:00", "no_show"),
    visit("last", "2026-11-10T10:00:00"),
    visit("old", "2025-05-10T10:00:00"),
  ],
  new Date("2026-12-23T12:00:00"),
);

assertEqual(ids(arranged.upcoming), ["next", "later"], "the next visit comes first");
assertEqual(
  arranged.years.map((group) => [group.year, ids(group.entries)]),
  [
    [2027, ["called-off"]],
    [2026, ["shampoo", "missed", "last"]],
    [2025, ["old"]],
  ],
  "history is grouped by year, newest first",
);
assertEqual(
  arranged.lastVisit,
  "2026-11-10T10:00:00",
  "sales, no-shows and canceled visits are not the last visit",
);

const loose = [
  describeLooseFiche("card", "2026-12-15T09:00:00", null),
  describeLooseFiche("old-card", "2026-01-15T09:00:00", null),
];
const visits = [visit("b", "2026-12-20T10:00:00"), visit("a", "2026-12-10T10:00:00")];
const now = new Date("2026-12-23T12:00:00");
const withFiches = (hasMore: boolean) =>
  arrangeTimeline(visits, now, { loose, hasMore }).years.flatMap((group) => ids(group.entries));
assertEqual(withFiches(false), ["b", "card", "a", "old-card"], "loose fiches sit between visits");
assertEqual(withFiches(true), ["b", "card", "a"], "older ones wait for the visits around them");
assertEqual(
  arrangeTimeline([], now, { loose }).lastVisit,
  null,
  "a fiche without a visit is not a visit",
);

assertEqual(
  netReceived([
    { amount_gross: 50, status: "succeeded", refund: null },
    {
      amount_gross: 40,
      status: "partially_refunded",
      refund: [
        { amount: 10, status: "succeeded" },
        { amount: 30, status: "failed" },
      ],
    },
    { amount_gross: 99, status: "refunded", refund: [{ amount: 99, status: "succeeded" }] },
    { amount_gross: 20, status: "pending", refund: [] },
  ]),
  80,
  "only money that stayed with the salon counts",
);

assertEqual(historyPaymentState("pending"), "unpaid", "a pending order is unpaid");
assertEqual(historyPaymentState(null), "unknown", "no status is unknown");

console.log("client-profile.test.ts passed");
