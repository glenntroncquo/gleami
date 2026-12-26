"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { useCalendarContext } from "./calendar-context";
import {
  addDays,
  addMonths,
  addWeeks,
  endOfWeek,
  format,
  isSameMonth,
  parseISO,
  startOfWeek,
  subMonths,
  subWeeks,
} from "date-fns";
import {
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
} from "lucide-react";
import { toast } from "sonner";

import {
  addHoursToDate,
  AgendaDaysToShow,
  AgendaView,
  CalendarDndProvider,
  CalendarEvent,
  CalendarView,
  DayView,
  EventGap,
  EventHeight,
  MonthView,
  WeekCellsHeight,
  WeekStaffView,
  WeekView,
} from "@/components/event-calendar";
import { AppointmentSheet } from "@/components/appointment-sheet";
import { WeekGridSkeleton } from "@/components/calendar/calendar-skeleton";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SidebarTrigger, useSidebar } from "@/components/ui/sidebar";
import Participants from "@/components/participants";
import { PlacementBar } from "@/components/event-calendar/placement-bar";
import { PlacementProvider } from "@/components/event-calendar/placement-layer";
import {
  linesForStaff,
  staffForLines,
  type FollowUpDraft,
  type PickInCalendarDone,
} from "@/lib/api/calendar/follow-up-placement";

export interface EventCalendarProps {
  events?: CalendarEvent[];
  onEventAdd?: (event: CalendarEvent) => void;
  onEventUpdate?: (event: CalendarEvent) => void;
  onEventDelete?: (eventId: string) => void;
  className?: string;
  initialView?: CalendarView;
  loading?: boolean;
  onRefresh?: () => void; // Optional callback to refresh calendar data
}

