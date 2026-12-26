"use client";

import { useLayoutEffect, useMemo, useRef } from "react";
import {
  addDays,
  addHours,
  eachDayOfInterval,
  eachHourOfInterval,
  endOfWeek,
  format,
  getWeek,
  isSameDay,
  isToday,
  startOfDay,
  startOfWeek,
} from "date-fns";

import { useCurrentTimeIndicator, type CalendarEvent } from "@/components/event-calendar";
import { useCalendarContext } from "@/components/event-calendar/calendar-context";
import { centerTimeInScroller } from "@/components/event-calendar/center-time";
import { EndHour, StartHour } from "@/components/event-calendar/constants";
import {
  laneCount,
  StaffColumn,
  staffInitials,
  staffPhoto,
} from "@/components/event-calendar/day-staff-column";
import { useStaffAvailability } from "@/components/event-calendar/hooks/use-staff-availability";
import { usePlacementScrollRatio } from "@/components/event-calendar/placement-layer";
import type { Staff } from "@/components/participants";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { useLocaleAwareDateFormat } from "@/lib/date-utils";
import { cn } from "@/lib/utils";

const GUTTER_REM = 2.75;
/** Narrower than this and a visit can no longer be read; the week scrolls instead. */
const MIN_LANE_REM = 6;
const MAX_LANES = 3;

interface WeekStaffViewProps {
  currentDate: Date;
  events: CalendarEvent[];
  onEventSelect: (event: CalendarEvent) => void;
  onEventCreate: (startTime: Date) => void;
}

