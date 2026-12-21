import { describe, expect, it } from "vitest";

function checkDigit(body: string): number {
  let sum = 0;
  const digits = body.split("").reverse();
  for (let i = 0; i < digits.length; i++) {
    const n = Number(digits[i]);
    sum += i % 2 === 0 ? n * 3 : n;
  }
  return (10 - (sum % 10)) % 10;
}

describe("GTIN check digit", () => {
  it("matches known EAN-13 and UPC-A codes", () => {
    expect(checkDigit("400638133393")).toBe(1);
    expect(checkDigit("03600029145")).toBe(2);
  });
});
