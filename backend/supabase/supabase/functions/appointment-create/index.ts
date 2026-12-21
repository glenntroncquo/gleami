import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { bookingFailedResponse, createCorsResponse, OkResponse, BadResponse } from "@/shared/responses";
import { validateInput } from "@/shared/validation";
import { RepositoryError, BookingLocationError } from "@/shared/errors";
import { createAppointmentSchema } from "../_shared/appointment/commands/create-with-referral/schema.ts";
import { createAppointmentHandler } from "../_shared/appointment/commands/create-with-referral/handler.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return createCorsResponse();
  }
  try {
    const body = await req.json();

    const validatedInput = validateInput(createAppointmentSchema, body);
    if (validatedInput instanceof BadResponse) {
      return validatedInput;
    }

    const result = await createAppointmentHandler(validatedInput);

    switch (result.outcome) {
      case "success":
        return new OkResponse({
          success: true,
          booking_id: result.bookingId,
          client_id: result.clientId,
          image_path: result.imagePath,
          total_services: result.totalServices,
          total_duration: result.totalDuration,
        });
      case "invalid_service_variant":
        return new BadResponse(
          `Could not retrieve duration from service variant ${result.serviceVariantId}`,
          400,
        );
      case "invalid_image_data":
        return new BadResponse("Invalid image data format", 400);
      case "image_upload_failed":
        return new BadResponse("Image upload failed", 500);
      case "policy_required":
        return new BadResponse("POLICY_REQUIRED", 409, "Accept the booking payment policy before booking");
      case "booking_failed":
        return bookingFailedResponse(result.errorKey);
    }
  } catch (err) {
    if (err instanceof BookingLocationError) {
      return new BadResponse(err.message, 400, err.code);
    }
    if (err instanceof RepositoryError) {
      console.error(err);
      return new BadResponse("Database query failed", 500);
    }
    console.error(err);
    return new BadResponse("Internal server error", 500);
  }
});
