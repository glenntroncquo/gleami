-- Per-location stock ledger. Quantity is never overwritten: every change is a
-- movement, and inventory_level is the running total maintained in the same
-- transaction.

alter table public."order"
  add column if not exists receipt_status text not null default 'open',
  add column if not exists receipt_number text,
  add column if not exists register_id uuid,
  add column if not exists finalized_at timestamptz,
  add column if not exists return_of_order_id uuid references public."order"(id),
  add column if not exists total_tip numeric not null default 0,
  add column if not exists convert_to_invoice boolean not null default false;

alter table public."order"
  drop constraint if exists order_receipt_status_check;
alter table public."order"
  add constraint order_receipt_status_check check (receipt_status in ('open', 'finalized'));

alter table public.order_item
  add column if not exists item_name text,
  add column if not exists item_code text,
  add column if not exists group_name text,
  add column if not exists vat_type smallint,
  add column if not exists item_type text;

create table public.inventory_movement (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.company(id) on delete cascade,
  location_id uuid not null references public.location(id) on delete cascade,
  variant_id uuid not null references public.product_variant(id) on delete cascade,
  quantity_delta numeric not null,
  reason text not null,
  unit_cost numeric,
  source_type text,
  source_id uuid,
  idempotency_key text not null,
  occurred_at timestamptz not null default now(),
  created_by uuid,
  note text,
  created_at timestamptz not null default now(),
  constraint inventory_movement_reason_check check (reason in (
    'opening_balance', 'sale', 'return_restock', 'return_damaged', 'receive_po',
    'receive_scan', 'transfer_out', 'transfer_in', 'count_correction', 'backbar_usage',
    'damage', 'expiry', 'theft', 'internal_use', 'stock_found', 'manual_correction', 'reversal'
  )),
  constraint inventory_movement_delta_nonzero check (quantity_delta <> 0),
  constraint inventory_movement_idempotency_key unique (company_id, idempotency_key)
);

create index inventory_movement_variant_location_idx
  on public.inventory_movement (variant_id, location_id, occurred_at desc);
create index inventory_movement_company_idx on public.inventory_movement (company_id, occurred_at desc);

create table public.inventory_level (
  variant_id uuid not null references public.product_variant(id) on delete cascade,
  location_id uuid not null references public.location(id) on delete cascade,
  company_id uuid not null references public.company(id) on delete cascade,
  on_hand numeric not null default 0,
  committed numeric not null default 0,
  incoming numeric not null default 0,
  avg_cost numeric,
  reorder_point numeric,
  reorder_qty numeric,
  updated_at timestamptz not null default now(),
  primary key (variant_id, location_id)
);

create index inventory_level_company_location_idx on public.inventory_level (company_id, location_id);

-- Append-only: no update or delete, including from table owners through the API.
create or replace function private.inventory_movement_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'inventory movements cannot be changed' using errcode = '42501';
end;
$$;

create trigger inventory_movement_no_update
  before update or delete on public.inventory_movement
  for each row execute function private.inventory_movement_immutable();

