"use client";

import { useCallback, useEffect, useRef, useState } from "react";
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

  const debounceTimerRef = useRef<NodeJS.Timeout | null>(null);
  // Only the newest request may write results; a slow answer for "Da" must not
  // replace the answer for "Dana".
  const requestIdRef = useRef(0);

  const [searchTerm, setSearchTerm] = useState("");
  const [results, setResults] = useState<ClientSearchResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState(false);
  const [showDropdown, setShowDropdown] = useState(false);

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
  }, [companyId]);

  const handleChange = useCallback(
    (value: string) => {
      setSearchTerm(value);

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
  }, []);

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    };
  }, []);

  return {
    searchTerm,
    setSearchTerm,
    results,
    setResults,
    isSearching,
    searchError,
    showDropdown,
    setShowDropdown,
    handleChange,
    searchClients,
    clear,
  };
}
