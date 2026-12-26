"use client";

import { RiArrowDownSLine } from "@remixicon/react";
import { useTranslations } from "next-intl";

import { VisitStaffSelect, VisitTreatments } from "@/components/appointment/visit-lines";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  draftMinutes,
  type FollowUpDraft,
  type FollowUpLine,
} from "@/lib/api/calendar/follow-up-placement";

/** What is being placed in the calendar; the treatments and staff can still change. */
export function PlacementBar({
  draft,
  onLinesChange,
  onCancel,
}: {
  draft: FollowUpDraft;
  onLinesChange: (lines: FollowUpLine[]) => void;
  onCancel: () => void;
}) {
  const t = useTranslations("appointments");
  const tCommon = useTranslations("common");
  const { lines, catalog } = draft;

  return (
    // Its own text must not widen the calendar on a phone.
    <div className="flex shrink-0 items-center justify-between gap-3 border-t contain-inline-size border-border/70 bg-background px-4 py-3">
      {/* Modal, so the click that closes it does not also place the visit. */}
      <Popover modal>
        <PopoverAnchor asChild>
          <div className="min-w-0">
            <p role="status" className="truncate text-sm font-semibold">
              {draft.title}
            </p>
            <PopoverTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                className="-ml-2 h-7 max-w-[calc(100%+0.5rem)] gap-1 px-2 text-xs font-normal text-muted-foreground tabular-nums"
              >
                <span className="truncate">
                  {lines.length > 0
                    ? lines.map((line) => line.service.name).join(", ")
                    : t("sheet.actions.addTreatment")}
                </span>
                {lines.length > 0 ? (
                  <span className="shrink-0">· {draftMinutes(lines, draft.length)} min</span>
                ) : null}
                <RiArrowDownSLine size={16} className="shrink-0" aria-hidden="true" />
              </Button>
            </PopoverTrigger>
          </div>
        </PopoverAnchor>
        <PopoverContent
          side="top"
          sideOffset={16}
          align="start"
          collisionPadding={12}
          aria-label={t("form.treatments")}
          className="max-h-(--radix-popover-content-available-height) w-[min(360px,calc(100vw-24px))] overflow-y-auto p-3"
          onEscapeKeyDown={(event) => {
            // The first Escape only closes the list of treatments.
            if (document.querySelector("[data-treatment-search]")) event.preventDefault();
          }}
        >
          <VisitTreatments
            id="placement-treatment"
            lines={lines}
            catalog={catalog}
            isOpenWhenEmpty
            // In the flow: below the search bar there is no room to drop over.
            dropdownClassName="static max-h-72 shadow-none"
            onChange={onLinesChange}
          />
        </PopoverContent>
      </Popover>
      <div className="flex shrink-0 items-center gap-2">
        <VisitStaffSelect
          id="placement-staff"
          // Only the photo on a phone.
          className="w-auto max-w-36 sm:max-w-60 max-sm:[&_[data-slot=select-value]_.truncate]:sr-only"
          lines={lines}
          catalog={catalog}
          onChange={onLinesChange}
        />
        <Button variant="outline" onClick={onCancel}>
          {tCommon("cancel")}
        </Button>
      </div>
    </div>
  );
}
