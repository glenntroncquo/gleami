import { createClient } from "@/lib/supabase/client";
import {
  clientListRange,
  isClientSortColumn,
  type ClientSortColumn,
} from "./client-page";

export type ClientListRow = {
  id: string;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  phone: string | null;
  created_at: string;
  updated_at: string | null;
};

export type ClientPage = {
  rows: ClientListRow[];
  total: number;
};

function asClientRow(value: unknown): ClientListRow | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Partial<ClientListRow>;
  if (typeof row.id !== "string" || row.id.length === 0) return null;
  return {
    id: row.id,
    first_name: typeof row.first_name === "string" ? row.first_name : null,
    last_name: typeof row.last_name === "string" ? row.last_name : null,
    email: typeof row.email === "string" ? row.email : null,
    phone: typeof row.phone === "string" ? row.phone : null,
    created_at: typeof row.created_at === "string" ? row.created_at : "",
    updated_at: typeof row.updated_at === "string" ? row.updated_at : null,
  };
}

/**
 * One page of the salon's clients, through the same database search the
 * appointment and mobile pickers use (name, email, phone; accents and spaces
 * ignored). With a location, only clients linked to that shop are listed.
 */
export async function fetchClientPage(args: {
  companyId: string | null;
  locationId: string | null;
  pageIndex: number;
  pageSize: number;
  search: string;
  sortColumn: string;
  sortDescending: boolean;
}): Promise<ClientPage> {
  if (!args.companyId) return { rows: [], total: 0 };

  const { from, to } = clientListRange(args.pageIndex, args.pageSize);
  const sortColumn: ClientSortColumn = isClientSortColumn(args.sortColumn)
    ? args.sortColumn
    : "first_name";

  const { data, error } = await createClient().rpc("search_company_clients", {
    p_company_id: args.companyId,
    p_search: args.search.trim(),
    p_location_id: args.locationId ?? undefined,
    p_sort: sortColumn,
    p_descending: args.sortDescending,
    p_limit: to - from + 1,
    p_offset: from,
  });
  if (error) {
    throw new Error(error.message || "Failed to load clients");
  }

  const result = Array.isArray(data) ? data : [];
  const rows = result
    .map(asClientRow)
    .filter((row): row is ClientListRow => row !== null);
  const total = Number(result[0]?.total_count ?? 0);

  return { rows, total };
}
