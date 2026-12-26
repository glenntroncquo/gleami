"use client";

import { createContext, useContext, useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { addMinutes, format, startOfDay } from "date-fns";
import { useTranslations } from "next-intl";

import type { CalendarEvent } from "@/components/event-calendar";
import { EndHour, StartHour, WeekCellsHeight } from "@/components/event-calendar/constants";
import {
  draftMinutes,
  linesForStaff,
  overlapsBooked,
  quarterAt,
  type FollowUpDraft,
} from "@/lib/api/calendar/follow-up-placement";
import { applyTimeOnDate } from "@/lib/api/calendar/layout-segments";
import { cn } from "@/lib/utils";

type Placement = {
  draft: FollowUpDraft;
  /** Staff who can do every treatment. */
  staffIds: string[];
  events: CalendarEvent[];
  onPlace: (start: Date, staffId: string | null) => void;
};

const PlacementContext = createContext<Placement | null>(null);

/** Whether the mouse is over a day: then only the moment under it shows. */
const PointingContext = createContext<[boolean, (isPointing: boolean) => void]>([
  false,
  () => {},
]);

export function PlacementProvider({
  value,
  children,
}: {
  value: Placement | null;
  children: ReactNode;
}) {
  const pointing = useState(false);
  const [, setIsPointing] = pointing;
  const isPlacing = value !== null;
  // Afterwards the days go away under the mouse, without it leaving them.
  useEffect(() => {
    if (!isPlacing) setIsPointing(false);
  }, [isPlacing, setIsPointing]);
  return (
    <PlacementContext.Provider value={value}>
      <PointingContext.Provider value={pointing}>{children}</PointingContext.Provider>
    </PlacementContext.Provider>
  );
}

/**
 * Where a grid that opens while picking should be, as a share of its height.
 * One that is already on screen stays where it is.
 */
export function usePlacementScrollRatio(): number | null {
  const placement = useContext(PlacementContext);
  const [time] = useState(placement?.draft.time);
  if (!time) return null;
  const [hours, minutes] = time.split(":").map(Number);
  return (hours + minutes / 60 - StartHour) / (EndHour - StartHour);
}

/**
 * Lies over a day while an appointment is being placed: shows it at its
 * real length under the pointer, and takes the click instead of what is below.
 */
export function PlacementLayer({ day, staffId = null }: { day: Date; staffId?: string | null }) {
  const placement = useContext(PlacementContext);
  const [isPointing, setIsPointing] = useContext(PointingContext);
  const t = useTranslations("appointments");
  const [hovered, setHovered] = useState<number | null>(null);
  if (!placement) return null;

  const { draft, staffIds, events, onPlace } = placement;
  const lines = linesForStaff(draft.lines, staffId, staffIds);
  if (!lines || (draft.firstDay && format(day, "yyyy-MM-dd") < draft.firstDay)) {
    return <div className="absolute inset-0 z-50 cursor-not-allowed bg-background/50" />;
  }

  const startAt = (minutes: number) => addMinutes(startOfDay(day), minutes);
  const pointerMinutes = (event: MouseEvent<HTMLElement>) =>
    quarterAt(
      event.clientY - event.currentTarget.getBoundingClientRect().top,
      WeekCellsHeight,
      StartHour,
      EndHour,
    );

  const isDraftColumn =
    draft.day === format(day, "yyyy-MM-dd") &&
    (!staffId || draft.lines[0]?.staffId === staffId);
  const start =
    hovered !== null
      ? startAt(hovered)
      : isDraftColumn && draft.time && !isPointing
        ? applyTimeOnDate(day, draft.time)
        : null;
  const minutes = draftMinutes(lines, draft.length);
  const isOverlapping = start ? overlapsBooked(start, lines, draft.length, events) : false;

  return (
    <div
      data-placement-layer
      className="absolute inset-0 z-50 cursor-pointer overflow-hidden"
      onPointerMove={(event) => {
        if (event.pointerType !== "mouse") return;
        setHovered(pointerMinutes(event));
        setIsPointing(true);
      }}
      onPointerLeave={() => {
        setHovered(null);
        setIsPointing(false);
      }}
      onClick={(event) => {
        event.stopPropagation();
        onPlace(startAt(pointerMinutes(event)), staffId);
      }}
    >
      {start ? (
        <div
          className={cn(
            "pointer-events-none absolute inset-x-0.5 overflow-hidden rounded border-2 px-1.5 py-1 text-[11px] leading-tight font-semibold tabular-nums shadow-sm",
            hovered === null && "border-dashed",
            isOverlapping
              ? "border-amber-500 bg-amber-100/90 text-amber-900"
              : "border-primary bg-primary-100/90 text-primary-900",
          )}
          style={{
            top:
              (start.getHours() + start.getMinutes() / 60 - StartHour) * WeekCellsHeight,
            height: Math.max((minutes / 60) * WeekCellsHeight, 24),
          }}
        >
          <span className="block">
            {format(start, "HH:mm")}
            {minutes > 0 ? (
              <span className="max-sm:hidden">
                {" "}
                – {format(addMinutes(start, minutes), "HH:mm")}
              </span>
            ) : null}
          </span>
          {isOverlapping ? (
            <span className="block truncate font-medium">{t("followUp.overlaps")}</span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
