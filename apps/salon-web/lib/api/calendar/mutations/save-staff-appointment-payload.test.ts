import {
  buildStaffUpdateAppointmentArgs,
  staffEditErrorCode,
  staffEditErrorKey,
  staffEditErrorMessage,
} from "./save-staff-appointment-payload";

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
  const args = buildStaffUpdateAppointmentArgs({
    appointmentId: "11111111-1111-1111-1111-111111111111",
    locationId: " 55555555-5555-5555-5555-555555555555 ",
    client: { id: " 22222222-2222-2222-2222-222222222222 ", email: " ann@example.com " },
    start: new Date(2026, 8, 17, 13, 30, 0, 0),
    notes: "window seat",
    staffNotes: "keratin",
    staffImagePath: null,
    segments: [
      {
        serviceVariantId: "33333333-3333-3333-3333-333333333333",
        staffId: "44444444-4444-4444-4444-444444444444",
      },
    ],
  });

  assertEqual(args.p_start, "2026-09-17T13:30:00", "start is the local wall clock");
  assertEqual(
    args.p_segments,
    [
      {
        service_variant_id: "33333333-3333-3333-3333-333333333333",
        staff_id: "44444444-4444-4444-4444-444444444444",
      },
    ],
    "segments only carry variant and staff",
  );
  assertEqual(args.p_client_id, "22222222-2222-2222-2222-222222222222", "client id is trimmed");
  assertEqual(args.p_client_email, "ann@example.com", "client email is trimmed");
  assertEqual(args.p_location_id, "55555555-5555-5555-5555-555555555555", "location id is trimmed");
  assertEqual(args.p_walk_in, false, "a client edit is not a walk-in");
  assertEqual(args.p_first_name, null, "a client edit sends no visit name");

  const walkIn = buildStaffUpdateAppointmentArgs({
    appointmentId: "11111111-1111-1111-1111-111111111111",
    client: { email: "  " },
    start: new Date(2026, 8, 17, 13, 30, 0, 0),
    notes: "",
    staffNotes: "",
    segments: [],
  });
  assertEqual(walkIn.p_client_id, null, "no client id keeps the current client");
  assertEqual(walkIn.p_client_email, null, "blank email becomes null");
  assertEqual(walkIn.p_location_id, null, "no location keeps the current location");
  assertEqual(walkIn.p_staff_image_path, null, "missing image path becomes null");
  assertEqual(walkIn.p_walk_in, false, "without the flag the current client stays");

  const explicitWalkIn = buildStaffUpdateAppointmentArgs({
    appointmentId: "11111111-1111-1111-1111-111111111111",
    client: { id: "22222222-2222-2222-2222-222222222222", email: "ann@example.com" },
    walkIn: true,
    firstName: " Maria ",
    lastName: "   ",
    start: new Date(2026, 8, 17, 13, 30, 0, 0),
    notes: "",
    staffNotes: "",
    segments: [],
  });
  assertEqual(explicitWalkIn.p_walk_in, true, "a walk-in edit is flagged");
  assertEqual(explicitWalkIn.p_client_id, null, "a walk-in edit drops the client id");
  assertEqual(explicitWalkIn.p_client_email, null, "a walk-in edit drops the client email");
  assertEqual(explicitWalkIn.p_first_name, "Maria", "the walk-in first name is trimmed and kept");
  assertEqual(explicitWalkIn.p_last_name, null, "a blank walk-in last name becomes null");

  assertEqual(staffEditErrorCode({ error: "SEGMENT_CHECKED_OUT" }), "SEGMENT_CHECKED_OUT", "reads the refusal code");
  assertEqual(staffEditErrorCode({ id: "x", start: "y" }), null, "a success payload has no code");
  assertEqual(staffEditErrorCode(null), null, "null data has no code");
  assertEqual(staffEditErrorKey("SEGMENT_CHECKED_OUT"), "error.serviceCheckedOut", "checked-out refusal is translated");
  assertEqual(staffEditErrorKey("INTERNAL"), null, "unknown codes are not translated");
  assertEqual(staffEditErrorMessage("WHATEVER"), "Could not save the change (WHATEVER)", "unknown codes stay visible");

  const longer = buildStaffUpdateAppointmentArgs({
    appointmentId: "11111111-1111-1111-1111-111111111111",
    client: { email: "" },
    start: new Date(2026, 8, 17, 13, 30),
    end: new Date(2026, 8, 17, 15, 0),
    notes: "",
    staffNotes: "",
    segments: [
      { serviceVariantId: "v1", staffId: "s1" },
      { serviceVariantId: "v2", staffId: "s1" },
    ],
  });
  assertEqual(
    longer.p_segments,
    [
      { service_variant_id: "v1", staff_id: "s1" },
      { service_variant_id: "v2", staff_id: "s1", end: "2026-09-17T15:00:00" },
    ],
    "the last treatment carries the chosen end",
  );
}

run();
console.log("save-staff-appointment-payload.test.ts passed");
