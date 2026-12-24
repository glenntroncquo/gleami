import { createClient } from "@/lib/supabase/client";

export type ClientNote = {
  id: string;
  note: string | null;
  created_at: string;
};

export async function fetchClientNotes(
  clientId: string,
  companyId: string,
): Promise<ClientNote[]> {
  const { data, error } = await createClient()
    .from("client_notes")
    .select("id, note, created_at")
    .eq("client_id", clientId)
    .eq("company_id", companyId)
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  return data;
}

/** Pass `createdAt` to put a deleted note back in its old place. */
export async function addClientNote(input: {
  clientId: string;
  companyId: string;
  note: string;
  createdAt?: string;
}): Promise<ClientNote> {
  const { data, error } = await createClient()
    .from("client_notes")
    .insert({
      client_id: input.clientId,
      company_id: input.companyId,
      note: input.note,
      ...(input.createdAt ? { created_at: input.createdAt } : {}),
    })
    .select("id, note, created_at")
    .single();
  if (error) throw new Error(error.message);
  return data;
}

export async function deleteClientNote(noteId: string): Promise<void> {
  const { error } = await createClient()
    .from("client_notes")
    .delete()
    .eq("id", noteId)
    .select("id")
    // A delete that row security blocks removes nothing and is not an error by itself.
    .single();
  if (error) throw new Error(error.message);
}
