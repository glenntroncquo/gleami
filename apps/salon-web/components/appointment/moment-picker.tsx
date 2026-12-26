"use client";

import {
  addWeeks,
  format,
  isToday,
  max,
  parseISO,
  startOfToday,
  startOfWeek,
} from "date-fns";
import { RiArrowLeftSLine, RiArrowRightSLine, RiCalendarLine } from "@remixicon/react";
import { useTranslations } from "next-intl";

import { SlotDatePicker } from "@/components/appointment/slot-date-picker";
import { useFirstFreeMoment } from "@/components/appointment/use-first-free-moment";
import {
  useFreeSlots,
  type FreeSlotSearch,
} from "@/components/appointment/use-free-slots";
import { TimeField } from "@/components/time-field";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { weekDays } from "@/lib/api/calendar/follow-up";
import { useDateFnsLocale } from "@/lib/date-utils";
import { cn } from "@/lib/utils";

const timeFieldClassName =
  "h-8 w-16 border-transparent bg-gray-100 px-2 text-center font-sans font-medium text-gray-900 shadow-none placeholder:text-xs hover:bg-gray-200 md:text-sm";

/** Date and time of a visit, with the free times around it. */
export function MomentPicker({
  timeId,
  date,
  time,
  endTimeId,
  endTime,
  search,
  firstDay,
  timeError,
  endTimeError,
  onPickInCalendar,
  onDateChange,
  onTimeChange,
  onEndTimeChange,
}: {
  timeId: string;
  date: Date;
  /** "HH:mm", or what is typed so far. Any time may be chosen, free or not. */
  time: string;
  endTimeId: string;
  /** Follows from the treatments until it is changed; null while there are none. */
  endTime: string | null;
  search: FreeSlotSearch;
  /** Days before this one cannot be chosen. */
  firstDay?: Date;
  timeError?: string;
  endTimeError?: string;
  /** Leave out where the calendar is not at hand. */
  onPickInCalendar?: () => void;
  onDateChange: (date: Date) => void;
  onTimeChange: (time: string) => void;
  onEndTimeChange: (time: string) => void;
}) {
  const t = useTranslations("appointments");
  const tCommon = useTranslations("common");
  const locale = useDateFnsLocale();
  const weekStart = startOfWeek(date, { weekStartsOn: 1 });
  const days = weekDays(weekStart);
  const dayKey = format(date, "yyyy-MM-dd");
  const firstDayKey = firstDay && format(firstDay, "yyyy-MM-dd");
  const free = useFreeSlots({ ...search, from: weekStart });
  const times = free.slots[dayKey] ?? [];

  const goToWeek = (weeks: number) => {
    const target = addWeeks(date, weeks);
    onDateChange(firstDay ? max([target, firstDay]) : target);
  };

  // One button: on a full day to the next free moment, on another day to today.
  const isDayFull =
    free.canSearch && !free.isLoading && !free.hasFailed && times.length === 0;
  const next = useFirstFreeMoment({
    ...search,
    from: max([date, startOfToday()]),
    treatments: isDayFull ? search.treatments : [],
  });
  const nextDay = next.moment && parseISO(next.moment.day);
  const nextLabel =
    next.moment &&
    nextDay &&
    `${t("form.firstFree")}: ${format(nextDay, "EEEE d MMMM", { locale })}, ${next.moment.time}`;

  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <div className="flex items-center justify-between">
          <div className="min-w-0" aria-live="polite">
            <SlotDatePicker
              date={date}
              search={search}
              firstDay={firstDay}
              onChange={onDateChange}
            />
          </div>
          <div className="-mr-2 flex shrink-0">
            {free.isLoading || next.isLoading ? null : next.moment && nextDay ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="gap-1.5 text-emerald-800 hover:text-emerald-800"
                title={nextLabel ?? undefined}
                aria-label={nextLabel ?? undefined}
                onClick={() => {
                  if (!next.moment) return;
                  onDateChange(nextDay);
                  onTimeChange(next.moment.time);
                }}
              >
                <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
                {format(nextDay, "EEEEEE d MMM", { locale })}
              </Button>
            ) : !isToday(date) ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="text-gray-600"
                onClick={() => onDateChange(startOfToday())}
              >
                {tCommon("today")}
              </Button>
            ) : null}
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-8 text-gray-500"
              disabled={Boolean(firstDay && weekStart <= firstDay)}
              onClick={() => goToWeek(-1)}
              aria-label={tCommon("previousWeek")}
            >
              <RiArrowLeftSLine size={18} aria-hidden="true" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-8 text-gray-500"
              onClick={() => goToWeek(1)}
              aria-label={tCommon("nextWeek")}
            >
              <RiArrowRightSLine size={18} aria-hidden="true" />
            </Button>
          </div>
        </div>
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm text-gray-500 tabular-nums">
            <Label htmlFor={timeId} className="sr-only">
              {t("form.startTime")}
            </Label>
            <TimeField
              id={timeId}
              className={timeFieldClassName}
              value={time}
              onChange={onTimeChange}
              invalid={Boolean(timeError)}
              describedBy={timeError ? `${timeId}-error` : undefined}
            />
            {endTime !== null && (
              <>
                <span aria-hidden="true">–</span>
                <Label htmlFor={endTimeId} className="sr-only">
                  {t("form.endTime")}
                </Label>
                <TimeField
                  id={endTimeId}
                  className={timeFieldClassName}
                  value={endTime}
                  onChange={onEndTimeChange}
                  invalid={Boolean(endTimeError)}
                  describedBy={endTimeError ? `${endTimeId}-error` : undefined}
                />
              </>
            )}
          </div>
          {onPickInCalendar ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="-mr-2.5 text-gray-600"
              onClick={onPickInCalendar}
            >
              <RiCalendarLine size={16} aria-hidden="true" />
              {t("followUp.pickInCalendar")}
            </Button>
          ) : null}
        </div>
        {timeError && (
          <p id={`${timeId}-error`} role="alert" className="text-sm text-destructive">
            {timeError}
          </p>
        )}
        {endTimeError && (
          <p id={`${endTimeId}-error`} role="alert" className="text-sm text-destructive">
            {endTimeError}
          </p>
        )}
      </div>

      <div className="grid grid-cols-7 gap-1">
        {days.map(({ date: day, key }) => {
          // Until there is something to search for, no day is known to be full.
          const count = free.slots[key]?.length ?? 0;
          const isFree = !free.canSearch || count > 0;
          const isSelected = key === dayKey;
          return (
            <button
              key={key}
              type="button"
              disabled={Boolean(firstDayKey && key < firstDayKey)}
              aria-pressed={isSelected}
              aria-label={format(day, "EEEE d MMMM", { locale })}
              onClick={() => onDateChange(day)}
              className={cn(
                "flex flex-col items-center justify-center gap-0.5 py-2 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring",
                isSelected
                  ? "bg-primary text-primary-foreground"
                  : isFree
                    ? "cursor-pointer text-gray-900 hover:bg-gray-100"
                    : "cursor-pointer text-gray-400 hover:bg-gray-100 disabled:pointer-events-none disabled:text-gray-300",
              )}
            >
              <span
                className={cn(
                  "text-[11px]",
                  isFree && !isSelected && "text-gray-500",
                )}
              >
                {format(day, "EEEEEE", { locale })}
              </span>
              <span className="text-sm font-semibold tabular-nums">
                {format(day, "d")}
              </span>
              {free.isLoading ? (
                <Skeleton className="mt-0.5 h-4 w-7 rounded-full" />
              ) : free.canSearch && !free.hasFailed ? (
                <span
                  className={cn(
                    "mt-0.5 flex h-4 min-w-7 items-center justify-center gap-1 rounded-full px-1.5 text-[11px] font-medium tabular-nums",
                    isSelected
                      ? "bg-white/20"
                      : count > 0
                        ? "bg-emerald-100 text-emerald-800"
                        : "bg-gray-100",
                  )}
                >
                  {count > 0 ? (
                    <>
                      <span
                        className="size-1.5 rounded-full bg-current"
                        aria-hidden="true"
                      />
                      {count}
                    </>
                  ) : (
                    "–"
                  )}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      {free.isLoading ? (
        <div
          role="status"
          aria-label={tCommon("loading")}
          className="grid grid-cols-4 gap-1.5"
        >
          {Array.from({ length: 12 }, (_, index) => (
            <Skeleton key={index} className="h-9 rounded-md" />
          ))}
        </div>
      ) : times.length > 0 ? (
        <div className="grid grid-cols-4 gap-1.5">
          {times.map((slot) => {
            const isSelected = slot === time;
            return (
              <button
                key={slot}
                type="button"
                aria-pressed={isSelected}
                onClick={() => onTimeChange(slot)}
                className={cn(
                  "h-9 cursor-pointer rounded-md border text-sm tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  isSelected
                    ? "border-primary bg-primary font-medium text-primary-foreground"
                    : "border-gray-200 text-gray-700 hover:border-gray-300 hover:bg-gray-50",
                )}
              >
                {slot}
              </button>
            );
          })}
        </div>
      ) : free.canSearch ? (
        <div className="flex h-9 items-center justify-between">
          <p className="text-sm text-gray-500">
            {t(free.hasFailed ? "followUp.loadFailed" : "followUp.noSlots")}
          </p>
          {free.hasFailed ? (
            <Button
              variant="outline"
              size="sm"
              onClick={free.retry}
            >
              {t("followUp.retry")}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
