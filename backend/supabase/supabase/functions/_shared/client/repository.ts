import { supabaseAdmin } from "../infrastructure/supabase/client.ts";
import { RepositoryError } from "../infrastructure/errors.ts";
import { toClient, toClientSearchResult } from "./mapper.ts";
import type { Client, ClientSearchResult } from "./entity.ts";

export interface SearchClientsByCompanyParams {
  searchTerm: string;
  companyId: string;
}

// Clients are owned by one salon (client.company_id). Bookings create them
// through the database functions; there is no email-only lookup here because
// the same email can belong to several salons.
export const clientRepository = {
  async findById(id: string): Promise<Client | null> {
    const { data, error } = await supabaseAdmin
      .from("client")
      .select("*")
      .eq("id", id)
      .maybeSingle();

    if (error) {
      throw new RepositoryError("Failed to fetch client by id", { cause: error });
    }

    return data ? toClient(data) : null;
  },

  async searchByCompany(params: SearchClientsByCompanyParams): Promise<ClientSearchResult[]> {
    const { data, error } = await supabaseAdmin.rpc("search_clients_by_company", {
      search_term: params.searchTerm,
      p_company_id: params.companyId,
    });

    if (error) {
      throw new RepositoryError("Failed to search clients", { cause: error });
    }

    return (data ?? []).map(toClientSearchResult);
  },

  async belongsToCompany(clientId: string, companyId: string): Promise<boolean> {
    const { data, error } = await supabaseAdmin
      .from("client")
      .select("id")
      .eq("id", clientId)
      .eq("company_id", companyId)
      .maybeSingle();

    if (error) {
      throw new RepositoryError("Failed to verify client company", { cause: error });
    }

    return data !== null;
  },
};
