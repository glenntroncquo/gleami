"use client";

import { useEffect, useState } from "react";
import { RiAddLine, RiArrowDownSLine, RiCheckLine, RiSearchLine } from "@remixicon/react";
import { useTranslations } from "next-intl";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  draftLineFromProduct,
  groupProductsByLine,
  lineHasDetails,
  type FicheCatalogProduct,
} from "@/lib/fiche/draft";
import type { FicheSession, FicheSnapshot } from "@/lib/fiche/session";
import { cn } from "@/lib/utils";

const NO_LINE = "no-line";

type FicheProductPickerProps = {
  snapshot: FicheSnapshot;
  session: FicheSession;
  onClose: () => void;
};

export function FicheProductPicker({ snapshot, session, onClose }: FicheProductPickerProps) {
  const t = useTranslations("fiche");
  const { lines } = snapshot;

  useEffect(() => {
    void session.reloadCatalog();
  }, [session]);

  return (
    <section
      aria-label={t("addProducts")}
      className="overflow-hidden rounded-lg border border-gray-200"
    >
      <ProductList snapshot={snapshot} session={session} />
      <div className="flex justify-end border-t border-gray-200 bg-gray-50 p-2">
        <Button type="button" size="sm" onClick={onClose}>
          {lines.length > 0 ? t("doneWithCount", { count: lines.length }) : t("done")}
        </Button>
      </div>
    </section>
  );
}

function ProductList({ snapshot, session }: Omit<FicheProductPickerProps, "onClose">) {
  const t = useTranslations("fiche");
  const { catalog, catalogFailed, lines } = snapshot;
  const [query, setQuery] = useState("");
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  const [removing, setRemoving] = useState<FicheCatalogProduct | null>(null);

  if (!catalog) {
    return catalogFailed ? (
      <div className="flex items-center justify-between gap-3 p-3 text-sm text-gray-500">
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
      <div className="space-y-2 p-3" role="status" aria-busy="true" aria-label={t("loading")}>
        <Skeleton className="h-9 w-full" />
        <Skeleton className="h-9 w-full" />
        <Skeleton className="h-9 w-full" />
      </div>
    );
  }
  if (catalog.length === 0) {
    return (
      <div className="p-3 text-sm">
        <p className="font-medium text-gray-900">{t("noProfessionalProducts")}</p>
        <p className="text-gray-500">{t("noProfessionalProductsHint")}</p>
      </div>
    );
  }

  const searching = query.trim().length > 0;
  const groups = groupProductsByLine(catalog, query);
  const hasLines = catalog.some((product) => product.product_line?.name);
  const usedIds = new Set(lines.map((line) => line.productId));

  const toggleProduct = (product: FicheCatalogProduct) => {
    const used = lines.filter((line) => line.productId === product.id);
    if (used.length === 0) session.addLine(draftLineFromProduct(product, t("product")));
    else if (used.some(lineHasDetails)) setRemoving(product);
    else session.removeProduct(product.id);
  };

  return (
    <>
      <div className="relative border-b border-gray-200">
        <RiSearchLine
          size={16}
          className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-400"
          aria-hidden="true"
        />
        <Input
          type="search"
          autoFocus
          autoComplete="off"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.preventDefault();
          }}
          placeholder={t("searchProductPlaceholder")}
          aria-label={t("searchProductPlaceholder")}
          className="h-10 rounded-none border-0 pl-9 shadow-none focus-visible:ring-0"
        />
      </div>
      <div className="max-h-80 divide-y divide-gray-100 overflow-y-auto overscroll-contain">
        {groups.length === 0 ? (
          <p className="p-3 text-sm text-gray-500">
            {t("noSearchResults", { query: query.trim() })}
          </p>
        ) : null}
        {groups.map((group) => {
          const groupId = group.id ?? NO_LINE;
          const expanded = searching || !hasLines || openGroup === groupId;
          const usedCount = group.products.filter((product) => usedIds.has(product.id)).length;
          return (
            <div key={groupId}>
              {hasLines ? (
                <button
                  type="button"
                  aria-expanded={expanded}
                  disabled={searching}
                  onClick={() => setOpenGroup(expanded ? null : groupId)}
                  className="flex w-full items-center gap-3 px-3 py-2.5 text-left outline-none enabled:cursor-pointer enabled:hover:bg-gray-50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <span className="min-w-0 flex-1 truncate text-sm font-semibold text-gray-900">
                    {group.name ?? t("noLine")}
                  </span>
                  <span
                    className={cn("text-xs", usedCount > 0 ? "text-gray-900" : "text-gray-500")}
                  >
                    {usedCount > 0
                      ? t("lineSelectedCount", {
                          count: usedCount,
                          total: group.products.length,
                        })
                      : t("lineProductCount", { count: group.products.length })}
                  </span>
                  {searching ? null : (
                    <RiArrowDownSLine
                      size={16}
                      className={cn(
                        "shrink-0 text-gray-400 transition-transform",
                        expanded && "rotate-180",
                      )}
                      aria-hidden="true"
                    />
                  )}
                </button>
              ) : null}
              {expanded
                ? group.products.map((product) => {
                    const used = usedIds.has(product.id);
                    return (
                      <button
                        key={product.id}
                        type="button"
                        aria-pressed={used}
                        onClick={() => toggleProduct(product)}
                        className={cn(
                          "flex w-full cursor-pointer items-center gap-3 px-3 py-2 text-left text-sm text-gray-900 outline-none hover:bg-gray-50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                          hasLines && "pl-6",
                        )}
                      >
                        <span className="min-w-0 flex-1 break-words">
                          {product.name || t("product")}
                        </span>
                        {used ? (
                          <RiCheckLine
                            size={16}
                            className="shrink-0 text-emerald-600"
                            aria-hidden="true"
                          />
                        ) : (
                          <RiAddLine
                            size={16}
                            className="shrink-0 text-gray-400"
                            aria-hidden="true"
                          />
                        )}
                      </button>
                    );
                  })
                : null}
            </div>
          );
        })}
      </div>

      <AlertDialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open) setRemoving(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("removeProductTitle", { product: removing?.name ?? t("product") })}
            </AlertDialogTitle>
            <AlertDialogDescription>{t("removeProductMessage")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (removing) session.removeProduct(removing.id);
              }}
            >
              {t("removeLine")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
