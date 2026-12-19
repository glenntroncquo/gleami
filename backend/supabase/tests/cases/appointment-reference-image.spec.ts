import { describe, expect, it } from "vitest";
import { appointmentImagePublicUrl } from "../../supabase/functions/_shared/appointment/image-url.ts";
import {
  toAppointmentListItem,
  type AppointmentListItemRow,
} from "../../supabase/functions/_shared/appointment/mapper.ts";
import { toAppointmentListItemDto } from "../../supabase/functions/_shared/appointment/queries/list/dto.ts";
import {
  createConfirmationEmailText,
  createSimpleHtmlEmail,
  createStaffEmailText,
  type EmailData,
} from "../../supabase/functions/_shared/appointment/notifications/confirmation-email.ts";

const SUPABASE_URL = "https://project.supabase.co";
const IMAGE_PATH = "11111111-1111-1111-1111-111111111111/appointments/abc.png";
const IMAGE_URL = `${SUPABASE_URL}/storage/v1/object/public/company/${IMAGE_PATH}`;

describe("appointmentImagePublicUrl", () => {
  it("builds the public company-bucket URL", () => {
    expect(appointmentImagePublicUrl(SUPABASE_URL, IMAGE_PATH)).toBe(IMAGE_URL);
  });

  it("tolerates a trailing slash on the Supabase URL", () => {
    expect(appointmentImagePublicUrl(`${SUPABASE_URL}/`, IMAGE_PATH)).toBe(IMAGE_URL);
  });

  it("returns null when there is no image", () => {
    expect(appointmentImagePublicUrl(SUPABASE_URL, null)).toBeNull();
    expect(appointmentImagePublicUrl(SUPABASE_URL, "")).toBeNull();
  });
});

function listRow(imagePath: string | null): AppointmentListItemRow {
  return {
    id: "a1",
    start: "2026-12-20T10:00:00Z",
    end: "2026-12-20T11:00:00Z",
    notes: null,
    image_path: imagePath,
    is_canceled: false,
    staff: null,
    appointment_segment: [],
  };
}

describe("appointment-list mapper and DTO", () => {
  it("carries image_path through the mapper and resolves image_url in the DTO", () => {
    const entity = toAppointmentListItem(listRow(IMAGE_PATH));
    expect(entity.imagePath).toBe(IMAGE_PATH);
    expect(toAppointmentListItemDto(entity, SUPABASE_URL).image_url).toBe(IMAGE_URL);
  });

  it("returns image_url null when no image was uploaded", () => {
    const entity = toAppointmentListItem(listRow(null));
    expect(entity.imagePath).toBeNull();
    expect(toAppointmentListItemDto(entity, SUPABASE_URL).image_url).toBeNull();
  });
});

function emailData(imageUrl: string | null): EmailData {
  return {
    customerName: "Jane Doe",
    customerEmail: "jane@example.com",
    customerPhone: "",
    companyName: "Salon",
    companyStreet: "",
    companyCity: "",
    companyPostalCode: "",
    companyCountry: "",
    appointmentStart: "2026-12-20T10:00:00Z",
    appointmentEnd: "2026-12-20T11:00:00Z",
    staffName: "Sam",
    treatmentsList: "Knippen",
    appointmentNotes: null,
    cancelLink: "https://example.com/cancel",
    isNewClient: false,
    imageUrl,
  };
}

describe("confirmation email reference image", () => {
  it.each([
    ["client", false],
    ["staff", true],
  ])("renders a linked image in the %s HTML email when present", (_label, isStaff) => {
    const html = createSimpleHtmlEmail(emailData(IMAGE_URL), isStaff);
    expect(html).toContain(`<img src="${IMAGE_URL}"`);
    expect(html).toContain(`<a href="${IMAGE_URL}"`);
  });

  it.each([
    ["client", false],
    ["staff", true],
  ])("omits the image block in the %s HTML email when null", (_label, isStaff) => {
    const html = createSimpleHtmlEmail(emailData(null), isStaff);
    expect(html).not.toContain("<img");
    expect(html).not.toContain("Referentiefoto");
    expect(html).not.toContain("referentiefoto");
  });

  it("escapes the URL inside HTML attributes", () => {
    const html = createSimpleHtmlEmail(emailData('https://x.test/a"b.png'), false);
    expect(html).toContain('src="https://x.test/a&quot;b.png"');
  });

  it("links the image in both plain-text fallbacks when present", () => {
    expect(createConfirmationEmailText(emailData(IMAGE_URL))).toContain(
      `UW REFERENTIEFOTO:\n${IMAGE_URL}`,
    );
    expect(createStaffEmailText(emailData(IMAGE_URL))).toContain(
      `REFERENTIEFOTO VAN DE KLANT:\n${IMAGE_URL}`,
    );
  });

  it("omits the image from both plain-text fallbacks when null", () => {
    expect(createConfirmationEmailText(emailData(null))).not.toContain("REFERENTIEFOTO");
    expect(createStaffEmailText(emailData(null))).not.toContain("REFERENTIEFOTO");
  });
});
