import { formatBookedAsName } from "./history-display-utils";

function assertEqual(actual: unknown, expected: unknown, message: string) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(
      `${message}\n  expected: ${JSON.stringify(expected)}\n  actual:   ${JSON.stringify(actual)}`,
    );
  }
}

const client = { first_name: "Maaike", last_name: "De Wulf" };

assertEqual(formatBookedAsName(null, client), null, "no booked contact");
assertEqual(
  formatBookedAsName({ first_name: " maaike ", last_name: "de wulf", email: "m@example.com" }, client),
  null,
  "same name in other casing is not shown",
);
assertEqual(
  formatBookedAsName({ first_name: "Maaike", last_name: "Dewulf" }, client),
  "Maaike Dewulf",
  "a different booked name is shown",
);
assertEqual(
  formatBookedAsName({ email: "m@example.com" }, client),
  null,
  "a booked contact without a name is not shown",
);

console.log("history-display-utils.test.ts passed");
