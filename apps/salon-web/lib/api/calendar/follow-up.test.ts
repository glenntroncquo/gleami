import {
  firstFreeMoment,
  freeSlotsFromAvailability,
  weekDays,
} from "./follow-up";

function assertEqual(actual: unknown, expected: unknown, message: string) {
  const actualText = JSON.stringify(actual);
  const expectedText = JSON.stringify(expected);
  if (actualText !== expectedText) {
    throw new Error(
      `${message}\n  expected: ${expectedText}\n  actual:   ${actualText}`,
    );
  }
}

function run() {
  assertEqual(firstFreeMoment({}), null, "nothing searched, no first moment");
  assertEqual(
    firstFreeMoment({ "2026-01-05": [] }),
    null,
    "full days give no first moment",
  );
  assertEqual(
    firstFreeMoment({
      "2026-01-07": ["09:00"],
      "2026-01-05": [],
      "2026-01-06": ["10:15", "14:00"],
    }),
    { day: "2026-01-06", time: "10:15" },
    "the earliest day with room, whatever the order",
  );
  const keys = weekDays(new Date("2027-02-01T00:00:00")).map(({ key }) => key);
  assertEqual([keys[0], keys[6]], ["2027-02-01", "2027-02-07"], "seven days");

  const at = (time: string) => `2027-02-02T${time}:00Z`;
  const slot = (time: string) => ({ start_time: time, available_start: at(time) });
  const dates = {
    "2027-02-02": {
      staff: {
        a: { slots: [slot("10:00"), slot("09:00"), slot("11:00")] },
        b: { slots: [slot("10:00")] },
      },
    },
  };
  const treatments = [
    { staffId: "a", minutes: 30 },
    { staffId: "b", minutes: 30 },
  ];
  const busy = (staffId: string, start: string, end: string) => [
    { staffId, start: new Date(at(start)), end: new Date(at(end)) },
  ];
  const free = (busyTimes: ReturnType<typeof busy>) =>
    freeSlotsFromAvailability(dates, treatments, busyTimes)["2027-02-02"];
  assertEqual(free([]), ["09:00", "10:00", "11:00"], "slots are merged and sorted");
  assertEqual(free(busy("a", "10:15", "10:45")), ["09:00", "11:00"], "own work clashes");
  assertEqual(free(busy("b", "10:00", "10:30")), ["09:00", "10:00", "11:00"], "b starts later");
  assertEqual(free(busy("b", "10:30", "11:00")), ["09:00", "11:00"], "second treatment clashes");
  assertEqual(free(busy("a", "09:30", "10:00")), ["09:00", "10:00", "11:00"], "touching is fine");
  assertEqual(freeSlotsFromAvailability(null, treatments, []), {}, "empty response");

  console.log("follow-up tests passed");
}

run();