/** Experiment: the week, with every day divided over the selected staff. */
export function WeekStaffView({
  currentDate,
  events,
  onEventSelect,
  onEventCreate,
}: WeekStaffViewProps) {
  const formatDate = useLocaleAwareDateFormat();
  const { visibleStaff, staff } = useCalendarContext();
  const scrollRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const didScrollToNow = useRef(false);

  const days = useMemo(
    () =>
      eachDayOfInterval({
        start: startOfWeek(currentDate, { weekStartsOn: 1 }),
        end: endOfWeek(currentDate, { weekStartsOn: 1 }),
      }),
    [currentDate],
  );
  const hours = useMemo(() => {
    const dayStart = startOfDay(currentDate);
    return eachHourOfInterval({
      start: addHours(dayStart, StartHour),
      end: addHours(dayStart, EndHour - 1),
    });
  }, [currentDate]);

  const shown = staff.filter(
    (member) => visibleStaff.length === 0 || visibleStaff.includes(member.id),
  );
  const members: Array<Staff | null> = shown.length > 0 ? shown : [null];
  // Every visit ever is in `events`: narrow it to this week once.
  const weekEvents = useMemo(() => {
    const from = days[0];
    const to = addDays(from, 7);
    return events.filter((event) => {
      const start = new Date(event.start);
      return start >= from && start < to;
    });
  }, [events, days]);
  const eventsOf = (member: Staff | null, day: Date) =>
    weekEvents.filter(
      (event) =>
        (!member || event.staff?.id === member.id) &&
        isSameDay(new Date(event.start), day),
    );
  // Someone with visits side by side that day gets a wider column.
  const lanes = days.map((day) =>
    members.map((member) => Math.min(laneCount(eventsOf(member, day), day), MAX_LANES)),
  );
  const dayLanes = lanes.map((counts) => counts.reduce((sum, count) => sum + count, 0));
  const totalLanes = dayLanes.reduce((sum, count) => sum + count, 0);
  const gridTemplateColumns = [
    `${GUTTER_REM}rem`,
    ...lanes.flat().map((count) => `minmax(0, ${count}fr)`),
  ].join(" ");
  // The placing is spelled out, so a cell can never slide into another's spot.
  const columnOf = (dayIndex: number, index: number) =>
    2 + dayIndex * members.length + index;

  const { currentTimePosition, currentTimeVisible } = useCurrentTimeIndicator(
    currentDate,
    "week",
  );
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    const grid = gridRef.current;
    if (!scroller || !grid || !currentTimeVisible || didScrollToNow.current) return;
    centerTimeInScroller(
      scroller,
      grid,
      currentTimePosition / 100,
      headerRef.current?.offsetHeight,
    );
    didScrollToNow.current = true;
  }, [currentTimePosition, currentTimeVisible]);

  const placementRatio = usePlacementScrollRatio();
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    const grid = gridRef.current;
    if (!scroller || !grid || placementRatio === null) return;
    centerTimeInScroller(scroller, grid, placementRatio, headerRef.current?.offsetHeight);
  }, [placementRatio]);

  // The week is wider than the screen with more staff: start at the current day.
  const dayIndex = days.findIndex((day) => isSameDay(day, currentDate));
  const lanesBefore = dayLanes.slice(0, dayIndex).reduce((sum, count) => sum + count, 0);
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    const grid = gridRef.current;
    const gutter = grid?.firstElementChild;
    if (!scroller || !grid || !(gutter instanceof HTMLElement)) return;
    scroller.scrollLeft =
      ((grid.offsetWidth - gutter.offsetWidth) * lanesBefore) / totalLanes;
  }, [days, lanesBefore, totalLanes]);

  return (
    <div data-slot="week-staff-view" className="flex h-full min-h-0 flex-col">
      {/* The width of the columns must scroll here, not widen the page. */}
      <div
        ref={scrollRef}
        className="min-h-0 flex-1 overflow-auto"
        // A layer of its own: Safari otherwise draws the scrollbar under the columns.
        style={{ contain: "inline-size", isolation: "isolate" }}
      >
        <div style={{ minWidth: `${GUTTER_REM + totalLanes * MIN_LANE_REM}rem` }}>
          <div
            ref={headerRef}
            className="sticky top-0 z-30 grid border-b border-border/70 bg-background"
            style={{ gridTemplateColumns }}
          >
            <div
              style={{ gridRow: "1 / 3", gridColumn: 1 }}
              className="sticky left-0 z-40 flex items-end justify-center border-r border-border/70 bg-background pb-2 text-[10px] font-medium tabular-nums text-muted-foreground"
            >
              W{getWeek(currentDate, { weekStartsOn: 1 })}
            </div>
            {days.map((day, dayIndex) => (
              <div
                key={day.toString()}
                className="flex h-10 items-center border-r border-b border-border border-b-border/70 data-today:bg-accent/50"
                style={{
                  gridRow: 1,
                  gridColumn: `${columnOf(dayIndex, 0)} / span ${members.length}`,
                }}
                data-today={isToday(day) || undefined}
              >
                {/* Stays in view while its day scrolls past. */}
                <div
                  style={{ left: `${GUTTER_REM}rem` }}
                  className="sticky mx-auto flex items-center gap-1.5 px-2"
                >
                  <span className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                    {formatDate(day, "EEE")}
                  </span>
                  <span
                    className={cn(
                      "flex size-7 items-center justify-center rounded-full text-xs tabular-nums",
                      isToday(day)
                        ? "bg-primary font-semibold text-primary-foreground"
                        : "text-foreground",
                    )}
                  >
                    {format(day, "d")}
                  </span>
                </div>
              </div>
            ))}
            {days.flatMap((day, dayIndex) =>
              members.map((member, index) => (
                <div
                  key={`${day.toString()}-${member?.id ?? "all"}`}
                  className={cn(
                    "flex h-9 min-w-0 items-center justify-center gap-1.5 border-r px-1.5 data-today:bg-accent/50",
                    index < members.length - 1 ? "border-border/50" : "border-border",
                  )}
                  style={{ gridRow: 2, gridColumn: columnOf(dayIndex, index) }}
                  data-today={isToday(day) || undefined}
                >
                  {member ? (
                    <>
                      <Avatar className="size-5 shrink-0 ring-1 ring-border">
                        {member.image_path ? (
                          <AvatarImage src={staffPhoto(member)} alt="" />
                        ) : null}
                        <AvatarFallback className="bg-accent text-[8px] font-semibold text-foreground">
                          {staffInitials(member)}
                        </AvatarFallback>
                      </Avatar>
                      <span
                        className="truncate text-[11px] font-medium"
                        title={`${member.first_name ?? ""} ${member.last_name ?? ""}`.trim()}
                      >
                        {member.first_name?.trim() || member.last_name?.trim()}
                      </span>
                    </>
                  ) : null}
                </div>
              )),
            )}
          </div>

          <div ref={gridRef} className="grid" style={{ gridTemplateColumns }}>
            <div
              style={{ gridRow: 1, gridColumn: 1 }}
              className="sticky left-0 z-20 border-r border-border/70 bg-background"
            >
              {hours.map((hour, index) => (
                <div
                  key={hour.toString()}
                  className="relative h-[var(--week-cells-height)] border-b border-border/70 last:border-b-0"
                >
                  {index > 0 && (
                    <span className="pointer-events-none absolute inset-x-0 top-0 z-10 flex -translate-y-1/2 items-center justify-end bg-background pe-1.5 text-[10px] tabular-nums leading-none text-muted-foreground sm:text-xs">
                      {format(hour, "HH")}
                    </span>
                  )}
                </div>
              ))}
            </div>

            {members.map((member, index) => (
              <StaffWeek
                key={member?.id ?? "all"}
                member={member}
                isLastOfDay={index === members.length - 1}
                columnOf={(dayIndex) => columnOf(dayIndex, index)}
                days={days}
                hours={hours}
                eventsOn={(day) => eventsOf(member, day)}
                onEventSelect={onEventSelect}
                onEventCreate={onEventCreate}
              />
            ))}

            {days.map((day, index) =>
              currentTimeVisible && isToday(day) ? (
                <div
                  key="now"
                  className="pointer-events-none relative z-10"
                  style={{
                    gridRow: 1,
                    gridColumn: `${columnOf(index, 0)} / span ${members.length}`,
                  }}
                >
                  <div
                    className="absolute inset-x-0 h-[2px] bg-red-500"
                    style={{ top: `${currentTimePosition}%` }}
                  >
                    <div className="absolute left-0 top-1/2 size-2 -translate-y-1/2 rounded-full bg-red-500" />
                  </div>
                </div>
              ) : null,
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** One staff member's column in each day, so their hours are only fetched once. */
function StaffWeek({
  member,
  isLastOfDay,
  columnOf,
  days,
  hours,
  eventsOn,
  onEventSelect,
  onEventCreate,
}: {
  member: Staff | null;
  isLastOfDay: boolean;
  /** The grid column of this member on a day of the week. */
  columnOf: (dayIndex: number) => number;
  days: Date[];
  hours: Date[];
  eventsOn: (day: Date) => CalendarEvent[];
  onEventSelect: (event: CalendarEvent) => void;
  onEventCreate: (startTime: Date) => void;
}) {
  const weekEnd = useMemo(() => endOfWeek(days[0], { weekStartsOn: 1 }), [days]);
  const { checkTimeSlot } = useStaffAvailability(member?.id ?? null, days[0], weekEnd);

  return days.map((day, dayIndex) => (
    <StaffColumn
      // By weekday, so the next week reuses the columns instead of rebuilding them.
      key={dayIndex}
      view="week"
      member={member}
      checkTimeSlot={checkTimeSlot}
      events={eventsOn(day)}
      hours={hours}
      currentDate={day}
      onEventCreate={onEventCreate}
      onEventSelect={onEventSelect}
      className={isLastOfDay ? "border-border" : "border-border/50"}
      style={{ gridRow: 1, gridColumn: columnOf(dayIndex) }}
    />
  ));
}
