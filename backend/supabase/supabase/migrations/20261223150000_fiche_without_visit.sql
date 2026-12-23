-- A treatment fiche without a visit.
--
-- Staff also write a formula down when there is no appointment for it: a client
-- who brings a card from another salon, or a colour agreed on by phone. Such a
-- fiche belongs to the client only, and created_at is its date.

alter table public.client_treatment_fiche alter column appointment_id drop not null;

comment on table public.client_treatment_fiche is
  'A treatment record: at most one per visit, or without a visit when appointment_id is null. Stores the formula so a later visit can repeat it. Does not change stock.';

create or replace function private.client_treatment_fiche_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_client public.client;
  v_appointment public.appointment;
begin
  select * into v_client from public.client where id = new.client_id;
  if not found then
    raise exception 'client not found' using errcode = '23503';
  end if;

  -- Without a visit the client alone decides the salon.
  if new.appointment_id is null then
    new.company_id := v_client.company_id;
    new.updated_at := now();
    return new;
  end if;

  select * into v_appointment from public.appointment where id = new.appointment_id;
  if not found then
    raise exception 'appointment not found' using errcode = '23503';
  end if;

  if v_appointment.client_id is null then
    raise exception 'a treatment fiche needs a client' using errcode = '23514';
  end if;
  if v_appointment.client_id <> new.client_id then
    raise exception 'fiche client must match the visit' using errcode = '23514';
  end if;
  if v_appointment.company_id <> v_client.company_id then
    raise exception 'fiche client must belong to the visit salon' using errcode = '23514';
  end if;

  new.company_id := v_appointment.company_id;
  if new.staff_id is null then
    new.staff_id := v_appointment.staff_id;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

create or replace function private.replace_client_treatment_fiche_lines(
  p_fiche public.client_treatment_fiche,
  p_lines jsonb
)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_line jsonb;
  v_index integer := 0;
  v_product_id uuid;
  v_product_name text;
  v_quantity numeric;
begin
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' then
    raise exception 'lines must be an array' using errcode = '22023';
  end if;

  delete from public.client_treatment_fiche_line where fiche_id = p_fiche.id;

  for v_line in select value from jsonb_array_elements(p_lines)
  loop
    v_product_id := nullif(v_line->>'product_id', '')::uuid;
    v_product_name := nullif(btrim(coalesce(v_line->>'product_name', '')), '');
    v_quantity := nullif(v_line->>'quantity', '')::numeric;

    insert into public.client_treatment_fiche_line (
      fiche_id,
      company_id,
      product_id,
      product_name,
      specification,
      quantity,
      unit,
      note,
      sort_order
    ) values (
      p_fiche.id,
      p_fiche.company_id,
      v_product_id,
      coalesce(v_product_name, ''),
      nullif(btrim(coalesce(v_line->>'specification', '')), ''),
      v_quantity,
      nullif(btrim(coalesce(v_line->>'unit', '')), ''),
      nullif(btrim(coalesce(v_line->>'note', '')), ''),
      coalesce((v_line->>'sort_order')::integer, v_index)
    );
    v_index := v_index + 1;
  end loop;
end;
$$;

revoke all on function private.replace_client_treatment_fiche_lines(public.client_treatment_fiche, jsonb) from public;

create or replace function public.save_client_treatment_fiche(
  p_appointment_id uuid,
  p_notes text default null,
  p_lines jsonb default '[]'::jsonb
)
returns public.client_treatment_fiche
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_appointment public.appointment;
  v_fiche public.client_treatment_fiche;
begin
  if auth.uid() is null then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  select * into v_appointment from public.appointment where id = p_appointment_id;
  if not found then
    raise exception 'appointment not found' using errcode = 'P0002';
  end if;
  if not private.has_permission_for_company('clients:manage', v_appointment.company_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_appointment.client_id is null then
    raise exception 'a treatment fiche needs a client' using errcode = '23514';
  end if;
  insert into public.client_treatment_fiche (
    company_id, client_id, appointment_id, staff_id, notes, created_by
  ) values (
    v_appointment.company_id,
    v_appointment.client_id,
    v_appointment.id,
    v_appointment.staff_id,
    nullif(btrim(coalesce(p_notes, '')), ''),
    auth.uid()
  )
  on conflict (appointment_id) do update
    set notes = excluded.notes,
        staff_id = excluded.staff_id,
        updated_at = now()
  returning * into v_fiche;

  perform private.replace_client_treatment_fiche_lines(v_fiche, p_lines);
  return v_fiche;
end;
$$;

-- The caller picks the id, so saving again, also after a lost response, updates
-- the same fiche instead of adding a second one.
create or replace function public.save_client_fiche_without_visit(
  p_fiche_id uuid,
  p_client_id uuid,
  p_notes text default null,
  p_lines jsonb default '[]'::jsonb
)
returns public.client_treatment_fiche
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_company uuid;
  v_fiche public.client_treatment_fiche;
begin
  if auth.uid() is null then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  select company_id into v_company from public.client where id = p_client_id;
  if v_company is null
    or not coalesce(private.has_permission_for_company('clients:manage', v_company), false) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  insert into public.client_treatment_fiche (id, company_id, client_id, notes, created_by)
  values (
    p_fiche_id,
    v_company,
    p_client_id,
    nullif(btrim(coalesce(p_notes, '')), ''),
    auth.uid()
  )
  on conflict (id) do update
    set notes = excluded.notes,
        updated_at = now()
    where client_treatment_fiche.client_id = excluded.client_id
      and client_treatment_fiche.appointment_id is null
  returning * into v_fiche;
  -- The id is taken by a visit's fiche or by another client.
  if v_fiche.id is null then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  perform private.replace_client_treatment_fiche_lines(v_fiche, p_lines);
  return v_fiche;
end;
$$;

revoke all on function public.save_client_fiche_without_visit(uuid, uuid, text, jsonb) from public, anon;
grant execute on function public.save_client_fiche_without_visit(uuid, uuid, text, jsonb) to authenticated, service_role;
