import { supabaseAdmin } from "../../infrastructure/supabase/client.ts";
import { sendEmail, transactionalFrom } from "../../infrastructure/email/resend.ts";
import { fetchAppointmentServicesForEmail } from "./fetch-services.ts";
import { fetchNotificationPlace, placeToEmailAddress, staffNotificationRecipients } from "./place-fetch.ts";
import { appointmentCancelUrl, issueAppointmentAccessToken } from "../access-token.ts";
import { appointmentImagePublicUrl } from "../image-url.ts";
import {
  createConfirmationEmailText,
  createSimpleHtmlEmail,
  createStaffEmailText,
  type EmailData,
  formatTreatmentsList,
  staffEmailHeading,
} from "./confirmation-email.ts";

type AppointmentRow = {
  id: string;
  start: string;
  end: string;
  client_id: string | null;
  company_id: string;
  staff_id: string;
  location_id: string | null;
  notes: string | null;
  image_path: string | null;
};

export type SendAppointmentConfirmationResult = {
  sent: boolean;
  skipped: "past" | "no_email" | "walk_in" | null;
  clientEmailId?: string;
};

function isBeforeToday(appointmentStart: string) {
  const start = new Date(appointmentStart);
  const now = new Date();
  const appointmentDate = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  const currentDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return appointmentDate < currentDate;
}

/**
 * Sends the client confirmation and the salon/staff notice.
 * Skip cases return normally. A send failure throws so the queue can retry.
 * Idempotency keys make a retry of a send that already reached Resend a no-op.
 */
export async function sendAppointmentConfirmation(
  appointmentId: string,
): Promise<SendAppointmentConfirmationResult> {
  const { data: appointment, error: appointmentError } = await supabaseAdmin
    .from("appointment")
    .select("id, start, end, client_id, company_id, staff_id, location_id, notes, image_path")
    .eq("id", appointmentId)
    .single();

  if (appointmentError || !appointment) {
    throw new Error(`Appointment ${appointmentId} not found`);
  }

  const row = appointment as AppointmentRow;
  if (isBeforeToday(row.start)) {
    return { sent: false, skipped: "past" };
  }

  // A walk-in has no client to email: neither the client confirmation nor
  // the salon/staff notice is sent.
  if (!row.client_id) {
    return { sent: false, skipped: "walk_in" };
  }

  const { data: client, error: clientError } = await supabaseAdmin
    .from("client")
    .select("*")
    .eq("id", row.client_id)
    .single();
  if (clientError) throw new Error(`Error fetching client: ${clientError.message}`);
  if (!client) throw new Error(`Client with ID ${row.client_id} not found`);
  if (!client.email) {
    return { sent: false, skipped: "no_email" };
  }

  const { data: company, error: companyError } = await supabaseAdmin
    .from("company")
    .select("*")
    .eq("id", row.company_id)
    .single();
  if (companyError) throw new Error(`Error fetching company: ${companyError.message}`);
  if (!company) throw new Error(`Company with ID ${row.company_id} not found`);

  const place = await fetchNotificationPlace(company, row.location_id);

  const { data: staff, error: staffError } = await supabaseAdmin
    .from("staff")
    .select("*")
    .eq("id", row.staff_id)
    .single();
  if (staffError) throw new Error(`Error fetching staff: ${staffError.message}`);
  if (!staff) throw new Error(`Staff with ID ${row.staff_id} not found`);

  const treatments = await fetchAppointmentServicesForEmail(row.id);
  const { count: priorAppointmentCount, error: priorAppointmentError } = await supabaseAdmin
    .from("appointment")
    .select("id", { count: "exact", head: true })
    .eq("client_id", row.client_id)
    .eq("company_id", row.company_id)
    .eq("is_canceled", false)
    .neq("id", row.id);
  if (priorAppointmentError) {
    throw new Error(`Error checking prior appointments: ${priorAppointmentError.message}`);
  }

  const isNewClient = (priorAppointmentCount ?? 0) === 0;
  const manageToken = await issueAppointmentAccessToken(supabaseAdmin, row.id);
  const staffName = `${staff.first_name || ""} ${staff.last_name || ""}`.trim();
  const customerName = `${client.first_name || ""} ${client.last_name || ""}`.trim();
  const emailData: EmailData = {
    customerName,
    customerEmail: client.email,
    customerPhone: client.phone || "",
    companyName: company.name,
    ...placeToEmailAddress(place),
    appointmentStart: row.start,
    appointmentEnd: row.end,
    staffName,
    treatmentsList: formatTreatmentsList(treatments),
    appointmentNotes: row.notes,
    cancelLink: appointmentCancelUrl(row.id, manageToken),
    isNewClient,
    imageUrl: appointmentImagePublicUrl(Deno.env.get("SUPABASE_URL")!, row.image_path),
  };

  const clientSubject = `Afspraak bevestigd - ${company.name}`;
  const staffSubject = `${staffEmailHeading(isNewClient)}: ${customerName}`;
  const clientEmailResult = await sendEmail({
    from: transactionalFrom(company.name),
    to: [client.email],
    subject: clientSubject,
    text: createConfirmationEmailText(emailData),
    html: createSimpleHtmlEmail(emailData, false),
    idempotencyKey: `appointment-confirmation:${row.id}:client`,
  });

  const staffRecipients = staffNotificationRecipients(place.email, staff.email);
  for (const recipient of staffRecipients) {
    await sendEmail({
      from: transactionalFrom(company.name),
      to: [recipient],
      subject: staffSubject,
      text: createStaffEmailText(emailData),
      html: createSimpleHtmlEmail(emailData, true),
      idempotencyKey: `appointment-confirmation:${row.id}:staff:${recipient.toLowerCase()}`,
    });
  }

  return { sent: true, skipped: null, clientEmailId: clientEmailResult.id };
}
