-- Reorder levels live on inventory_level. Clients may update an existing row,
-- but they cannot insert one: stock rows are created by the ledger. Saving a
-- product at a location that has never held stock therefore failed RLS.
create or replace function public.set_location_reorder(
  p_variant_id uuid,
  p_location_id uuid,
  p_reorder_point numeric default null,
  p_reorder_qty numeric default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_company uuid;
  v_location_company uuid;
begin
  if auth.uid() is null then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  select company_id into v_company
  from public.product_variant
  where id = p_variant_id;

  select company_id into v_location_company
  from public.location
  where id = p_location_id;

  if v_company is null or v_location_company is null or v_company <> v_location_company then
    raise exception 'variant and location must belong to the same company';
  end if;

  if not private.has_permission_for_company('products:manage', v_company) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  perform private.ensure_inventory_level(p_variant_id, p_location_id);

  update public.inventory_level
  set reorder_point = p_reorder_point,
      reorder_qty = p_reorder_qty,
      updated_at = now()
  where variant_id = p_variant_id
    and location_id = p_location_id;
end;
$$;

revoke all on function public.set_location_reorder(uuid, uuid, numeric, numeric) from public;
revoke all on function public.set_location_reorder(uuid, uuid, numeric, numeric) from anon;
grant execute on function public.set_location_reorder(uuid, uuid, numeric, numeric) to authenticated, service_role;
