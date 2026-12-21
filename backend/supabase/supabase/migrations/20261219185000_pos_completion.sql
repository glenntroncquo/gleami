-- Local payment-state sync, voucher sell/redeem, Mollie vault tokens,
-- report views, and scheduled workers.

-- ---------------------------------------------------------------------------
-- Order payment state follows payment rows inside the database.
-- The previous HTTP webhook pointed at a remote project, so cash sales
-- stayed unpaid and never finalized.
-- ---------------------------------------------------------------------------

create or replace function private.sync_order_payment_state(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_total numeric;
  v_paid numeric;
  v_status text;
begin
  if p_order_id is null then
    return;
  end if;

  select coalesce(total_amount, 0) into v_total
  from public."order"
  where id = p_order_id
  for update;
  if not found then
    return;
  end if;

  select coalesce(sum(amount), 0) into v_paid
  from public.payment
  where order_id = p_order_id
    and (
      lower(coalesce(status, '')) in ('succeeded', 'success')
      or lower(coalesce(payment_status, '')) = 'paid'
    )
    and lower(coalesce(status, '')) not in ('failed', 'canceled', 'refunded');

  v_paid := least(round(v_paid, 2), greatest(v_total, 0));

  if v_total <= 0 or v_paid >= v_total then
    v_status := 'paid';
  elsif v_paid > 0 then
    v_status := 'partially_paid';
  else
    v_status := 'unpaid';
  end if;

  update public."order"
  set payment_status = v_status,
      amount_paid = v_paid,
      updated_at = now()
  where id = p_order_id
    and (
      payment_status is distinct from v_status
      or amount_paid is distinct from v_paid
    );
end;
$$;

create or replace function private.payment_sync_order()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    perform private.sync_order_payment_state(old.order_id);
    return old;
  end if;
  if tg_op = 'UPDATE' and old.order_id is distinct from new.order_id then
    perform private.sync_order_payment_state(old.order_id);
  end if;
  perform private.sync_order_payment_state(new.order_id);
  return new;
end;
$$;

drop trigger if exists payment_sync_order on public.payment;
create trigger payment_sync_order
  after insert or update of status, payment_status, amount, order_id or delete
  on public.payment
  for each row execute function private.payment_sync_order();

-- Catch orders whose payments already succeeded before this trigger existed.
do $$
declare
  v_order uuid;
begin
  for v_order in
    select distinct order_id from public.payment where order_id is not null
  loop
    perform private.sync_order_payment_state(v_order);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Mollie tokens in Vault
-- ---------------------------------------------------------------------------

alter table public.company_integrations
  add column if not exists refresh_token_secret_id uuid;

create or replace function public.store_integration_secret(p_name text, p_secret text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return private.store_integration_secret(p_name || '-' || gen_random_uuid()::text, p_secret);
end;
$$;

revoke all on function public.store_integration_secret(text, text) from public;
grant execute on function public.store_integration_secret(text, text) to service_role;

create or replace function public.read_mollie_refresh_token(p_company_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select decrypted_secret into v_secret
  from public.company_integrations ci
  join vault.decrypted_secrets s on s.id = ci.refresh_token_secret_id
  where ci.company_id = p_company_id
    and ci.integration_type = 'mollie'
    and ci.active is true
  limit 1;
  return v_secret;
end;
$$;

revoke all on function public.read_mollie_refresh_token(uuid) from public;
grant execute on function public.read_mollie_refresh_token(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Vouchers
-- ---------------------------------------------------------------------------

create or replace function public.sell_voucher(
  p_company_id uuid,
  p_code text,
  p_amount numeric,
  p_kind text default 'multi_purpose',
  p_expires_at date default null,
  p_order_id uuid default null
)
returns public.voucher
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.voucher;
begin
  if not private.has_permission_for_company('pos:manage', p_company_id)
     and not private.has_permission_for_company('orders:manage', p_company_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'voucher amount must be positive';
  end if;
  insert into public.voucher (
    company_id, code, kind, initial_balance, balance, expires_at, sold_order_id
  ) values (
    p_company_id, btrim(p_code), coalesce(p_kind, 'multi_purpose'),
    p_amount, p_amount, p_expires_at, p_order_id
  ) returning * into v_row;
  return v_row;
end;
$$;

create or replace function public.redeem_voucher(
  p_company_id uuid,
  p_code text,
  p_amount numeric
)
returns public.voucher
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.voucher;
begin
  if not private.has_permission_for_company('pos:manage', p_company_id)
     and not private.has_permission_for_company('orders:manage', p_company_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select * into v_row
  from public.voucher
  where company_id = p_company_id and code = btrim(p_code)
  for update;
  if not found then
    raise exception 'voucher not found';
  end if;
  if v_row.expires_at is not null and v_row.expires_at < current_date then
    raise exception 'voucher expired';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount > v_row.balance then
    raise exception 'voucher balance is insufficient';
  end if;
  update public.voucher
  set balance = balance - p_amount
  where id = v_row.id
  returning * into v_row;
  return v_row;
end;
$$;

revoke all on function public.sell_voucher(uuid, text, numeric, text, date, uuid) from public;
revoke all on function public.redeem_voucher(uuid, text, numeric) from public;
grant execute on function public.sell_voucher(uuid, text, numeric, text, date, uuid) to authenticated, service_role;
grant execute on function public.redeem_voucher(uuid, text, numeric) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Reports
-- ---------------------------------------------------------------------------

create or replace view public.sales_by_product
with (security_invoker = true) as
select
  oi.company_id,
  oi.location_id,
  oi.variant_id,
  coalesce(oi.item_name, pv.name) as name,
  sum(oi.quantity) as quantity,
  sum(oi.total) as revenue
from public.order_item oi
join public."order" o on o.id = oi.order_id
left join public.product_variant pv on pv.id = oi.variant_id
where o.receipt_status = 'finalized'
  and o.return_of_order_id is null
group by oi.company_id, oi.location_id, oi.variant_id, coalesce(oi.item_name, pv.name);

create or replace view public.cogs_margin
with (security_invoker = true) as
select
  m.company_id,
  m.location_id,
  m.variant_id,
  pv.name,
  sum(-m.quantity_delta) as quantity_sold,
  sum(-m.quantity_delta * coalesce(m.unit_cost, 0)) as cogs
from public.inventory_movement m
join public.product_variant pv on pv.id = m.variant_id
where m.reason = 'sale'
group by m.company_id, m.location_id, m.variant_id, pv.name;

create or replace view public.vat_summary
with (security_invoker = true) as
select
  o.company_id,
  o.location_id,
  coalesce(oi.vat_rate, 0) as vat_rate,
  sum(oi.total) as total_incl_vat,
  sum(oi.total - (oi.total / (1 + coalesce(oi.vat_rate, 0) / 100))) as vat_amount
from public.order_item oi
join public."order" o on o.id = oi.order_id
where o.receipt_status = 'finalized'
group by o.company_id, o.location_id, coalesce(oi.vat_rate, 0);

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

create or replace view public.backbar_usage_report
with (security_invoker = true) as
select
  b.company_id,
  b.location_id,
  b.variant_id,
  pv.name,
  b.staff_id,
  b.appointment_id,
  sum(b.quantity) as quantity
from public.backbar_usage b
join public.product_variant pv on pv.id = b.variant_id
group by b.company_id, b.location_id, b.variant_id, pv.name, b.staff_id, b.appointment_id;

create or replace view public.z_report
with (security_invoker = true) as
select
  s.company_id,
  s.location_id,
  s.id as cash_session_id,
  s.opened_at,
  s.closed_at,
  s.opening_float,
  s.expected_cash,
  s.counted_cash,
  coalesce(sum(p.amount) filter (where p.payment_method = 'cash' and p.status = 'succeeded'), 0) as cash_sales
from public.cash_session s
left join public.payment p
  on p.location_id = s.location_id
 and p.paid_at >= s.opened_at
 and (s.closed_at is null or p.paid_at <= s.closed_at)
group by s.company_id, s.location_id, s.id, s.opened_at, s.closed_at,
         s.opening_float, s.expected_cash, s.counted_cash;

grant select on public.sales_by_product, public.cogs_margin, public.vat_summary,
  public.dead_stock, public.backbar_usage_report, public.z_report to authenticated;
