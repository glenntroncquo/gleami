import { assertEquals } from "jsr:@std/assert@^1";
import {
  buildBrandSearchOrFilter,
  buildProductSearchOrFilter,
  buildSearchPatterns,
  clampProductListLimit,
  findLineByName,
  formatCatalogProductLine,
  friendlyCatalogError,
  isLowStockAtLocation,
  namesMatch,
  normalizeCatalogName,
  normalizeCreateProductsBatch,
  normalizeReceiveLines,
  partitionDuplicateProducts,
  quoteFilterValue,
  scoreProductMatch,
  summarizeProductListHeader,
} from "./catalog-helpers.ts";

Deno.test("normalizeCatalogName drops apostrophes and accents", () => {
  assertEquals(normalizeCatalogName("L'Oréal Paris"), "loreal paris");
  assertEquals(normalizeCatalogName("  l’oreme   paris "), "loreme paris");
  assertEquals(namesMatch("L'Oréal Paris", "Loreal Paris"), true);
});

Deno.test("findLineByName prefers the active line", () => {
  const match = findLineByName([
    { id: "1", name: "L'Oréal Paris", is_active: false },
    { id: "2", name: "Loreal Paris", is_active: true },
  ], "l'oréal paris");
  assertEquals(match?.id, "2");
});

Deno.test("buildSearchPatterns keeps an apostrophe wildcard", () => {
  const patterns = buildSearchPatterns("L'Oréal");
  assertEquals(patterns.includes("%L_Oréal%"), true);
  assertEquals(patterns.includes("%LOréal%"), true);
});

Deno.test("quoteFilterValue wraps patterns that contain wildcards", () => {
  assertEquals(quoteFilterValue("%L_Oréal%"), '"%L_Oréal%"');
  assertEquals(
    buildBrandSearchOrFilter(["%L_Oréal%"]),
    'name.ilike."%L_Oréal%"',
  );
  assertEquals(
    buildProductSearchOrFilter(["%1.0%"], ["abc"]),
    'name.ilike."%1.0%",sku.ilike."%1.0%",barcode.ilike."%1.0%",product_line_id.in.(abc)',
  );
});

Deno.test("normalizeCreateProductsBatch applies shared defaults", () => {
  const result = normalizeCreateProductsBatch({
    product_line_name: "L'Oréal Paris",
    kind: "professional",
    products: [
      { name: "1.0" },
      { name: "2.0", initial_stock: 6, cost_price: 4.5 },
    ],
  });
  assertEquals(result.ok, true);
  if (!result.ok) return;
  assertEquals(result.products.length, 2);
  assertEquals(result.products[0].product_line_name, "L'Oréal Paris");
  assertEquals(result.products[0].kind, "professional");
  assertEquals(result.products[0].price_gross, null);
  assertEquals(result.products[1].initial_stock, 6);
  assertEquals(result.products[1].cost_price, 4.5);
});

Deno.test("normalizeCreateProductsBatch rejects empty names and oversize batches", () => {
  assertEquals(
    normalizeCreateProductsBatch({ products: [{ name: "  " }] }).ok,
    false,
  );
  assertEquals(
    normalizeCreateProductsBatch({
      products: Array.from({ length: 51 }, (_, i) => ({ name: String(i) })),
    }).ok,
    false,
  );
});

Deno.test("partitionDuplicateProducts skips existing name+line pairs", () => {
  const { create, skipped } = partitionDuplicateProducts(
    [
      { id: "p1", name: "1.0", product_line_id: "line-1" },
      { id: "p2", name: "3.0", product_line_id: "line-1" },
    ],
    [
      {
        name: "1.0",
        sku: null,
        barcode: null,
        description: null,
        price_gross: null,
        price_net: null,
        cost_price: null,
        vat_rate: null,
        kind: "professional",
        unit_of_measure: "piece",
        content_size: null,
        product_category_id: null,
        product_line_id: "line-1",
        product_line_name: "L'Oréal Paris",
        initial_stock: null,
        supplier_id: null,
        supplier_name: null,
      },
      {
        name: "2.0",
        sku: null,
        barcode: null,
        description: null,
        price_gross: null,
        price_net: null,
        cost_price: null,
        vat_rate: null,
        kind: "professional",
        unit_of_measure: "piece",
        content_size: null,
        product_category_id: null,
        product_line_id: "line-1",
        product_line_name: "L'Oréal Paris",
        initial_stock: null,
        supplier_id: null,
        supplier_name: null,
      },
    ],
  );
  assertEquals(create.map((p) => p.name), ["2.0"]);
  assertEquals(skipped.map((s) => s.product.name), ["1.0"]);
});

Deno.test("normalizeReceiveLines validates quantities and duplicates", () => {
  const ok = normalizeReceiveLines([
    { product_id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", quantity: 2, unit_cost: 3 },
  ]);
  assertEquals(ok.ok, true);

  assertEquals(
    normalizeReceiveLines([{ product_id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", quantity: 0 }]).ok,
    false,
  );
  assertEquals(
    normalizeReceiveLines([
      { product_id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", quantity: 1 },
      { product_id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", quantity: 2 },
    ]).ok,
    false,
  );
});

Deno.test("scoreProductMatch ranks sku and branded names", () => {
  const product = {
    name: "1.0",
    sku: "LOR-1",
    barcode: null,
    product_line: { name: "L'Oréal Paris" },
  };
  assertEquals(scoreProductMatch(product, "LOR-1") >= 100, true);
  assertEquals(scoreProductMatch(product, "loreal paris 1.0") >= 80, true);
  assertEquals(scoreProductMatch(product, "shampoo") === 0, true);
});

Deno.test("friendlyCatalogError maps permission and duplicate codes", () => {
  assertEquals(
    friendlyCatalogError({ code: "42501", message: "not allowed" }, "manage products"),
    "This login cannot manage products.",
  );
  assertEquals(
    friendlyCatalogError({ code: "23505", message: "duplicate key" }),
    "That product or code already exists.",
  );
});

Deno.test("clampProductListLimit defaults to 50 and caps at 100", () => {
  assertEquals(clampProductListLimit(undefined), 50);
  assertEquals(clampProductListLimit(0), 1);
  assertEquals(clampProductListLimit(200), 100);
  assertEquals(clampProductListLimit(25), 25);
});

Deno.test("isLowStockAtLocation uses reorder point or empty stock", () => {
  assertEquals(isLowStockAtLocation(0, null), true);
  assertEquals(isLowStockAtLocation(3, null), false);
  assertEquals(isLowStockAtLocation(2, 5), true);
  assertEquals(isLowStockAtLocation(6, 5), false);
});

Deno.test("formatCatalogProductLine includes stock and optional price", () => {
  assertEquals(
    formatCatalogProductLine({
      id: "p1",
      name: "1.0",
      product_line: { name: "L'Oréal Paris" },
      kind: "professional",
      price_gross: null,
      stock: 4,
    }),
    "L'Oréal Paris · 1.0 · kind professional · stock 4\nid: p1",
  );
});

Deno.test("summarizeProductListHeader notes truncation", () => {
  assertEquals(
    summarizeProductListHeader({ shown: 50, total: 120, shopName: "Main", filterNote: "line L'Oréal Paris" }),
    "Showing 50 of 120 active products at Main · line L'Oréal Paris (ask to filter by product line or raise limit up to 100 for more).",
  );
  assertEquals(
    summarizeProductListHeader({ shown: 0, total: 0, shopName: "Main" }),
    "No active products at Main.",
  );
});
