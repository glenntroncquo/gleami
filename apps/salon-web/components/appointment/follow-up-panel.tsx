"use client";

import { useEffect, useRef, useState } from "react";
import { addMinutes, format, max, parseISO, startOfDay, startOfToday } from "date-fns";
import {
  RiArrowLeftLine,
  RiCloseLargeLine,
  RiLoader4Line,
} from "@remixicon/react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { MomentPicker } from "@/components/appointment/moment-picker";
import {
  formatPrice,
  VisitStaffSelect,
  VisitTreatments,
} from "@/components/appointment/visit-lines";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  draftMinutes,
  staffForLine,
  treatmentsOf,
  type FollowUpDraft,
  type FollowUpLine,
  type VisitCatalog,
} from "@/lib/api/calendar/follow-up-placement";
import { applyTimeOnDate } from "@/lib/api/calendar/layout-segments";
import { createStaffAppointment } from "@/lib/api/calendar/mutations/create-staff-appointment";
import { staffEditErrorKey } from "@/lib/api/calendar/mutations/save-staff-appointment-payload";
import {
  customMinutes,
  minutesBetween,
  visitLength,
  type VisitLength,
} from "@/lib/api/calendar/visit-length";
import { useDateFnsLocale } from "@/lib/date-utils";
import { cn } from "@/lib/utils";

export type FollowUpPanelProps = {
  companyId: string;
  locationId: string | null;
  visitStart: Date;
  /** What was done at this visit; the next one starts from the same. */
  treatments: Array<{ serviceId: string; serviceVariantId: string; staffId: string }>;
  person: {
    clientId?: string;
    firstName: string;
    lastName: string;
    email: string;
    phone: string;
  };
  catalog: VisitCatalog;
  isMobile: boolean;
  /** Where the panel was before going to the calendar. */
  draft?: FollowUpDraft | null;
  onPickInCalendar?: (draft: FollowUpDraft) => void;
  onClose: () => void;
  onBooked: () => void;
};

function isCompleteTime(time: string) {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(time);
}

