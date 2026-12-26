"use client";

import { useEffect, useMemo, useState } from "react";
import { areIntervalsOverlapping, eachDayOfInterval, getDay } from "date-fns";
import {
  fetchStaffScheduleExceptions,
  fetchStaffScheduleRules,
  type StaffScheduleException,
  type StaffScheduleRule,
} from "@/lib/api/calendar/queries/fetch-staff-availability";
import { applyTimeOnDate } from "@/lib/api/calendar/layout-segments";
import { useCompanyId } from "@/lib/company-util";
import { toast } from "sonner";

type Period = {
  start: Date;
  end: Date;
};

function reportError(error: unknown) {
  console.error("Error fetching staff availability:", error);
  toast.error("Failed to load staff availability");
}

function isRuleEffectiveOn(day: Date, from: string | null, to: string | null): boolean {
  const dayKey = day.toISOString().slice(0, 10);
  if (from && dayKey < from) return false;
  if (to && dayKey > to) return false;
  return true;
}

export function useStaffAvailability(
  staffId: string | null,
  startDate: Date,
  endDate: Date
) {
  const companyId = useCompanyId();
  const [rules, setRules] = useState<StaffScheduleRule[]>([]);
  const [exceptions, setExceptions] = useState<StaffScheduleException[]>([]);

  // Apart from the exceptions, so another week shows its hours straight away.
  useEffect(() => {
    setRules((current) => (current.length === 0 ? current : []));
    if (!staffId || !companyId) return;
    let isStale = false;
    fetchStaffScheduleRules(staffId, companyId)
      .then(({ data, error }) => {
        if (isStale) return;
        if (error) reportError(error);
        else setRules(data);
      })
      .catch((error) => {
        if (!isStale) reportError(error);
      });
    return () => {
      isStale = true;
    };
  }, [staffId, companyId]);

  useEffect(() => {
    setExceptions((current) => (current.length === 0 ? current : []));
    if (!staffId || !companyId) return;
    let isStale = false;
    fetchStaffScheduleExceptions(staffId, companyId, startDate, endDate)
      .then(({ data, error }) => {
        if (isStale) return;
        if (error) reportError(error);
        else setExceptions(data);
      })
      .catch((error) => {
        if (!isStale) reportError(error);
      });
    return () => {
      isStale = true;
    };
  }, [staffId, companyId, startDate, endDate]);

  const { availabilities, unavailabilities } = useMemo(() => {
    const availabilities: Period[] = [];
    const unavailabilities: Period[] = [];
    const days = eachDayOfInterval({ start: startDate, end: endDate });
    rules.forEach((rule) => {
      days.forEach((day) => {
        if (getDay(day) !== rule.day_of_week) return;
        if (!isRuleEffectiveOn(day, rule.effective_from, rule.effective_to)) return;
        availabilities.push({
          start: applyTimeOnDate(day, rule.start_time),
          end: applyTimeOnDate(day, rule.end_time),
        });
      });
    });
    exceptions.forEach((exception) => {
      const period = {
        start: new Date(exception.starts_at),
        end: new Date(exception.ends_at),
      };
      if (exception.kind === "available_addition") availabilities.push(period);
      else if (exception.kind === "unavailable") unavailabilities.push(period);
    });
    return { availabilities, unavailabilities };
  }, [rules, exceptions, startDate, endDate]);

  const checkTimeSlot = useMemo(
    () => (date: Date, time: number) => {
      const slotStart = new Date(date);
      const hours = Math.floor(time);
      const minutes = Math.round((time - hours) * 60);
      slotStart.setHours(hours, minutes, 0, 0);

      const slotEnd = new Date(slotStart);
      slotEnd.setMinutes(slotEnd.getMinutes() + 15);

      const isUnavailable = unavailabilities.some((unav) =>
        areIntervalsOverlapping(
          { start: slotStart, end: slotEnd },
          { start: unav.start, end: unav.end }
        )
      );

      if (isUnavailable) {
        return { isAvailable: false, isUnavailable: true };
      }

      const isAvailable = availabilities.some((avail) =>
        areIntervalsOverlapping(
          { start: slotStart, end: slotEnd },
          { start: avail.start, end: avail.end }
        )
      );

      return {
        isAvailable,
        isUnavailable: false,
      };
    },
    [availabilities, unavailabilities]
  );

  return { checkTimeSlot };
}
