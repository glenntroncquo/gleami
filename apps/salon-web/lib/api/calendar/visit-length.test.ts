import {
  customMinutes,
  minutesBetween,
  visitLength,
  visitMinutes,
} from "./visit-length";

function assertEqual(actual: unknown, expected: unknown, message: string) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(
      `${message}\n  expected: ${JSON.stringify(expected)}\n  actual:   ${JSON.stringify(actual)}`,
    );
  }
}

const cut = { variantId: "cut", minutes: 45 };
const colour = { variantId: "colour", minutes: 90 };

assertEqual(visitMinutes([cut, colour], null), 135, "the treatments decide by default");
assertEqual(visitMinutes([cut], visitLength([cut], 60)), 60, "staff can make it longer");
assertEqual(visitMinutes([cut], visitLength([cut], 30)), 30, "or shorter");
assertEqual(
  visitMinutes([cut, colour], visitLength([cut], 60)),
  135,
  "another treatment drops the length that was set",
);
assertEqual(customMinutes([cut], visitLength([cut], 45)), null, "the usual length is not custom");
assertEqual(visitLength([cut, colour], 45), null, "the last treatment must still start");
assertEqual(visitLength([cut], 0), null, "a visit takes some time");
assertEqual(visitLength([], 30), null, "without treatments there is no length");
assertEqual(minutesBetween("09:50", "11:05"), 75, "minutes between two times");
assertEqual(minutesBetween("11:00", "10:30"), -30, "an earlier time is negative");
console.log("visit-length.test.ts passed");
