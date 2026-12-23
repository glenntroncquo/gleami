/** Sentinel for products with no product_line_id in multi-select filters */
export const FILTER_NO_PRODUCT_LINE = "__none_line__";

/** Sentinel for products with no product_category_id in multi-select filters */
export const FILTER_NO_PRODUCT_CATEGORY = "__none_category__";

const PRODUCT_CATEGORY_KEYS = new Set([
  "conditioner",
  "gelatina",
  "hair_care_set",
  "hair_mask",
  "keratin",
  "leave_in",
  "serum",
  "shampoo",
]);

export function productCategoryLabel(
  name: string | null | undefined,
  t: (key: string) => string,
  fallback: string,
): string {
  if (!name) return fallback;
  if (PRODUCT_CATEGORY_KEYS.has(name)) {
    return t(`products.categories.${name}`);
  }
  return name;
}

const normalizeLineName = (name: string | null) =>
  (name ?? "").trim().replace(/\s+/g, " ").toLowerCase();

/** The line already using this name, ignoring case and spacing. An active one wins over a hidden one. */
export function findProductLineByName<
  T extends { name: string | null; is_active: boolean | null },
>(lines: T[], name: string): T | null {
  const matches = lines.filter(
    (line) => normalizeLineName(line.name) === normalizeLineName(name),
  );
  return matches.find((line) => line.is_active) ?? matches[0] ?? null;
}
