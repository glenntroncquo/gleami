export type FicheContentLine = {
  id?: string;
  product_id: string | null;
  product_name: string;
  specification: string | null;
  quantity: number | null;
  unit: string | null;
  note: string | null;
  sort_order: number;
  product?: { product_line: { name: string | null } | null } | null;
};

export type FicheContent = {
  notes: string | null;
  lines: FicheContentLine[];
};

export type FicheDraftLine = {
  productId: string | null;
  productName: string;
  /** Name of the product's line. Shown only, never saved. */
  productLine: string | null;
  specification: string;
  quantity: string;
  unit: string;
  note: string;
};

export type FicheCatalogProduct = {
  id: string;
  name: string | null;
  product_line: { id: string; name: string | null } | null;
  unit_of_measure: string | null;
};

export type ProductLineGroup = {
  /** Null for products without a line. */
  id: string | null;
  name: string | null;
  products: FicheCatalogProduct[];
};

/** Accepts a comma or a point. Null when there is no usable amount. */
export function parseQuantity(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed.replace(",", "."));
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

/** Keeps digits and the first decimal separator while someone types. */
export function cleanQuantityInput(value: string): string {
  const [whole, ...decimals] = value.replace(/[^0-9.,]/g, "").split(/(?=[.,])/);
  if (decimals.length === 0) return whole ?? "";
  return `${whole}${decimals[0]}${decimals
    .slice(1)
    .map((part) => part.slice(1))
    .join("")}`;
}

export function draftLinesFromFiche(fiche: FicheContent | null): FicheDraftLine[] {
  return (fiche?.lines ?? []).map((line) => ({
    productId: line.product_id,
    productName: line.product_name,
    productLine: line.product?.product_line?.name ?? null,
    specification: line.specification ?? "",
    quantity: line.quantity == null ? "" : String(line.quantity),
    unit: line.unit ?? "",
    note: line.note ?? "",
  }));
}

export function draftLineFromProduct(
  product: FicheCatalogProduct,
  unnamed: string,
): FicheDraftLine {
  const unit = product.unit_of_measure;
  return {
    productId: product.id,
    productName: product.name?.trim() || unnamed,
    productLine: product.product_line?.name ?? null,
    specification: "",
    quantity: "",
    // "piece" is the catalog default, so it says nothing about how the product is dosed.
    unit: unit === "ml" || unit === "g" ? unit : "",
    note: "",
  };
}

export function formatAmount(line: Pick<FicheDraftLine, "quantity" | "unit">): string {
  const quantity = line.quantity.trim();
  return quantity ? [quantity, line.unit.trim()].filter(Boolean).join(" ") : "";
}

export function formatFormula(
  line: Pick<FicheDraftLine, "specification" | "note">,
): string {
  return [line.specification.trim(), line.note.trim()].filter(Boolean).join(" · ");
}

export function sameProduct(
  a: Pick<FicheDraftLine, "productId" | "productName">,
  b: Pick<FicheDraftLine, "productId" | "productName">,
): boolean {
  return a.productId || b.productId
    ? a.productId === b.productId
    : a.productName === b.productName;
}

export function hasSameFormula(
  lines: FicheDraftLine[],
  candidate: FicheDraftLine,
): boolean {
  return lines.some(
    (line) =>
      sameProduct(line, candidate) &&
      line.specification.trim() === candidate.specification.trim(),
  );
}

export function lineHasDetails(line: FicheDraftLine): boolean {
  return Boolean(line.specification.trim() || line.quantity.trim() || line.note.trim());
}

/** Catalog grouped by product line, products without a line last. */
export function groupProductsByLine(
  products: FicheCatalogProduct[],
  query = "",
): ProductLineGroup[] {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const groups = new Map<string | null, ProductLineGroup>();
  for (const product of products) {
    const text = `${product.product_line?.name ?? ""} ${product.name ?? ""}`.toLowerCase();
    if (!terms.every((term) => text.includes(term))) continue;
    const id = product.product_line?.name ? product.product_line.id : null;
    const group = groups.get(id) ?? {
      id,
      name: id ? (product.product_line?.name ?? null) : null,
      products: [],
    };
    group.products.push(product);
    groups.set(id, group);
  }
  return [...groups.values()].sort((a, b) => {
    if (a.id === null || b.id === null) return a.id === b.id ? 0 : a.id === null ? 1 : -1;
    return (a.name ?? "").localeCompare(b.name ?? "");
  });
}
