import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { corsHeaders } from "@/shared/cors";
import { BadResponse, OkResponse } from "@/shared/responses";
import { getAuthContext } from "@/shared/auth-context";
import { requireCompanyPermission } from "@/shared/auth-permission";

const MOLLIE_AUTH = "https://my.mollie.com/oauth2/authorize";
const MOLLIE_TOKEN = "https://api.mollie.com/oauth2/tokens";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
  const url = new URL(req.url);

  if (req.method === "GET" && url.searchParams.get("code")) {
    return await finishOAuth(url);
  }

  if (req.method !== "POST") return new BadResponse("Method not allowed", 405);
  const auth = await getAuthContext(req);
  const body = await req.json();
  const companyId = String(body.company_id ?? "");
  await requireCompanyPermission(auth, companyId, "billing:manage");

  const clientId = Deno.env.get("MOLLIE_CLIENT_ID");
  const redirect = Deno.env.get("MOLLIE_REDIRECT_URL");
  if (!clientId || !redirect) return new BadResponse("MOLLIE_NOT_CONFIGURED", 409, "Mollie Connect is not configured");

  const authorize = new URL(MOLLIE_AUTH);
  authorize.searchParams.set("client_id", clientId);
  authorize.searchParams.set("redirect_uri", redirect);
  authorize.searchParams.set("state", companyId);
  authorize.searchParams.set("scope", "payments.read payments.write refunds.read refunds.write organizations.read profiles.read");
  authorize.searchParams.set("response_type", "code");
  authorize.searchParams.set("approval_prompt", "auto");
  return new OkResponse({ success: true, url: authorize.toString() });
});

async function finishOAuth(url: URL): Promise<Response> {
  const code = url.searchParams.get("code");
  const companyId = url.searchParams.get("state");
  const clientId = Deno.env.get("MOLLIE_CLIENT_ID");
  const clientSecret = Deno.env.get("MOLLIE_CLIENT_SECRET");
  const redirect = Deno.env.get("MOLLIE_REDIRECT_URL");
  if (!code || !companyId || !clientId || !clientSecret || !redirect) {
    return new Response("Mollie callback is incomplete", { status: 400 });
  }

  const tokenResponse = await fetch(MOLLIE_TOKEN, {
    method: "POST",
    headers: {
      Authorization: `Basic ${btoa(`${clientId}:${clientSecret}`)}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirect,
    }),
  });
  if (!tokenResponse.ok) return new Response(await tokenResponse.text(), { status: 502 });
  const tokens = await tokenResponse.json();

  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const org = await fetch("https://api.mollie.com/v2/organizations/me", {
    headers: { Authorization: `Bearer ${tokens.access_token}` },
  });
  const organization = org.ok ? await org.json() : { id: "mollie" };

  await supabase.from("company_payment_account").upsert({
    company_id: companyId,
    provider: "mollie",
    provider_account_id: organization.id,
    charges_enabled: true,
    payouts_enabled: true,
    details_submitted: true,
    account_kind: "mollie",
    needs_reonboarding: false,
  }, { onConflict: "company_id,provider" });

  const { data: secretId, error: secretError } = await supabase.rpc("store_integration_secret", {
    p_name: `mollie-refresh-${companyId}`,
    p_secret: tokens.refresh_token,
  });
  if (secretError || !secretId) return new Response("Could not store Mollie credentials", { status: 500 });

  await supabase.from("company_integrations").upsert({
    company_id: companyId,
    integration_type: "mollie",
    active: true,
    external_company_id: organization.id,
    refresh_token_secret_id: secretId,
    config: {
      access_token_expires_at: new Date(Date.now() + Number(tokens.expires_in ?? 3600) * 1000).toISOString(),
    },
  });

  return new Response("Mollie connected. You can close this window.", { status: 200 });
}
