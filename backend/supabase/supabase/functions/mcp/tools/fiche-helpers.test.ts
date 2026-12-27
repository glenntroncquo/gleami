import { assertEquals } from "jsr:@std/assert@^1";
import {
  friendlyFicheError,
  mergeLines,
  mergeNotes,
  toRpcLine,
} from "./fiche-helpers.ts";

Deno.test("mergeNotes keeps existing when incoming is omitted", () => {
  assertEquals(mergeNotes("washed hair", undefined), "washed hair");
});

Deno.test("mergeNotes appends a follow-up note", () => {
  assertEquals(mergeNotes("washed hair", "used toner"), "washed hair\nused toner");
});

Deno.test("mergeNotes does not duplicate the same note", () => {
  assertEquals(mergeNotes("washed hair", "washed hair"), "washed hair");
});

Deno.test("mergeLines keeps earlier lines when appending", () => {
  const merged = mergeLines(
    [{
      product_id: null,
      product_name: "Nuance shampoo",
      specification: null,
      quantity: null,
      unit: null,
      note: null,
      sort_order: 0,
    }],
    [{ product_name: "Masker" }],
  );
  assertEquals(merged.map((line) => line.product_name), ["Nuance shampoo", "Masker"]);
  assertEquals(merged.map((line) => line.sort_order), [0, 1]);
});

Deno.test("toRpcLine trims empty optional fields", () => {
  assertEquals(
    toRpcLine({ product_name: " L'Oréal ", quantity: 30, unit: " g ", specification: " " }, 2),
    {
      product_id: null,
      product_name: "L'Oréal",
      specification: null,
      quantity: 30,
      unit: "g",
      note: null,
      sort_order: 2,
    },
  );
});

Deno.test("friendlyFicheError maps walk-in and permission errors", () => {
  assertEquals(
    friendlyFicheError({ code: "23514", message: "a treatment fiche needs a client" }),
    "That visit is a walk-in with no client. Link a client first, or save a standalone fiche with client_id.",
  );
  assertEquals(
    friendlyFicheError({ code: "42501", message: "not allowed" }),
    "This login cannot manage client treatment fiches.",
  );
});
