import {
  buildCreateStaffAppointmentBody,
  createStaffAppointmentErrorCode,
  pickedClientId,
  type CreateStaffAppointmentInput,
} from "./create-staff-appointment-payload";

function assertEqual(actual: unknown, expected: unknown, message: string) {
  const actualText = JSON.stringify(actual);
  const expectedText = JSON.stringify(expected);
  if (actualText !== expectedText) {
    throw new Error(
      `${message}\n  expected: ${expectedText}\n  actual:   ${actualText}`,
    );
  }
}

function run() {
  const start = new Date(2026, 8, 17, 13, 0, 0, 0);
  const input: CreateStaffAppointmentInput = {
    start,
    staffId: "11111111-1111-1111-1111-111111111111",
    companyId: "22222222-2222-2222-2222-222222222222",
    locationId: "55555555-5555-5555-5555-555555555555",
    services: [
      {
        serviceId: "33333333-3333-3333-3333-333333333333",
        serviceVariantId: "44444444-4444-4444-4444-444444444444",
        staffId: "11111111-1111-1111-1111-111111111111",
      },
    ],
    price: 180,
    firstName: "Cindy",
    lastName: "De Koninck",
    email: "cindydekoninck4@gmail.com",
    phone: " +32 470 12 34 56 ",
    notes: "window seat",
    staffNotes: "keratin",
  };

  const body = buildCreateStaffAppointmentBody(input);

  assertEqual(body.start, "2026-09-17T13:00:00", "start is a local timestamp");
  assertEqual(body.email, "cindydekoninck4@gmail.com", "email is passed through");
  assertEqual(body.firstName, "Cindy", "firstName is passed through");
  assertEqual(body.lastName, "De Koninck", "lastName is passed through");
  assertEqual(body.phone, "+32 470 12 34 56", "phone is trimmed and passed through");
  assertEqual(body.staffId, input.staffId, "visit staffId is passed through");
  assertEqual(body.companyId, input.companyId, "companyId is passed through");
  assertEqual(body.locationId, input.locationId, "locationId is passed through");
  assertEqual(body.price, 180, "price is passed through");
  assertEqual(body.notes, "window seat", "notes is passed through");
  assertEqual(body.staff_notes, "keratin", "staff notes use staff_notes");
  assertEqual(
    body.services,
    [
      {
        serviceId: "33333333-3333-3333-3333-333333333333",
        serviceVariantId: "44444444-4444-4444-4444-444444444444",
        staffId: "11111111-1111-1111-1111-111111111111",
      },
    ],
    "services use serviceId / serviceVariantId / staffId",
  );
  assertEqual(
    Object.prototype.hasOwnProperty.call(body, "clientId"),
    false,
    "no clientId unless a client was picked",
  );
  assertEqual(
    buildCreateStaffAppointmentBody({
      ...input,
      clientId: "66666666-6666-6666-6666-666666666666",
    }).clientId,
    "66666666-6666-6666-6666-666666666666",
    "a picked client is sent as clientId",
  );
  assertEqual(
    Object.prototype.hasOwnProperty.call(body, "client_id"),
    false,
    "body must not send client_id",
  );

  const walkIn = buildCreateStaffAppointmentBody({
    start,
    staffId: input.staffId,
    companyId: input.companyId,
    services: input.services,
    email: "   ",
  });
  assertEqual(walkIn.email, "", "empty email is a walk-in");

  const explicitWalkIn = buildCreateStaffAppointmentBody({
    start,
    staffId: input.staffId,
    companyId: input.companyId,
    services: input.services,
    walkIn: true,
    firstName: "Maria",
    lastName: "Peeters",
    email: "maria@example.com",
    phone: " +32 470 11 22 33 ",
    clientId: "66666666-6666-6666-6666-666666666666",
  });
  assertEqual(explicitWalkIn.email, "", "a walk-in never sends an email");
  assertEqual(
    Object.prototype.hasOwnProperty.call(explicitWalkIn, "phone"),
    false,
    "a walk-in never sends a phone",
  );
  assertEqual(
    Object.prototype.hasOwnProperty.call(explicitWalkIn, "clientId"),
    false,
    "a walk-in never sends a client id",
  );
  assertEqual(explicitWalkIn.firstName, "Maria", "the walk-in name is sent");

  const phoneOnly = buildCreateStaffAppointmentBody({
    start,
    staffId: input.staffId,
    companyId: input.companyId,
    services: input.services,
    firstName: "Jan",
    phone: " 0470 11 22 33 ",
  });
  assertEqual(phoneOnly.email, "", "a phone-only booking has no email");
  assertEqual(phoneOnly.phone, "0470 11 22 33", "a phone is trimmed and sent in client mode");

  const picked = { id: "66666666-6666-6666-6666-666666666666", email: "cindy@example.com" };
  assertEqual(pickedClientId(picked, " Cindy@Example.com "), picked.id, "same email keeps the picked client");
  assertEqual(pickedClientId(picked, "other@example.com"), undefined, "another email drops the picked client");
  assertEqual(pickedClientId(null, "cindy@example.com"), undefined, "nothing picked");
  assertEqual(
    pickedClientId({ id: picked.id, email: null }, ""),
    picked.id,
    "a picked client without email stays picked while the email is empty",
  );

  assertEqual(
    createStaffAppointmentErrorCode({
      error: "Booking failed",
      message: "SLOT_TAKEN",
      code: "SLOT_TAKEN",
      errorKey: "SLOT_TAKEN",
    }),
    "SLOT_TAKEN",
    "errorKey is read from a booking failure",
  );
  assertEqual(
    createStaffAppointmentErrorCode({ success: false, error: "Invalid or expired session" }),
    null,
    "no code without errorKey/code",
  );
  assertEqual(
    createStaffAppointmentErrorCode({
      success: false,
      error:
        "Could not retrieve duration from service variant de1c9578-d273-4f6e-aea6-55f544151b0d",
    }),
    "INVALID_SERVICE_VARIANT",
    "a deleted or inactive variant is reported as unavailable",
  );
  assertEqual(
    Object.prototype.hasOwnProperty.call(walkIn, "firstName"),
    false,
    "omit blank firstName",
  );
  assertEqual(
    Object.prototype.hasOwnProperty.call(
      buildCreateStaffAppointmentBody({ ...input, phone: "  " }),
      "phone",
    ),
    false,
    "omit blank phone",
  );
  assertEqual("end" in buildCreateStaffAppointmentBody(input), false, "the treatments decide the end");
  assertEqual(
    buildCreateStaffAppointmentBody({ ...input, end: new Date(2026, 8, 17, 14, 20) }).end,
    "2026-09-17T14:20:00",
    "a chosen end is sent as wall-clock time",
  );
}

run();
console.log("create-staff-appointment.test.ts passed");
