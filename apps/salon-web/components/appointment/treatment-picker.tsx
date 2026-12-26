"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";

import {
  PickerEmpty,
  PickerGroup,
  PickerItem,
  PickerList,
  ProductPicker,
} from "@/components/product-picker";
import { cn } from "@/lib/utils";

type Variant = {
  id: string;
  name: string;
  price: number;
  duration_in_minutes: number;
};
type Treatment = { id: string; name: string; service_variant: Variant[] };

/** Search bar with the treatments below it, each folding open to its variants. */
export function TreatmentPicker({
  inputId,
  treatments,
  selectedTreatmentId,
  defaultOpen,
  isInvalid,
  describedBy,
  className,
  dropdownClassName,
  onSelect,
  onClose,
}: {
  inputId: string;
  treatments: Treatment[];
  selectedTreatmentId?: string;
  defaultOpen: boolean;
  isInvalid: boolean;
  describedBy?: string;
  className?: string;
  dropdownClassName?: string;
  onSelect: (treatmentId: string, variantId: string) => void;
  /** The list closed without a choice. */
  onClose: () => void;
}) {
  const t = useTranslations("appointments");
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const [query, setQuery] = useState("");
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>(
    selectedTreatmentId ? { [selectedTreatmentId]: true } : {},
  );

  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const groups = treatments
    .map((treatment) => ({
      treatment,
      variants: treatment.service_variant.filter((variant) => {
        const text = `${treatment.name} ${variant.name}`.toLowerCase();
        return words.every((word) => text.includes(word));
      }),
    }))
    .filter(({ variants }) => variants.length > 0)
    .sort((a, b) =>
      a.treatment.name.localeCompare(b.treatment.name, undefined, {
        sensitivity: "base",
      }),
    );

  const close = () => {
    setIsOpen(false);
    setQuery("");
    onClose();
  };
  const closeRef = useRef(close);
  useEffect(() => {
    closeRef.current = close;
  });

  useEffect(() => {
    if (!isOpen) return;
    inputRef.current?.focus();
    // On click, not on press: closing moves the form, which would shift what
    // was pressed away from under the pointer.
    const handleClick = (event: MouseEvent) => {
      if (event.target instanceof Node && !containerRef.current?.contains(event.target)) {
        closeRef.current();
      }
    };
    document.addEventListener("click", handleClick, true);
    return () => document.removeEventListener("click", handleClick, true);
  }, [isOpen]);

  return (
    <ProductPicker
      ref={containerRef}
      inputRef={inputRef}
      inputProps={{
        id: inputId,
        "aria-invalid": isInvalid,
        "aria-describedby": describedBy,
        "aria-expanded": isOpen,
        role: "combobox",
        onClick: () => setIsOpen(true),
      }}
      data-treatment-search={isOpen ? "" : undefined}
      className={className}
      dropdownClassName={cn("mt-1 rounded-lg border", dropdownClassName)}
      placeholder={t("followUp.searchTreatment")}
      query={query}
      onQueryChange={(value, isCleared) => {
        setQuery(value);
        setIsOpen(true);
        if (isCleared) inputRef.current?.focus();
      }}
      isOpen={isOpen}
      onKeyDown={(event) => {
        if (event.key === "Escape" && isOpen) close();
        if (event.key === "ArrowDown") setIsOpen(true);
      }}
    >
      {groups.length === 0 ? (
        <PickerEmpty>{t("followUp.noTreatments")}</PickerEmpty>
      ) : (
        <PickerList>
          {groups.map(({ treatment, variants }) => (
            <PickerGroup
              key={treatment.id}
              title={treatment.name}
              count={variants.length}
              isOpen={words.length > 0 || Boolean(openGroups[treatment.id])}
              onToggle={() =>
                setOpenGroups((prev) => ({
                  ...prev,
                  [treatment.id]: !prev[treatment.id],
                }))
              }
            >
              {variants.map((variant) => (
                <PickerItem
                  key={variant.id}
                  title={variant.name}
                  subtitle={`${variant.duration_in_minutes} min`}
                  onSelect={() => {
                    setIsOpen(false);
                    setQuery("");
                    onSelect(treatment.id, variant.id);
                  }}
                >
                  <div className="text-sm font-semibold text-primary tabular-nums shrink-0">
                    €{Number(variant.price || 0).toFixed(2)}
                  </div>
                </PickerItem>
              ))}
            </PickerGroup>
          ))}
        </PickerList>
      )}
    </ProductPicker>
  );
}
