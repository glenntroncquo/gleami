import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { mollieAccessToken } from "../_shared/payments/mollie/token.ts";

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("method not allowed", { status: 405 });
  const raw = await req.text();
  const signature = req.headers.get("x-mollie-signature");
  const secret = Deno.env.get("MOLLIE_WEBHOOK_SECRET");
  if (secret && signature) {
    const expected = await hmac(secret, raw);
    if (expected !== signature) return new Response("invalid signature", { status: 401 });
  }

  const payload = raw.startsWith("{") ? JSON.parse(raw) : Object.fromEntries(new URLSearchParams(raw));
  const paymentId = payload.id ?? payload.entityId;
  if (!paymentId) return new Response("ok", { status: 200 });

  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: payment } = await supabase
    .from("payment")
    .select("id, company_id, order_id, appointment_id, payment_method, status")
    .eq("provider_payment_intent_id", paymentId)
    .maybeSingle();
  if (!payment) return new Response("ok", { status: 200 });

  const token = await mollieAccessToken(payment.company_id);
  if (!token) return new Response("ok", { status: 200 });
  const remote = await fetch(`https://api.mollie.com/v2/payments/${paymentId}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!remote.ok) return new Response("fetch failed", { status: 502 });
  const body = await remote.json();
  if (body.status === "paid" && payment.status !== "succeeded") {
    await supabase.from("payment").update({
      status: "succeeded",
      payment_status: "paid",
      paid_at: new Date().toISOString(),
    }).eq("id", payment.id);
    if (payment.payment_method === "deposit" && !payment.order_id && payment.appointment_id) {
      await issueDepositReceipt(supabase, payment.id);
    }
  } else if (["failed", "canceled", "expired"].includes(body.status)) {
    await supabase.from("payment").update({
      status: "failed",
      payment_status: "failed",
    }).eq("id", payment.id);
  } else if (body.status === "refunded" || Number(body.amountRefunded?.value ?? 0) > 0) {
    const refunded = body.status === "refunded";
    await supabase.from("payment").update({
      status: refunded ? "refunded" : "partially_refunded",
      payment_status: refunded ? "refunded" : payment.status,
    }).eq("id", payment.id);
  }
  return new Response("ok", { status: 200 });
});

async function issueDepositReceipt(
  supabase: ReturnType<typeof createClient>,
  paymentId: string,
) {
  const { data: payment } = await supabase
    .from("payment")
    .select("id, company_id, location_id, appointment_id, order_id, amount, payment_method")
    .eq("id", paymentId)
    .maybeSingle();
  if (!payment || payment.payment_method !== "deposit" || payment.order_id || !payment.appointment_id) return;
  const amount = Number(payment.amount ?? 0);
  const { data: order } = await supabase.from("order").insert({
    company_id: payment.company_id,
    location_id: payment.location_id,
    status: "pending",
    payment_status: "unpaid",
    total_amount: amount,
    subtotal: amount,
    amount_paid: 0,
  }).select("id").single();
  if (!order) return;
  await supabase.from("order_item").insert({
    order_id: order.id,
    company_id: payment.company_id,
    location_id: payment.location_id,
    appointment_id: payment.appointment_id,
    quantity: 1,
    unit_price: amount,
    total: amount,
    vat_rate: 21,
    item_type: "deposit",
    item_name: "Voorschot",
  });
  await supabase.from("payment").update({ order_id: order.id }).eq("id", payment.id);
  await supabase.rpc("finalize_order", { p_order_id: order.id });
}

async function hmac(secret: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  return [...new Uint8Array(signature)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
