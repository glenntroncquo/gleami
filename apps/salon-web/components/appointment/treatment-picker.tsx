"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { flushSync } from "react-dom";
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
  // The row moved to with the keys: a treatment or a variant.
  const [movedKey, setMovedKey] = useState<string | null>(null);
  const listId = useId();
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

  const reset = () => {
    setIsOpen(false);
    setQuery("");
    setMovedKey(null);
  };
  const close = () => {
    reset();
    onClose();
  };
  const choose = (treatmentId: string, variantId: string) => {
    reset();
    // This search bar goes away: carry on from the button that adds another.
    const group = containerRef.current?.closest("[data-treatments]");
    onSelect(treatmentId, variantId);
    setTimeout(() =>
      group?.querySelector<HTMLElement>("[data-add-treatment]")?.focus({ preventScroll: true }),
    );
  };

  const toggleGroup = (treatmentId: string) =>
    setOpenGroups((prev) => ({ ...prev, [treatmentId]: !prev[treatmentId] }));

  // The rows as they show, to walk through while the cursor stays in the search bar.
  const isGroupOpen = (treatmentId: string) =>
    words.length > 0 || Boolean(openGroups[treatmentId]);
  const rows = groups.flatMap(({ treatment, variants }) => [
    { key: treatment.id, choose: () => toggleGroup(treatment.id) },
    ...(isGroupOpen(treatment.id)
      ? variants.map((variant) => ({
          key: variant.id,
          choose: () => choose(treatment.id, variant.id),
        }))
      : []),
  ]);
  // A search starts on the first variant it finds.
  const activeKey = rows.some((row) => row.key === movedKey)
    ? movedKey
    : words.length > 0
      ? (groups[0]?.variants[0].id ?? null)
      : null;
  const rowId = (key: string) => `${listId}-${key}`;
  const activeId = isOpen && activeKey ? rowId(activeKey) : undefined;
  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView({ block: "nearest" });
  }, [activeId]);
  const row = (key: string, level: number) => ({
    isActive: key === activeKey,
    rowProps: {
      id: rowId(key),
      role: "treeitem",
      "aria-level": level,
      "aria-selected": key === activeKey,
      tabIndex: -1,
      onMouseDown: (event: MouseEvent) => event.preventDefault(),
    },
  });

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing || event.target !== inputRef.current) return;
    const { key } = event;
    if (key === "Escape") {
      if (isOpen) close();
      return;
    }
    const isArrow = key === "ArrowDown" || key === "ArrowUp";
    if (!isArrow && key !== "Enter" && key !== "Tab") return;
    if (key === "Tab" && !isOpen) return;
    const index = rows.findIndex((item) => item.key === activeKey);
    if (isArrow || key === "Tab") {
      const isBack = key === "ArrowUp" || (key === "Tab" && event.shiftKey);
      let next = isBack ? index - 1 : index + 1;
      if (isArrow) next = next < 0 ? rows.length - 1 : next % rows.length;
      if (key === "Tab" && !rows[next]) {
        // Past the list: fold it first, so the browser goes on to the next field.
        flushSync(reset);
        setTimeout(onClose);
        return;
      }
      if (isOpen) setMovedKey(rows[next]?.key ?? null);
    } else if (isOpen) {
      rows[index]?.choose();
    }
    event.preventDefault();
    // A popover around it would otherwise move the focus as well.
    event.stopPropagation();
    if (!isOpen) setIsOpen(true);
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
    const handleClick = (event: globalThis.MouseEvent) => {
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
        "aria-haspopup": "tree",
        "aria-controls": isOpen ? listId : undefined,
        "aria-activedescendant": activeId,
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
        setMovedKey(null);
        setIsOpen(true);
        if (isCleared) inputRef.current?.focus();
      }}
      isOpen={isOpen}
      onKeyDown={handleKeyDown}
    >
      {groups.length === 0 ? (
        <PickerEmpty>{t("followUp.noTreatments")}</PickerEmpty>
      ) : (
        <PickerList id={listId} role="tree" aria-label={t("form.treatments")}>
          {groups.map(({ treatment, variants }) => (
            <PickerGroup
              key={treatment.id}
              title={treatment.name}
              count={variants.length}
              isOpen={isGroupOpen(treatment.id)}
              onToggle={() => toggleGroup(treatment.id)}
              {...row(treatment.id, 1)}
            >
              {variants.map((variant) => (
                <PickerItem
                  key={variant.id}
                  title={variant.name}
                  subtitle={`${variant.duration_in_minutes} min`}
                  onSelect={() => choose(treatment.id, variant.id)}
                  {...row(variant.id, 2)}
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
