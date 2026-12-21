-- A purchase is a received stock record. Saving it raises on-hand immediately.

drop view if exists public.dead_stock;
drop view if exists public.low_stock;
drop view if exists public.inventory_valuation;
drop view if exists public.product_stock_summary;

drop function if exists public.receive_purchase_order_line(uuid, numeric, numeric);
drop function if exists public.send_purchase_order(uuid);
drop function if exists private.refresh_incoming(uuid, uuid);

alter table public.purchase_order_line
  add column if not exists quantity numeric;

update public.purchase_order_line
set quantity = quantity_received
where quantity is null;

delete from public.purchase_order_line
where coalesce(quantity, 0) <= 0;

delete from public.purchase_order po
where not exists (
  select 1 from public.purchase_order_line pol where pol.purchase_order_id = po.id
);

alter table public.purchase_order_line
  alter column quantity set not null;

alter table public.purchase_order_line
  drop constraint if exists purchase_order_line_qty_positive;

alter table public.purchase_order_line
  drop column if exists quantity_ordered,
  drop column if exists quantity_received;

alter table public.purchase_order_line
  add constraint purchase_order_line_qty_positive check (quantity > 0);

alter table public.purchase_order
  drop constraint if exists purchase_order_status_check;

alter table public.purchase_order
  drop column if exists status,
  drop column if exists expected_at;

alter table public.inventory_level
  drop column if exists incoming;

create or replace view public.product_stock_summary
with (security_invoker = true) as
select
  il.company_id,
  il.location_id,
  il.variant_id,
  pv.product_id,
  il.on_hand,
  il.committed,
  (il.on_hand - il.committed) as available,
  il.avg_cost,
  il.reorder_point,
  il.reorder_qty
from public.inventory_level il
join public.product_variant pv on pv.id = il.variant_id;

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
join public.product_variant pv on pv.id = il.variant_id;

create or replace view public.low_stock
with (security_invoker = true) as
select *
from public.inventory_valuation
where reorder_point is not null and available <= reorder_point;

create or replace view public.dead_stock
with (security_invoker = true) as
select v.*
from public.inventory_valuation v
where v.on_hand > 0
  and not exists (
    select 1
    from public.inventory_movement m
    where m.variant_id = v.variant_id
      and m.location_id = v.location_id
      and m.reason = 'sale'
      and m.occurred_at >= now() - interval '90 days'
  );

grant select on public.product_stock_summary, public.inventory_valuation, public.low_stock, public.dead_stock to authenticated;

create or replace function public.record_purchase_receipt(
  p_location_id uuid,
  p_supplier_id uuid,
  p_lines jsonb,
  p_notes text default null
)
returns public.purchase_order
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_company uuid;
  v_supplier_company uuid;
  v_po public.purchase_order;
  v_line jsonb;
  v_variant uuid;
  v_quantity numeric;
  v_cost numeric;
  v_line_id uuid;
  v_variant_company uuid;
  v_movements jsonb := '[]'::jsonb;
begin
  select company_id into v_company from public.location where id = p_location_id;
  if v_company is null then
    raise exception 'location not found';
  end if;
  if not private.has_permission_for_company('purchasing:manage', v_company)
     and coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  select company_id into v_supplier_company from public.supplier where id = p_supplier_id;
  if v_supplier_company is distinct from v_company then
    raise exception 'supplier not found';
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'receipt lines are required';
  end if;

  insert into public.purchase_order (company_id, location_id, supplier_id, notes, created_by)
  values (v_company, p_location_id, p_supplier_id, nullif(btrim(coalesce(p_notes, '')), ''), auth.uid())
  returning * into v_po;

  for v_line in select value from jsonb_array_elements(p_lines)
  loop
    v_variant := nullif(v_line->>'variant_id', '')::uuid;
    v_quantity := nullif(v_line->>'quantity', '')::numeric;
    v_cost := nullif(v_line->>'unit_cost', '')::numeric;
    if v_variant is null then
      raise exception 'receipt line is missing a product';
    end if;
    if v_quantity is null or v_quantity <= 0 then
      raise exception 'quantity must be positive';
    end if;

    select company_id into v_variant_company from public.product_variant where id = v_variant;
    if v_variant_company is distinct from v_company then
      raise exception 'product not found';
    end if;

    insert into public.purchase_order_line (
      purchase_order_id, company_id, variant_id, quantity, unit_cost
    ) values (
      v_po.id, v_company, v_variant, v_quantity, v_cost
    )
    returning id into v_line_id;

    v_movements := v_movements || jsonb_build_array(jsonb_build_object(
      'variant_id', v_variant,
      'location_id', p_location_id,
      'quantity_delta', v_quantity,
      'reason', 'receive_po',
      'unit_cost', v_cost,
      'source_type', 'purchase_order',
      'source_id', v_po.id,
      'idempotency_key', 'po-receive:' || v_line_id::text
    ));
  end loop;

  perform private.record_inventory_movements(v_movements);
  return v_po;
end;
$$;

revoke all on function public.record_purchase_receipt(uuid, uuid, jsonb, text) from public;
grant execute on function public.record_purchase_receipt(uuid, uuid, jsonb, text) to authenticated, service_role;
