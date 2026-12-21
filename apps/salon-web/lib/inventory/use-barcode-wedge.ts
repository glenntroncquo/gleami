"use client";

import { useEffect, useRef } from "react";

const SCAN_GAP_MS = 80;
const MIN_SCAN_LENGTH = 4;

/**
 * Keyboard-wedge scanners type rapidly and finish with Enter.
 * Slow typing is ignored so the search field still works.
 */
export function useBarcodeWedge(
  onScan: (code: string) => void,
  enabled = true,
) {
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;

  useEffect(() => {
    if (!enabled) return;

    let buffer = "";
    let lastAt = 0;

    const onKeyDown = (event: KeyboardEvent) => {
      const now = Date.now();
      if (now - lastAt > SCAN_GAP_MS) buffer = "";
      lastAt = now;

      if (event.key === "Enter") {
        if (buffer.length >= MIN_SCAN_LENGTH) {
          event.preventDefault();
          event.stopPropagation();
          const code = buffer;
          buffer = "";
          onScanRef.current(code);
        } else {
          buffer = "";
        }
        return;
      }

      if (
        event.key.length === 1 &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey
      ) {
        buffer += event.key;
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [enabled]);
}
