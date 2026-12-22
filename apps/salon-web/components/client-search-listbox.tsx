"use client";

import { useEffect } from "react";
import { cn } from "@/lib/utils";
import type { ClientSearchResult, useClientSearch } from "@/hooks/use-client-search";

type ClientSearch = ReturnType<typeof useClientSearch>;

export function ClientSearchListbox({
  search,
  label,
  onSelect,
}: {
  search: ClientSearch;
  label: string;
  onSelect: (client: ClientSearchResult) => void;
}) {
  const { isOpen, activeIndex, optionId } = search;

  useEffect(() => {
    if (!isOpen || activeIndex < 0) return;
    document.getElementById(optionId(activeIndex))?.scrollIntoView({ block: "nearest" });
  }, [isOpen, activeIndex, optionId]);

  if (!isOpen) return null;

  return (
    <div
      id={search.listboxId}
      role="listbox"
      aria-label={label}
      className="absolute z-50 w-full mt-1 bg-white border border-gray-200 rounded-md shadow-lg max-h-60 overflow-y-auto"
    >
      {search.results.map((client, index) => {
        const name = `${client.first_name ?? ""} ${client.last_name ?? ""}`.trim();
        const active = index === activeIndex;
        return (
          <div
            key={client.id}
            id={optionId(index)}
            role="option"
            aria-selected={active}
            className={cn(
              "w-full cursor-pointer px-4 py-3 text-left border-b border-gray-100 last:border-b-0",
              active ? "bg-gray-100" : "hover:bg-gray-50",
            )}
            // Keep focus in the input so the list does not close before the click lands.
            onMouseDown={(event) => event.preventDefault()}
            onMouseEnter={() => search.setActiveIndex(index)}
            onClick={() => onSelect(client)}
          >
            <div className="font-medium text-sm">{name || client.email}</div>
            {name ? <div className="text-xs text-gray-500">{client.email}</div> : null}
          </div>
        );
      })}
    </div>
  );
}
