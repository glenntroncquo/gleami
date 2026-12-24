"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useTranslations } from "next-intl";

import {
  PickerEmpty,
  PickerGroup,
  PickerItem,
  PickerList,
  PickerSection,
  PickerSkeleton,
  ProductPicker,
} from "@/components/product-picker";
import { Button } from "@/components/ui/button";
import {
  draftLineFromProduct,
  draftLinesFromFiche,
  groupProductsByLine,
  type FicheCatalogProduct,
  type FicheDraftLine,
} from "@/lib/fiche/draft";
import type { FicheSession, FicheSnapshot } from "@/lib/fiche/session";

const RECENT_PRODUCTS = 5;
const NO_LINE = "none";

/** The product picker of the checkout, for the fiche. Any other name can be added too. */
export function FicheProductPicker({
  snapshot,
  session,
  onAdd,
  className,
  dropdownClassName,
}: {
  snapshot: FicheSnapshot;
  session: FicheSession;
  onAdd: (line: FicheDraftLine) => void;
  className?: string;
  dropdownClassName?: string;
}) {
  const t = useTranslations("fiche");
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [openLines, setOpenLines] = useState<string[]>([]);
  const { catalog, catalogFailed, lines, visits } = snapshot;

  useEffect(() => {
    void session.reloadCatalog();
  }, [session]);

  useEffect(() => {
    if (!isOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setIsOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [isOpen]);

  const search = query.trim();
  const products = catalog ?? [];
  const available = products.filter(
    (product) => !lines.some((line) => line.productId === product.id),
  );
  const groups = groupProductsByLine(available, search).map((group) => ({
    ...group,
    products: group.products.toSorted((a, b) =>
      (a.name ?? "").localeCompare(b.name ?? "", undefined, { numeric: true }),
    ),
  }));
  // Without product lines there is nothing to fold.
  const isFoldable = groups.some((group) => group.id !== null);
  // What the client had before, most recent first.
  const recent = search
    ? []
    : [
        ...new Set(
          visits.flatMap((visit) => draftLinesFromFiche(visit.fiche).map((line) => line.productId)),
        ),
      ]
        .flatMap((id) => available.find((product) => product.id === id) ?? [])
        .slice(0, RECENT_PRODUCTS);
  const canAddOwn =
    search !== "" &&
    !products.some((product) => product.name?.trim().toLowerCase() === search.toLowerCase());

  const add = (line: FicheDraftLine) => {
    setQuery("");
    setIsOpen(false);
    onAdd(line);
  };
  const addOwn = () =>
    add({
      productId: null,
      productName: search,
      productLine: null,
      specification: "",
      quantity: "",
      unit: "",
      note: "",
    });
  const item = (product: FicheCatalogProduct) => {
    const line = draftLineFromProduct(product, t("product"));
    return <PickerItem key={product.id} title={line.productName} onSelect={() => add(line)} />;
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape" && isOpen) {
      // The sheet around it leaves this Escape alone (data-fiche-search).
      setIsOpen(false);
      inputRef.current?.focus();
    } else if (event.key === "Enter" && event.target === inputRef.current) {
      event.preventDefault();
      const first = groups[0]?.products[0];
      if (!search) setIsOpen(true);
      else if (first) add(draftLineFromProduct(first, t("product")));
      else if (canAddOwn && catalog) addOwn();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!isOpen) {
        setIsOpen(true);
        return;
      }
      const rows = [
        inputRef.current,
        ...event.currentTarget.querySelectorAll<HTMLElement>(
          "[data-slot=collapsible-content] button",
        ),
      ];
      const index = rows.indexOf(event.target as HTMLInputElement);
      const step = event.key === "ArrowDown" ? 1 : -1;
      rows[(index + step + rows.length) % rows.length]?.focus();
    }
  };

  return (
    <ProductPicker
      ref={containerRef}
      inputRef={inputRef}
      data-fiche-search={isOpen ? "" : undefined}
      className={className}
      dropdownClassName={dropdownClassName}
      placeholder={t("searchProductPlaceholder")}
      addLabel={t("addProduct")}
      query={query}
      onQueryChange={(next, isCleared) => {
        setQuery(next);
        setIsOpen(true);
        if (isCleared) inputRef.current?.focus();
      }}
      isOpen={isOpen}
      onToggle={() => {
        setIsOpen(!isOpen);
        if (!isOpen) inputRef.current?.focus();
      }}
      onKeyDown={onKeyDown}
    >
      {!catalog ? (
        catalogFailed ? (
          <div className="flex items-center justify-between gap-3 text-sm">
            {t("productsFailed")}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void session.reloadCatalog()}
            >
              {t("retry")}
            </Button>
          </div>
        ) : (
          <PickerSkeleton />
        )
      ) : groups.length === 0 && !canAddOwn ? (
        <PickerEmpty>{t("noProducts")}</PickerEmpty>
      ) : (
        <PickerList>
          {recent.length > 0 ? (
            <PickerSection title={t("recent")}>{recent.map(item)}</PickerSection>
          ) : null}
          {groups.map((group) => {
            const id = group.id ?? NO_LINE;
            if (!isFoldable) {
              return (
                <div key={id} className="divide-y">
                  {group.products.map(item)}
                </div>
              );
            }
            return (
              <PickerGroup
                key={id}
                title={group.name ?? t("noLine")}
                count={group.products.length}
                // A search opens every line it finds something in.
                isOpen={search !== "" || openLines.includes(id)}
                onToggle={() =>
                  setOpenLines((open) =>
                    open.includes(id) ? open.filter((line) => line !== id) : [...open, id],
                  )
                }
              >
                {group.products.map(item)}
              </PickerGroup>
            );
          })}
          {canAddOwn ? (
            <PickerItem title={t("addCustom", { name: search })} onSelect={addOwn} />
          ) : null}
        </PickerList>
      )}
    </ProductPicker>
  );
}
