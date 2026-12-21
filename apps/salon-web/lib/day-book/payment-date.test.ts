import {
  currentYearStartDate,
  paidAtForBusinessDate,
  paymentDateIssue,
  todayBusinessDate,
} from "./payment-date";
import { businessDate } from "./group";

function assert(condition: unknown, message: string) {
  if (!condition) throw new Error(message);
}

const timeZone = "Europe/Brussels";
const now = new Date("2026-12-21T14:11:00.000Z");

assert(
  todayBusinessDate(timeZone, now) === "2026-12-21",
  "today uses the location business date",
);
assert(
  paidAtForBusinessDate("2026-12-21", timeZone, now) === now.toISOString(),
  "today keeps the current timestamp",
);
assert(
  businessDate(paidAtForBusinessDate("2026-12-19", timeZone, now), timeZone) ===
    "2026-12-19",
  "a past open day books paid_at on that business date",
);
assert(paymentDateIssue("2026-12-22", "2026-12-21", false) === "future", "future days are blocked");
assert(paymentDateIssue("2026-12-19", "2026-12-21", true) === "closed", "closed days are blocked");
assert(paymentDateIssue("2026-12-19", "2026-12-21", false) === null, "open past days are allowed");
assert(paymentDateIssue("19-12-2026", "2026-12-21", false) === "invalid", "invalid dates are rejected");
assert(currentYearStartDate(timeZone, now) === "2026-01-01", "the picker year starts on 1 January");
assert(paymentDateIssue("2026-01-01", "2026-12-21", false) === null, "1 January of the current year is allowed");
assert(paymentDateIssue("2025-12-31", "2026-12-21", false) === "year", "previous-year days are blocked");
