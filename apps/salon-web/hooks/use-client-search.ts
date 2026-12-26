"use client";

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { createClient } from "@/lib/supabase/client";

export type ClientSearchResult = {
  id: string;
  first_name: string | null;
  last_name: string | null;
  email: string;
  rank?: number;
};

export function useClientSearch(options?: { debounceMs?: number; companyId?: string | null }) {
  const debounceMs = options?.debounceMs ?? 350;
  const companyId = options?.companyId;
  const listboxId = useId();

  const debounceTimerRef = useRef<NodeJS.Timeout | null>(null);
  // Only the newest request may write results; a slow answer for "Da" must not
  // replace the answer for "Dana".
  const requestIdRef = useRef(0);

  const [searchTerm, setSearchTerm] = useState("");
  const [results, setResultsState] = useState<ClientSearchResult[]>([]);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState(false);
  const [showDropdown, setShowDropdown] = useState(false);

  const setResults = useCallback((next: ClientSearchResult[]) => {
    setResultsState(next);
    // The best match is ready to be picked with Enter.
    setActiveIndex(next.length > 0 ? 0 : -1);
  }, []);

  const searchClients = useCallback(async (term: string) => {
    const requestId = ++requestIdRef.current;
    if (term.trim().length < 2 || !companyId) {
      setResults([]);
      setSearchError(false);
      setIsSearching(false);
      setShowDropdown(false);
      return;
    }

    setIsSearching(true);
    try {
      const supabase = createClient();
      const { data, error } = await supabase.functions.invoke("client-search", {
        body: { search_term: term.trim(), company_id: companyId },
      });
      if (requestId !== requestIdRef.current) return;

      if (error) {
        console.error("Error searching clients:", error);
        setResults([]);
        setSearchError(true);
      } else {
        setResults((data as ClientSearchResult[]) || []);
        setSearchError(false);
      }
      setShowDropdown(true);
    } catch (err) {
      if (requestId !== requestIdRef.current) return;
      console.error("Error searching clients:", err);
      setResults([]);
      setSearchError(true);
      setShowDropdown(true);
    } finally {
      if (requestId === requestIdRef.current) setIsSearching(false);
    }
  }, [companyId, setResults]);

  const handleChange = useCallback(
    (value: string) => {
      setSearchTerm(value);
      // What is listed is for the previous text, so Enter must not pick it.
      setActiveIndex(-1);

      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }

      debounceTimerRef.current = setTimeout(() => {
        void searchClients(value);
      }, debounceMs);
    },
    [debounceMs, searchClients]
  );

  const clear = useCallback(() => {
    requestIdRef.current += 1;
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    setSearchTerm("");
    setResults([]);
    setIsSearching(false);
    setSearchError(false);
    setShowDropdown(false);
  }, [setResults]);

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    };
  }, []);

  const isOpen = showDropdown && results.length > 0;
  const optionId = useCallback((index: number) => `${listboxId}-option-${index}`, [listboxId]);

  /**
   * Combobox wiring for the search input (WAI-ARIA combobox with a listbox
   * popup): focus stays in the input, arrows move the active option, Enter
   * picks it, Escape closes the list.
   */
  const getInputProps = useCallback(
    (onSelect: (client: ClientSearchResult) => void) => ({
      role: "combobox" as const,
      "aria-autocomplete": "list" as const,
      "aria-expanded": isOpen,
      "aria-controls": listboxId,
      "aria-activedescendant": isOpen && activeIndex >= 0 ? optionId(activeIndex) : undefined,
      autoComplete: "off",
      onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => {
        const count = results.length;
        switch (event.key) {
          case "ArrowDown":
            if (count === 0) return;
            event.preventDefault();
            setShowDropdown(true);
            setActiveIndex((current) => (!isOpen || current >= count - 1 ? 0 : current + 1));
            return;
          case "ArrowUp":
            if (count === 0) return;
            event.preventDefault();
            setShowDropdown(true);
            setActiveIndex((current) => (!isOpen || current <= 0 ? count - 1 : current - 1));
            return;
          case "Enter":
            if (isOpen && activeIndex >= 0 && activeIndex < count) {
              event.preventDefault();
              onSelect(results[activeIndex]);
            }
            return;
          case "Escape":
            if (showDropdown) {
              event.preventDefault();
              setShowDropdown(false);
              setActiveIndex(-1);
            }
            return;
          case "Tab":
            setShowDropdown(false);
            return;
        }
      },
    }),
    [activeIndex, isOpen, listboxId, optionId, results, showDropdown],
  );

  return {
    searchTerm,
    setSearchTerm,
    results,
    setResults,
    activeIndex,
    setActiveIndex,
    isOpen,
    listboxId,
    optionId,
    getInputProps,
    isSearching,
    searchError,
    showDropdown,
    setShowDropdown,
    handleChange,
    searchClients,
    clear,
  };
}
