-- Deleting a product hides it. Sales, stock movements, purchases and backbar usage
-- keep pointing at it, so a hard delete is refused once a product has been used.

alter table public.product
  add column if not exists is_deleted boolean not null default false;
alter table public.product_variant
  add column if not exists is_deleted boolean not null default false;

-- Runs as the caller: RLS asks for products:manage on all three tables.
create or replace function public.delete_product(p_product_id uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  -- Without a barcode the sync trigger does not put the barcode row back.
  update public.product
  set is_deleted = true,
      active = false,
      barcode = null,
      updated_at = now()
  where id = p_product_id;
  if not found then
    raise exception 'product not found' using errcode = 'P0002';
  end if;

  update public.product_variant
  set is_deleted = true,
      active = false,
      updated_at = now()
  where product_id = p_product_id;

  -- Barcodes are unique per salon. Free them for a new product.
  delete from public.product_barcode b
  using public.product_variant pv
  where pv.id = b.variant_id
    and pv.product_id = p_product_id;
end;
$$;

revoke all on function public.delete_product(uuid) from public;
revoke all on function public.delete_product(uuid) from anon;
grant execute on function public.delete_product(uuid) to authenticated, service_role;

-- The definitions below are the latest ones with only the is_deleted check added.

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
    where b.company_id = p_company_id and not pv.is_deleted and b.gtin14 = v_gtin
    limit 1;
    if found then
      return v_variant;
    end if;
  end if;

  select pv.* into v_variant
  from public.product_barcode b
  join public.product_variant pv on pv.id = b.variant_id
  where b.company_id = p_company_id and not pv.is_deleted and b.code_raw = v_code
  limit 1;
  if found then
    return v_variant;
  end if;

  select pv.* into v_variant
  from public.product_variant pv
  where pv.company_id = p_company_id and not pv.is_deleted and pv.sku = v_code
  order by pv.is_default desc
  limit 1;
  return v_variant;
end;
$$;

-- low_stock and dead_stock read from this view.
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
  il.on_hand - il.committed as available,
  il.avg_cost,
  il.on_hand * coalesce(il.avg_cost, 0) as valuation,
  il.reorder_point
from public.inventory_level il
join public.product_variant pv on pv.id = il.variant_id
where not pv.is_deleted;

create or replace function public.apply_stock_count(
  p_location_id uuid,
  p_mode text,
  p_lines jsonb,
  p_count_unscanned_as_zero boolean default false,
  p_product_id uuid default null,
  p_idempotency_key text default null
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_company uuid;
  v_mode text := lower(btrim(coalesce(p_mode, '')));
  v_key text := nullif(btrim(coalesce(p_idempotency_key, '')), '');
  v_line jsonb;
  v_variant uuid;
  v_counted numeric;
  v_cost numeric;
  v_on_hand numeric;
  v_delta numeric;
  v_seen uuid[] := '{}';
  v_movements jsonb := '[]'::jsonb;
  v_row record;
begin
  select company_id into v_company from public.location where id = p_location_id;
  if v_company is null then
    raise exception 'location not found';
  end if;
  if not private.has_permission_for_company('inventory:count', v_company)
     and not private.has_permission_for_company('products:manage', v_company) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_mode not in ('actual', 'new') then
    raise exception 'unsupported count mode';
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' then
    raise exception 'count lines are required';
  end if;
  if v_key is null then
    v_key := gen_random_uuid()::text;
  end if;

  for v_line in select value from jsonb_array_elements(p_lines)
  loop
    v_variant := nullif(v_line->>'variant_id', '')::uuid;
    v_counted := nullif(v_line->>'counted', '')::numeric;
    v_cost := nullif(v_line->>'unit_cost', '')::numeric;
    if v_variant is null then
      raise exception 'count line is missing a variant';
    end if;
    if v_counted is null or v_counted < 0 then
      raise exception 'counted quantity must be zero or more';
    end if;
    if v_variant = any(v_seen) then
      raise exception 'duplicate variant in count';
    end if;
    v_seen := array_append(v_seen, v_variant);

    select pv.id as id, coalesce(il.on_hand, 0) as on_hand
      into v_row
    from public.product_variant pv
    left join public.inventory_level il
      on il.variant_id = pv.id and il.location_id = p_location_id
    where pv.id = v_variant
      and pv.company_id = v_company
      and pv.track_inventory
      and (p_product_id is null or pv.product_id = p_product_id);
    if not found then
      raise exception 'variant is not countable at this location';
    end if;
    v_on_hand := v_row.on_hand;

    if v_mode = 'new' then
      if v_counted = 0 then
        continue;
      end if;
      v_movements := v_movements || jsonb_build_array(jsonb_build_object(
        'variant_id', v_variant,
        'location_id', p_location_id,
        'quantity_delta', v_counted,
        'reason', 'receive_scan',
        'unit_cost', v_cost,
        'source_type', 'stock_count',
        'idempotency_key', v_key || ':' || v_variant::text
      ));
    else
      v_delta := v_counted - v_on_hand;
      if v_delta = 0 then
        continue;
      end if;
      v_movements := v_movements || jsonb_build_array(jsonb_build_object(
        'variant_id', v_variant,
        'location_id', p_location_id,
        'quantity_delta', v_delta,
        'reason', 'count_correction',
        'source_type', 'stock_count',
        'idempotency_key', v_key || ':' || v_variant::text
      ));
    end if;
  end loop;

  if v_mode = 'actual' and p_count_unscanned_as_zero then
    for v_row in
      select pv.id as variant_id, coalesce(il.on_hand, 0) as on_hand
      from public.product_variant pv
      left join public.inventory_level il
        on il.variant_id = pv.id and il.location_id = p_location_id
      where pv.company_id = v_company
        and pv.track_inventory
        and not pv.is_deleted
        and (p_product_id is null or pv.product_id = p_product_id)
        and not (pv.id = any(v_seen))
    loop
      if v_row.on_hand = 0 then
        continue;
      end if;
      v_movements := v_movements || jsonb_build_array(jsonb_build_object(
        'variant_id', v_row.variant_id,
        'location_id', p_location_id,
        'quantity_delta', -v_row.on_hand,
        'reason', 'count_correction',
        'source_type', 'stock_count',
        'idempotency_key', v_key || ':' || v_row.variant_id::text
      ));
    end loop;
  end if;

  if jsonb_array_length(v_movements) = 0 then
    return 0;
  end if;
  return private.record_inventory_movements(v_movements);
end;
$$;

revoke all on function public.apply_stock_count(uuid, text, jsonb, boolean, uuid, text) from public;
grant execute on function public.apply_stock_count(uuid, text, jsonb, boolean, uuid, text) to authenticated, service_role;
