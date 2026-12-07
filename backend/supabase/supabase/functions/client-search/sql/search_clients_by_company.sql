-- Reference copy only; do not apply this file.
-- Canonical source: supabase/migrations/20261204100000_client_per_salon.sql
-- (clients belong to one salon: client.company_id).

CREATE OR REPLACE FUNCTION public.search_clients_by_company(search_term text, p_company_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(id uuid, first_name text, last_name text, email text, rank real)
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  declare
    query tsquery;
  begin
    query := to_tsquery('simple', search_term || ':*');

    return query
    select
      c.id,
      c.first_name,
      c.last_name,
      c.email,
      ts_rank_cd(c.search_vector, query)::real as rank
    from client c
    where c.search_vector @@ query
      and (p_company_id is null or c.company_id = p_company_id)
    order by rank desc
    limit 50;
  end;
exception when others then
  return;
end;
$function$;
