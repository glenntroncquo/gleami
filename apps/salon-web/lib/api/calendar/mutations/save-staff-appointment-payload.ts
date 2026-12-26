import { formatLocalTimestamp } from "../layout-segments";

export type StaffUpdateAppointmentArgsInput = {
  appointmentId: string;
  locationId?: string | null;
  client: { id?: string; email: string };
  /** True when the visit is (or becomes) a walk-in: no client record. */
  walkIn?: boolean;
  /** Walk-in names; they are kept on the visit, not on a client. */
  firstName?: string;
  lastName?: string;
  start: Date;
  /** Only when it differs from what the treatments add up to. */
  end?: Date;
  notes: string;
  staffNotes: string;
  staffImagePath?: string | null;
  segments: Array<{ serviceVariantId: string; staffId: string }>;
};

/** Arguments for public.staff_update_appointment. */
export function buildStaffUpdateAppointmentArgs(input: StaffUpdateAppointmentArgsInput) {
  return {
    p_appointment_id: input.appointmentId,
    p_start: formatLocalTimestamp(input.start),
    p_segments: input.segments.map((segment, index) => ({
      service_variant_id: segment.serviceVariantId,
      staff_id: segment.staffId,
      // The last treatment takes the difference.
      ...(input.end && index === input.segments.length - 1
        ? { end: formatLocalTimestamp(input.end) }
        : {}),
    })),
    p_client_id: input.walkIn ? null : input.client.id?.trim() || null,
    p_client_email: input.walkIn ? null : input.client.email.trim() || null,
    p_walk_in: input.walkIn ?? false,
    p_first_name: input.firstName?.trim() || null,
    p_last_name: input.lastName?.trim() || null,
    p_notes: input.notes,
    p_staff_notes: input.staffNotes,
    p_staff_image_path: input.staffImagePath ?? null,
    p_location_id: input.locationId?.trim() || null,
  };
}

/** The calendar edit functions report refusals as `{ error: CODE }` instead of a PostgREST error. */
export function staffEditErrorCode(data: unknown): string | null {
  if (data && typeof data === "object" && "error" in data) {
    const code = (data as { error: unknown }).error;
    return typeof code === "string" && code ? code : null;
  }
  return null;
}

const STAFF_EDIT_ERROR_MESSAGES: Record<string, string> = {
  UNAUTHENTICATED: "Please sign in again",
  MISSING: "Appointment details are missing",
  NOT_FOUND: "This appointment no longer exists",
  FORBIDDEN: "You don't have permission to change this appointment",
  CANCELED: "Canceled appointments cannot be moved",
  SLOT_TAKEN: "This time slot is no longer available",
  NO_SEGMENTS: "At least one service is required",
  INVALID_SEGMENT: "Each service needs a staff member",
  INVALID_LOCATION: "This location does not belong to the salon",
  INVALID_SERVICE_VARIANT: "This service is no longer available",
  INVALID_STAFF: "This staff member does not belong to the salon",
  INVALID_END: "The end time is too early for these services",
  INVALID_CLIENT: "This client does not belong to the salon",
  STAFF_NOT_QUALIFIED: "The selected staff member doesn't offer this service at this location",
  STAFF_INACTIVE: "This staff member is inactive",
  SERVICE_NOT_AT_LOCATION: "This service isn't offered at this location",
  SEGMENT_CHECKED_OUT: "This service has already been checked out and can't be removed",
  INVALID_PHASES: "Phases must be busy, free or buffer",
  NO_BUSY_PHASE: "At least one busy phase is required",
};

export function staffEditErrorMessage(code: string): string {
  return STAFF_EDIT_ERROR_MESSAGES[code] ?? `Could not save the change (${code})`;
}

const STAFF_EDIT_ERROR_KEYS = {
  NOT_FOUND: "error.appointmentNotFound",
  FORBIDDEN: "error.noPermission",
  SLOT_TAKEN: "error.slotTaken",
  INVALID_SERVICE_VARIANT: "error.serviceUnavailable",
  STAFF_NOT_QUALIFIED: "error.staffNotQualified",
  STAFF_INACTIVE: "error.staffInactive",
  SERVICE_NOT_AT_LOCATION: "error.serviceNotAtLocation",
  SEGMENT_CHECKED_OUT: "error.serviceCheckedOut",
  INVALID_END: "error.endTooEarly",
  INVALID_CLIENT: "error.invalidClient",
} as const;

export type StaffEditErrorKey =
  (typeof STAFF_EDIT_ERROR_KEYS)[keyof typeof STAFF_EDIT_ERROR_KEYS];

/** Translation key under `appointments` for refusals staff can act on. */
export function staffEditErrorKey(code: string | null | undefined): StaffEditErrorKey | null {
  if (!code || !(code in STAFF_EDIT_ERROR_KEYS)) return null;
  return STAFF_EDIT_ERROR_KEYS[code as keyof typeof STAFF_EDIT_ERROR_KEYS];
}
