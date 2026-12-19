import { phasesFromStored, resequencePhases } from "./layout-segments";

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
  const stored = phasesFromStored([
    { sequence: 1, phase_type: "free", duration_minutes: 20, label: "Processing" },
    { sequence: 0, phase_type: "busy", duration_minutes: 30, label: null },
    { sequence: 2, phase_type: "busy", duration_minutes: 15 },
  ]);
  assertEqual(
    stored.map((phase) => phase.label),
    [null, "Processing", null],
    "stored phase labels survive loading",
  );

  assertEqual(
    resequencePhases(stored).map((phase) => phase.label),
    [null, "Processing", null],
    "phase labels survive resequencing",
  );

  console.log("layout-segments tests passed");
}

run();
