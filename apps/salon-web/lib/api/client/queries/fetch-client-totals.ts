import type { SupabaseClient } from "@supabase/supabase-js";
import { format } from "date-fns";

import { netReceived, type ReceivedPayment } from "@/lib/client-history/client-profile";
import { withLocationId } from "@/lib/location";
import { createClient } from "@/lib/supabase/client";

const PAYMENT_PAGE = 1000;

export type ClientTotals = { visits: number; spent: number };

/** Over the client's whole history, not only the loaded pages. */
export async function fetchClientTotals(
  clientId: string,
  locationId: string | null,
): Promise<ClientTotals> {
  const [visits, spent] = await Promise.all([
    countVisits(clientId, locationId),
    sumSpent(clientId, locationId),
  ]);
  return { visits, spent };
}

async function countVisits(clientId: string, locationId: string | null): Promise<number> {
  const query = createClient()
    .from("appointment")
    .select("id", { count: "exact", head: true })
    .eq("client_id", clientId)
    .not("is_canceled", "is", true)
    .or("status.is.null,status.not.in.(canceled,no_show)")
    // Appointments are stored as salon wall clock.
    .lte("start", format(new Date(), "yyyy-MM-dd'T'HH:mm:ss"));
  const { count, error } = await withLocationId(query, locationId);
  if (error) throw new Error(error.message);
  return count ?? 0;
}

async function sumSpent(clientId: string, locationId: string | null): Promise<number> {
  // The generated Database types do not list the refund table yet.
  const db = createClient() as unknown as SupabaseClient;
  let spent = 0;
  for (let from = 0; ; from += PAYMENT_PAGE) {
    const query = db
      .from("payment")
      .select(
        "amount_gross, status, order:order_id!inner ( client_id ), refund!refund_payment_id_fkey ( amount, status )",
      )
      .eq("order.client_id", clientId);
    const { data, error } = await withLocationId(query, locationId)
      .order("id")
      .range(from, from + PAYMENT_PAGE - 1);
    if (error) throw new Error(error.message);
    const payments = data as unknown as ReceivedPayment[];
    spent += netReceived(payments);
    if (payments.length < PAYMENT_PAGE) return spent;
  }
}
