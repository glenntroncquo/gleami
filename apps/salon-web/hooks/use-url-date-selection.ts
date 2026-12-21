"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";

import {
  DATE_SELECTION_PARAM,
  formatDateParam,
  parseDateParam,
  resolveDateParam,
} from "@/lib/date-selection";

type UseUrlDateSelectionOptions = {
  param?: string;
};

function writeDateParam(pathname: string, param: string, date: Date) {
  const nextValue = formatDateParam(date);
  const nextParams = new URLSearchParams(window.location.search);
  if (nextParams.get(param) === nextValue) {
    return;
  }

  nextParams.set(param, nextValue);
  const query = nextParams.toString();
  window.history.replaceState(
    window.history.state,
    "",
    query ? `${pathname}?${query}` : pathname,
  );
}

export function useUrlDateSelection(options?: UseUrlDateSelectionOptions) {
  const param = options?.param ?? DATE_SELECTION_PARAM;
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const rawValue = searchParams.get(param);
  const urlDate = useMemo(() => resolveDateParam(rawValue), [rawValue]);
  const [selectedDate, setSelectedDateState] = useState(urlDate);
  const pendingParamRef = useRef<string | null>(null);

  useEffect(() => {
    if (pendingParamRef.current) {
      if (rawValue === pendingParamRef.current) {
        pendingParamRef.current = null;
      }
      return;
    }

    setSelectedDateState((current) =>
      formatDateParam(current) === formatDateParam(urlDate) ? current : urlDate,
    );
  }, [rawValue, urlDate]);

  const setSelectedDate = useCallback(
    (date: Date) => {
      pendingParamRef.current = formatDateParam(date);
      setSelectedDateState(date);
      writeDateParam(pathname, param, date);
    },
    [param, pathname],
  );

  useEffect(() => {
    if (parseDateParam(rawValue)) {
      return;
    }
    writeDateParam(pathname, param, selectedDate);
  }, [param, pathname, rawValue, selectedDate]);

  return {
    selectedDate,
    setSelectedDate,
  };
}