/** Books the client's next visit from the current one. */
export function FollowUpPanel({
  companyId,
  locationId,
  visitStart,
  treatments,
  person,
  catalog,
  isMobile,
  draft,
  onPickInCalendar,
  onClose,
  onBooked,
}: FollowUpPanelProps) {
  const t = useTranslations("appointments");
  const locale = useDateFnsLocale();
  const titleRef = useRef<HTMLHeadingElement>(null);

  const [lines, setLines] = useState<FollowUpLine[]>(() =>
    draft?.lines ??
    treatments.flatMap((treatment, index) => {
      // Something no longer on the menu cannot be booked again.
      const service = catalog.services.find((item) => item.id === treatment.serviceId);
      const variant = service?.service_variant.find(
        (item) => item.id === treatment.serviceVariantId,
      );
      if (!service || !variant) return [];
      const canRepeat = staffForLine(catalog, service.id, variant.id).some(
        (staff) => staff.id === treatment.staffId,
      );
      return [
        {
          key: `visit-${index}`,
          service,
          variant,
          staffId: canRepeat ? treatment.staffId : "",
        },
      ];
    }),
  );
  const [today] = useState(startOfToday);
  const [date, setDate] = useState(() =>
    draft ? parseISO(draft.day) : max([startOfDay(visitStart), today]),
  );
  const [time, setTime] = useState(draft?.time ?? "");
  const [length, setLength] = useState<VisitLength | null>(draft?.length ?? null);
  // An end time that is not usable (yet), as it was typed.
  const [endInput, setEndInput] = useState<string | null>(null);
  // Raised to look the free times up again.
  const [attempt, setAttempt] = useState(0);
  const [isBooking, setIsBooking] = useState(false);

  useEffect(() => {
    // The sheet is still widening: scrolling to the title would skip that animation.
    titleRef.current?.focus({ preventScroll: true });
  }, []);

  const search = {
    companyId,
    locationId,
    treatments: lines.map((line) => ({
      serviceId: line.service.id,
      serviceVariantId: line.variant.id,
      staffId: line.staffId,
      minutes: line.variant.duration_in_minutes,
    })),
  };
  const minutes = draftMinutes(lines, length);
  const price = lines.reduce((sum, line) => sum + line.variant.price, 0);
  const start = isCompleteTime(time) ? applyTimeOnDate(date, time) : null;
  const canBook =
    Boolean(start) && endInput === null && lines.length > 0 && lines.every((line) => line.staffId);

  const book = async () => {
    if (!start || !canBook || isBooking) return;
    setIsBooking(true);
    const { error, errorCode } = await createStaffAppointment({
      start,
      end:
        customMinutes(treatmentsOf(lines), length) === null
          ? undefined
          : addMinutes(start, minutes),
      staffId: lines[0].staffId,
      companyId,
      locationId: locationId ?? undefined,
      services: lines.map((line) => ({
        serviceId: line.service.id,
        serviceVariantId: line.variant.id,
        staffId: line.staffId,
      })),
      price,
      clientId: person.clientId,
      walkIn: !person.clientId,
      firstName: person.firstName,
      lastName: person.lastName,
      email: person.email,
      phone: person.phone,
    }).catch((cause: unknown) => {
      console.error("Error booking the next appointment:", cause);
      return { error: t("error.createFailed"), errorCode: null };
    });
    setIsBooking(false);

    if (error) {
      const isTaken = errorCode?.endsWith("SLOT_TAKEN");
      const key = isTaken ? "error.slotTaken" : staffEditErrorKey(errorCode);
      toast.error(t(key ?? "error.createFailed"));
      if (isTaken) setAttempt((value) => value + 1);
      return;
    }
    toast.success(t("followUp.booked"));
    onBooked();
  };

  const gutter = isMobile ? "px-4" : "px-6";

  return (
    <section
      aria-labelledby="follow-up-title"
      className={cn(
        "flex h-full min-h-0 shrink-0 flex-col overflow-hidden bg-white",
        isMobile ? "w-full" : "w-[384px] border-l border-gray-200",
      )}
    >
      <div
        className={cn(
          "flex shrink-0 items-center gap-2 border-b border-gray-200",
          isMobile ? "px-2 py-3" : "h-20 justify-between px-6",
        )}
      >
        {isMobile ? (
          <Button
            variant="ghost"
            size="icon"
            onClick={onClose}
            aria-label={t("sheet.actions.close")}
          >
            <RiArrowLeftLine size={18} aria-hidden="true" />
          </Button>
        ) : null}
        <h2
          id="follow-up-title"
          ref={titleRef}
          tabIndex={-1}
          className="text-base font-semibold text-gray-900 outline-none"
        >
          {t("followUp.title")}
        </h2>
        {isMobile ? null : (
          <Button
            variant="ghost"
            size="icon"
            className="-mr-2 size-8 text-gray-500 hover:text-gray-900"
            onClick={onClose}
            aria-label={t("sheet.actions.close")}
          >
            <RiCloseLargeLine size={18} aria-hidden="true" />
          </Button>
        )}
      </div>

      <div
        className={cn(
          "min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-y-contain py-5",
          gutter,
        )}
      >
        <div className="space-y-2">
          <h3 className="text-xs font-medium text-gray-500">{t("form.treatments")}</h3>
          <VisitTreatments
            id="follow-up-treatment"
            lines={lines}
            catalog={catalog}
            onChange={(next) => {
              setLines(next);
              setEndInput(null);
            }}
          />
        </div>

        {lines.length > 0 ? (
          <>
            <div className="flex flex-col gap-2">
              <Label
                htmlFor="follow-up-staff"
                className="text-xs font-medium text-gray-500"
              >
                {t("form.staff")}
              </Label>
              <VisitStaffSelect
                id="follow-up-staff"
                className="w-full"
                lines={lines}
                catalog={catalog}
                onChange={setLines}
              />
            </div>

            <MomentPicker
              key={attempt}
              timeId="follow-up-time"
              date={date}
              time={time}
              endTimeId="follow-up-end-time"
              endTime={endInput ?? (start && format(addMinutes(start, minutes), "HH:mm"))}
              endTimeError={
                endInput && isCompleteTime(endInput) ? t("error.endTooEarly") : undefined
              }
              search={search}
              firstDay={today}
              onDateChange={setDate}
              onTimeChange={(value) => {
                setTime(value);
                setEndInput(null);
              }}
              onEndTimeChange={(value) => {
                const next = isCompleteTime(value)
                  ? visitLength(treatmentsOf(lines), minutesBetween(time, value))
                  : null;
                if (next) setLength(next);
                setEndInput(next ? null : value);
              }}
              onPickInCalendar={
                onPickInCalendar &&
                (() =>
                  onPickInCalendar({
                    title: `${t("followUp.title")} · ${`${person.firstName} ${person.lastName}`.trim() || t("walkIn")}`,
                    lines,
                    catalog,
                    day: format(date, "yyyy-MM-dd"),
                    time: start ? time : null,
                    length,
                    firstDay: format(today, "yyyy-MM-dd"),
                  }))
              }
            />
          </>
        ) : null}
      </div>

      <div
        className={cn(
          "flex shrink-0 items-center justify-between gap-4 border-t border-gray-200",
          isMobile ? "px-4 py-4" : "h-20 px-6",
        )}
      >
        <div className="min-w-0" aria-live="polite">
          {start && canBook ? (
            <>
              <p className="truncate text-sm font-semibold text-gray-900 tabular-nums">
                {format(start, "EEE d MMM", { locale })}, {format(start, "HH:mm")} –{" "}
                {format(addMinutes(start, minutes), "HH:mm")}
              </p>
              <p className="text-xs text-gray-500 tabular-nums">
                {minutes} min · {formatPrice(price)}
              </p>
            </>
          ) : null}
        </div>
        <Button
          onClick={book}
          disabled={!canBook}
          aria-disabled={isBooking || undefined}
          aria-busy={isBooking || undefined}
          className="shrink-0"
        >
          {isBooking ? (
            <RiLoader4Line size={16} className="animate-spin" aria-hidden="true" />
          ) : null}
          {t("followUp.book")}
        </Button>
      </div>
    </section>
  );
}
