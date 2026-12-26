import { addDays, format } from "date-fns";
import { createClient } from "@/lib/supabase/client";
import {
  freeSlotsFromAvailability,
  type AvailabilityDates,
  type FreeSlots,
} from "@/lib/api/calendar/follow-up";

export type ClientVisit = { id: string; start: Date; title: string };

/** The client's booked visits, past and upcoming, newest first. */
export async function fetchClientVisits(
  clientId: string,
  companyId: string,
): Promise<ClientVisit[]> {
  const { data, error } = await createClient()
    .from("appointment")
    .select("id, start, appointment_segment (sequence, service:service_id (name))")
    .eq("client_id", clientId)
    .eq("company_id", companyId)
    .eq("is_canceled", false)
    .order("start", { ascending: false })
    .limit(24);
  if (error) throw error;

  return (data ?? []).map((row) => ({
    id: row.id,
    start: new Date(row.start),
    title: [...(row.appointment_segment ?? [])]
      .sort((a, b) => a.sequence - b.sequence)
      .flatMap((segment) => segment.service?.name ?? [])
      .join(", "),
  }));
}

/** Free start times in the range, for the treatments back to back. */
export async function fetchFreeSlots(input: {
  companyId: string;
  locationId: string | null;
  from: Date;
  days: number;
  services: Array<{
    serviceId: string;
    serviceVariantId: string;
    staffId: string;
    minutes: number;
  }>;
}): Promise<FreeSlots> {
  const supabase = createClient();
  // The end is exclusive.
  const end = addDays(input.from, input.days);
  const [availability, phases] = await Promise.all([
    supabase.functions.invoke("availability-list", {
      body: {
        companyId: input.companyId,
        services: input.services.map(({ serviceId, serviceVariantId, staffId }) => ({
          serviceId,
          serviceVariantId,
          staffId,
        })),
        startDate: format(input.from, "yyyy-MM-dd"),
        endDate: format(end, "yyyy-MM-dd"),
        ...(input.locationId ? { locationId: input.locationId } : {}),
      },
    }),
    supabase
      .from("appointment_segment_phase")
      .select(
        "staff_id, starts_at, ends_at, appointment_segment!inner (appointment!inner (is_canceled))",
      )
      .eq("company_id", input.companyId)
      .in("staff_id", [...new Set(input.services.map((service) => service.staffId))])
      .in("phase_type", ["busy", "buffer"])
      .eq("appointment_segment.appointment.is_canceled", false)
      .lt("starts_at", end.toISOString())
      .gt("ends_at", input.from.toISOString()),
  ]);
  if (availability.error) throw availability.error;
  if (phases.error) throw phases.error;

  // A range in the past is answered with the coming month, so keep what was asked.
  const firstDay = format(input.from, "yyyy-MM-dd");
  const endDay = format(end, "yyyy-MM-dd");
  const dates = Object.fromEntries(
    Object.entries((availability.data?.dates ?? {}) as AvailabilityDates).filter(
      ([day]) => day >= firstDay && day < endDay,
    ),
  );

  return freeSlotsFromAvailability(
    dates,
    input.services,
    phases.data.map((phase) => ({
      staffId: phase.staff_id,
      start: new Date(phase.starts_at),
      end: new Date(phase.ends_at),
    })),
  );
}
