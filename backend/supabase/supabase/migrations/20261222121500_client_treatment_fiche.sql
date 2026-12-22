-- Client treatment fiche (#120).
--
-- After a visit, staff record what was done and which products were used, so
-- the next visit can repeat the same treatment. The fiche stores the formula
-- only: saving it does not change stock. Catalog fields and backbar already
-- exist; this migration only adds the client record those screens will write.

create table public.client_treatment_fiche (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.company(id) on delete cascade,
  client_id uuid not null references public.client(id) on delete cascade,
  appointment_id uuid not null references public.appointment(id) on delete cascade,
  staff_id uuid references public.staff(id) on delete set null,
  notes text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint client_treatment_fiche_appointment_key unique (appointment_id)
);

create table public.client_treatment_fiche_line (
  id uuid primary key default gen_random_uuid(),
  fiche_id uuid not null references public.client_treatment_fiche(id) on delete cascade,
  company_id uuid not null references public.company(id) on delete cascade,
  product_id uuid references public.product(id) on delete set null,
  product_name text not null,
  specification text,
  quantity numeric,
  unit text,
  note text,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  constraint client_treatment_fiche_line_name_present check (btrim(product_name) <> ''),
  constraint client_treatment_fiche_line_qty_nonneg check (quantity is null or quantity >= 0)
);

create index client_treatment_fiche_company_id_idx
  on public.client_treatment_fiche (company_id);
create index client_treatment_fiche_client_id_created_at_idx
  on public.client_treatment_fiche (client_id, created_at desc);
create index client_treatment_fiche_staff_id_idx
  on public.client_treatment_fiche (staff_id);
create index client_treatment_fiche_line_fiche_id_idx
  on public.client_treatment_fiche_line (fiche_id, sort_order);
create index client_treatment_fiche_line_company_id_idx
  on public.client_treatment_fiche_line (company_id);
create index client_treatment_fiche_line_product_id_idx
  on public.client_treatment_fiche_line (product_id);

comment on table public.client_treatment_fiche is
  'One treatment record per visit. Stores the formula so a later visit can repeat it. Does not change stock.';
comment on table public.client_treatment_fiche_line is
  'Products used on a visit. product_id is optional; product_name is always kept so history stays readable.';

alter table public.client_treatment_fiche enable row level security;
alter table public.client_treatment_fiche_line enable row level security;

create policy "client_treatment_fiche select (clients:manage)"
  on public.client_treatment_fiche
  for select to authenticated
  using (private.has_permission_for_company('clients:manage', company_id));

create policy "client_treatment_fiche insert (clients:manage)"
  on public.client_treatment_fiche
  for insert to authenticated
  with check (private.has_permission_for_company('clients:manage', company_id));

create policy "client_treatment_fiche update (clients:manage)"
  on public.client_treatment_fiche
  for update to authenticated
  using (private.has_permission_for_company('clients:manage', company_id))
  with check (private.has_permission_for_company('clients:manage', company_id));

create policy "client_treatment_fiche delete (clients:manage)"
  on public.client_treatment_fiche
  for delete to authenticated
  using (private.has_permission_for_company('clients:manage', company_id));

create policy "client_treatment_fiche_line select (clients:manage)"
  on public.client_treatment_fiche_line
  for select to authenticated
  using (private.has_permission_for_company('clients:manage', company_id));

create policy "client_treatment_fiche_line insert (clients:manage)"
  on public.client_treatment_fiche_line
  for insert to authenticated
  with check (private.has_permission_for_company('clients:manage', company_id));

create policy "client_treatment_fiche_line update (clients:manage)"
  on public.client_treatment_fiche_line
  for update to authenticated
  using (private.has_permission_for_company('clients:manage', company_id))
  with check (private.has_permission_for_company('clients:manage', company_id));

create policy "client_treatment_fiche_line delete (clients:manage)"
  on public.client_treatment_fiche_line
  for delete to authenticated
  using (private.has_permission_for_company('clients:manage', company_id));

grant select, insert, update, delete on public.client_treatment_fiche to authenticated;
grant select, insert, update, delete on public.client_treatment_fiche_line to authenticated;
grant all on public.client_treatment_fiche to service_role;
grant all on public.client_treatment_fiche_line to service_role;

revoke all on public.client_treatment_fiche from anon;
revoke all on public.client_treatment_fiche_line from anon;

-- Keep company_id aligned with the client and appointment, and refuse a visit
-- that has no client. Walk-in visits cannot keep a lasting fiche.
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

create trigger client_treatment_fiche_guard
before insert or update of client_id, appointment_id, company_id, staff_id
on public.client_treatment_fiche
for each row execute function private.client_treatment_fiche_guard();

create or replace function private.client_treatment_fiche_line_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_fiche public.client_treatment_fiche;
  v_product public.product;
begin
  select * into v_fiche from public.client_treatment_fiche where id = new.fiche_id;
  if not found then
    raise exception 'fiche not found' using errcode = '23503';
  end if;

  new.company_id := v_fiche.company_id;
  new.product_name := btrim(new.product_name);

  if new.product_id is not null then
    select * into v_product from public.product where id = new.product_id;
    if not found then
      raise exception 'product not found' using errcode = '23503';
    end if;
    if v_product.company_id <> v_fiche.company_id then
      raise exception 'product must belong to the same salon' using errcode = '23514';
    end if;
    if new.product_name = '' then
      new.product_name := coalesce(nullif(btrim(v_product.name), ''), 'Product');
    end if;
  end if;

  if new.product_name is null or new.product_name = '' then
    raise exception 'product name is required' using errcode = '23514';
  end if;

  return new;
end;
$$;

create trigger client_treatment_fiche_line_guard
before insert or update of fiche_id, company_id, product_id, product_name
on public.client_treatment_fiche_line
for each row execute function private.client_treatment_fiche_line_guard();

-- Replace the visit fiche and its lines in one call. Does not touch stock.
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
  v_line jsonb;
  v_index integer := 0;
  v_product_id uuid;
  v_product_name text;
  v_quantity numeric;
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
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' then
    raise exception 'lines must be an array' using errcode = '22023';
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

  delete from public.client_treatment_fiche_line where fiche_id = v_fiche.id;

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
      v_fiche.id,
      v_fiche.company_id,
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

  return v_fiche;
end;
$$;

revoke all on function public.save_client_treatment_fiche(uuid, text, jsonb) from public;
grant execute on function public.save_client_treatment_fiche(uuid, text, jsonb) to authenticated, service_role;
