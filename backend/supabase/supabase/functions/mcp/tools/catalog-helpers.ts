import type { DbError } from "../db.ts";

export type ProductKind = "retail" | "professional" | "both";
export type ProductUnit = "piece" | "ml" | "g";

export type CreateProductItemInput = {
  name: string;
  sku?: string | null;
  barcode?: string | null;
  description?: string | null;
  price_gross?: number | null;
  price_net?: number | null;
  cost_price?: number | null;
  vat_rate?: number | null;
  kind?: ProductKind;
  unit_of_measure?: ProductUnit;
  content_size?: number | null;
  product_category_id?: string | null;
  product_line_id?: string | null;
  product_line_name?: string | null;
  initial_stock?: number | null;
  supplier_id?: string | null;
  supplier_name?: string | null;
};

export type CreateProductsBatchInput = {
  products: CreateProductItemInput[];
  product_line_id?: string | null;
  product_line_name?: string | null;
  product_category_id?: string | null;
  kind?: ProductKind;
  unit_of_measure?: ProductUnit;
  content_size?: number | null;
  vat_rate?: number | null;
  location_id?: string;
  supplier_id?: string | null;
  supplier_name?: string | null;
};

export type NormalizedCreateProduct = {
  name: string;
  sku: string | null;
  barcode: string | null;
  description: string | null;
  price_gross: number | null;
  price_net: number | null;
  cost_price: number | null;
  vat_rate: number | null;
  kind: ProductKind;
  unit_of_measure: ProductUnit;
  content_size: number | null;
  product_category_id: string | null;
  product_line_id: string | null;
  product_line_name: string | null;
  initial_stock: number | null;
  supplier_id: string | null;
  supplier_name: string | null;
};

export type ReceiveStockLineInput = {
  product_id: string;
  quantity: number;
  unit_cost?: number | null;
};

