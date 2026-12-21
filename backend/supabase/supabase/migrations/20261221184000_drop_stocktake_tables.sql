-- Count sessions live on the client. Persist only the inventory corrections.

drop function if exists public.apply_stocktake(uuid, boolean);
drop function if exists public.resolve_stocktake_line(uuid);
drop function if exists public.skip_stocktake_line(uuid);
drop function if exists public.set_stocktake_quantity(uuid, numeric, numeric);
drop function if exists public.scan_stocktake(uuid, text, numeric);
drop function if exists public.start_stocktake(uuid, text, text, uuid);

drop table if exists public.stocktake_line;
drop table if exists public.stocktake;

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
