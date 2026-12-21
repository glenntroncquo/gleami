import { addMinutes } from "date-fns";
import { resolveBookingLocation } from "../../../location/resolve.ts";
import { serviceRepository } from "../../../service/repository.ts";
import { appointmentRepository } from "../../repository.ts";
import { clientFacingMinutes } from "../../phases.ts";
import { uploadAppointmentImage } from "../../upload-image.ts";
import type { CreateAppointmentInput } from "./schema.ts";
import { supabaseAdmin } from "../../../infrastructure/supabase/client.ts";

export type CreateAppointmentOutcome =
  | {
      outcome: "success";
      bookingId: string;
      clientId: string;
      imagePath: string | null;
      totalServices: number;
      totalDuration: number;
    }
  | { outcome: "invalid_service_variant"; serviceVariantId: string }
  | { outcome: "invalid_image_data" }
  | { outcome: "image_upload_failed" }
  | { outcome: "booking_failed"; errorKey: string }
  | { outcome: "policy_required" };

export async function createAppointmentHandler(
  input: CreateAppointmentInput,
): Promise<CreateAppointmentOutcome> {
  const location = await resolveBookingLocation(input.companyId, input.locationId);

  const variants = await serviceRepository.findVariantsWithPhasesByIds(
    input.services.map((service) => service.serviceVariantId),
  );
  const variantById = new Map(variants.map((variant) => [variant.id, variant]));

  let totalDurationInMinutes = 0;
  for (const service of input.services) {
    const variant = variantById.get(service.serviceVariantId);
    if (!variant) {
      return { outcome: "invalid_service_variant", serviceVariantId: service.serviceVariantId };
    }
    const phaseDuration =
      variant.phases.length > 0
        ? clientFacingMinutes(variant.phases)
        : variant.clientDurationMinutes;
    totalDurationInMinutes += phaseDuration;
  }

  let imagePath: string | null = null;
  if (input.imageData) {
    const uploaded = await uploadAppointmentImage(input.companyId, input.imageData);
    if (uploaded === "invalid_format") {
      return { outcome: "invalid_image_data" };
    }
    if (uploaded === "upload_failed") {
      return { outcome: "image_upload_failed" };
    }
    imagePath = uploaded;
  }

  const { data: rule } = await supabaseAdmin.rpc("evaluate_booking_payment", {
    p_company_id: input.companyId,
    p_client_id: null,
    p_service_id: input.services[0]?.serviceId ?? null,
    p_price: input.price ?? 0,
  });
  const policy = rule && typeof rule === "object" ? rule as { action?: string; policy_text?: string } : null;
  if (policy?.action && policy.action !== "none" && !input.policyAccepted) {
    return { outcome: "policy_required" };
  }

  const start = input.start;
  const end = addMinutes(new Date(start), totalDurationInMinutes).toISOString();

  const booking = await appointmentRepository.createWithReferral({
    companyId: input.companyId,
    staffId: input.staffId,
    email: input.email,
    firstName: input.firstName,
    lastName: input.lastName,
    phone: input.phone ?? "",
    price: input.price ?? 0,
    notes: input.notes ?? "",
    durationInMinutes: totalDurationInMinutes,
    start,
    end,
    imagePath,
    segments: input.services.map((service) => ({
      serviceId: service.serviceId,
      serviceVariantId: service.serviceVariantId,
      staffId: service.staffId ?? input.staffId,
    })),
    referralCode: input.referralCode ?? null,
    locationId: location.locationId,
  });

  if (!booking.success) {
    return { outcome: "booking_failed", errorKey: booking.error };
  }

  if (policy) {
    await supabaseAdmin.from("appointment").update({
      policy_snapshot: policy,
      policy_accepted_at: input.policyAccepted ? new Date().toISOString() : null,
      deposit_amount: Number((policy as { amount?: number }).amount ?? 0) || null,
    }).eq("id", booking.id);
  }

  return {
    outcome: "success",
    bookingId: booking.id,
    clientId: booking.clientId,
    imagePath,
    totalServices: input.services.length,
    totalDuration: totalDurationInMinutes,
  };
}