const APOSTROPHE_CHARS = /['\u2018\u2019\u201B\u2032\u0060\u00B4\u02BC\u02B9]/g;

/** Collapse spacing and drop apostrophes so "L'Oréal" ≈ "Loreal" ≈ "l’oréal". */
export function normalizeCatalogName(value: string | null | undefined): string {
  return (value ?? "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(APOSTROPHE_CHARS, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export function namesMatch(
  left: string | null | undefined,
  right: string | null | undefined,
): boolean {
  const a = normalizeCatalogName(left);
  const b = normalizeCatalogName(right);
  return a.length > 0 && a === b;
}

/** Active line wins over a soft-hidden one when names match (case/apostrophe-insensitive). */
export function findLineByName<T extends { name: string | null; is_active?: boolean | null }>(
  lines: T[],
  name: string,
): T | null {
  const matches = lines.filter((line) => namesMatch(line.name, name));
  return matches.find((line) => line.is_active !== false) ?? matches[0] ?? null;
}

export function findSupplierByName<T extends { name: string | null }>(
  suppliers: T[],
  name: string,
): T | null {
  return suppliers.find((supplier) => namesMatch(supplier.name, name)) ?? null;
}

/**
 * Build ilike patterns that keep matching names with apostrophes.
 * User-typed `%` `_` `,` are stripped so PostgREST `.or()` stays valid.
 * Apostrophes become `_` (one-char LIKE wildcard) so "L'Oréal" still hits stored "L'Oréal".
 */
export function buildSearchPatterns(query: string): string[] {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];

  // Strip reserved LIKE / filter chars first; keep apostrophes for the next step.
  const safe = trimmed.replace(/[%_,]/g, " ").replace(/\s+/g, " ").trim();
  if (safe.length < 2) return [];

  const withWildcardApos = safe.replace(APOSTROPHE_CHARS, "_");
  const withoutApos = safe.replace(APOSTROPHE_CHARS, "");
  const spacedApos = safe.replace(APOSTROPHE_CHARS, " ").replace(/\s+/g, " ").trim();

  return [...new Set([withWildcardApos, withoutApos, spacedApos].filter((token) => token.length >= 2))]
    .map((token) => `%${token}%`);
}

/** Quote a PostgREST filter value when it contains reserved characters. */
export function quoteFilterValue(value: string): string {
  if (/[",.()\s:]/.test(value) || value.includes("'") || value.includes("_") || value.includes("%")) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function buildProductSearchOrFilter(patterns: string[], brandIds: string[]): string {
  const parts: string[] = [];
  for (const pattern of patterns) {
    const quoted = quoteFilterValue(pattern);
    parts.push(`name.ilike.${quoted}`);
    parts.push(`sku.ilike.${quoted}`);
    parts.push(`barcode.ilike.${quoted}`);
  }
  if (brandIds.length > 0) {
    parts.push(`product_line_id.in.(${brandIds.join(",")})`);
  }
  return parts.join(",");
}

export function buildBrandSearchOrFilter(patterns: string[]): string {
  return patterns.map((pattern) => `name.ilike.${quoteFilterValue(pattern)}`).join(",");
}

export function normalizeCreateProductsBatch(
  input: CreateProductsBatchInput,
): { ok: true; products: NormalizedCreateProduct[] } | { ok: false; error: string } {
  if (!input.products?.length) {
    return { ok: false, error: "Pass at least one product in products[]." };
  }
  if (input.products.length > 50) {
    return { ok: false, error: "Pass at most 50 products at a time." };
  }

  const defaults = {
    product_line_id: input.product_line_id?.trim() || null,
    product_line_name: input.product_line_name?.trim() || null,
    product_category_id: input.product_category_id?.trim() || null,
    kind: input.kind ?? ("professional" as ProductKind),
    unit_of_measure: input.unit_of_measure ?? ("piece" as ProductUnit),
    content_size: input.content_size ?? null,
    vat_rate: input.vat_rate ?? null,
    supplier_id: input.supplier_id?.trim() || null,
    supplier_name: input.supplier_name?.trim() || null,
  };

  const products: NormalizedCreateProduct[] = [];
  const seenInBatch = new Set<string>();

  for (const [index, raw] of input.products.entries()) {
    const name = (raw.name ?? "").trim();
    if (!name) {
      return { ok: false, error: `Product ${index + 1} needs a name.` };
    }
    if (raw.initial_stock != null && !(raw.initial_stock > 0)) {
      return { ok: false, error: `Product "${name}" initial_stock must be greater than 0 when set.` };
    }

    const product_line_id = raw.product_line_id?.trim() || defaults.product_line_id;
    const product_line_name = raw.product_line_name?.trim() || defaults.product_line_name;
    const batchKey = `${normalizeCatalogName(product_line_id || product_line_name || "")}::${normalizeCatalogName(name)}`;
    if (seenInBatch.has(batchKey)) {
      return {
        ok: false,
        error: `Product "${name}" appears more than once in this batch under the same product line.`,
      };
    }
    seenInBatch.add(batchKey);

    products.push({
      name,
      sku: raw.sku?.trim() || null,
      barcode: raw.barcode?.trim() || null,
      description: raw.description?.trim() || null,
      price_gross: raw.price_gross ?? null,
      price_net: raw.price_net ?? null,
      cost_price: raw.cost_price ?? null,
      vat_rate: raw.vat_rate ?? defaults.vat_rate,
      kind: raw.kind ?? defaults.kind,
      unit_of_measure: raw.unit_of_measure ?? defaults.unit_of_measure,
      content_size: raw.content_size ?? defaults.content_size,
      product_category_id: raw.product_category_id?.trim() || defaults.product_category_id,
      product_line_id,
      product_line_name,
      initial_stock: raw.initial_stock ?? null,
      supplier_id: raw.supplier_id?.trim() || defaults.supplier_id,
      supplier_name: raw.supplier_name?.trim() || defaults.supplier_name,
    });
  }

  return { ok: true, products };
}

export function partitionDuplicateProducts<T extends { name: string | null; product_line_id?: string | null }>(
  existing: T[],
  candidates: NormalizedCreateProduct[],
): { create: NormalizedCreateProduct[]; skipped: Array<{ product: NormalizedCreateProduct; existing: T }> } {
  const create: NormalizedCreateProduct[] = [];
  const skipped: Array<{ product: NormalizedCreateProduct; existing: T }> = [];

  for (const product of candidates) {
    const match = existing.find((row) =>
      namesMatch(row.name, product.name) &&
      (
        (product.product_line_id && row.product_line_id === product.product_line_id) ||
        (!product.product_line_id && !row.product_line_id)
      )
    );
    if (match) skipped.push({ product, existing: match });
    else create.push(product);
  }

  return { create, skipped };
}

export function normalizeReceiveLines(
  lines: ReceiveStockLineInput[],
): { ok: true; lines: Array<{ product_id: string; quantity: number; unit_cost: number | null }> } | { ok: false; error: string } {
  if (!lines?.length) {
    return { ok: false, error: "Pass at least one receipt line in lines[]." };
  }
  if (lines.length > 100) {
    return { ok: false, error: "Pass at most 100 receipt lines at a time." };
  }

  const normalized = [];
  const seen = new Set<string>();
  for (const [index, line] of lines.entries()) {
    const productId = line.product_id?.trim();
    if (!productId) {
      return { ok: false, error: `Line ${index + 1} needs product_id.` };
    }
    if (!(line.quantity > 0)) {
      return { ok: false, error: `Line ${index + 1} quantity must be greater than 0.` };
    }
    if (line.unit_cost != null && !(line.unit_cost >= 0)) {
      return { ok: false, error: `Line ${index + 1} unit_cost cannot be negative.` };
    }
    if (seen.has(productId)) {
      return {
        ok: false,
        error: `Product ${productId} appears more than once. Merge quantities into one line.`,
      };
    }
    seen.add(productId);
    normalized.push({
      product_id: productId,
      quantity: line.quantity,
      unit_cost: line.unit_cost ?? null,
    });
  }
  return { ok: true, lines: normalized };
}

/** Score how well a catalog product matches an invoice-style query (higher is better). */
export function scoreProductMatch(
  product: {
    name: string | null;
    sku?: string | null;
    barcode?: string | null;
    product_line?: { name: string | null } | null;
  },
  query: string,
): number {
  const q = normalizeCatalogName(query);
  if (!q) return 0;
  const name = normalizeCatalogName(product.name);
  const brand = normalizeCatalogName(product.product_line?.name);
  const sku = normalizeCatalogName(product.sku);
  const barcode = normalizeCatalogName(product.barcode);
  const branded = brand ? `${brand} ${name}` : name;

  if (sku && sku === q) return 100;
  if (barcode && barcode === q) return 100;
  if (name === q || branded === q) return 90;
  if (name.startsWith(q) || branded.startsWith(q)) return 70;
  if (name.includes(q) || branded.includes(q) || sku.includes(q) || barcode.includes(q)) return 50;
  // Query like "loreal paris 1.0" vs product name "1.0" under brand "L'Oréal Paris"
  if (brand && name && q.includes(brand) && q.includes(name)) return 80;
  return 0;
}

export function friendlyCatalogError(error: DbError, action = "update the catalog"): string {
  const message = error.message || "";
  const code = error.code || "";
  if (code === "42501" || /not allowed/i.test(message)) {
    return `This login cannot ${action}.`;
  }
  if (code === "23505" || /duplicate/i.test(message)) {
    return "That product or code already exists.";
  }
  return message || `Could not ${action}.`;
}

export function clampProductListLimit(
  limit: number | undefined,
  fallback = 50,
  max = 100,
): number {
  if (limit == null || !Number.isFinite(limit)) return fallback;
  return Math.min(max, Math.max(1, Math.floor(limit)));
}

/** True when available stock is at or below the reorder point (or empty when no reorder is set). */
export function isLowStockAtLocation(
  onHand: number,
  reorderPoint: number | null | undefined,
  committed = 0,
): boolean {
  const available = onHand - committed;
  const threshold = reorderPoint == null ? 0 : reorderPoint;
  return available <= threshold;
}

export function formatCatalogProductLine(opts: {
  id: string;
  name: string | null;
  product_line?: { name: string | null } | null;
  kind?: string | null;
  price_gross?: number | null;
  sku?: string | null;
  barcode?: string | null;
  stock: number;
  includeCodes?: boolean;
}): string {
  const brand = opts.product_line?.name?.trim();
  const name = (opts.name ?? "").trim() || "Product";
  const label = brand ? `${brand} · ${name}` : name;
  const meta = [
    opts.kind ? `kind ${opts.kind}` : null,
    opts.price_gross != null ? `price ${opts.price_gross}` : null,
    opts.includeCodes && opts.sku ? `sku ${opts.sku}` : null,
    opts.includeCodes && opts.barcode ? `barcode ${opts.barcode}` : null,
  ].filter(Boolean);
  const metaText = meta.length ? ` · ${meta.join(" · ")}` : "";
  return `${label}${metaText} · stock ${opts.stock}\nid: ${opts.id}`;
}

export function summarizeProductListHeader(opts: {
  shown: number;
  total: number;
  shopName: string;
  filterNote?: string | null;
}): string {
  const scope = opts.filterNote?.trim() ? ` · ${opts.filterNote.trim()}` : "";
  if (opts.total === 0) {
    return `No active products at ${opts.shopName}${scope}.`;
  }
  if (opts.shown < opts.total) {
    return `Showing ${opts.shown} of ${opts.total} active products at ${opts.shopName}${scope} (ask to filter by product line or raise limit up to 100 for more).`;
  }
  return `${opts.total} active product${opts.total === 1 ? "" : "s"} at ${opts.shopName}${scope}.`;
}
