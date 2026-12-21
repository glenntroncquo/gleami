import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { sendEmail, transactionalFrom } from "../_shared/infrastructure/email/resend.ts";

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("method not allowed", { status: 405 });
  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: rows, error } = await supabase.from("low_stock").select("company_id, name, available, reorder_point, location_id");
  if (error) return new Response(error.message, { status: 500 });

  const byCompany = new Map<string, typeof rows>();
  for (const row of rows ?? []) {
    const list = byCompany.get(row.company_id) ?? [];
    list.push(row);
    byCompany.set(row.company_id, list);
  }

  let sent = 0;
  for (const [companyId, items] of byCompany) {
    const { data: company } = await supabase.from("company").select("name, email").eq("id", companyId).maybeSingle();
    if (!company?.email || !items?.length) continue;
    const lines = items.map((item) => `${item.name ?? "Product"}: ${item.available} (reorder ${item.reorder_point})`).join("\n");
    try {
      await sendEmail({
        from: transactionalFrom(company.name ?? "Gleami"),
        to: [company.email],
        subject: `Low stock at ${company.name ?? "your salon"}`,
        text: `These products are at or below the reorder point:\n\n${lines}`,
      });
      sent += 1;
    } catch (sendError) {
      console.error("Low-stock digest email failed", companyId, sendError);
    }
  }

  return new Response(JSON.stringify({ success: true, companies: byCompany.size, sent }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
});