create or replace function private.ensure_inventory_level(p_variant_id uuid, p_location_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_company uuid;
  v_location_company uuid;
begin
  select company_id into v_company from public.product_variant where id = p_variant_id;
  select company_id into v_location_company from public.location where id = p_location_id;
  if v_company is null or v_location_company is null or v_company <> v_location_company then
    raise exception 'variant and location must belong to the same company';
  end if;
  insert into public.inventory_level (variant_id, location_id, company_id)
  values (p_variant_id, p_location_id, v_company)
  on conflict (variant_id, location_id) do nothing;
end;
$$;

-- Apply movements. Each element:
-- variant_id, location_id, quantity_delta, reason, unit_cost, source_type, source_id,
-- idempotency_key, note, occurred_at.
-- A repeated idempotency key is ignored. Receive reasons with a unit cost
-- recalculate the weighted average for that location.
create or replace function private.record_inventory_movements(p_movements jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  m jsonb;
  v_variant uuid;
  v_location uuid;
  v_company uuid;
  v_delta numeric;
  v_reason text;
  v_cost numeric;
  v_key text;
  v_level public.inventory_level;
  v_new_on_hand numeric;
  v_inserted integer := 0;
  v_row_count integer;
begin
  if p_movements is null or jsonb_typeof(p_movements) <> 'array' then
    raise exception 'movements must be an array';
  end if;

  for m in select value from jsonb_array_elements(p_movements)
  loop
    v_variant := (m->>'variant_id')::uuid;
    v_location := (m->>'location_id')::uuid;
    v_delta := (m->>'quantity_delta')::numeric;
    v_reason := m->>'reason';
    v_cost := nullif(m->>'unit_cost', '')::numeric;
    v_key := m->>'idempotency_key';
    if v_variant is null or v_location is null or v_delta is null or v_reason is null or v_key is null then
      raise exception 'movement is missing a required field';
    end if;

    perform private.ensure_inventory_level(v_variant, v_location);
    select company_id into v_company from public.product_variant where id = v_variant;

    insert into public.inventory_movement (
      company_id, location_id, variant_id, quantity_delta, reason, unit_cost,
      source_type, source_id, idempotency_key, occurred_at, created_by, note
    ) values (
      v_company, v_location, v_variant, v_delta, v_reason, v_cost,
      m->>'source_type', nullif(m->>'source_id', '')::uuid, v_key,
      coalesce(nullif(m->>'occurred_at', '')::timestamptz, now()),
      auth.uid(), m->>'note'
    )
    on conflict (company_id, idempotency_key) do nothing;

    get diagnostics v_row_count = row_count;
    if v_row_count = 0 then
      continue;
    end if;
    v_inserted := v_inserted + 1;

    select * into v_level
    from public.inventory_level
    where variant_id = v_variant and location_id = v_location
    for update;

    v_new_on_hand := v_level.on_hand + v_delta;

    if v_reason in ('receive_po', 'receive_scan', 'transfer_in') and v_cost is not null and v_delta > 0 then
      update public.inventory_level
      set avg_cost = case
            when v_level.on_hand > 0 and v_level.avg_cost is not null
              then ((v_level.on_hand * v_level.avg_cost) + (v_delta * v_cost)) / (v_level.on_hand + v_delta)
            else v_cost
          end,
          on_hand = v_new_on_hand,
          updated_at = now()
      where variant_id = v_variant and location_id = v_location;
    else
      update public.inventory_level
      set on_hand = v_new_on_hand,
          avg_cost = coalesce(avg_cost, v_cost),
          updated_at = now()
      where variant_id = v_variant and location_id = v_location;
    end if;
  end loop;

  return v_inserted;
end;
$$;

create or replace function private.adjust_committed(p_variant_id uuid, p_location_id uuid, p_delta numeric)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_variant_id is null or p_location_id is null or coalesce(p_delta, 0) = 0 then
    return;
  end if;
  perform private.ensure_inventory_level(p_variant_id, p_location_id);
  update public.inventory_level
  set committed = greatest(0, committed + p_delta),
      updated_at = now()
  where variant_id = p_variant_id and location_id = p_location_id;
end;
$$;

create or replace function private.order_is_open(p_order_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select receipt_status from public."order" where id = p_order_id), 'open') = 'open';
$$;

-- Open orders reserve stock. Finalized orders do not change committed here;
-- finalize writes the sale movement.
create or replace function private.order_item_commit_stock()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_variant uuid;
  v_track boolean;
begin
  if tg_op in ('UPDATE', 'DELETE') and old.variant_id is not null and private.order_is_open(old.order_id) then
    select track_inventory into v_track from public.product_variant where id = old.variant_id;
    if coalesce(v_track, false) then
      perform private.adjust_committed(old.variant_id, old.location_id, -coalesce(old.quantity, 0));
    end if;
  end if;

  if tg_op in ('INSERT', 'UPDATE') and new.variant_id is not null and private.order_is_open(new.order_id) then
    select track_inventory into v_track from public.product_variant where id = new.variant_id;
    if coalesce(v_track, false) then
      perform private.adjust_committed(new.variant_id, new.location_id, coalesce(new.quantity, 0));
    end if;
  end if;

  return null;
end;
$$;

-- Resolve variant_id from product_id for clients that still send product_id.
create or replace function private.order_item_resolve_variant()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.variant_id is null and new.product_id is not null then
    select id into new.variant_id
    from public.product_variant
    where product_id = new.product_id and is_default
    limit 1;
  end if;
  if new.product_id is null and new.variant_id is not null then
    select product_id into new.product_id
    from public.product_variant
    where id = new.variant_id;
  end if;
  return new;
end;
$$;

-- Existing orders already changed stock under the old trigger. Mark them final
-- without writing sale movements. Current stock_qty becomes the opening balance.
update public."order"
set receipt_status = 'finalized',
    finalized_at = coalesce(finalized_at, created_at)
where receipt_status = 'open';

drop trigger if exists order_item_adjust_product_stock on public.order_item;

drop trigger if exists order_item_resolve_variant on public.order_item;
create trigger order_item_resolve_variant
  before insert or update of product_id, variant_id on public.order_item
  for each row execute function private.order_item_resolve_variant();

drop trigger if exists order_item_commit_stock on public.order_item;
create trigger order_item_commit_stock
  after insert or delete or update of variant_id, quantity, location_id on public.order_item
  for each row execute function private.order_item_commit_stock();

-- Price stamp uses the variant when present.
create or replace function private.order_item_stamp_catalog_price()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  catalog_price numeric;
begin
  catalog_price := null;
  if new.variant_id is not null then
    select pv.price_gross into catalog_price
    from public.product_variant pv
    where pv.id = new.variant_id;
  elsif new.product_id is not null then
    select p.price_gross into catalog_price
    from public.product p
    where p.id = new.product_id;
  elsif new.service_variant_id is not null then
    select sv.price into catalog_price
    from public.service_variant sv
    where sv.id = new.service_variant_id;
  end if;

  if catalog_price is not null then
    new.unit_price := catalog_price;
  end if;

  new.discount_amount := greatest(0, coalesce(new.discount_amount, 0));
  if new.unit_price is not null and new.quantity is not null then
    new.discount_amount := least(new.discount_amount, new.quantity * new.unit_price);
    new.total := round((new.quantity * new.unit_price - new.discount_amount)::numeric, 2);
  end if;
  return new;
end;
$$;

drop trigger if exists order_item_stamp_catalog_price on public.order_item;
create trigger order_item_stamp_catalog_price
  before insert or update of product_id, variant_id, service_variant_id, quantity, unit_price, discount_amount
  on public.order_item
  for each row execute function private.order_item_stamp_catalog_price();

-- Opening balance at the primary location, from the stock the salon already had.
insert into public.inventory_movement (
  company_id, location_id, variant_id, quantity_delta, reason, unit_cost,
  source_type, idempotency_key, note
)
select
  p.company_id,
  loc.id,
  v.id,
  p.stock_qty,
  'opening_balance',
  p.cost_price,
  'migration',
  'opening:' || v.id::text || ':' || loc.id::text,
  'Opening balance from product.stock_qty'
from public.product p
join public.product_variant v on v.product_id = p.id and v.is_default
join lateral (
  select l.id
  from public.location l
  where l.company_id = p.company_id
  order by l.is_primary desc, l.created_at
  limit 1
) loc on true
where coalesce(p.stock_qty, 0) > 0
on conflict (company_id, idempotency_key) do nothing;

-- The insert above does not update inventory_level. Apply the same rows.
insert into public.inventory_level (variant_id, location_id, company_id, on_hand, avg_cost)
select m.variant_id, m.location_id, m.company_id, m.quantity_delta, m.unit_cost
from public.inventory_movement m
where m.reason = 'opening_balance'
on conflict (variant_id, location_id) do update
set on_hand = excluded.on_hand,
    avg_cost = coalesce(public.inventory_level.avg_cost, excluded.avg_cost),
    updated_at = now();

-- Zero-stock variants still get a level row at the primary location so POS can read them.
insert into public.inventory_level (variant_id, location_id, company_id, on_hand, avg_cost)
select v.id, loc.id, v.company_id, 0, v.cost_price
from public.product_variant v
join lateral (
  select l.id
  from public.location l
  where l.company_id = v.company_id
  order by l.is_primary desc, l.created_at
  limit 1
) loc on true
on conflict (variant_id, location_id) do nothing;

-- Negative on-hand is allowed. The old product check would reject the mirrored total.
alter table public.product drop constraint if exists product_stock_qty_nonneg;

-- Keep product.stock_qty as the company total so screens that still read it stay correct
-- until they move to inventory_level.
create or replace function private.sync_product_stock_qty()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_product uuid;
  v_total numeric;
begin
  select product_id into v_product from public.product_variant where id = coalesce(new.variant_id, old.variant_id);
  select coalesce(sum(il.on_hand), 0) into v_total
  from public.inventory_level il
  join public.product_variant pv on pv.id = il.variant_id
  where pv.product_id = v_product and pv.is_default;
  update public.product set stock_qty = v_total, updated_at = now() where id = v_product;
  return null;
end;
$$;

create trigger inventory_level_sync_product_stock
  after insert or update of on_hand on public.inventory_level
  for each row execute function private.sync_product_stock_qty();

update public.product p
set stock_qty = coalesce((
  select sum(il.on_hand)
  from public.inventory_level il
  join public.product_variant v on v.id = il.variant_id
  where v.product_id = p.id and v.is_default
), 0);

create or replace view public.product_stock_summary
with (security_invoker = true) as
select
  il.company_id,
  il.location_id,
  il.variant_id,
  pv.product_id,
  il.on_hand,
  il.committed,
  il.incoming,
  (il.on_hand - il.committed) as available,
  il.avg_cost,
  il.reorder_point,
  il.reorder_qty
from public.inventory_level il
join public.product_variant pv on pv.id = il.variant_id;

-- Staff adjustment. Positive or negative quantity, with a reason.
create or replace function public.adjust_inventory(
  p_variant_id uuid,
  p_location_id uuid,
  p_quantity_delta numeric,
  p_reason text,
  p_note text default null,
  p_unit_cost numeric default null,
  p_idempotency_key text default null
)
returns public.inventory_level
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_company uuid;
  v_level public.inventory_level;
begin
  select company_id into v_company from public.product_variant where id = p_variant_id;
  if v_company is null then
    raise exception 'variant not found';
  end if;
  if not (
    private.has_permission_for_company('inventory:adjust', v_company)
    or private.has_permission_for_company('products:manage', v_company)
  ) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_reason not in ('damage', 'expiry', 'theft', 'internal_use', 'stock_found', 'manual_correction', 'receive_scan') then
    raise exception 'unsupported adjustment reason';
  end if;

  perform private.record_inventory_movements(jsonb_build_array(jsonb_build_object(
    'variant_id', p_variant_id,
    'location_id', p_location_id,
    'quantity_delta', p_quantity_delta,
    'reason', p_reason,
    'unit_cost', p_unit_cost,
    'source_type', 'adjustment',
    'idempotency_key', coalesce(p_idempotency_key, gen_random_uuid()::text),
    'note', p_note
  )));

  select * into v_level from public.inventory_level
  where variant_id = p_variant_id and location_id = p_location_id;
  return v_level;
end;
$$;

drop function if exists public.adjust_product_stock(uuid, numeric);

alter table public.inventory_movement enable row level security;
alter table public.inventory_level enable row level security;

create policy "inventory_movement select (membership)" on public.inventory_movement
  for select to authenticated
  using (company_id in (select private.company_ids_for_user()));

create policy "inventory_level select (membership)" on public.inventory_level
  for select to authenticated
  using (company_id in (select private.company_ids_for_user()));

create policy "inventory_level update reorder (permission)" on public.inventory_level
  for update to authenticated
  using (private.has_permission_for_company('products:manage', company_id))
  with check (private.has_permission_for_company('products:manage', company_id));

grant select on public.inventory_movement to authenticated;
grant select, update on public.inventory_level to authenticated;
grant select on public.product_stock_summary to authenticated;
grant all on public.inventory_movement to service_role;
grant all on public.inventory_level to service_role;

revoke all on function public.adjust_inventory(uuid, uuid, numeric, text, text, numeric, text) from public;
grant execute on function public.adjust_inventory(uuid, uuid, numeric, text, text, numeric, text) to authenticated, service_role;

insert into public.permission (key) values
  ('inventory:adjust'),
  ('inventory:count'),
  ('purchasing:manage'),
  ('payments:refund')
on conflict do nothing;

insert into public.role_permission (role_id, permission_key)
select r.id, p.key
from public.role r
cross join (values ('inventory:adjust'), ('inventory:count'), ('purchasing:manage'), ('payments:refund')) as p(key)
where r.is_system and r.name in ('owner', 'admin', 'manager')
on conflict do nothing;
