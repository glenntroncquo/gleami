-- Opening a bottle during a visit.
--
-- Whoever fills in the treatment fiche is the one holding the bottle, so
-- clients:manage is enough to record it. A mistake can be undone: the ledger is
-- append-only, so undoing writes a reversal instead of removing the movement.

create or replace function private.can_record_backbar_usage(p_company_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.has_permission_for_company('clients:manage', p_company_id)
    or private.has_permission_for_company('inventory:adjust', p_company_id)
    or private.has_permission_for_company('products:manage', p_company_id);
$$;

revoke all on function private.can_record_backbar_usage(uuid) from public;

create or replace function public.record_backbar_usage(
  p_location_id uuid,
  p_variant_id uuid,
  p_quantity numeric,
  p_staff_id uuid default null,
  p_appointment_id uuid default null,
  p_note text default null
)
returns public.backbar_usage
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_company uuid;
  v_staff uuid := p_staff_id;
  v_row public.backbar_usage;
begin
  select company_id into v_company from public.location where id = p_location_id;
  if v_company is null or not coalesce(private.can_record_backbar_usage(v_company), false) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.product_variant where id = p_variant_id and company_id = v_company
  ) then
    raise exception 'product not found' using errcode = 'P0002';
  end if;
  if p_appointment_id is not null then
    if not exists (
      select 1 from public.appointment where id = p_appointment_id and company_id = v_company
    ) then
      raise exception 'appointment not found' using errcode = 'P0002';
    end if;
    v_staff := coalesce(
      v_staff,
      (select s.staff_id from public.appointment_segment s
        where s.appointment_id = p_appointment_id and s.staff_id is not null
        order by s.sequence limit 1),
      (select a.staff_id from public.appointment a where a.id = p_appointment_id)
    );
  end if;

  insert into public.backbar_usage (
    company_id, location_id, variant_id, quantity, staff_id, appointment_id, note, created_by
  ) values (
    v_company, p_location_id, p_variant_id, p_quantity, v_staff, p_appointment_id, p_note, auth.uid()
  ) returning * into v_row;

  perform private.record_inventory_movements(jsonb_build_array(jsonb_build_object(
    'variant_id', p_variant_id,
    'location_id', p_location_id,
    'quantity_delta', -p_quantity,
    'reason', 'backbar_usage',
    'source_type', 'backbar_usage',
    'source_id', v_row.id,
    'idempotency_key', 'backbar:' || v_row.id::text
  )));
  return v_row;
end;
$$;

create or replace function public.undo_backbar_usage(p_usage_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.backbar_usage;
begin
  select * into v_row from public.backbar_usage where id = p_usage_id for update;
  -- Already undone, for example by a second tap.
  if not found then
    return;
  end if;
  if not coalesce(private.can_record_backbar_usage(v_row.company_id), false) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  delete from public.backbar_usage where id = v_row.id;
  perform private.record_inventory_movements(jsonb_build_array(jsonb_build_object(
    'variant_id', v_row.variant_id,
    'location_id', v_row.location_id,
    'quantity_delta', v_row.quantity,
    'reason', 'reversal',
    'source_type', 'backbar_usage',
    'source_id', v_row.id,
    'idempotency_key', 'backbar-undo:' || v_row.id::text
  )));
end;
$$;

revoke all on function public.undo_backbar_usage(uuid) from public, anon;
grant execute on function public.undo_backbar_usage(uuid) to authenticated, service_role;

create index if not exists backbar_usage_appointment_id_idx
  on public.backbar_usage (appointment_id) where appointment_id is not null;
