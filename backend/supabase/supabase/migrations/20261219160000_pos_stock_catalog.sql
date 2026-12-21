-- Catalog variants and normalized barcodes.
-- A product keeps its name and taxonomy. The sellable unit is product_variant.
-- Existing products receive one default variant copied from the product row.

alter table public.product
  add column if not exists kind text not null default 'retail';

alter table public.product
  drop constraint if exists product_kind_check;
alter table public.product
  add constraint product_kind_check check (kind in ('retail', 'professional', 'both'));

alter table public.company
  add column if not exists oversell_policy text not null default 'warn';
alter table public.company
  drop constraint if exists company_oversell_policy_check;
alter table public.company
  add constraint company_oversell_policy_check check (oversell_policy in ('allow', 'warn', 'block'));

create table if not exists public.product_variant (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.company(id) on delete cascade,
  product_id uuid not null references public.product(id) on delete cascade,
  name text,
  sku text,
  price_gross numeric,
  price_net numeric,
  cost_price numeric,
  vat_rate numeric,
  vat_type smallint not null default 1,
  track_inventory boolean not null default true,
  unit_of_measure text not null default 'piece',
  content_size numeric,
  is_default boolean not null default false,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz,
  constraint product_variant_vat_type_check check (vat_type in (1, 2, 3)),
  constraint product_variant_uom_check check (unit_of_measure in ('piece', 'ml', 'g')),
  constraint product_variant_price_gross_nonneg check (price_gross is null or price_gross >= 0),
  constraint product_variant_cost_nonneg check (cost_price is null or cost_price >= 0)
);

create unique index if not exists product_variant_one_default
  on public.product_variant (product_id) where is_default;
create index if not exists product_variant_company_id_idx on public.product_variant (company_id);
create index if not exists product_variant_product_id_idx on public.product_variant (product_id);
create index if not exists product_variant_sku_idx on public.product_variant (company_id, sku);

create table if not exists public.product_barcode (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.company(id) on delete cascade,
  variant_id uuid not null references public.product_variant(id) on delete cascade,
  code_raw text not null,
  gtin14 text,
  kind text not null default 'gtin',
  is_primary boolean not null default false,
  created_at timestamptz not null default now(),
  constraint product_barcode_kind_check check (kind in ('gtin', 'instore', 'other')),
  constraint product_barcode_gtin14_format check (gtin14 is null or gtin14 ~ '^[0-9]{14}$')
);

create unique index if not exists product_barcode_company_gtin14_key
  on public.product_barcode (company_id, gtin14) where gtin14 is not null;
create unique index if not exists product_barcode_company_raw_key
  on public.product_barcode (company_id, code_raw);
create index if not exists product_barcode_variant_id_idx on public.product_barcode (variant_id);

alter table public.order_item
  add column if not exists variant_id uuid references public.product_variant(id);

-- GS1 check digit. Body is the digits without the check digit.
create or replace function private.gtin_check_digit(p_body text)
returns integer
language plpgsql
immutable
set search_path = ''
as $$
declare
  i integer;
  digit integer;
  sum integer := 0;
  weight integer;
begin
  if p_body is null or p_body !~ '^[0-9]+$' then
    return null;
  end if;
  for i in 1..length(p_body) loop
    digit := substr(p_body, length(p_body) - i + 1, 1)::integer;
    weight := case when i % 2 = 1 then 3 else 1 end;
    sum := sum + digit * weight;
  end loop;
  return (10 - (sum % 10)) % 10;
end;
$$;

create or replace function private.gtin_is_valid(p_code text)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  body text;
  check_digit integer;
begin
  if p_code is null or p_code !~ '^[0-9]+$' then
    return false;
  end if;
  if length(p_code) not in (8, 12, 13, 14) then
    return false;
  end if;
  body := left(p_code, length(p_code) - 1);
  check_digit := right(p_code, 1)::integer;
  return private.gtin_check_digit(body) = check_digit;
end;
$$;

