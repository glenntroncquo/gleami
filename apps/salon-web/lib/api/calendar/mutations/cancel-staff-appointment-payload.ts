export type CancelStaffAppointmentBody = {
  appointmentId: string;
  /** Absent for a walk-in: it is matched by company and location instead. */
  clientId?: string;
  companyId: string;
  locationId?: string;
};

/**
 * CamelCase body for appointment-cancel. Optional locationId is the same
 * shop id used for the client-side lookup (selected shop, else the row).
 */
export function buildCancelStaffAppointmentBody(input: {
  appointmentId: string;
  clientId?: string | null;
  companyId: string;
  locationId?: string | null;
}): CancelStaffAppointmentBody {
  const body: CancelStaffAppointmentBody = {
    appointmentId: input.appointmentId,
    companyId: input.companyId,
  };
  const clientId = input.clientId?.trim();
  if (clientId) body.clientId = clientId;
  const locationId = input.locationId?.trim();
  if (locationId) body.locationId = locationId;
  return body;
}
