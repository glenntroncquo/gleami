import { createClient } from "@/lib/supabase/client";
import { callUntypedRpc } from "@/lib/supabase/untyped-rpc";
import { asLocationClient, withLocationId } from "@/lib/location";
import { shiftLocalTimestamp } from "@/lib/api/calendar/mutations/move-staff-appointment-times";
import {
  staffEditErrorCode,
  staffEditErrorMessage,
} from "@/lib/api/calendar/mutations/save-staff-appointment-payload";

export { shiftIsoTimestamp, shiftLocalTimestamp } from "./move-staff-appointment-times";

export type MoveStaffAppointmentInput = {
  appointmentId: string;
  locationId?: string | null;
  deltaMs: number;
};

/**
 * Shifts a visit with public.staff_reschedule_appointment, which moves the
 * header, every segment and every phase in one transaction.
 */
export async function moveStaffAppointment(
  input: MoveStaffAppointmentInput,
): Promise<{ error: string | null }> {
  if (!input.appointmentId) {
    return { error: "Appointment id is required" };
  }
  if (!Number.isFinite(input.deltaMs) || input.deltaMs === 0) {
    return { error: null };
  }

  const supabase = createClient();

  let lookup = asLocationClient(supabase)
    .from("appointment")
    .select("start")
    .eq("id", input.appointmentId);
  lookup = withLocationId(lookup, input.locationId);

  const { data: row, error: lookupError } = await lookup.maybeSingle();

  if (lookupError) {
    return { error: lookupError.message || "Failed to load appointment" };
  }
  if (!row) {
    return { error: "Appointment not found for this shop" };
  }

  const { data, error } = await callUntypedRpc(supabase, "staff_reschedule_appointment", {
    p_appointment_id: input.appointmentId,
    p_start: shiftLocalTimestamp((row as { start: string }).start, input.deltaMs),
  });

  if (error) {
    return { error: error.message || "Failed to move appointment" };
  }

  const code = staffEditErrorCode(data);
  return { error: code ? staffEditErrorMessage(code) : null };
}