-- Expand UPC-E (6, 7 or 8 digits) to UPC-A (12 digits). Returns null when the input is not UPC-E.
create or replace function private.expand_upc_e(p_code text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  digits text := p_code;
  number_system text := '0';
  body text;
  last_digit text;
  manufacturer text;
  product text;
  upc_a text;
begin
  if digits is null or digits !~ '^[0-9]+$' then
    return null;
  end if;
  if length(digits) = 8 then
    if left(digits, 1) not in ('0', '1') then
      return null;
    end if;
    number_system := left(digits, 1);
    body := substr(digits, 2, 6);
  elsif length(digits) = 7 then
    if left(digits, 1) not in ('0', '1') then
      return null;
    end if;
    number_system := left(digits, 1);
    body := substr(digits, 2, 6);
  elsif length(digits) = 6 then
    body := digits;
  else
    return null;
  end if;

  last_digit := right(body, 1);
  if last_digit in ('0', '1', '2') then
    manufacturer := left(body, 2) || last_digit || '00';
    product := '00' || substr(body, 3, 3);
  elsif last_digit = '3' then
    manufacturer := left(body, 3) || '00';
    product := '000' || substr(body, 4, 2);
  elsif last_digit = '4' then
    manufacturer := left(body, 4) || '0';
    product := '0000' || substr(body, 5, 1);
  else
    manufacturer := left(body, 5);
    product := '0000' || last_digit;
  end if;

  upc_a := number_system || manufacturer || product;
  upc_a := upc_a || private.gtin_check_digit(upc_a)::text;
  if length(digits) = 8 and right(digits, 1) <> right(upc_a, 1) then
    return null;
  end if;
  return upc_a;
end;
$$;

-- Normalize a scanned code to GTIN-14. Non-GTIN codes return null.
create or replace function private.normalize_gtin(p_code text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  digits text;
  expanded text;
begin
  digits := regexp_replace(coalesce(p_code, ''), '\s', '', 'g');
  if digits !~ '^[0-9]+$' then
    return null;
  end if;

  if length(digits) in (6, 7) or (length(digits) = 8 and left(digits, 1) in ('0', '1') and not private.gtin_is_valid(digits)) then
    expanded := private.expand_upc_e(digits);
    if expanded is null or not private.gtin_is_valid(expanded) then
      return null;
    end if;
    digits := expanded;
  end if;

  if not private.gtin_is_valid(digits) then
    return null;
  end if;
  return lpad(digits, 14, '0');
end;
$$;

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
  if p_company_id not in (select private.company_ids_for_user()) then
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

-- In-store EAN-13 in the GS1 restricted range, prefix 20.
create or replace function public.generate_instore_barcode(p_variant_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_variant public.product_variant;
  v_body text;
  v_code text;
  v_attempt integer := 0;
begin
  select * into v_variant from public.product_variant where id = p_variant_id;
  if not found then
    raise exception 'variant not found';
  end if;
  if not private.has_permission_for_company('products:manage', v_variant.company_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  loop
    v_attempt := v_attempt + 1;
    v_body := '20' || lpad((floor(random() * 1000000000))::bigint::text, 10, '0');
    v_code := v_body || private.gtin_check_digit(v_body)::text;
    exit when not exists (
      select 1 from public.product_barcode
      where company_id = v_variant.company_id
        and gtin14 = lpad(v_code, 14, '0')
    );
    if v_attempt > 20 then
      raise exception 'could not allocate an in-store barcode';
    end if;
  end loop;

  insert into public.product_barcode (company_id, variant_id, code_raw, gtin14, kind, is_primary)
  values (
    v_variant.company_id,
    v_variant.id,
    v_code,
    lpad(v_code, 14, '0'),
    'instore',
    not exists (select 1 from public.product_barcode where variant_id = v_variant.id and is_primary)
  );
  return v_code;
end;
$$;

-- Keep one default variant in sync when a product is created by the current apps,
-- which still write sku, barcode, prices and stock on public.product.
create or replace function private.product_ensure_default_variant()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_variant_id uuid;
  v_gtin text;
begin
  select id into v_variant_id
  from public.product_variant
  where product_id = new.id and is_default;

  if v_variant_id is null then
    insert into public.product_variant (
      company_id, product_id, name, sku, price_gross, price_net, cost_price,
      vat_rate, vat_type, track_inventory, is_default, active
    ) values (
      new.company_id, new.id, new.name, new.sku, new.price_gross, new.price_net, new.cost_price,
      new.vat_rate,
      case when coalesce(new.vat_rate, 0) = 0 then 2 else 1 end,
      true, true, coalesce(new.active, true)
    )
    returning id into v_variant_id;
  elsif tg_op = 'UPDATE' then
    update public.product_variant
    set name = new.name,
        sku = new.sku,
        price_gross = new.price_gross,
        price_net = new.price_net,
        cost_price = new.cost_price,
        vat_rate = new.vat_rate,
        vat_type = case when coalesce(new.vat_rate, 0) = 0 then 2 else 1 end,
        active = coalesce(new.active, true),
        updated_at = now()
    where id = v_variant_id;
  end if;

  if new.barcode is not null and btrim(new.barcode) <> '' then
    v_gtin := private.normalize_gtin(new.barcode);
    insert into public.product_barcode (company_id, variant_id, code_raw, gtin14, kind, is_primary)
    values (
      new.company_id,
      v_variant_id,
      btrim(new.barcode),
      v_gtin,
      case
        when v_gtin is null then 'other'
        when left(ltrim(v_gtin, '0'), 2) in ('02') or left(lpad(btrim(new.barcode), 13, '0'), 2) between '20' and '29' then 'instore'
        else 'gtin'
      end,
      true
    )
    on conflict do nothing;
  end if;

  return new;
end;
$$;

drop trigger if exists product_ensure_default_variant on public.product;
create trigger product_ensure_default_variant
  after insert or update of name, sku, barcode, price_gross, price_net, cost_price, vat_rate, active
  on public.product
  for each row execute function private.product_ensure_default_variant();

-- Backfill default variants and barcodes from existing products.
insert into public.product_variant (
  company_id, product_id, name, sku, price_gross, price_net, cost_price,
  vat_rate, vat_type, track_inventory, is_default, active
)
select
  p.company_id, p.id, p.name, p.sku, p.price_gross, p.price_net, p.cost_price,
  p.vat_rate,
  case when coalesce(p.vat_rate, 0) = 0 then 2 else 1 end,
  true, true, coalesce(p.active, true)
from public.product p
where not exists (
  select 1 from public.product_variant v where v.product_id = p.id and v.is_default
);

insert into public.product_barcode (company_id, variant_id, code_raw, gtin14, kind, is_primary)
select
  p.company_id,
  v.id,
  btrim(p.barcode),
  private.normalize_gtin(p.barcode),
  case when private.normalize_gtin(p.barcode) is null then 'other' else 'gtin' end,
  true
from public.product p
join public.product_variant v on v.product_id = p.id and v.is_default
where p.barcode is not null and btrim(p.barcode) <> ''
on conflict do nothing;

update public.order_item oi
set variant_id = v.id
from public.product_variant v
where oi.product_id = v.product_id
  and v.is_default
  and oi.variant_id is null;

alter table public.product_variant enable row level security;
alter table public.product_barcode enable row level security;

create policy "product_variant select (membership)" on public.product_variant
  for select to authenticated
  using (company_id in (select private.company_ids_for_user()));
create policy "product_variant insert (permission)" on public.product_variant
  for insert to authenticated
  with check (private.has_permission_for_company('products:manage', company_id));
create policy "product_variant update (permission)" on public.product_variant
  for update to authenticated
  using (private.has_permission_for_company('products:manage', company_id))
  with check (private.has_permission_for_company('products:manage', company_id));
create policy "product_variant delete (permission)" on public.product_variant
  for delete to authenticated
  using (private.has_permission_for_company('products:manage', company_id));

create policy "product_barcode select (membership)" on public.product_barcode
  for select to authenticated
  using (company_id in (select private.company_ids_for_user()));
create policy "product_barcode insert (permission)" on public.product_barcode
  for insert to authenticated
  with check (private.has_permission_for_company('products:manage', company_id));
create policy "product_barcode update (permission)" on public.product_barcode
  for update to authenticated
  using (private.has_permission_for_company('products:manage', company_id))
  with check (private.has_permission_for_company('products:manage', company_id));
create policy "product_barcode delete (permission)" on public.product_barcode
  for delete to authenticated
  using (private.has_permission_for_company('products:manage', company_id));

grant select, insert, update, delete on public.product_variant to authenticated;
grant select, insert, update, delete on public.product_barcode to authenticated;
grant all on public.product_variant to service_role;
grant all on public.product_barcode to service_role;

revoke all on function public.find_variant_by_code(uuid, text) from public;
grant execute on function public.find_variant_by_code(uuid, text) to authenticated, service_role;
revoke all on function public.generate_instore_barcode(uuid) from public;
grant execute on function public.generate_instore_barcode(uuid) to authenticated, service_role;
