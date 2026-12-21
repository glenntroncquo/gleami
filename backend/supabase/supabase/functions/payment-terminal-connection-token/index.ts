import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { corsHeaders } from "@/shared/cors";
import { BadResponse, OkResponse } from "@/shared/responses";
import { getAuthContext } from "@/shared/auth-context";
import { requireCompanyPermission } from "@/shared/auth-permission";
import { stripe } from "@/shared/stripe";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
  if (req.method !== "POST") return new BadResponse("Method not allowed", 405);
  const auth = await getAuthContext(req);
  const body = await req.json();
  const companyId = String(body.company_id ?? "");
  await requireCompanyPermission(auth, companyId, "pos:manage");

  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: account } = await supabase
    .from("company_payment_account")
    .select("provider_account_id, account_kind, charges_enabled, needs_reonboarding")
    .eq("company_id", companyId)
    .eq("provider", "stripe")
    .maybeSingle();
  if (!account?.provider_account_id || !account.charges_enabled || account.needs_reonboarding || account.account_kind !== "full") {
    return new BadResponse("CHARGES_NOT_ENABLED", 409, "Card payments are not enabled");
  }

  const token = await stripe.terminal.connectionTokens.create(
    {},
    { stripeAccount: account.provider_account_id },
  );
  return new OkResponse({ success: true, secret: token.secret });
});
