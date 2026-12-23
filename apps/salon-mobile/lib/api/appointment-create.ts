import { FunctionsHttpError } from '@supabase/supabase-js';

import { formatSalonWallClockTimestamp } from '@/components/calendar/date-utils';
import { supabase } from '@/lib/supabase';
import { ServiceVariantPhase } from '@/lib/api/services';

export type CreateAppointmentSegment = {
  serviceId: string;
  serviceVariantId: string;
  staffId: string;
  price: number;
  phases: ServiceVariantPhase[];
  durationMinutes: number;
};

export type CreateAppointmentPayload = {
  start: Date;
  companyId: string;
  locationId: string;
  segments: CreateAppointmentSegment[];
  firstName: string;
  lastName: string;
  email: string;
  phone?: string;
  notes: string;
  clientId?: string;
  /** True when staff chose Walk-in: no client record is created. */
  walkIn?: boolean;
};

/** A refusal from appointment-create-staff, e.g. SLOT_TAKEN or INVALID_CLIENT. */
export class BookingError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'BookingError';
  }
}

async function bookingError(error: unknown): Promise<Error> {
  if (error instanceof FunctionsHttpError) {
    try {
      const body = await error.context.json();
      const code = body?.errorKey ?? body?.code;
      if (typeof code === 'string' && code) return new BookingError(code);
      if (typeof body?.message === 'string') return new Error(body.message);
      if (typeof body?.error === 'string') return new Error(body.error);
    } catch {
      // Body wasn't JSON — fall back to the generic message.
    }
    return new Error(error.message);
  }
  if (error instanceof Error) return error;
  return new Error('Booking failed');
}

/**
 * Staff booking goes through folded v1 `appointment-create-staff`.
 * After the backend fold that slug is the new-table implementation
 * (was `appointment-create-staff-v2`). Payload is services / variants
 * only — no treatmentId / priceOptionId aliases.
 */
export async function createAppointment(payload: CreateAppointmentPayload): Promise<{ id?: string; clientId?: string }> {
  if (payload.segments.length === 0) {
    throw new Error('At least one service is required');
  }

  const primaryStaffId = payload.segments[0].staffId;
  const totalPrice = payload.segments.reduce((sum, segment) => sum + Number(segment.price), 0);

  const { data, error } = await supabase.functions.invoke('appointment-create-staff', {
    body: {
      start: formatSalonWallClockTimestamp(payload.start),
      staffId: primaryStaffId,
      companyId: payload.companyId,
      locationId: payload.locationId,
      services: payload.segments.map((segment) => ({
        serviceId: segment.serviceId,
        serviceVariantId: segment.serviceVariantId,
        staffId: segment.staffId,
      })),
      price: totalPrice,
      ...(payload.walkIn || !payload.clientId ? {} : { clientId: payload.clientId }),
      firstName: payload.firstName,
      lastName: payload.lastName,
      // A walk-in must not carry contact details: they would create a client.
      email: payload.walkIn ? '' : payload.email,
      ...(!payload.walkIn && payload.phone?.trim() ? { phone: payload.phone.trim() } : {}),
      notes: payload.notes,
      imageData: null,
    },
  });

  if (error) {
    throw await bookingError(error);
  }

  return {
    id: data?.booking_id ?? data?.id,
    clientId: data?.client_id ?? data?.clientId,
  };
}
