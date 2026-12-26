import { createClient } from "@/lib/supabase/client";
import { callUntypedRpc } from "@/lib/supabase/untyped-rpc";
import {
  parsePhaseType,
  type CatalogPhase,
  type SegmentInput,
} from "@/lib/api/calendar/layout-segments";
import {
  buildStaffUpdateAppointmentArgs,
  staffEditErrorCode,
  staffEditErrorMessage,
} from "@/lib/api/calendar/mutations/save-staff-appointment-payload";

export type SaveStaffAppointmentInput = {
  appointmentId?: string;
  companyId: string;
  locationId?: string | null;
  client: {
    id?: string;
    email: string;
    firstName: string;
    lastName: string;
    phone?: string;
  };
  /** True when the visit is (or becomes) a walk-in: no client record. */
  walkIn?: boolean;
  /** Walk-in names; they are kept on the visit, not on a client. */
  firstName?: string;
  lastName?: string;
  start: Date;
  end?: Date;
  notes: string;
  staffNotes: string;
  staffImagePath?: string | null;
  segments: SegmentInput[];
};

export type SaveStaffAppointmentResult = {
  id: string;
  clientId: string;
  start: string;
  end: string;
};

type StaffUpdateAppointmentPayload = {
  id: string;
  client_id: string | null;
  start: string;
  end: string;
};

/**
 * Saves an existing visit through public.staff_update_appointment, which
 * rewrites the header, segments and phases in one transaction. Phases and
 * prices come from the catalog on the server.
 */
export async function saveStaffAppointment(
  input: SaveStaffAppointmentInput,
): Promise<{
  data: SaveStaffAppointmentResult | null;
  error: string | null;
  errorCode?: string | null;
}> {
  if (!input.appointmentId) {
    return {
      data: null,
      error: "Create appointments with appointment-create-staff",
    };
  }
  if (input.segments.length === 0) {
    return { data: null, error: "At least one service is required" };
  }
  if (input.segments.some((segment) => !segment.staffId)) {
    return { data: null, error: "Each service needs a staff member" };
  }

  const supabase = createClient();
  const { data, error } = await callUntypedRpc(
    supabase,
    "staff_update_appointment",
    buildStaffUpdateAppointmentArgs({ ...input, appointmentId: input.appointmentId }),
  );

  if (error) {
    return { data: null, error: error.message || "Failed to save appointment" };
  }

  const code = staffEditErrorCode(data);
  if (code) {
    return { data: null, error: staffEditErrorMessage(code), errorCode: code };
  }

  const saved = data as StaffUpdateAppointmentPayload;
  return {
    data: {
      id: saved.id,
      clientId: saved.client_id || "",
      start: saved.start,
      end: saved.end,
    },
    error: null,
  };
}

export async function syncServiceVariantPhases(input: {
  companyId: string;
  serviceVariantId: string;
  phases: CatalogPhase[];
}): Promise<{ error: string | null }> {
  const phases = input.phases
    .filter((phase) => Number(phase.duration_minutes) > 0)
    .map((phase) => ({
      phase_type: parsePhaseType(phase.phase_type),
      duration_minutes: Number(phase.duration_minutes),
      label: phase.label ?? null,
    }));

  if (phases.length === 0 || !phases.some((phase) => phase.phase_type === "busy")) {
    return { error: "At least one busy phase is required" };
  }

  const supabase = createClient();
  const { data, error } = await callUntypedRpc(supabase, "set_service_variant_phases", {
    p_service_variant_id: input.serviceVariantId,
    p_phases: phases,
  });

  if (error) {
    return { error: error.message || "Failed to save service phases" };
  }

  const code = staffEditErrorCode(data);
  return { error: code ? staffEditErrorMessage(code) : null };
}
