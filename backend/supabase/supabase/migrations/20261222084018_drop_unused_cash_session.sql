-- Cash sessions belonged to the old till-drawer flow. Kasboek is the cash ledger.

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
  if coalesce(auth.role(), '') = 'authenticated'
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

drop view if exists public.z_report;
drop function if exists public.close_cash_session(uuid, numeric, text);
drop function if exists public.open_cash_session(uuid, numeric);
drop function if exists private.ensure_open_cash_session(uuid);
drop table if exists public.cash_movement;
drop table if exists public.cash_session;
