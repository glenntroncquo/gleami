"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { RiAddLine, RiArchiveLine, RiCheckLine } from "@remixicon/react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { fetchBottle, toggleBottle, type Bottle } from "@/lib/fiche/queries";

type BottleOpenedProps = {
  productId: string;
  locationId: string;
  appointmentId: string;
};

/** Takes a bottle out of stock when it is opened. Nothing else on the fiche touches stock. */
export function BottleOpened({ productId, locationId, appointmentId }: BottleOpenedProps) {
  const t = useTranslations("fiche");
  const [bottle, setBottle] = useState<Bottle | null>(null);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      setBottle(await fetchBottle({ productId, locationId, appointmentId }));
    } catch (error) {
      console.error("Loading stock failed:", error);
      setFailed(true);
    }
  }, [productId, locationId, appointmentId]);

  useEffect(() => {
    void load();
  }, [load]);

  const toggle = async () => {
    if (!bottle || busy.current) return;
    busy.current = true;
    setSaving(true);
    try {
      setBottle(await toggleBottle(bottle, { locationId, appointmentId }));
    } catch (error) {
      console.error("Changing stock failed:", error);
      toast.error(t("bottle.failed"));
    } finally {
      busy.current = false;
      setSaving(false);
    }
  };

  if (failed) {
    return (
      <div className="flex items-center justify-between gap-3 text-sm text-gray-500">
        {t("bottle.loadFailed")}
        <Button type="button" variant="ghost" size="sm" onClick={() => void load()}>
          {t("retry")}
        </Button>
      </div>
    );
  }
  if (!bottle) return null;

  const opened = bottle.usageId !== null;
  return (
    <div className="flex items-center gap-3 rounded-md border border-gray-200 bg-white py-1.5 pl-3 pr-1.5">
      {opened ? (
        <RiCheckLine size={18} className="shrink-0 text-emerald-600" aria-hidden="true" />
      ) : (
        <RiArchiveLine size={18} className="shrink-0 text-gray-500" aria-hidden="true" />
      )}
      <div className="min-w-0 flex-1 text-sm" aria-live="polite">
        <div className="font-medium text-gray-900">
          {opened ? t("bottle.opened") : t("bottle.open")}
        </div>
        {bottle.onHand === null ? null : (
          <div className="text-xs text-gray-500">
            {t("bottle.left", { count: bottle.onHand })}
          </div>
        )}
      </div>
      <Button
        type="button"
        variant={opened ? "ghost" : "outline"}
        size="sm"
        disabled={saving}
        aria-label={opened ? undefined : t("bottle.open")}
        onClick={() => void toggle()}
      >
        {opened ? t("bottle.undo") : <RiAddLine aria-hidden="true" />}
      </Button>
    </div>
  );
}
