import { createClient } from "jsr:@supabase/supabase-js@2";

export async function mollieAccessToken(companyId: string): Promise<string | null> {
  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: refresh } = await supabase.rpc("read_mollie_refresh_token", { p_company_id: companyId });
  const clientId = Deno.env.get("MOLLIE_CLIENT_ID");
  const clientSecret = Deno.env.get("MOLLIE_CLIENT_SECRET");
  if (!refresh || !clientId || !clientSecret) return null;
  const response = await fetch("https://api.mollie.com/oauth2/tokens", {
    method: "POST",
    headers: {
      Authorization: `Basic ${btoa(`${clientId}:${clientSecret}`)}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: String(refresh) }),
  });
  if (!response.ok) return null;
  const tokens = await response.json();
  return tokens.access_token ?? null;
}