export function EventCalendar({
  events = [],
  onEventAdd,
  onEventUpdate,
  onEventDelete,
  className,
  initialView = "month",
  loading = false,
  onRefresh,
}: EventCalendarProps) {
  const t = useTranslations();
  // Use the shared calendar context instead of local state
  const { currentDate, setCurrentDate } = useCalendarContext();
  const [view, setView] = useState<CalendarView>(initialView);
  const [isAppointmentSheetOpen, setIsAppointmentSheetOpen] = useState(false);
  const [selectedEvent, setSelectedEvent] = useState<CalendarEvent | null>(
    null
  );
  const [sheetSessionId, setSheetSessionId] = useState(0);
  const [followUpDraft, setFollowUpDraft] = useState<FollowUpDraft | null>(null);
  // Set while an appointment is being placed; the sheet is away meanwhile.
  const [placing, setPlacing] = useState<{
    draft: FollowUpDraft;
    event: CalendarEvent;
    view: CalendarView;
    date: Date;
    /** Given by a form that stays as it is behind the calendar. */
    onDone?: PickInCalendarDone;
  } | null>(null);
  const { open } = useSidebar();

  const openAppointmentSheet = useCallback((
    event: CalendarEvent,
    draft: FollowUpDraft | null = null,
  ) => {
    setSelectedEvent(event);
    setFollowUpDraft(draft);
    setSheetSessionId((id) => id + 1);
    setIsAppointmentSheetOpen(true);
  }, []);

  const closeAppointmentSheet = useCallback(() => {
    setIsAppointmentSheetOpen(false);
  }, []);

  const startPlacing = (draft: FollowUpDraft, onDone?: PickInCalendarDone) => {
    if (!selectedEvent) return;
    setPlacing({ draft, event: selectedEvent, view, date: currentDate, onDone });
    if (!onDone) setIsAppointmentSheetOpen(false);
    setCurrentDate(parseISO(draft.day));
    setView(view === "week2" ? view : "week");
  };

  // Back to the sheet. Cancelling puts the calendar back where it was; a picked
  // time leaves it on the week it was picked in.
  const finishPlacing = useCallback(
    (draft?: FollowUpDraft, staffId: string | null = null) => {
      if (!placing) return;
      setPlacing(null);
      if (!draft) {
        setView(placing.view);
        setCurrentDate(placing.date);
      }
      if (placing.onDone) placing.onDone(draft ?? placing.draft, staffId);
      else openAppointmentSheet(placing.event, draft ?? placing.draft);
    },
    [placing, openAppointmentSheet, setCurrentDate],
  );

  const placingStaffIds = placing
    ? staffForLines(placing.draft.catalog, placing.draft.lines).map((staff) => staff.id)
    : [];

  const placeDraft = (start: Date, staffId: string | null) => {
    if (!placing) return;
    const { draft } = placing;
    finishPlacing(
      {
        ...draft,
        lines: linesForStaff(draft.lines, staffId, placingStaffIds) ?? draft.lines,
        day: format(start, "yyyy-MM-dd"),
        time: format(start, "HH:mm"),
      },
      staffId,
    );
  };

  useEffect(() => {
    if (!placing) return;
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) finishPlacing();
    };
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [placing, finishPlacing]);

  // Month and agenda have no times to click, so there the week opens first.
  const openWeekToPlace = (date: Date) => {
    setCurrentDate(date);
    setView("week");
  };

  // Add keyboard shortcuts for view switching
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Skip if user is typing in an input, textarea or contentEditable element
      // or if the appointment sheet is open
      if (
        (isAppointmentSheetOpen && !placing) ||
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        (e.target instanceof HTMLElement && e.target.isContentEditable)
      ) {
        return;
      }

      switch (e.key.toLowerCase()) {
        case "m":
          setView("month");
          break;
        case "w":
          setView("week");
          break;
        case "d":
          setView("day");
          break;
        case "a":
          setView("agenda");
          break;
      }
    };

    window.addEventListener("keydown", handleKeyDown);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isAppointmentSheetOpen, placing]);

  const handlePrevious = () => {
    if (view === "month") {
      setCurrentDate(subMonths(currentDate, 1));
    } else if (view === "week" || view === "week2") {
      setCurrentDate(subWeeks(currentDate, 1));
    } else if (view === "day") {
      setCurrentDate(addDays(currentDate, -1));
    } else if (view === "agenda") {
      // For agenda view, go back 30 days (a full month)
      setCurrentDate(addDays(currentDate, -AgendaDaysToShow));
    }
  };

  const handleNext = () => {
    if (view === "month") {
      setCurrentDate(addMonths(currentDate, 1));
    } else if (view === "week" || view === "week2") {
      setCurrentDate(addWeeks(currentDate, 1));
    } else if (view === "day") {
      setCurrentDate(addDays(currentDate, 1));
    } else if (view === "agenda") {
      // For agenda view, go forward 30 days (a full month)
      setCurrentDate(addDays(currentDate, AgendaDaysToShow));
    }
  };

  const handleToday = () => {
    setCurrentDate(new Date());
  };

  const handleEventSelect = (event: CalendarEvent) => {
    if (placing) {
      openWeekToPlace(new Date(event.start));
      return;
    }
    console.log("Event selected:", event); // Debug log
    openAppointmentSheet(event);
  };

  const handleEventCreate = (startTime: Date) => {
    if (placing) {
      openWeekToPlace(startTime);
      return;
    }
    console.log("Creating new event at:", startTime); // Debug log

    // Snap to 15-minute intervals
    const minutes = startTime.getMinutes();
    const remainder = minutes % 15;
    if (remainder !== 0) {
      if (remainder < 7.5) {
        // Round down to nearest 15 min
        startTime.setMinutes(minutes - remainder);
      } else {
        // Round up to nearest 15 min
        startTime.setMinutes(minutes + (15 - remainder));
      }
      startTime.setSeconds(0);
      startTime.setMilliseconds(0);
    }

    const newEvent: CalendarEvent = {
      id: "",
      title: "",
      start: startTime,
      end: addHoursToDate(startTime, 1),
      allDay: false,
    };
    openAppointmentSheet(newEvent);
  };

  const handleEventSave = (event: CalendarEvent) => {
    if (event.id) {
      onEventUpdate?.(event);
    } else {
      onEventAdd?.({
        ...event,
        id: Math.random().toString(36).substring(2, 11),
      });
    }
    closeAppointmentSheet();
  };

  const handleEventDelete = (eventId: string) => {
    onEventDelete?.(eventId);
    closeAppointmentSheet();
  };

  const handleEventUpdate = (updatedEvent: CalendarEvent) => {
    onEventUpdate?.(updatedEvent);

    // Show toast notification when an event is updated via drag and drop
    toast(`Event "${updatedEvent.title}" moved`, {
      description: format(new Date(updatedEvent.start), "MMM d, yyyy"),
      position: "bottom-left",
    });
  };

  const viewTitle = useMemo(() => {
    if (view === "month") {
      return format(currentDate, "MMMM yyyy");
    } else if (view === "week" || view === "week2") {
      const start = startOfWeek(currentDate, { weekStartsOn: 1 });
      const end = endOfWeek(currentDate, { weekStartsOn: 1 });
      if (isSameMonth(start, end)) {
        return format(start, "MMMM yyyy");
      } else {
        return `${format(start, "MMM")} - ${format(end, "MMM yyyy")}`;
      }
    } else if (view === "day") {
      return (
        <>
          <span className="min-sm:hidden" aria-hidden="true">
            {format(currentDate, "MMM d, yyyy")}
          </span>
          <span className="max-sm:hidden min-md:hidden" aria-hidden="true">
            {format(currentDate, "MMMM d, yyyy")}
          </span>
          <span className="max-md:hidden">
            {format(currentDate, "EEE MMMM d, yyyy")}
          </span>
        </>
      );
    } else if (view === "agenda") {
      // Show the month range for agenda view
      const start = currentDate;
      const end = addDays(currentDate, AgendaDaysToShow - 1);

      if (isSameMonth(start, end)) {
        return format(start, "MMMM yyyy");
      } else {
        return `${format(start, "MMM")} - ${format(end, "MMM yyyy")}`;
      }
    } else {
      return format(currentDate, "MMMM yyyy");
    }
  }, [currentDate, view]);

  return (
    <div
      className="flex h-full min-h-0 flex-1 flex-col"
      style={
        {
          "--event-height": `${EventHeight}px`,
          "--event-gap": `${EventGap}px`,
          "--week-cells-height": `${WeekCellsHeight}px`,
        } as React.CSSProperties
      }
    >
      <PlacementProvider
        value={
          placing
            ? {
                draft: placing.draft,
                staffIds: placingStaffIds,
                events,
                onPlace: placeDraft,
              }
            : null
        }
      >
      <CalendarDndProvider onEventUpdate={handleEventUpdate}>
        <div
          className={cn(
            "flex shrink-0 flex-col gap-2 px-3 py-3 contain-inline-size sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:px-4 sm:py-4",
            className
          )}
        >
          <div className="flex min-w-0 items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2">
              <h2 className="truncate text-xl font-semibold">{viewTitle}</h2>
            </div>
            <div className="shrink-0 sm:hidden">
              <Participants />
            </div>
          </div>
          <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
            <div className="hidden shrink-0 sm:block">
              <Participants />
            </div>
            <div className="flex shrink-0 items-center gap-0.5">
              <Button size="sm" onClick={handleToday}>
                {t("calendar.today")}
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="size-8"
                onClick={handlePrevious}
                aria-label="Previous"
              >
                <ChevronLeftIcon size={16} aria-hidden="true" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="size-8"
                onClick={handleNext}
                aria-label="Next"
              >
                <ChevronRightIcon size={16} aria-hidden="true" />
              </Button>
            </div>
            <div className="ml-auto flex min-w-0 items-center gap-1.5 sm:ml-0">
              <Button
                variant="outline"
                size="sm"
                className="min-w-0 shrink overflow-hidden px-2.5 sm:px-3"
                disabled={Boolean(placing)}
                onClick={() => {
                  openAppointmentSheet({
                    id: "",
                    title: "",
                    start: new Date(),
                    end: addHoursToDate(new Date(), 1),
                    allDay: false,
                  });
                }}
              >
                <span className="truncate">{t("calendar.newEvent")}</span>
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="sm" className="shrink-0 gap-1 px-2.5">
                    <span className="capitalize">{view === "week2" ? "Week 2" : view}</span>
                    <ChevronDownIcon
                      className="-me-0.5 opacity-60"
                      size={16}
                      aria-hidden="true"
                    />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-32">
                  <DropdownMenuItem onClick={() => setView("month")}>
                    {t("calendar.views.month")}{" "}
                    <DropdownMenuShortcut>M</DropdownMenuShortcut>
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => setView("week")}>
                    {t("calendar.views.week")}{" "}
                    <DropdownMenuShortcut>W</DropdownMenuShortcut>
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => setView("week2")}>
                    {t("calendar.views.week")} 2
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => setView("day")}>
                    {t("calendar.views.day")}{" "}
                    <DropdownMenuShortcut>D</DropdownMenuShortcut>
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => setView("agenda")}>
                    Agenda <DropdownMenuShortcut>A</DropdownMenuShortcut>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
        </div>

        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {loading && events.length === 0 ? (
            <WeekGridSkeleton />
          ) : (
            <>
              {view === "month" && (
                <MonthView
                  currentDate={currentDate}
                  events={events}
                  onEventSelect={handleEventSelect}
                  onEventCreate={handleEventCreate}
                />
              )}
              {view === "week" && (
                <WeekView
                  currentDate={currentDate}
                  events={events}
                  onEventSelect={handleEventSelect}
                  onEventCreate={handleEventCreate}
                />
              )}
              {view === "week2" && (
                <WeekStaffView
                  currentDate={currentDate}
                  events={events}
                  onEventSelect={handleEventSelect}
                  onEventCreate={handleEventCreate}
                />
              )}
              {view === "day" && (
                <DayView
                  currentDate={currentDate}
                  events={events}
                  onEventSelect={handleEventSelect}
                  onEventCreate={handleEventCreate}
                />
              )}
              {view === "agenda" && (
                <AgendaView
                  currentDate={currentDate}
                  events={events}
                  onEventSelect={handleEventSelect}
                />
              )}
            </>
          )}
        </div>

        {placing ? (
          <PlacementBar
            draft={placing.draft}
            onLinesChange={(lines) =>
              setPlacing({ ...placing, draft: { ...placing.draft, lines } })
            }
            onCancel={() => finishPlacing()}
          />
        ) : null}

        {selectedEvent ? (
          <AppointmentSheet
            key={`${selectedEvent.id || "draft"}-${selectedEvent.start.getTime()}-${sheetSessionId}`}
            event={selectedEvent}
            isOpen={isAppointmentSheetOpen}
            onClose={closeAppointmentSheet}
            onSave={handleEventSave}
            onDelete={handleEventDelete}
            onRefresh={onRefresh}
            followUpDraft={followUpDraft}
            isHidden={Boolean(placing)}
            onPickInCalendar={startPlacing}
          />
        ) : null}
      </CalendarDndProvider>
      </PlacementProvider>
    </div>
  );
}
