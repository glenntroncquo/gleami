-- Scan-stock follow-up: accumulate unknown codes, persist skip/link,
-- normalize attached barcodes, and record opening stock at a chosen location.

create or replace function private.product_barcode_normalize()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_gtin text;
begin
  new.code_raw := btrim(new.code_raw);
  v_gtin := private.normalize_gtin(new.code_raw);
  if new.gtin14 is null then
    new.gtin14 := v_gtin;
  end if;
  if new.kind is null or new.kind = 'gtin' then
    new.kind := case
      when v_gtin is null then 'other'
      when left(ltrim(v_gtin, '0'), 2) = '02'
        or left(lpad(new.code_raw, 13, '0'), 2) between '20' and '29' then 'instore'
      else 'gtin'
    end;
  end if;
  return new;
end;
$$;

drop trigger if exists product_barcode_normalize on public.product_barcode;
create trigger product_barcode_normalize
  before insert or update of code_raw, gtin14, kind
  on public.product_barcode
  for each row execute function private.product_barcode_normalize();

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
  v_code text := btrim(coalesce(p_code, ''));
  v_qty numeric := coalesce(p_quantity, 1);
begin
  select * into v_take from public.stocktake where id = p_stocktake_id for update;
  if not found or v_take.status <> 'open' then
    raise exception 'stocktake is not open';
  end if;
  if not private.has_permission_for_company('inventory:count', v_take.company_id)
     and not private.has_permission_for_company('products:manage', v_take.company_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_code = '' then
    raise exception 'barcode is required';
  end if;

  v_variant := public.find_variant_by_code(v_take.company_id, v_code);
  if v_variant.id is not null
     and v_take.product_id is not null
     and v_variant.product_id is distinct from v_take.product_id then
    v_variant.id := null;
  end if;

  if v_variant.id is null then
    update public.stocktake_line
    set counted = coalesce(counted, 0) + v_qty,
        skipped = false
    where stocktake_id = v_take.id
      and unrecognized
      and code_raw = v_code
    returning * into v_line;
    if found then
      return v_line;
    end if;

    insert into public.stocktake_line (stocktake_id, company_id, code_raw, counted, unrecognized)
    values (v_take.id, v_take.company_id, v_code, v_qty, true)
    returning * into v_line;
    return v_line;
  end if;

  update public.stocktake_line
  set counted = coalesce(counted, 0) + v_qty,
      count_as_zero = false,
      skipped = false
  where stocktake_id = v_take.id and variant_id = v_variant.id
  returning * into v_line;

  if not found then
    insert into public.stocktake_line (stocktake_id, company_id, variant_id, counted, snapshot_on_hand, code_raw)
    values (
      v_take.id,
      v_take.company_id,
      v_variant.id,
      v_qty,
      coalesce((
        select on_hand from public.inventory_level
        where variant_id = v_variant.id and location_id = v_take.location_id
      ), 0),
      v_code
    )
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
  v_take public.stocktake;
begin
  select * into v_line from public.stocktake_line where id = p_line_id for update;
  if not found then
    raise exception 'stocktake line not found';
  end if;
  select * into v_take from public.stocktake where id = v_line.stocktake_id for update;
  if not found or v_take.status <> 'open' then
    raise exception 'stocktake is not open';
  end if;
  if not private.has_permission_for_company('inventory:count', v_take.company_id)
     and not private.has_permission_for_company('products:manage', v_take.company_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  update public.stocktake_line
  set counted = p_quantity,
      unit_cost = coalesce(p_unit_cost, unit_cost),
      count_as_zero = false
  where id = p_line_id
  returning * into v_line;
  return v_line;
end;
$$;

create or replace function public.skip_stocktake_line(p_line_id uuid)
returns public.stocktake_line
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_line public.stocktake_line;
  v_take public.stocktake;
begin
  select * into v_line from public.stocktake_line where id = p_line_id for update;
  if not found then
    raise exception 'stocktake line not found';
  end if;
  select * into v_take from public.stocktake where id = v_line.stocktake_id for update;
  if not found or v_take.status <> 'open' then
    raise exception 'stocktake is not open';
  end if;
  if not private.has_permission_for_company('inventory:count', v_take.company_id)
     and not private.has_permission_for_company('products:manage', v_take.company_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  update public.stocktake_line
  set skipped = true
  where id = p_line_id
  returning * into v_line;
  return v_line;
end;
$$;

create or replace function public.resolve_stocktake_line(p_line_id uuid)
returns public.stocktake_line
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_line public.stocktake_line;
  v_take public.stocktake;
  v_variant public.product_variant;
  v_target public.stocktake_line;
begin
  select * into v_line from public.stocktake_line where id = p_line_id for update;
  if not found then
    raise exception 'stocktake line not found';
  end if;
  select * into v_take from public.stocktake where id = v_line.stocktake_id for update;
  if not found or v_take.status <> 'open' then
    raise exception 'stocktake is not open';
  end if;
  if not private.has_permission_for_company('inventory:count', v_take.company_id)
     and not private.has_permission_for_company('products:manage', v_take.company_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if not v_line.unrecognized or v_line.code_raw is null then
    return v_line;
  end if;

  v_variant := public.find_variant_by_code(v_take.company_id, v_line.code_raw);
  if v_variant.id is null then
    raise exception 'barcode is still unrecognized';
  end if;
  if v_take.product_id is not null and v_variant.product_id is distinct from v_take.product_id then
    raise exception 'barcode belongs to another product';
  end if;

  select * into v_target
  from public.stocktake_line
  where stocktake_id = v_take.id and variant_id = v_variant.id
  for update;

  if found then
    update public.stocktake_line
    set counted = coalesce(counted, 0) + coalesce(v_line.counted, 0),
        count_as_zero = false,
        skipped = false
    where id = v_target.id
    returning * into v_target;
  else
    insert into public.stocktake_line (
      stocktake_id, company_id, variant_id, counted, snapshot_on_hand, unit_cost, code_raw
    ) values (
      v_take.id,
      v_take.company_id,
      v_variant.id,
      coalesce(v_line.counted, 0),
      coalesce((
        select on_hand from public.inventory_level
        where variant_id = v_variant.id and location_id = v_take.location_id
      ), 0),
      v_variant.cost_price,
      v_line.code_raw
    )
    returning * into v_target;
  end if;

  update public.stocktake_line
  set skipped = true
  where id = v_line.id;

  return v_target;
end;
$$;

create or replace function public.record_opening_balance(
  p_variant_id uuid,
  p_location_id uuid,
  p_quantity numeric,
  p_unit_cost numeric default null
)
returns public.inventory_level
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_variant public.product_variant;
  v_location public.location;
  v_level public.inventory_level;
begin
  select * into v_variant from public.product_variant where id = p_variant_id;
  if not found then
    raise exception 'variant not found';
  end if;
  select * into v_location from public.location where id = p_location_id;
  if not found or v_location.company_id is distinct from v_variant.company_id then
    raise exception 'location not found';
  end if;
  if not private.has_permission_for_company('products:manage', v_variant.company_id)
     and not private.has_permission_for_company('inventory:adjust', v_variant.company_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if coalesce(p_quantity, 0) = 0 then
    perform private.ensure_inventory_level(p_variant_id, p_location_id);
  else
    perform private.record_inventory_movements(jsonb_build_array(jsonb_build_object(
      'variant_id', p_variant_id,
      'location_id', p_location_id,
      'quantity_delta', p_quantity,
      'reason', 'opening_balance',
      'unit_cost', p_unit_cost,
      'source_type', 'product',
      'source_id', v_variant.product_id,
      'idempotency_key', 'opening-create:' || p_variant_id::text || ':' || p_location_id::text
    )));
  end if;

  select * into v_level
  from public.inventory_level
  where variant_id = p_variant_id and location_id = p_location_id;
  return v_level;
end;
$$;

revoke all on function public.skip_stocktake_line(uuid) from public;
revoke all on function public.resolve_stocktake_line(uuid) from public;
revoke all on function public.record_opening_balance(uuid, uuid, numeric, numeric) from public;
grant execute on function public.skip_stocktake_line(uuid) to authenticated, service_role;
grant execute on function public.resolve_stocktake_line(uuid) to authenticated, service_role;
grant execute on function public.record_opening_balance(uuid, uuid, numeric, numeric) to authenticated, service_role;
