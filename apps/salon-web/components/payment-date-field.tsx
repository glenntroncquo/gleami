"use client";

import { useEffect, useMemo, useState } from "react";
import { CalendarIcon } from "lucide-react";
import { format } from "date-fns";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Label } from "@/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useDateFnsLocale } from "@/lib/date-utils";
import { inventoryClient } from "@/lib/inventory";
import { currentYearStartDate, todayBusinessDate } from "@/lib/day-book/payment-date";
import { cn } from "@/lib/utils";

type PaymentDateFieldProps = {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  timeZone: string;
  locationId: string | null;
  disabled?: boolean;
};

function parseBusinessDate(value: string): Date {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, (month || 1) - 1, day || 1);
}

function formatLocalDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function PaymentDateField({
  id,
  value,
  onChange,
  timeZone,
  locationId,
  disabled = false,
}: PaymentDateFieldProps) {
  const t = useTranslations("orderPanel");
  const locale = useDateFnsLocale();
  const [open, setOpen] = useState(false);
  const [closedDates, setClosedDates] = useState<Set<string>>(new Set());
  const today = todayBusinessDate(timeZone);
  const yearStart = currentYearStartDate(timeZone);
  const selected = useMemo(() => parseBusinessDate(value || today), [today, value]);
  const todayDate = useMemo(() => parseBusinessDate(today), [today]);
  const yearStartDate = useMemo(() => parseBusinessDate(yearStart), [yearStart]);

  useEffect(() => {
    if (!locationId) {
      setClosedDates(new Set());
      return;
    }
    let cancelled = false;
    void inventoryClient()
      .from("day_book_close")
      .select("business_date")
      .eq("location_id", locationId)
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) {
          setClosedDates(new Set());
          return;
        }
        setClosedDates(
          new Set(
            ((data || []) as Array<{ business_date: string }>).map(
              (row) => row.business_date,
            ),
          ),
        );
      });
    return () => {
      cancelled = true;
    };
  }, [locationId]);

  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{t("fields.date")}</Label>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            id={id}
            type="button"
            variant="outline"
            disabled={disabled}
            className={cn("w-full justify-start text-left font-normal")}
          >
            <CalendarIcon className="mr-2 h-4 w-4 opacity-60" />
            {format(selected, "d MMMM yyyy", { locale })}
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-auto p-0" align="start">
          <Calendar
            mode="single"
            selected={selected}
            onSelect={(date) => {
              if (!date) return;
              onChange(formatLocalDate(date));
              setOpen(false);
            }}
            disabled={(date) => {
              const iso = formatLocalDate(date);
              return iso < yearStart || iso > today || closedDates.has(iso);
            }}
            defaultMonth={selected}
            startMonth={yearStartDate}
            endMonth={todayDate}
            locale={locale}
            initialFocus
          />
        </PopoverContent>
      </Popover>
    </div>
  );
}
