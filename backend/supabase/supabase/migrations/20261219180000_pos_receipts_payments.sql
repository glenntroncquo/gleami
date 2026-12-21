-- Registers, receipt finalize, purchasing, payments, booking rules.

-- ---------------------------------------------------------------------------
-- Catalog lookup for service role, opening balance, oversell
-- ---------------------------------------------------------------------------

create or replace function public.find_variant_by_code(p_company_id uuid, p_code text)
returns public.product_variant
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_code text := btrim(coalesce(p_code, ''));
  v_gtin text;
  v_variant public.product_variant;
begin
  if p_company_id is null or v_code = '' then
    return null;
  end if;
  if coalesce(auth.role(), '') <> 'service_role'
     and p_company_id not in (select private.company_ids_for_user()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  v_gtin := private.normalize_gtin(v_code);
  if v_gtin is not null then
    select pv.* into v_variant
    from public.product_barcode b
    join public.product_variant pv on pv.id = b.variant_id
    where b.company_id = p_company_id and b.gtin14 = v_gtin
    limit 1;
    if found then
      return v_variant;
    end if;
  end if;

  select pv.* into v_variant
  from public.product_barcode b
  join public.product_variant pv on pv.id = b.variant_id
  where b.company_id = p_company_id and b.code_raw = v_code
  limit 1;
  if found then
    return v_variant;
  end if;

  select pv.* into v_variant
  from public.product_variant pv
  where pv.company_id = p_company_id and pv.sku = v_code
  order by pv.is_default desc
  limit 1;
  return v_variant;
end;
$$;

create or replace function private.product_opening_balance()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_variant uuid;
  v_location uuid;
begin
  select id into v_variant
  from public.product_variant
  where product_id = new.id and is_default;

  select l.id into v_location
  from public.location l
  where l.company_id = new.company_id
  order by l.is_primary desc, l.created_at
  limit 1;

  if v_variant is null or v_location is null then
    return new;
  end if;

  perform private.ensure_inventory_level(v_variant, v_location);

  if coalesce(new.stock_qty, 0) <> 0 then
    perform private.record_inventory_movements(jsonb_build_array(jsonb_build_object(
      'variant_id', v_variant,
      'location_id', v_location,
      'quantity_delta', new.stock_qty,
      'reason', 'opening_balance',
      'unit_cost', new.cost_price,
      'source_type', 'product',
      'source_id', new.id,
      'idempotency_key', 'opening-create:' || v_variant::text || ':' || v_location::text
    )));
  end if;
  return new;
end;
$$;

drop trigger if exists product_opening_balance on public.product;
create trigger product_opening_balance
  after insert on public.product
  for each row execute function private.product_opening_balance();

create or replace function private.order_item_commit_stock()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_track boolean;
  v_policy text;
  v_available numeric;
  v_company uuid;
begin
  if tg_op in ('UPDATE', 'DELETE') and old.variant_id is not null and private.order_is_open(old.order_id)
     and not exists (select 1 from public."order" o where o.id = old.order_id and o.return_of_order_id is not null) then
    select track_inventory into v_track from public.product_variant where id = old.variant_id;
    if coalesce(v_track, false) then
      perform private.adjust_committed(old.variant_id, old.location_id, -coalesce(old.quantity, 0));
    end if;
  end if;

  if tg_op in ('INSERT', 'UPDATE') and new.variant_id is not null and private.order_is_open(new.order_id)
     and not exists (select 1 from public."order" o where o.id = new.order_id and o.return_of_order_id is not null) then
    select track_inventory, company_id into v_track, v_company
    from public.product_variant where id = new.variant_id;
    if coalesce(v_track, false) then
      perform private.adjust_committed(new.variant_id, new.location_id, coalesce(new.quantity, 0));
      select oversell_policy into v_policy from public.company where id = v_company;
      if v_policy = 'block' then
        select on_hand - committed into v_available
        from public.inventory_level
        where variant_id = new.variant_id and location_id = new.location_id;
        if coalesce(v_available, 0) < 0 then
          raise exception 'insufficient stock' using errcode = 'P0001';
        end if;
      end if;
    end if;
  end if;

  return null;
end;
$$;

-- ---------------------------------------------------------------------------
-- Registers and cash sessions
-- ---------------------------------------------------------------------------

create table public.register (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.company(id) on delete cascade,
  location_id uuid not null references public.location(id) on delete cascade,
  name text not null,
  next_receipt_number integer not null default 1,
  is_default boolean not null default true,
  created_at timestamptz not null default now(),
  constraint register_next_receipt_positive check (next_receipt_number >= 1)
);

create unique index register_one_default_per_location
  on public.register (location_id) where is_default;

create table public.cash_session (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.company(id) on delete cascade,
  location_id uuid not null references public.location(id) on delete cascade,
  register_id uuid not null references public.register(id) on delete cascade,
  status text not null default 'open',
  opening_float numeric not null default 0,
  opened_at timestamptz not null default now(),
  opened_by uuid,
  closed_at timestamptz,
  closed_by uuid,
  counted_cash numeric,
  expected_cash numeric,
  note text,
  constraint cash_session_status_check check (status in ('open', 'closed'))
);

create unique index cash_session_one_open
  on public.cash_session (register_id) where status = 'open';

create table public.cash_movement (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.company(id) on delete cascade,
  cash_session_id uuid not null references public.cash_session(id) on delete cascade,
  kind text not null,
  amount numeric not null,
  note text,
  created_by uuid,
  created_at timestamptz not null default now(),
  constraint cash_movement_kind_check check (kind in ('in', 'out')),
  constraint cash_movement_amount_positive check (amount > 0)
);

create or replace function private.ensure_location_register()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.register (company_id, location_id, name, is_default)
  values (new.company_id, new.id, coalesce(nullif(btrim(new.name), ''), 'Kassa'), true)
  on conflict do nothing;
  return new;
end;
$$;

drop trigger if exists location_ensure_register on public.location;
create trigger location_ensure_register
  after insert on public.location
  for each row execute function private.ensure_location_register();

insert into public.register (company_id, location_id, name, is_default)
select l.company_id, l.id, coalesce(nullif(btrim(l.name), ''), 'Kassa'), true
from public.location l
where not exists (
  select 1 from public.register r where r.location_id = l.id and r.is_default
);

alter table public."order"
  drop constraint if exists order_register_id_fkey;
alter table public."order"
  add constraint order_register_id_fkey foreign key (register_id) references public.register(id);

create or replace function private.default_register_id(p_location_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select id from public.register
  where location_id = p_location_id and is_default
  limit 1;
$$;

create or replace function private.ensure_open_cash_session(p_register_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_register public.register;
begin
  select id into v_id from public.cash_session
  where register_id = p_register_id and status = 'open';
  if v_id is not null then
    return v_id;
  end if;
  select * into v_register from public.register where id = p_register_id;
  insert into public.cash_session (company_id, location_id, register_id, opening_float, opened_by)
  values (v_register.company_id, v_register.location_id, v_register.id, 0, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Finalize, immutability, returns
-- ---------------------------------------------------------------------------

create or replace function private.order_guard_finalized()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' and old.receipt_status = 'finalized' then
    raise exception 'finalized receipts cannot be deleted' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and old.receipt_status = 'finalized' then
    if new.receipt_status is distinct from old.receipt_status
       or new.receipt_number is distinct from old.receipt_number
       or new.total_amount is distinct from old.total_amount
       or new.subtotal is distinct from old.subtotal
       or new.tax_amount is distinct from old.tax_amount
       or new.discount_amount is distinct from old.discount_amount
       or new.client_id is distinct from old.client_id
       or new.location_id is distinct from old.location_id
       or new.register_id is distinct from old.register_id
       or new.finalized_at is distinct from old.finalized_at
       or new.return_of_order_id is distinct from old.return_of_order_id
       or new.total_tip is distinct from old.total_tip then
      raise exception 'finalized receipts cannot be changed' using errcode = '42501';
    end if;
  end if;
  return coalesce(new, old);
end;
$$;

drop trigger if exists order_guard_finalized on public."order";
create trigger order_guard_finalized
  before update or delete on public."order"
  for each row execute function private.order_guard_finalized();

create or replace function private.order_item_guard_finalized()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order uuid := coalesce(new.order_id, old.order_id);
begin
  if not private.order_is_open(v_order) then
    raise exception 'finalized receipt lines cannot be changed' using errcode = '42501';
  end if;
  return coalesce(new, old);
end;
$$;

drop trigger if exists order_item_guard_finalized on public.order_item;
create trigger order_item_guard_finalized
  before insert or update or delete on public.order_item
  for each row execute function private.order_item_guard_finalized();

create or replace function public.finalize_order(p_order_id uuid)
returns public."order"
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public."order";
  v_register public.register;
  v_number integer;
  v_item record;
  v_variant public.product_variant;
  v_cost numeric;
  v_code text;
  v_group text;
  v_movements jsonb := '[]'::jsonb;
begin
  select * into v_order from public."order" where id = p_order_id for update;
  if not found then
    raise exception 'order not found';
  end if;
  if v_order.receipt_status = 'finalized' then
    return v_order;
  end if;
  if coalesce(auth.role(), '') <> 'service_role'
     and not private.has_permission_for_company('pos:manage', v_order.company_id)
     and not private.has_permission_for_company('orders:manage', v_order.company_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  v_register.id := coalesce(v_order.register_id, private.default_register_id(v_order.location_id));
  if v_register.id is null then
    raise exception 'location has no register';
  end if;

  select * into v_register from public.register where id = v_register.id for update;
  v_number := v_register.next_receipt_number;
  update public.register
  set next_receipt_number = next_receipt_number + 1
  where id = v_register.id;

  perform private.ensure_open_cash_session(v_register.id);

  for v_item in
    select * from public.order_item where order_id = p_order_id
  loop
    v_code := null;
    v_group := null;
    if v_item.variant_id is not null then
      select * into v_variant from public.product_variant where id = v_item.variant_id;
      select b.code_raw into v_code
      from public.product_barcode b
      where b.variant_id = v_item.variant_id and b.is_primary
      limit 1;
      select c.name into v_group
      from public.product p
      left join public.product_category c on c.id = p.product_category_id
      where p.id = v_variant.product_id;
      update public.order_item
      set item_name = coalesce(item_name, v_variant.name),
          item_code = coalesce(item_code, v_variant.sku, v_code),
          group_name = coalesce(group_name, v_group),
          vat_rate = coalesce(vat_rate, v_variant.vat_rate),
          vat_type = coalesce(vat_type, v_variant.vat_type, 1),
          item_type = coalesce(item_type, 'product')
      where id = v_item.id;

      if coalesce(v_variant.track_inventory, false) then
        if v_order.return_of_order_id is null then
          perform private.adjust_committed(v_item.variant_id, v_item.location_id, -coalesce(v_item.quantity, 0));
        end if;
        select avg_cost into v_cost
        from public.inventory_level
        where variant_id = v_item.variant_id and location_id = v_item.location_id;
        v_movements := v_movements || jsonb_build_array(jsonb_build_object(
          'variant_id', v_item.variant_id,
          'location_id', v_item.location_id,
          'quantity_delta', -coalesce(v_item.quantity, 0),
          'reason', case when v_order.return_of_order_id is null then 'sale' else 'return_restock' end,
          'unit_cost', v_cost,
          'source_type', 'order',
          'source_id', p_order_id,
          'idempotency_key', 'sale:' || p_order_id::text || ':' || v_item.id::text
        ));
      end if;
    else
      update public.order_item
      set item_name = coalesce(item_name, 'Item'),
          item_type = coalesce(item_type, case when service_id is not null then 'service' else 'product' end),
          vat_type = coalesce(vat_type, 1)
      where id = v_item.id;
    end if;
  end loop;

  if jsonb_array_length(v_movements) > 0 then
    perform private.record_inventory_movements(v_movements);
  end if;

  update public."order"
  set receipt_status = 'finalized',
      receipt_number = v_number::text,
      register_id = v_register.id,
      finalized_at = now(),
      status = 'completed',
      completed_at = coalesce(completed_at, now()),
      updated_at = now()
  where id = p_order_id
  returning * into v_order;


  return v_order;
end;
$$;

create or replace function private.finalize_paid_order()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.receipt_status = 'open' and new.payment_status = 'paid' then
    perform public.finalize_order(new.id);
  end if;
  return new;
end;
$$;

drop trigger if exists order_finalize_when_paid on public."order";
create trigger order_finalize_when_paid
  after insert or update of payment_status on public."order"
  for each row execute function private.finalize_paid_order();

create or replace function public.create_return_order(
  p_order_id uuid,
  p_restock boolean default true,
  p_note text default null
)
returns public."order"
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_original public."order";
  v_return public."order";
  v_item record;
begin
  select * into v_original from public."order" where id = p_order_id;
  if not found or v_original.receipt_status <> 'finalized' then
    raise exception 'only a finalized receipt can be returned';
  end if;
  if coalesce(auth.role(), '') <> 'service_role'
     and not private.has_permission_for_company('payments:refund', v_original.company_id)
     and not private.has_permission_for_company('orders:manage', v_original.company_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  insert into public."order" (
    company_id, location_id, client_id, status, payment_status,
    return_of_order_id, notes, total_amount, subtotal, tax_amount, discount_amount, amount_paid
  ) values (
    v_original.company_id, v_original.location_id, v_original.client_id, 'pending', 'unpaid',
    v_original.id, p_note, -coalesce(v_original.total_amount, 0), -coalesce(v_original.subtotal, 0),
    -coalesce(v_original.tax_amount, 0), v_original.discount_amount, 0
  )
  returning * into v_return;

  for v_item in select * from public.order_item where order_id = v_original.id
  loop
    insert into public.order_item (
      order_id, company_id, location_id, product_id, variant_id, service_id, service_variant_id,
      quantity, unit_price, vat_rate, discount_amount, total, item_name, item_code, group_name,
      vat_type, item_type
    ) values (
      v_return.id, v_item.company_id, v_item.location_id, v_item.product_id, v_item.variant_id,
      v_item.service_id, v_item.service_variant_id, -coalesce(v_item.quantity, 0), v_item.unit_price,
      v_item.vat_rate, v_item.discount_amount, -coalesce(v_item.total, 0), v_item.item_name,
      v_item.item_code, v_item.group_name, v_item.vat_type, v_item.item_type
    );
  end loop;

  if not p_restock then
    -- Damaged returns still finalize, then a compensating movement removes the restock.
    null;
  end if;

  perform public.finalize_order(v_return.id);

  if not p_restock then
    perform private.record_inventory_movements((
      select coalesce(jsonb_agg(jsonb_build_object(
        'variant_id', oi.variant_id,
        'location_id', oi.location_id,
        'quantity_delta', oi.quantity,
        'reason', 'return_damaged',
        'source_type', 'order',
        'source_id', v_return.id,
        'idempotency_key', 'return-damaged:' || v_return.id::text || ':' || oi.id::text
      )), '[]'::jsonb)
      from public.order_item oi
      join public.product_variant pv on pv.id = oi.variant_id
      where oi.order_id = v_return.id and pv.track_inventory
    ));
  end if;

  select * into v_return from public."order" where id = v_return.id;
  return v_return;
end;
$$;

-- Return lines use negative quantity. The existing check requires quantity > 0.
alter table public.order_item drop constraint if exists order_item_quantity_positive;
alter table public.order_item
  add constraint order_item_quantity_nonzero check (quantity <> 0);

alter table public.order_item drop constraint if exists order_item_total_nonneg;
alter table public."order" drop constraint if exists order_total_amount_nonneg;

-- ---------------------------------------------------------------------------
-- Purchasing, transfers, stocktakes, back-bar, vouchers
-- ---------------------------------------------------------------------------

create table public.supplier (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.company(id) on delete cascade,
  name text not null,
  email text,
  phone text,
  vat_number text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz
);

create table public.supplier_variant (
  supplier_id uuid not null references public.supplier(id) on delete cascade,
  variant_id uuid not null references public.product_variant(id) on delete cascade,
  company_id uuid not null references public.company(id) on delete cascade,
  supplier_sku text,
  pack_size numeric not null default 1,
  last_cost numeric,
  primary key (supplier_id, variant_id)
);

alter table public.product_line
  add column if not exists supplier_id uuid references public.supplier(id);

create table public.purchase_order (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.company(id) on delete cascade,
  location_id uuid not null references public.location(id),
  supplier_id uuid not null references public.supplier(id),
  status text not null default 'draft',
  expected_at date,
  landed_fees numeric not null default 0,
  notes text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz,
  constraint purchase_order_status_check check (status in ('draft', 'sent', 'partially_received', 'received', 'canceled'))
);

create table public.purchase_order_line (
  id uuid primary key default gen_random_uuid(),
  purchase_order_id uuid not null references public.purchase_order(id) on delete cascade,
  company_id uuid not null references public.company(id) on delete cascade,
  variant_id uuid not null references public.product_variant(id),
  quantity_ordered numeric not null,
  quantity_received numeric not null default 0,
  unit_cost numeric,
  constraint purchase_order_line_qty_positive check (quantity_ordered > 0)
);

create table public.stock_transfer (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.company(id) on delete cascade,
  from_location_id uuid not null references public.location(id),
  to_location_id uuid not null references public.location(id),
  status text not null default 'draft',
  created_by uuid,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  received_at timestamptz,
  constraint stock_transfer_status_check check (status in ('draft', 'in_transit', 'received', 'canceled')),
  constraint stock_transfer_locations_differ check (from_location_id <> to_location_id)
);

create table public.stock_transfer_line (
  id uuid primary key default gen_random_uuid(),
  transfer_id uuid not null references public.stock_transfer(id) on delete cascade,
  company_id uuid not null references public.company(id) on delete cascade,
  variant_id uuid not null references public.product_variant(id),
  quantity numeric not null,
  unit_cost numeric,
  constraint stock_transfer_line_qty_positive check (quantity > 0)
);

create table public.stocktake (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.company(id) on delete cascade,
  location_id uuid not null references public.location(id),
  status text not null default 'open',
  scope text not null default 'partial',
  mode text not null default 'actual',
  product_id uuid references public.product(id),
  created_by uuid,
  created_at timestamptz not null default now(),
  applied_at timestamptz,
  constraint stocktake_status_check check (status in ('open', 'applied', 'canceled')),
  constraint stocktake_scope_check check (scope in ('full', 'partial')),
  constraint stocktake_mode_check check (mode in ('actual', 'new'))
);

create table public.stocktake_line (
  id uuid primary key default gen_random_uuid(),
  stocktake_id uuid not null references public.stocktake(id) on delete cascade,
  company_id uuid not null references public.company(id) on delete cascade,
  variant_id uuid references public.product_variant(id),
  code_raw text,
  counted numeric,
  snapshot_on_hand numeric,
  unit_cost numeric,
  unrecognized boolean not null default false,
  skipped boolean not null default false,
  count_as_zero boolean not null default false,
  constraint stocktake_line_variant_or_code check (variant_id is not null or code_raw is not null)
);

create unique index stocktake_line_variant_key
  on public.stocktake_line (stocktake_id, variant_id) where variant_id is not null;

create table public.backbar_usage (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.company(id) on delete cascade,
  location_id uuid not null references public.location(id),
  variant_id uuid not null references public.product_variant(id),
  quantity numeric not null,
  staff_id uuid,
  appointment_id uuid,
  service_variant_id uuid,
  note text,
  created_by uuid,
  created_at timestamptz not null default now(),
  constraint backbar_usage_qty_positive check (quantity > 0)
);

create table public.service_recipe (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.company(id) on delete cascade,
  service_variant_id uuid not null,
  variant_id uuid not null references public.product_variant(id),
  quantity numeric not null,
  unit_of_measure text not null default 'ml',
  constraint service_recipe_qty_positive check (quantity > 0),
  constraint service_recipe_unique unique (service_variant_id, variant_id)
);

create table public.voucher (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.company(id) on delete cascade,
  code text not null,
  kind text not null default 'multi_purpose',
  initial_balance numeric not null,
  balance numeric not null,
  expires_at date,
  sold_order_id uuid references public."order"(id),
  created_at timestamptz not null default now(),
  constraint voucher_kind_check check (kind in ('single_purpose', 'multi_purpose')),
  constraint voucher_balance_nonneg check (balance >= 0),
  constraint voucher_company_code_key unique (company_id, code)
);

alter table public.client
  add column if not exists is_business boolean not null default false,
  add column if not exists company_name text,
  add column if not exists vat_number text,
  add column if not exists billing_street text,
  add column if not exists billing_postal_code text,
  add column if not exists billing_city text,
  add column if not exists billing_country text,
  add column if not exists peppol_id text;

alter table public.company
  add column if not exists enterprise_number text,
  add column if not exists online_payment_provider text not null default 'stripe',
  add column if not exists in_salon_payment_provider text not null default 'stripe',
  add column if not exists deposit_vat_mode text not null default 'standard';

alter table public.company drop constraint if exists company_online_payment_provider_check;
alter table public.company
  add constraint company_online_payment_provider_check
  check (online_payment_provider in ('stripe', 'mollie'));
alter table public.company drop constraint if exists company_in_salon_payment_provider_check;
alter table public.company
  add constraint company_in_salon_payment_provider_check
  check (in_salon_payment_provider in ('stripe', 'mollie'));
alter table public.company drop constraint if exists company_deposit_vat_mode_check;
alter table public.company
  add constraint company_deposit_vat_mode_check
  check (deposit_vat_mode in ('standard', 'outside_scope'));

-- Incoming stock follows open purchase orders.
create or replace function private.refresh_incoming(p_variant_id uuid, p_location_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_incoming numeric;
begin
  perform private.ensure_inventory_level(p_variant_id, p_location_id);
  select coalesce(sum(greatest(pol.quantity_ordered - pol.quantity_received, 0)), 0)
    into v_incoming
  from public.purchase_order_line pol
  join public.purchase_order po on po.id = pol.purchase_order_id
  where pol.variant_id = p_variant_id
    and po.location_id = p_location_id
    and po.status in ('sent', 'partially_received');
  update public.inventory_level
  set incoming = v_incoming, updated_at = now()
  where variant_id = p_variant_id and location_id = p_location_id;
end;
$$;

create or replace function public.receive_purchase_order_line(
  p_line_id uuid,
  p_quantity numeric,
  p_unit_cost numeric default null
)
returns public.purchase_order
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_line public.purchase_order_line;
  v_po public.purchase_order;
  v_cost numeric;
  v_remaining numeric;
begin
  select * into v_line from public.purchase_order_line where id = p_line_id for update;
  if not found then
    raise exception 'purchase order line not found';
  end if;
  select * into v_po from public.purchase_order where id = v_line.purchase_order_id for update;
  if not private.has_permission_for_company('purchasing:manage', v_po.company_id)
     and coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_po.status not in ('sent', 'partially_received') then
    raise exception 'purchase order is not open for receiving';
  end if;
  if p_quantity is null or p_quantity <= 0 then
    raise exception 'quantity must be positive';
  end if;
  v_remaining := v_line.quantity_ordered - v_line.quantity_received;
  if p_quantity > v_remaining then
    raise exception 'quantity exceeds the outstanding amount';
  end if;

  v_cost := coalesce(p_unit_cost, v_line.unit_cost);
  update public.purchase_order_line
  set quantity_received = quantity_received + p_quantity,
      unit_cost = coalesce(v_cost, unit_cost)
  where id = v_line.id;

  perform private.record_inventory_movements(jsonb_build_array(jsonb_build_object(
    'variant_id', v_line.variant_id,
    'location_id', v_po.location_id,
    'quantity_delta', p_quantity,
    'reason', 'receive_po',
    'unit_cost', v_cost,
    'source_type', 'purchase_order',
    'source_id', v_po.id,
    'idempotency_key', 'po-receive:' || v_line.id::text || ':' || (v_line.quantity_received + p_quantity)::text
  )));

  perform private.refresh_incoming(v_line.variant_id, v_po.location_id);

  update public.purchase_order
  set status = case
        when not exists (
          select 1 from public.purchase_order_line
          where purchase_order_id = v_po.id and quantity_received < quantity_ordered
        ) then 'received'
        else 'partially_received'
      end,
      updated_at = now()
  where id = v_po.id
  returning * into v_po;

  return v_po;
end;
$$;

create or replace function public.send_purchase_order(p_purchase_order_id uuid)
returns public.purchase_order
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_po public.purchase_order;
  v_line record;
begin
  select * into v_po from public.purchase_order where id = p_purchase_order_id for update;
  if not found then
    raise exception 'purchase order not found';
  end if;
  if not private.has_permission_for_company('purchasing:manage', v_po.company_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_po.status <> 'draft' then
    raise exception 'only a draft purchase order can be sent';
  end if;
  update public.purchase_order set status = 'sent', updated_at = now()
  where id = v_po.id returning * into v_po;
  for v_line in select variant_id from public.purchase_order_line where purchase_order_id = v_po.id
  loop
    perform private.refresh_incoming(v_line.variant_id, v_po.location_id);
  end loop;
  return v_po;
end;
$$;

create or replace function public.send_stock_transfer(p_transfer_id uuid)
returns public.stock_transfer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_transfer public.stock_transfer;
  v_line record;
  v_cost numeric;
  v_movements jsonb := '[]'::jsonb;
begin
  select * into v_transfer from public.stock_transfer where id = p_transfer_id for update;
  if not found or v_transfer.status <> 'draft' then
    raise exception 'transfer is not a draft';
  end if;
  if not private.has_permission_for_company('purchasing:manage', v_transfer.company_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  for v_line in select * from public.stock_transfer_line where transfer_id = v_transfer.id
  loop
    select avg_cost into v_cost from public.inventory_level
    where variant_id = v_line.variant_id and location_id = v_transfer.from_location_id;
    update public.stock_transfer_line set unit_cost = coalesce(v_line.unit_cost, v_cost) where id = v_line.id;
    v_movements := v_movements || jsonb_build_array(jsonb_build_object(
      'variant_id', v_line.variant_id,
      'location_id', v_transfer.from_location_id,
      'quantity_delta', -v_line.quantity,
      'reason', 'transfer_out',
      'unit_cost', coalesce(v_line.unit_cost, v_cost),
      'source_type', 'stock_transfer',
      'source_id', v_transfer.id,
      'idempotency_key', 'transfer-out:' || v_line.id::text
    ));
  end loop;
  perform private.record_inventory_movements(v_movements);
  update public.stock_transfer set status = 'in_transit', sent_at = now()
  where id = v_transfer.id returning * into v_transfer;
  return v_transfer;
end;
$$;

create or replace function public.receive_stock_transfer(p_transfer_id uuid)
returns public.stock_transfer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_transfer public.stock_transfer;
  v_line record;
  v_movements jsonb := '[]'::jsonb;
begin
  select * into v_transfer from public.stock_transfer where id = p_transfer_id for update;
  if not found or v_transfer.status <> 'in_transit' then
    raise exception 'transfer is not in transit';
  end if;
  if not private.has_permission_for_company('purchasing:manage', v_transfer.company_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  for v_line in select * from public.stock_transfer_line where transfer_id = v_transfer.id
  loop
    v_movements := v_movements || jsonb_build_array(jsonb_build_object(
      'variant_id', v_line.variant_id,
      'location_id', v_transfer.to_location_id,
      'quantity_delta', v_line.quantity,
      'reason', 'transfer_in',
      'unit_cost', v_line.unit_cost,
      'source_type', 'stock_transfer',
      'source_id', v_transfer.id,
      'idempotency_key', 'transfer-in:' || v_line.id::text
    ));
  end loop;
  perform private.record_inventory_movements(v_movements);
  update public.stock_transfer set status = 'received', received_at = now()
  where id = v_transfer.id returning * into v_transfer;
  return v_transfer;
end;
$$;

create or replace function public.start_stocktake(
  p_location_id uuid,
  p_mode text default 'actual',
  p_scope text default 'partial',
  p_product_id uuid default null
)
returns public.stocktake
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_company uuid;
  v_take public.stocktake;
begin
  select company_id into v_company from public.location where id = p_location_id;
  if v_company is null then
    raise exception 'location not found';
  end if;
  if not private.has_permission_for_company('inventory:count', v_company)
     and not private.has_permission_for_company('products:manage', v_company) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  insert into public.stocktake (company_id, location_id, mode, scope, product_id, created_by)
  values (v_company, p_location_id, p_mode, p_scope, p_product_id, auth.uid())
  returning * into v_take;

  insert into public.stocktake_line (stocktake_id, company_id, variant_id, snapshot_on_hand, unit_cost)
  select v_take.id, v_company, pv.id, coalesce(il.on_hand, 0), coalesce(il.avg_cost, pv.cost_price)
  from public.product_variant pv
  left join public.inventory_level il
    on il.variant_id = pv.id and il.location_id = p_location_id
  where pv.company_id = v_company
    and pv.track_inventory
    and (p_product_id is null or pv.product_id = p_product_id);
  return v_take;
end;
$$;

create or replace function public.scan_stocktake(p_stocktake_id uuid, p_code text, p_quantity numeric default 1)
returns public.stocktake_line
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_take public.stocktake;
  v_variant public.product_variant;
  v_line public.stocktake_line;
begin
  select * into v_take from public.stocktake where id = p_stocktake_id for update;
  if not found or v_take.status <> 'open' then
    raise exception 'stocktake is not open';
  end if;
  if not private.has_permission_for_company('inventory:count', v_take.company_id)
     and not private.has_permission_for_company('products:manage', v_take.company_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  v_variant := public.find_variant_by_code(v_take.company_id, p_code);
  if v_variant.id is null then
    insert into public.stocktake_line (stocktake_id, company_id, code_raw, counted, unrecognized)
    values (v_take.id, v_take.company_id, btrim(p_code), coalesce(p_quantity, 1), true)
    returning * into v_line;
    return v_line;
  end if;

  update public.stocktake_line
  set counted = coalesce(counted, 0) + coalesce(p_quantity, 1),
      count_as_zero = false
  where stocktake_id = v_take.id and variant_id = v_variant.id
  returning * into v_line;

  if not found then
    insert into public.stocktake_line (stocktake_id, company_id, variant_id, counted, snapshot_on_hand)
    values (v_take.id, v_take.company_id, v_variant.id, coalesce(p_quantity, 1), 0)
    returning * into v_line;
  end if;
  return v_line;
end;
$$;

create or replace function public.set_stocktake_quantity(
  p_line_id uuid,
  p_quantity numeric,
  p_unit_cost numeric default null
)
returns public.stocktake_line
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_line public.stocktake_line;
begin
  update public.stocktake_line
  set counted = p_quantity,
      unit_cost = coalesce(p_unit_cost, unit_cost),
      count_as_zero = false
  where id = p_line_id
  returning * into v_line;
  if not found then
    raise exception 'stocktake line not found';
  end if;
  return v_line;
end;
$$;

create or replace function public.apply_stocktake(
  p_stocktake_id uuid,
  p_count_unscanned_as_zero boolean default false
)
returns public.stocktake
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_take public.stocktake;
  v_line record;
  v_delta numeric;
  v_movements jsonb := '[]'::jsonb;
begin
  select * into v_take from public.stocktake where id = p_stocktake_id for update;
  if not found or v_take.status <> 'open' then
    raise exception 'stocktake is not open';
  end if;
  if not private.has_permission_for_company('inventory:count', v_take.company_id)
     and not private.has_permission_for_company('products:manage', v_take.company_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  for v_line in
    select * from public.stocktake_line
    where stocktake_id = v_take.id and variant_id is not null and not skipped and not unrecognized
  loop
    if v_take.mode = 'new' then
      if coalesce(v_line.counted, 0) = 0 then
        continue;
      end if;
      v_movements := v_movements || jsonb_build_array(jsonb_build_object(
        'variant_id', v_line.variant_id,
        'location_id', v_take.location_id,
        'quantity_delta', v_line.counted,
        'reason', 'receive_scan',
        'unit_cost', v_line.unit_cost,
        'source_type', 'stocktake',
        'source_id', v_take.id,
        'idempotency_key', 'stocktake:' || v_take.id::text || ':' || v_line.id::text
      ));
    else
      if v_line.counted is null and not (p_count_unscanned_as_zero or v_line.count_as_zero) then
        continue;
      end if;
      v_delta := coalesce(v_line.counted, 0) - coalesce(v_line.snapshot_on_hand, 0);
      if v_delta = 0 then
        continue;
      end if;
      v_movements := v_movements || jsonb_build_array(jsonb_build_object(
        'variant_id', v_line.variant_id,
        'location_id', v_take.location_id,
        'quantity_delta', v_delta,
        'reason', 'count_correction',
        'source_type', 'stocktake',
        'source_id', v_take.id,
        'idempotency_key', 'stocktake:' || v_take.id::text || ':' || v_line.id::text
      ));
    end if;
  end loop;

  if jsonb_array_length(v_movements) > 0 then
    perform private.record_inventory_movements(v_movements);
  end if;

  update public.stocktake set status = 'applied', applied_at = now()
  where id = v_take.id returning * into v_take;
  return v_take;
end;
$$;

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
  v_row public.backbar_usage;
begin
  select company_id into v_company from public.location where id = p_location_id;
  if not private.has_permission_for_company('inventory:adjust', v_company)
     and not private.has_permission_for_company('products:manage', v_company) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  insert into public.backbar_usage (
    company_id, location_id, variant_id, quantity, staff_id, appointment_id, note, created_by
  ) values (
    v_company, p_location_id, p_variant_id, p_quantity, p_staff_id, p_appointment_id, p_note, auth.uid()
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

create or replace function public.open_cash_session(p_location_id uuid, p_opening_float numeric default 0)
returns public.cash_session
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_register uuid;
  v_session public.cash_session;
begin
  v_register := private.default_register_id(p_location_id);
  perform private.ensure_open_cash_session(v_register);
  update public.cash_session
  set opening_float = coalesce(p_opening_float, opening_float)
  where register_id = v_register and status = 'open'
  returning * into v_session;
  return v_session;
end;
$$;

create or replace function public.close_cash_session(p_location_id uuid, p_counted_cash numeric, p_note text default null)
returns public.cash_session
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_register uuid;
  v_session public.cash_session;
  v_cash_sales numeric;
  v_moves numeric;
begin
  v_register := private.default_register_id(p_location_id);
  select * into v_session from public.cash_session
  where register_id = v_register and status = 'open' for update;
  if not found then
    raise exception 'no open cash session';
  end if;
  select coalesce(sum(p.amount), 0) into v_cash_sales
  from public.payment p
  join public."order" o on o.id = p.order_id
  where o.register_id = v_register
    and o.finalized_at >= v_session.opened_at
    and p.payment_method = 'cash'
    and p.status = 'succeeded';
  select coalesce(sum(case when kind = 'in' then amount else -amount end), 0) into v_moves
  from public.cash_movement where cash_session_id = v_session.id;

  update public.cash_session
  set status = 'closed',
      closed_at = now(),
      closed_by = auth.uid(),
      counted_cash = p_counted_cash,
      expected_cash = v_session.opening_float + v_cash_sales + v_moves,
      note = p_note
  where id = v_session.id
  returning * into v_session;
  return v_session;
end;
$$;

-- ---------------------------------------------------------------------------
-- Payments
-- ---------------------------------------------------------------------------

alter table public.company_payment_account
  add column if not exists id uuid default gen_random_uuid(),
  add column if not exists account_kind text not null default 'express',
  add column if not exists needs_reonboarding boolean not null default false,
  add column if not exists migrated_from_account_id text,
  add column if not exists is_default_online boolean not null default true,
  add column if not exists is_default_in_salon boolean not null default true;

update public.company_payment_account set id = gen_random_uuid() where id is null;
update public.company_payment_account
set needs_reonboarding = true
where provider = 'stripe' and account_kind = 'express';

alter table public.company_payment_account alter column id set not null;
alter table public.company_payment_account drop constraint if exists company_payment_account_pkey;
alter table public.company_payment_account add constraint company_payment_account_pkey primary key (id);
create unique index if not exists company_payment_account_company_provider_key
  on public.company_payment_account (company_id, provider);

alter table public.company_payment_account drop constraint if exists company_payment_account_account_kind_check;
alter table public.company_payment_account
  add constraint company_payment_account_account_kind_check
  check (account_kind in ('express', 'full', 'mollie'));

alter table public.payment drop constraint if exists payment_status_vocab;
alter table public.payment
  add constraint payment_status_vocab check (status in (
    'pending', 'succeeded', 'failed', 'refunded', 'partially_refunded', 'disputed', 'canceled'
  ));

alter table public.payment
  add column if not exists method_type smallint,
  add column if not exists tip_amount numeric not null default 0,
  add column if not exists idempotency_key text,
  add column if not exists provider_account_id text;

create unique index if not exists payment_idempotency_key
  on public.payment (company_id, idempotency_key) where idempotency_key is not null;

create or replace function private.payment_method_type(p_method text)
returns smallint
language sql
immutable
set search_path = ''
as $$
  select case lower(coalesce(p_method, ''))
    when 'cash' then 2
    when 'bank_transfer' then 4
    when 'invoice' then 4
    when 'bancontact' then 5
    when 'card' then 6
    when 'terminal' then 6
    when 'voucher' then 7
    when 'gift_card' then 7
    else 1
  end;
$$;

create or replace function private.payment_stamp_method_type()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.method_type := coalesce(new.method_type, private.payment_method_type(new.payment_method));
  return new;
end;
$$;

drop trigger if exists payment_stamp_method_type on public.payment;
create trigger payment_stamp_method_type
  before insert or update of payment_method on public.payment
  for each row execute function private.payment_stamp_method_type();

update public.payment
set method_type = private.payment_method_type(payment_method)
where method_type is null;

create table public.refund (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.company(id) on delete cascade,
  payment_id uuid not null references public.payment(id),
  order_id uuid references public."order"(id),
  return_order_id uuid references public."order"(id),
  amount numeric not null,
  reason text,
  status text not null default 'pending',
  provider text,
  provider_refund_id text,
  initiated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz,
  constraint refund_amount_positive check (amount > 0),
  constraint refund_status_check check (status in ('pending', 'succeeded', 'failed', 'canceled'))
);

create table public.dispute (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.company(id) on delete cascade,
  payment_id uuid references public.payment(id),
  provider text not null,
  provider_dispute_id text not null,
  amount numeric,
  status text not null default 'open',
  reason text,
  evidence jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz,
  constraint dispute_provider_key unique (provider, provider_dispute_id)
);

-- ---------------------------------------------------------------------------
-- Booking payment rules
-- ---------------------------------------------------------------------------

alter table public.deposit_policy
  add column if not exists action text not null default 'deposit',
  add column if not exists cancellation_window_hours integer,
  add column if not exists refund_percent numeric,
  add column if not exists lookback_days integer,
  add column if not exists min_price numeric,
  add column if not exists policy_text text,
  add column if not exists version integer not null default 1,
  add column if not exists card_guarantee boolean not null default false;

alter table public.deposit_policy drop constraint if exists deposit_policy_rule_type_chk;
alter table public.deposit_policy
  add constraint deposit_policy_rule_type_chk check (rule_type in (
    'always', 'first_time_client', 'recent_cancellation', 'min_price'
  ));
alter table public.deposit_policy drop constraint if exists deposit_policy_action_check;
alter table public.deposit_policy
  add constraint deposit_policy_action_check check (action in ('none', 'deposit', 'full'));

alter table public.booking_hold
  add column if not exists policy_snapshot jsonb,
  add column if not exists policy_accepted_at timestamptz,
  add column if not exists payment_action text,
  add column if not exists guarantee_setup_id text;

alter table public.appointment
  add column if not exists policy_snapshot jsonb,
  add column if not exists policy_accepted_at timestamptz;

create or replace function public.evaluate_booking_payment(
  p_company_id uuid,
  p_client_id uuid,
  p_service_id uuid,
  p_price numeric
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_policy public.deposit_policy;
  v_first boolean := true;
  v_recent boolean := false;
  v_amount numeric := 0;
begin
  if p_client_id is not null then
    select not exists (
      select 1 from public.appointment a
      where a.client_id = p_client_id and a.company_id = p_company_id
    ) into v_first;
  end if;

  select * into v_policy
  from public.deposit_policy dp
  where dp.company_id = p_company_id
    and dp.is_active
    and (dp.service_id is null or dp.service_id = p_service_id)
    and (
      dp.rule_type = 'always'
      or (dp.rule_type = 'first_time_client' and v_first)
      or (dp.rule_type = 'min_price' and coalesce(p_price, 0) >= coalesce(dp.min_price, 0))
      or (
        dp.rule_type = 'recent_cancellation'
        and p_client_id is not null
        and exists (
          select 1 from public.appointment a
          where a.client_id = p_client_id
            and a.company_id = p_company_id
            and a.status in ('canceled', 'no_show')
            and a.updated_at >= now() - make_interval(days => coalesce(dp.lookback_days, 90))
        )
      )
    )
  order by (dp.service_id is not null) desc, dp.created_at desc
  limit 1;

  if not found or v_policy.action = 'none' then
    return jsonb_build_object('action', 'none', 'amount', 0);
  end if;

  if v_policy.action = 'full' then
    v_amount := coalesce(p_price, 0);
  elsif v_policy.amount_type = 'percentage' then
    v_amount := round(coalesce(p_price, 0) * v_policy.amount / 100, 2);
  else
    v_amount := v_policy.amount;
  end if;

  return jsonb_build_object(
    'action', v_policy.action,
    'amount', v_amount,
    'policy_id', v_policy.id,
    'version', v_policy.version,
    'policy_text', v_policy.policy_text,
    'cancellation_window_hours', v_policy.cancellation_window_hours,
    'refund_percent', v_policy.refund_percent,
    'card_guarantee', v_policy.card_guarantee
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Reports
-- ---------------------------------------------------------------------------

create or replace view public.inventory_valuation
with (security_invoker = true) as
select
  il.company_id,
  il.location_id,
  il.variant_id,
  pv.product_id,
  pv.name,
  il.on_hand,
  il.committed,
  il.incoming,
  il.on_hand - il.committed as available,
  il.avg_cost,
  il.on_hand * coalesce(il.avg_cost, 0) as valuation,
  il.reorder_point
from public.inventory_level il
join public.product_variant pv on pv.id = il.variant_id;

create or replace view public.low_stock
with (security_invoker = true) as
select *
from public.inventory_valuation
where reorder_point is not null and available <= reorder_point;

-- ---------------------------------------------------------------------------
-- RLS and grants
-- ---------------------------------------------------------------------------

alter table public.register enable row level security;
alter table public.cash_session enable row level security;
alter table public.cash_movement enable row level security;
alter table public.supplier enable row level security;
alter table public.supplier_variant enable row level security;
alter table public.purchase_order enable row level security;
alter table public.purchase_order_line enable row level security;
alter table public.stock_transfer enable row level security;
alter table public.stock_transfer_line enable row level security;
alter table public.stocktake enable row level security;
alter table public.stocktake_line enable row level security;
alter table public.backbar_usage enable row level security;
alter table public.service_recipe enable row level security;
alter table public.voucher enable row level security;
alter table public.refund enable row level security;
alter table public.dispute enable row level security;

create policy "register select" on public.register for select to authenticated
  using (company_id in (select private.company_ids_for_user()));
create policy "cash_session select" on public.cash_session for select to authenticated
  using (company_id in (select private.company_ids_for_user()));
create policy "cash_movement select" on public.cash_movement for select to authenticated
  using (company_id in (select private.company_ids_for_user()));
create policy "cash_movement insert" on public.cash_movement for insert to authenticated
  with check (private.has_permission_for_company('pos:manage', company_id));

create policy "supplier all" on public.supplier for all to authenticated
  using (private.has_permission_for_company('purchasing:manage', company_id) or company_id in (select private.company_ids_for_user()))
  with check (private.has_permission_for_company('purchasing:manage', company_id));
create policy "supplier_variant all" on public.supplier_variant for all to authenticated
  using (company_id in (select private.company_ids_for_user()))
  with check (private.has_permission_for_company('purchasing:manage', company_id));
create policy "purchase_order all" on public.purchase_order for all to authenticated
  using (company_id in (select private.company_ids_for_user()))
  with check (private.has_permission_for_company('purchasing:manage', company_id));
create policy "purchase_order_line all" on public.purchase_order_line for all to authenticated
  using (company_id in (select private.company_ids_for_user()))
  with check (private.has_permission_for_company('purchasing:manage', company_id));
create policy "stock_transfer all" on public.stock_transfer for all to authenticated
  using (company_id in (select private.company_ids_for_user()))
  with check (private.has_permission_for_company('purchasing:manage', company_id));
create policy "stock_transfer_line all" on public.stock_transfer_line for all to authenticated
  using (company_id in (select private.company_ids_for_user()))
  with check (private.has_permission_for_company('purchasing:manage', company_id));
create policy "stocktake select" on public.stocktake for select to authenticated
  using (company_id in (select private.company_ids_for_user()));
create policy "stocktake_line select" on public.stocktake_line for select to authenticated
  using (company_id in (select private.company_ids_for_user()));
create policy "backbar select" on public.backbar_usage for select to authenticated
  using (company_id in (select private.company_ids_for_user()));
create policy "recipe all" on public.service_recipe for all to authenticated
  using (company_id in (select private.company_ids_for_user()))
  with check (private.has_permission_for_company('products:manage', company_id));
create policy "voucher select" on public.voucher for select to authenticated
  using (company_id in (select private.company_ids_for_user()));
create policy "voucher write" on public.voucher for all to authenticated
  using (private.has_permission_for_company('pos:manage', company_id))
  with check (private.has_permission_for_company('pos:manage', company_id));
create policy "refund select" on public.refund for select to authenticated
  using (company_id in (select private.company_ids_for_user()));
create policy "dispute select" on public.dispute for select to authenticated
  using (company_id in (select private.company_ids_for_user()));

grant select on public.register, public.cash_session, public.cash_movement to authenticated;
grant insert on public.cash_movement to authenticated;
grant select, insert, update, delete on public.supplier, public.supplier_variant, public.purchase_order, public.purchase_order_line, public.stock_transfer, public.stock_transfer_line, public.service_recipe, public.voucher to authenticated;
grant select on public.stocktake, public.stocktake_line, public.backbar_usage, public.refund, public.dispute to authenticated;
grant select on public.inventory_valuation, public.low_stock to authenticated;

grant all on public.register, public.cash_session, public.cash_movement, public.supplier, public.supplier_variant, public.purchase_order, public.purchase_order_line, public.stock_transfer, public.stock_transfer_line, public.stocktake, public.stocktake_line, public.backbar_usage, public.service_recipe, public.voucher, public.refund, public.dispute to service_role;

revoke all on function public.finalize_order(uuid) from public;
revoke all on function public.create_return_order(uuid, boolean, text) from public;
revoke all on function public.receive_purchase_order_line(uuid, numeric, numeric) from public;
revoke all on function public.send_purchase_order(uuid) from public;
revoke all on function public.send_stock_transfer(uuid) from public;
revoke all on function public.receive_stock_transfer(uuid) from public;
revoke all on function public.start_stocktake(uuid, text, text, uuid) from public;
revoke all on function public.scan_stocktake(uuid, text, numeric) from public;
revoke all on function public.set_stocktake_quantity(uuid, numeric, numeric) from public;
revoke all on function public.apply_stocktake(uuid, boolean) from public;
revoke all on function public.record_backbar_usage(uuid, uuid, numeric, uuid, uuid, text) from public;
revoke all on function public.open_cash_session(uuid, numeric) from public;
revoke all on function public.close_cash_session(uuid, numeric, text) from public;
revoke all on function public.evaluate_booking_payment(uuid, uuid, uuid, numeric) from public;

grant execute on function public.finalize_order(uuid) to authenticated, service_role;
grant execute on function public.create_return_order(uuid, boolean, text) to authenticated, service_role;
grant execute on function public.receive_purchase_order_line(uuid, numeric, numeric) to authenticated, service_role;
grant execute on function public.send_purchase_order(uuid) to authenticated, service_role;
grant execute on function public.send_stock_transfer(uuid) to authenticated, service_role;
grant execute on function public.receive_stock_transfer(uuid) to authenticated, service_role;
grant execute on function public.start_stocktake(uuid, text, text, uuid) to authenticated, service_role;
grant execute on function public.scan_stocktake(uuid, text, numeric) to authenticated, service_role;
grant execute on function public.set_stocktake_quantity(uuid, numeric, numeric) to authenticated, service_role;
grant execute on function public.apply_stocktake(uuid, boolean) to authenticated, service_role;
grant execute on function public.record_backbar_usage(uuid, uuid, numeric, uuid, uuid, text) to authenticated, service_role;
grant execute on function public.open_cash_session(uuid, numeric) to authenticated, service_role;
grant execute on function public.close_cash_session(uuid, numeric, text) to authenticated, service_role;
grant execute on function public.evaluate_booking_payment(uuid, uuid, uuid, numeric) to authenticated, service_role;
