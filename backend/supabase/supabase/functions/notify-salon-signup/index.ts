import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { assertInternalSecret } from "@/shared/internal-secret";
import { UnauthenticatedError } from "@/shared/errors";
import { createSupabaseClient } from "@/shared/supabase";
import { escapeHtml, sanitizeDisplayName } from "@/shared/escape-html";
import { sendEmail, transactionalFrom } from "@/shared/resend";

/** Hardcoded ops inbox for new salon owner signups. */
const NOTIFY_SIGNUP_TO = "info@gleami.eu";

function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function ownerDisplayName(firstName: string | null, lastName: string | null): string {
  return [firstName, lastName].map((part) => (part ?? "").trim()).filter(Boolean).join(" ");
}

/**
 * Fire-and-forget internal webhook: signup already committed; a failed send is
 * only logged. A future outbox/queue can add durable retries without blocking
 * registration.
 */
Deno.serve(async (req) => {
  try {
    assertInternalSecret(req);

    const webhookPayload = await req.json().catch(() => ({}));
    const record = webhookPayload?.record ?? null;
    const companyId = typeof record?.company_id === "string" ? record.company_id : "";
    const userId = typeof record?.user_id === "string" ? record.user_id : "";
    const membershipId = typeof record?.id === "string" ? record.id : "";

    if (!companyId || !userId) {
      console.log("notify-salon-signup skipped: missing company_id or user_id on record");
      return json({ success: true, skipped: true, reason: "MISSING_RECORD" }, 200);
    }

    const supabase = createSupabaseClient();

    const { data: company, error: companyError } = await supabase
      .from("company")
      .select("id, name, city, country, created_at")
      .eq("id", companyId)
      .maybeSingle();

    if (companyError) {
      console.error("notify-salon-signup company lookup failed", companyError);
      return json({ success: true, skipped: true, reason: "COMPANY_LOOKUP_FAILED" }, 200);
    }
    if (!company) {
      console.log("notify-salon-signup skipped: company not found", companyId);
      return json({ success: true, skipped: true, reason: "COMPANY_NOT_FOUND" }, 200);
    }

    const { data: staff, error: staffError } = await supabase
      .from("staff")
      .select("first_name, last_name, email, phone")
      .eq("company_id", companyId)
      .eq("user_id", userId)
      .maybeSingle();

    if (staffError) {
      console.error("notify-salon-signup staff lookup failed", staffError);
    }

    const salonName = (company.name ?? "").trim() || "Onbekende salon";
    const ownerName = ownerDisplayName(staff?.first_name ?? null, staff?.last_name ?? null) ||
      "Onbekend";
    const ownerEmail = (staff?.email ?? "").trim() || "—";
    const ownerPhone = (staff?.phone ?? "").trim() || "—";
    const city = (company.city ?? "").trim() || "—";
    const country = (company.country ?? "").trim() || "—";
    const createdAt = company.created_at
      ? String(company.created_at)
      : (typeof record?.created_at === "string" ? record.created_at : "—");

    const subject = `Nieuwe salon aanmelding: ${sanitizeDisplayName(salonName)}`;
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"></head>
<body style="font-family:Arial,sans-serif;line-height:1.6;color:#222;max-width:600px;margin:0 auto;padding:20px;">
<p>Er is een nieuwe salon owner aangemeld.</p>
<ul>
<li><strong>Salon:</strong> ${escapeHtml(salonName)}</li>
<li><strong>Eigenaar:</strong> ${escapeHtml(ownerName)}</li>
<li><strong>Email:</strong> ${escapeHtml(ownerEmail)}</li>
<li><strong>Telefoon:</strong> ${escapeHtml(ownerPhone)}</li>
<li><strong>Stad:</strong> ${escapeHtml(city)}</li>
<li><strong>Land:</strong> ${escapeHtml(country)}</li>
<li><strong>Aangemaakt:</strong> ${escapeHtml(createdAt)}</li>
<li><strong>Company id:</strong> ${escapeHtml(companyId)}</li>
<li><strong>User id:</strong> ${escapeHtml(userId)}</li>
</ul>
</body></html>`;

    const text = [
      "Er is een nieuwe salon owner aangemeld.",
      `Salon: ${salonName}`,
      `Eigenaar: ${ownerName}`,
      `Email: ${ownerEmail}`,
      `Telefoon: ${ownerPhone}`,
      `Stad: ${city}`,
      `Land: ${country}`,
      `Aangemaakt: ${createdAt}`,
      `Company id: ${companyId}`,
      `User id: ${userId}`,
    ].join("\n");

    try {
      const result = await sendEmail({
        from: transactionalFrom("Gleami"),
        to: [NOTIFY_SIGNUP_TO],
        subject,
        html,
        text,
        idempotencyKey: `notify-salon-signup:${companyId}:${userId}`,
      });
      return json({
        success: true,
        emailId: result.id,
        membershipId: membershipId || null,
        companyId,
        userId,
      }, 200);
    } catch (sendError) {
      // Fire-and-forget: do not fail the webhook hard; outbox/queue later.
      console.error("notify-salon-signup Resend failed", sendError);
      return json({
        success: false,
        error: sendError instanceof Error ? sendError.message : "MAIL_FAILED",
        companyId,
        userId,
      }, 200);
    }
  } catch (error) {
    if (error instanceof UnauthenticatedError) {
      return json({ success: false, error: "Unauthorized" }, 401);
    }
    const message = error instanceof Error ? error.message : "Unknown error occurred";
    console.error("notify-salon-signup error", error);
    return json({
      success: false,
      error: message,
      timestamp: new Date().toISOString(),
    }, 500);
  }
});
