import {
  draftMinutes,
  linesForStaff,
  overlapsBooked,
  quarterAt,
  treatmentsOf,
  type FollowUpLine,
} from "./follow-up-placement";
import { visitLength } from "./visit-length";

function assertEqual(actual: unknown, expected: unknown, message: string) {
  const actualText = JSON.stringify(actual);
  const expectedText = JSON.stringify(expected);
  if (actualText !== expectedText) {
    throw new Error(
      `${message}\n  expected: ${expectedText}\n  actual:   ${actualText}`,
    );
  }
}

const line = (staffId: string, minutes: number): FollowUpLine => ({
  key: staffId,
  service: { id: "s", name: "s", service_variant: [] },
  variant: { id: "v", name: "v", price: 1, duration_in_minutes: minutes },
  staffId,
});
const staffOf = (lines: FollowUpLine[] | null) => lines?.map((item) => item.staffId) ?? null;

const split = [line("a", 60), line("b", 30)];
assertEqual(staffOf(linesForStaff(split, null, [])), ["a", "b"], "week view keeps staff");
assertEqual(staffOf(linesForStaff(split, "b", [])), ["a", "b"], "own column keeps the split");
assertEqual(staffOf(linesForStaff(split, "c", ["c"])), ["c", "c"], "someone else takes over");
assertEqual(linesForStaff(split, "c", ["a"]), null, "cannot do every treatment");

assertEqual(quarterAt(0, 80, 7, 20), 7 * 60, "top of the grid");
assertEqual(quarterAt(99, 80, 7, 20), 8 * 60, "within the first quarter");
assertEqual(quarterAt(100, 80, 7, 20), 8 * 60 + 15, "next quarter");
assertEqual(quarterAt(9999, 80, 7, 20), 19 * 60 + 45, "stays inside the grid");

const at = (time: string) => new Date(`2027-02-02T${time}:00`);
const booked = (id: string, start: string, end: string) => [
  { staff: { id }, start: at(start), end: at(end) },
];
assertEqual(overlapsBooked(at("10:00"), split, null, booked("a", "10:30", "12:00")), true, "overlap");
assertEqual(overlapsBooked(at("10:00"), split, null, booked("b", "10:00", "11:00")), false, "b is later");
assertEqual(overlapsBooked(at("10:00"), split, null, booked("c", "10:00", "12:00")), false, "other staff");
assertEqual(
  overlapsBooked(
    at("10:00"),
    split,
    visitLength(treatmentsOf(split), draftMinutes(split, null) + 120),
    booked("b", "11:30", "12:00"),
  ),
  true,
  "a longer visit keeps the last staff member busy",
);

console.log("follow-up-placement tests passed");
