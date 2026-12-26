"use client";

import { useState } from "react";
import {
  addWeeks,
  endOfMonth,
  endOfWeek,
  format,
  getDaysInMonth,
  max,
  min,
  startOfMonth,
  startOfToday,
  startOfWeek,
} from "date-fns";
import { RiArrowDownSLine } from "@remixicon/react";
import { useTranslations } from "next-intl";

import {
  useFreeSlots,
  type FreeSlotSearch,
} from "@/components/appointment/use-free-slots";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useDateFnsLocale } from "@/lib/date-utils";
import { cn } from "@/lib/utils";

const WEEKS_AHEAD = [2, 4, 8, 12];

/** Button with the date that opens a calendar whose month shows which days still have a free time. */
export function SlotDatePicker({
  date,
  search,
  firstDay,
  onChange,
}: {
  date: Date;
  search: FreeSlotSearch;
  /** Days before this one cannot be chosen. */
  firstDay?: Date;
  onChange: (date: Date) => void;
}) {
  const t = useTranslations("appointments");
  const locale = useDateFnsLocale();
  const label = format(date, "EEEEEE d MMMM yyyy", { locale });
  const [isOpen, setIsOpen] = useState(false);
  const [month, setMonth] = useState(() => startOfMonth(date));
  const [weeksAhead, setWeeksAhead] = useState<number | null>(null);
  // The week of the chosen button, otherwise that of the selected date. Only the
  // part within the month, as other days are not shown.
  const weekDay = weeksAhead ? addWeeks(startOfToday(), weeksAhead) : date;
  const week = {
    from: max([startOfWeek(weekDay, { weekStartsOn: 1 }), month]),
    to: min([endOfWeek(weekDay, { weekStartsOn: 1 }), endOfMonth(month)]),
  };

  const free = useFreeSlots({
    ...search,
    from: month,
    days: getDaysInMonth(month),
    treatments: isOpen ? search.treatments : [],
  });
  const isKnown = free.canSearch && !free.isLoading && !free.hasFailed;
  const hasRoom = (day: Date) =>
    (free.slots[format(day, "yyyy-MM-dd")]?.length ?? 0) > 0;

  return (
    <Popover
      open={isOpen}
      onOpenChange={(open) => {
        if (open) {
          setMonth(startOfMonth(date));
          setWeeksAhead(null);
        }
        setIsOpen(open);
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="-ml-2.5 max-w-[calc(100%+0.625rem)] gap-1 px-2.5 text-gray-900"
          aria-label={`${t("form.selectDate")}, ${label}`}
        >
          <span className="truncate">{label}</span>
          <RiArrowDownSLine
            size={16}
            className="text-gray-500"
            aria-hidden="true"
          />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="p-2" style={{ width: 298 }} align="start">
        <Calendar
          mode="single"
          required
          locale={locale}
          weekStartsOn={1}
          // Days of other months are not searched, so they are left out.
          showOutsideDays={false}
          // Always six rows, so the height does not jump between months.
          fixedWeeks
          selected={date}
          disabled={firstDay && { before: firstDay }}
          month={month}
          onMonthChange={setMonth}
          aria-busy={free.isLoading}
          className={cn(
            "w-full [&_table]:w-full [&_td]:h-[34px] [&_td_button]:mx-auto",
            free.isLoading && "[&_tbody]:animate-pulse",
          )}
          modifiers={{
            free: (day) => isKnown && hasRoom(day),
            full: (day) => isKnown && !hasRoom(day),
            ...(week.from <= week.to
              ? { week, weekStart: week.from, weekEnd: week.to }
              : {}),
          }}
          modifiersClassNames={{
            free: "*:bg-emerald-100 *:font-semibold *:text-emerald-800",
            full: "*:text-gray-400",
          }}
          modifiersStyles={{
            week: { backgroundColor: "var(--color-primary-200, #cbd5eb)" },
            weekStart: { borderTopLeftRadius: 999, borderBottomLeftRadius: 999 },
            weekEnd: { borderTopRightRadius: 999, borderBottomRightRadius: 999 },
          }}
          onSelect={(day) => {
            onChange(day);
            setIsOpen(false);
          }}
        />
        <div className="mt-2 flex gap-1 border-t pt-2">
          {WEEKS_AHEAD.map((weeks) => {
            const isOn = weeks === weeksAhead;
            return (
              <button
                key={weeks}
                type="button"
                aria-pressed={isOn}
                onClick={() => {
                  setWeeksAhead(isOn ? null : weeks);
                  setMonth(
                    startOfMonth(isOn ? date : addWeeks(startOfToday(), weeks)),
                  );
                }}
                className={cn(
                  "h-8 flex-1 cursor-pointer rounded-full border text-xs whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  isOn
                    ? "border-primary bg-primary font-medium text-primary-foreground"
                    : "border-gray-200 text-gray-700 hover:border-gray-300 hover:bg-gray-50",
                )}
              >
                {t("form.weeksAhead", { count: weeks })}
              </button>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}
