import {
  formatDateParam,
  parseDateParam,
  resolveDateParam,
} from "./date-selection";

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
  const parsed = parseDateParam("2026-12-21");
  assertEqual(parsed ? formatDateParam(parsed) : null, "2026-12-21", "parses a calendar day");
  assertEqual(parseDateParam("2026-02-31"), null, "rejects an impossible day");
  assertEqual(parseDateParam("21-12-2026"), null, "rejects a non ISO day");
  assertEqual(parseDateParam(""), null, "rejects an empty value");
  assertEqual(parseDateParam(null), null, "rejects a missing value");

  const fallback = new Date(2026, 11, 1);
  assertEqual(
    formatDateParam(resolveDateParam("nope", fallback)),
    "2026-12-01",
    "falls back when the query value is invalid",
  );
  assertEqual(
    formatDateParam(resolveDateParam("2026-11-03", fallback)),
    "2026-11-03",
    "keeps a valid query day",
  );
}

run();
