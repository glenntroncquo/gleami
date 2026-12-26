import { formatLocalTimestamp } from "../layout-segments";

export type CreateStaffAppointmentService = {
  serviceId: string;
  serviceVariantId: string;
  staffId?: string;
};

export type CreateStaffAppointmentInput = {
  start: Date;
  /** Only when staff chose another end than the treatments add up to. */
  end?: Date;
  staffId: string;
  companyId: string;
  locationId?: string;
  services: CreateStaffAppointmentService[];
  price?: number;
  clientId?: string;
  /** True when staff chose "Walk-in": no client record is created. */
  walkIn?: boolean;
  firstName?: string;
  lastName?: string;
  email?: string;
  phone?: string;
  notes?: string;
  staffNotes?: string;
  imageData?: string | null;
};

export type CreateStaffAppointmentBody = {
  start: string;
  end?: string;
  staffId: string;
  companyId: string;
  locationId?: string;
  services: CreateStaffAppointmentService[];
  price?: number;
  clientId?: string;
  firstName?: string;
  lastName?: string;
  email?: string;
  phone?: string;
  notes?: string;
  staff_notes?: string;
  imageData?: string | null;
};

/**
 * Without clientId the edge function resolves the client from what staff
 * typed: an email finds or creates the salon's client, a phone creates one,
 * and a walk-in (no email, no phone) leaves the visit without a client while
 * the typed name is kept on the visit. The typed person fields are always
 * sent; they are kept on the visit.
 */
export function buildCreateStaffAppointmentBody(
  input: CreateStaffAppointmentInput,
): CreateStaffAppointmentBody {
  const body: CreateStaffAppointmentBody = {
    start: formatLocalTimestamp(input.start),
    staffId: input.staffId,
    companyId: input.companyId,
    services: input.services.map((service) => ({
      serviceId: service.serviceId,
      serviceVariantId: service.serviceVariantId,
      ...(service.staffId ? { staffId: service.staffId } : {}),
    })),
    // A walk-in must not carry contact details: they would create a client.
    email: input.walkIn ? "" : input.email?.trim() ?? "",
  };

  if (input.end) body.end = formatLocalTimestamp(input.end);
  if (input.locationId) body.locationId = input.locationId;
  if (input.price != null) body.price = input.price;
  if (!input.walkIn && input.clientId?.trim()) body.clientId = input.clientId.trim();
  if (input.firstName?.trim()) body.firstName = input.firstName.trim();
  if (input.lastName?.trim()) body.lastName = input.lastName.trim();
  if (!input.walkIn && input.phone?.trim()) body.phone = input.phone.trim();
  if (input.notes) body.notes = input.notes;
  if (input.staffNotes) body.staff_notes = input.staffNotes;
  if (input.imageData) body.imageData = input.imageData;

  return body;
}

/**
 * The client picked from search, as long as the email field still holds
 * that client's email. Typing another email means a different person.
 */
export function pickedClientId(
  picked: { id: string; email: string | null } | null,
  email: string,
): string | undefined {
  if (!picked) return undefined;
  const normalize = (value: string | null) => (value ?? "").trim().toLowerCase();
  return normalize(picked.email) === normalize(email) ? picked.id : undefined;
}

/** Refusal code from an appointment-create-staff error body. */
export function createStaffAppointmentErrorCode(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const record = body as Record<string, unknown>;
  for (const field of ["errorKey", "code"]) {
    const value = record[field];
    if (typeof value === "string" && value) return value;
  }
  const message = [record.error, record.message].find(
    (value) => typeof value === "string" && value,
  );
  if (
    typeof message === "string" &&
    message.startsWith("Could not retrieve duration from service variant")
  ) {
    return "INVALID_SERVICE_VARIANT";
  }
  return null;
}
