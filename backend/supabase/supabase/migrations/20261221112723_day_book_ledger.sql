-- Payment-dated day book: stamp ledger rows, optional payment lock,
-- per-location day close, traced corrections, invoice exclusion, voucher VAT.

-- ---------------------------------------------------------------------------
-- Columns
-- ---------------------------------------------------------------------------

alter table public.company
  add column if not exists auto_lock_payments_on_success boolean not null default false;

alter table public.payment
  add column if not exists locked_at timestamptz,
  add column if not exists locked_by uuid,
  add column if not exists voucher_id uuid references public.voucher(id);

alter table public.refund
  add column if not exists refunded_at timestamptz,
  add column if not exists locked_at timestamptz,
  add column if not exists locked_by uuid,
  add column if not exists location_id uuid references public.location(id);

update public.refund r
set location_id = p.location_id,
    refunded_at = coalesce(r.refunded_at, r.created_at)
from public.payment p
where p.id = r.payment_id
  and (r.location_id is null or r.refunded_at is null);

alter table public."order"
  add column if not exists invoice_number text;

create table if not exists public.day_book_close (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.company(id) on delete cascade,
  location_id uuid not null references public.location(id) on delete cascade,
  business_date date not null,
  closed_at timestamptz not null default now(),
  closed_by uuid,
  total_gross numeric not null default 0,
  method_totals jsonb not null default '{}'::jsonb,
  vat_totals jsonb not null default '{}'::jsonb,
  unique (location_id, business_date)
);

create table if not exists public.day_book_correction (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.company(id) on delete cascade,
  location_id uuid not null references public.location(id) on delete cascade,
  original_payment_id uuid references public.payment(id),
  original_refund_id uuid references public.refund(id),
  original_business_date date not null,
  correction_date date not null,
  reason text not null,
  amount_delta numeric not null,
  vat_split jsonb not null default '{}'::jsonb,
  payment_method text,
  payment_method_delta numeric,
  invoice_number text,
  created_at timestamptz not null default now(),
  created_by uuid
);

create index if not exists day_book_close_company_idx on public.day_book_close (company_id, business_date);
create index if not exists day_book_correction_day_idx on public.day_book_correction (location_id, correction_date);
create index if not exists payment_locked_at_idx on public.payment (location_id, locked_at);
create index if not exists payment_paid_at_idx on public.payment (location_id, paid_at);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function private.location_timezone(p_location_id uuid)
returns text
language sql
stable
set search_path = ''
as $$
  select coalesce(nullif(l.timezone, ''), 'Europe/Brussels')
  from public.location l
  where l.id = p_location_id;
$$;

create or replace function private.location_business_date(p_location_id uuid, p_at timestamptz)
returns date
language sql
stable
set search_path = ''
as $$
  select (timezone(private.location_timezone(p_location_id), p_at))::date;
$$;

create or replace function private.day_book_is_closed(p_location_id uuid, p_date date)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1 from public.day_book_close
    where location_id = p_location_id and business_date = p_date
  );
$$;

create or replace function private.payment_counts_in_day_book(p public.payment)
returns boolean
language plpgsql
stable
set search_path = ''
as $$
declare
  v_invoice boolean;
  v_kind text;
begin
  if p.paid_at is null then
    return false;
  end if;
  if lower(coalesce(p.status, '')) not in ('succeeded', 'refunded', 'partially_refunded') then
    return false;
  end if;
  if lower(coalesce(p.payment_method, '')) = 'invoice' then
    return false;
  end if;
  if p.order_id is not null then
    select coalesce(o.convert_to_invoice, false) into v_invoice
    from public."order" o where o.id = p.order_id;
    if v_invoice then
      return false;
    end if;
  end if;
  if p.voucher_id is not null and lower(coalesce(p.payment_method, '')) in ('voucher', 'gift_card') then
    select kind into v_kind from public.voucher where id = p.voucher_id;
    -- Single-purpose redeem is not a new receipt; VAT was booked at sale.
    if v_kind = 'single_purpose' then
      return false;
    end if;
  end if;
  return true;
end;
$$;

-- ---------------------------------------------------------------------------
-- Stamp amount / paid_at, optional auto-lock
-- ---------------------------------------------------------------------------

create or replace function private.payment_stamp_ledger()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_auto boolean := false;
begin
  if new.amount is null and new.amount_gross is not null then
    new.amount := new.amount_gross;
  end if;
  if new.amount_gross is null and new.amount is not null then
    new.amount_gross := new.amount;
  end if;

  if lower(coalesce(new.status, '')) in ('succeeded', 'success', 'completed', 'paid')
     or lower(coalesce(new.payment_status, '')) in ('paid', 'completed') then
    if new.paid_at is null then
      new.paid_at := now();
    end if;
    if new.company_id is not null then
      select coalesce(c.auto_lock_payments_on_success, false) into v_auto
      from public.company c where c.id = new.company_id;
    end if;
    if v_auto and new.locked_at is null then
      new.locked_at := now();
      new.locked_by := auth.uid();
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists payment_stamp_ledger on public.payment;
create trigger payment_stamp_ledger
before insert or update on public.payment
for each row execute function private.payment_stamp_ledger();

update public.payment
set amount = coalesce(amount, amount_gross),
    amount_gross = coalesce(amount_gross, amount),
    paid_at = coalesce(paid_at, created_at::timestamptz)
where lower(coalesce(status, '')) in ('succeeded', 'refunded', 'partially_refunded')
   or lower(coalesce(payment_status, '')) in ('paid', 'completed', 'refunded');

-- Keep later refund statuses instead of collapsing them to pending.
create or replace function private.payment_normalize_status()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  s text;
  ps text;
begin
  s := lower(btrim(coalesce(new.status, '')));
  ps := lower(btrim(coalesce(new.payment_status, '')));

  if s in ('success','completed','paid') then
    s := 'succeeded';
  elsif s in ('unpaid') then
    s := 'pending';
  end if;

  if s not in ('pending','succeeded','failed','refunded','partially_refunded','disputed','canceled') then
    if ps in ('paid','completed') then
      s := 'succeeded';
    elsif ps in ('failed') then
      s := 'failed';
    elsif ps in ('refunded') then
      s := 'refunded';
    else
      s := 'pending';
    end if;
  end if;

  new.status := s;
  new.payment_status := case s
    when 'pending' then 'unpaid'
    when 'succeeded' then 'paid'
    when 'failed' then 'failed'
    when 'refunded' then 'refunded'
    when 'partially_refunded' then 'paid'
    when 'disputed' then 'paid'
    when 'canceled' then 'unpaid'
  end;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Guards
-- ---------------------------------------------------------------------------

create or replace function private.payment_guard_day_book()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_date date;
  v_location uuid;
begin
  if tg_op = 'DELETE' then
    if old.locked_at is not null then
      raise exception 'locked payments cannot be deleted' using errcode = '42501';
    end if;
    if old.paid_at is not null then
      v_date := private.location_business_date(old.location_id, old.paid_at);
      if private.day_book_is_closed(old.location_id, v_date) then
        raise exception 'closed day payments cannot be deleted' using errcode = '42501';
      end if;
    end if;
    return old;
  end if;

  if tg_op = 'UPDATE' and old.locked_at is not null then
    if new.locked_at is distinct from old.locked_at
       or new.amount is distinct from old.amount
       or new.amount_gross is distinct from old.amount_gross
       or new.payment_method is distinct from old.payment_method
       or new.paid_at is distinct from old.paid_at
       or new.order_id is distinct from old.order_id
       or new.location_id is distinct from old.location_id then
      raise exception 'locked payments cannot be changed' using errcode = '42501';
    end if;
  end if;

  v_location := coalesce(new.location_id, old.location_id);
  if new.paid_at is not null then
    v_date := private.location_business_date(v_location, new.paid_at);
    if private.day_book_is_closed(v_location, v_date)
       and (tg_op = 'INSERT' or old.paid_at is distinct from new.paid_at or old.locked_at is null) then
      if tg_op = 'INSERT' or old.amount is distinct from new.amount
         or old.amount_gross is distinct from new.amount_gross
         or old.payment_method is distinct from new.payment_method
         or old.paid_at is distinct from new.paid_at then
        raise exception 'closed day payments cannot be changed' using errcode = '42501';
      end if;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists payment_guard_day_book on public.payment;
create trigger payment_guard_day_book
before insert or update or delete on public.payment
for each row execute function private.payment_guard_day_book();

create or replace function private.refund_stamp_and_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_date date;
begin
  if tg_op = 'DELETE' then
    if old.locked_at is not null then
      raise exception 'locked refunds cannot be deleted' using errcode = '42501';
    end if;
    return old;
  end if;

  if new.location_id is null then
    select location_id into new.location_id from public.payment where id = new.payment_id;
  end if;
  if new.status = 'succeeded' and new.refunded_at is null then
    new.refunded_at := now();
  end if;

  if tg_op = 'UPDATE' and old.locked_at is not null then
    if new.amount is distinct from old.amount
       or new.refunded_at is distinct from old.refunded_at
       or new.status is distinct from old.status then
      raise exception 'locked refunds cannot be changed' using errcode = '42501';
    end if;
  end if;

  if new.refunded_at is not null and new.location_id is not null then
    v_date := private.location_business_date(new.location_id, new.refunded_at);
    if private.day_book_is_closed(new.location_id, v_date) and tg_op = 'INSERT' then
      raise exception 'closed day refunds cannot be inserted' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists refund_stamp_and_guard on public.refund;
create trigger refund_stamp_and_guard
before insert or update or delete on public.refund
for each row execute function private.refund_stamp_and_guard();

create or replace function private.day_book_close_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'closed day books cannot be changed' using errcode = '42501';
end;
$$;

drop trigger if exists day_book_close_guard on public.day_book_close;
create trigger day_book_close_guard
before update or delete on public.day_book_close
for each row execute function private.day_book_close_guard();

create or replace function private.day_book_correction_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'day book corrections cannot be changed' using errcode = '42501';
end;
$$;

drop trigger if exists day_book_correction_guard on public.day_book_correction;
create trigger day_book_correction_guard
before update or delete on public.day_book_correction
for each row execute function private.day_book_correction_guard();

-- ---------------------------------------------------------------------------
-- VAT allocation
-- ---------------------------------------------------------------------------

create or replace function public.payment_vat_allocation(p_payment_id uuid)
returns table (vat_rate numeric, amount numeric)
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_payment public.payment;
  v_total numeric;
  v_pay numeric;
  v_kind text;
  v_sale boolean := false;
begin
  select * into v_payment from public.payment where id = p_payment_id;
  if not found then
    return;
  end if;
  v_pay := coalesce(v_payment.amount, v_payment.amount_gross, 0);

  if v_payment.order_id is not null then
    select exists (
      select 1 from public.order_item oi
      where oi.order_id = v_payment.order_id and oi.item_type = 'voucher'
    ) into v_sale;
  end if;

  if v_sale and v_payment.voucher_id is not null then
    select kind into v_kind from public.voucher where id = v_payment.voucher_id;
    if v_kind = 'multi_purpose' then
      vat_rate := 0;
      amount := v_pay;
      return next;
      return;
    end if;
  end if;

  select coalesce(sum(abs(coalesce(oi.total, 0))), 0) into v_total
  from public.order_item oi
  where oi.order_id = v_payment.order_id;

  if v_payment.order_id is null or v_total = 0 then
    vat_rate := 21;
    amount := v_pay;
    return next;
    return;
  end if;

  return query
  select coalesce(oi.vat_rate, 21) as vat_rate,
         round(v_pay * sum(abs(coalesce(oi.total, 0))) / v_total, 2) as amount
  from public.order_item oi
  where oi.order_id = v_payment.order_id
  group by coalesce(oi.vat_rate, 21);
end;
$$;

-- ---------------------------------------------------------------------------
-- Lock / close / correct / invoice
-- ---------------------------------------------------------------------------

create or replace function public.lock_payment(p_payment_id uuid)
returns public.payment
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payment public.payment;
begin
  select * into v_payment from public.payment where id = p_payment_id for update;
  if not found then
    raise exception 'payment not found';
  end if;
  if coalesce(auth.role(), '') = 'authenticated'
     and not private.has_permission('pos:manage', v_payment.location_id)
     and not private.has_permission('orders:manage', v_payment.location_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_payment.paid_at is null then
    raise exception 'only succeeded payments can be locked';
  end if;
  if v_payment.locked_at is not null then
    return v_payment;
  end if;
  update public.payment
  set locked_at = now(), locked_by = auth.uid()
  where id = p_payment_id
  returning * into v_payment;
  return v_payment;
end;
$$;

create or replace function public.close_day_book(p_location_id uuid, p_business_date date)
returns public.day_book_close
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_location public.location;
  v_today date;
  v_prev date;
  v_first date;
  v_close public.day_book_close;
  v_total numeric := 0;
  v_methods jsonb := '{}'::jsonb;
  v_vat jsonb := '{}'::jsonb;
  v_row record;
  v_alloc record;
begin
  select * into v_location from public.location where id = p_location_id;
  if not found then
    raise exception 'location not found';
  end if;
  if coalesce(auth.role(), '') = 'authenticated'
     and not private.has_permission('pos:manage', p_location_id)
     and not private.has_permission('orders:manage', p_location_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  v_today := private.location_business_date(p_location_id, now());
  if p_business_date > v_today then
    raise exception 'cannot close a future day';
  end if;
  if private.day_book_is_closed(p_location_id, p_business_date) then
    select * into v_close from public.day_book_close
    where location_id = p_location_id and business_date = p_business_date;
    return v_close;
  end if;

  select min(d) into v_first from (
    select private.location_business_date(p_location_id, p.paid_at) as d
    from public.payment p
    where p.location_id = p_location_id and p.paid_at is not null
    union all
    select business_date from public.day_book_close where location_id = p_location_id
  ) s;

  if v_first is not null and p_business_date > v_first then
    v_prev := p_business_date - 1;
    if not private.day_book_is_closed(p_location_id, v_prev) then
      raise exception 'close earlier days first';
    end if;
  end if;

  update public.payment
  set locked_at = coalesce(locked_at, now()),
      locked_by = coalesce(locked_by, auth.uid())
  where location_id = p_location_id
    and paid_at is not null
    and private.location_business_date(p_location_id, paid_at) = p_business_date
    and locked_at is null;

  update public.refund
  set locked_at = coalesce(locked_at, now()),
      locked_by = coalesce(locked_by, auth.uid())
  where location_id = p_location_id
    and refunded_at is not null
    and private.location_business_date(p_location_id, refunded_at) = p_business_date
    and locked_at is null;

  for v_row in
    select p.id, p.amount, p.amount_gross, p.payment_method
    from public.payment p
    where p.location_id = p_location_id
      and p.paid_at is not null
      and private.location_business_date(p_location_id, p.paid_at) = p_business_date
      and private.payment_counts_in_day_book(p)
  loop
      v_total := v_total + coalesce(v_row.amount, v_row.amount_gross, 0);
      v_methods := jsonb_set(
        v_methods,
        array[coalesce(v_row.payment_method, 'unknown')],
        to_jsonb(coalesce((v_methods ->> coalesce(v_row.payment_method, 'unknown'))::numeric, 0)
          + coalesce(v_row.amount, v_row.amount_gross, 0))
      );
      for v_alloc in select * from public.payment_vat_allocation(v_row.id)
      loop
        v_vat := jsonb_set(
          v_vat,
          array[trim(to_char(v_alloc.vat_rate, 'FM999990.00'))],
          to_jsonb(coalesce((v_vat ->> trim(to_char(v_alloc.vat_rate, 'FM999990.00')))::numeric, 0) + v_alloc.amount)
        );
      end loop;
  end loop;

  for v_row in
    select r.*
    from public.refund r
    where r.location_id = p_location_id
      and r.status = 'succeeded'
      and r.refunded_at is not null
      and private.location_business_date(p_location_id, r.refunded_at) = p_business_date
  loop
    v_total := v_total - v_row.amount;
  end loop;

  insert into public.day_book_close (
    company_id, location_id, business_date, closed_by, total_gross, method_totals, vat_totals
  ) values (
    v_location.company_id, p_location_id, p_business_date, auth.uid(), v_total, v_methods, v_vat
  ) returning * into v_close;


  return v_close;
end;
$$;

create or replace function public.add_day_book_correction(
  p_location_id uuid,
  p_original_payment_id uuid,
  p_reason text,
  p_amount_delta numeric,
  p_payment_method text default null,
  p_invoice_number text default null,
  p_original_refund_id uuid default null
)
returns public.day_book_correction
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_location public.location;
  v_payment public.payment;
  v_original_date date;
  v_today date;
  v_row public.day_book_correction;
  v_vat jsonb := '{}'::jsonb;
  v_alloc record;
  v_pay numeric;
begin
  select * into v_location from public.location where id = p_location_id;
  if not found then
    raise exception 'location not found';
  end if;
  if coalesce(auth.role(), '') = 'authenticated'
     and not private.has_permission('pos:manage', p_location_id)
     and not private.has_permission('orders:manage', p_location_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_reason is null or btrim(p_reason) = '' then
    raise exception 'correction reason is required';
  end if;

  v_today := private.location_business_date(p_location_id, now());

  if p_original_payment_id is not null then
    select * into v_payment from public.payment where id = p_original_payment_id;
    if not found then
      raise exception 'payment not found';
    end if;
    if v_payment.locked_at is null
       and not private.day_book_is_closed(p_location_id, private.location_business_date(p_location_id, v_payment.paid_at)) then
      raise exception 'correct unlocked payments by editing them';
    end if;
    v_original_date := private.location_business_date(p_location_id, v_payment.paid_at);
    v_pay := coalesce(p_amount_delta, 0);
    for v_alloc in select * from public.payment_vat_allocation(v_payment.id)
    loop
      v_vat := jsonb_set(
        v_vat,
        array[trim(to_char(v_alloc.vat_rate, 'FM999990.00'))],
        to_jsonb(round(v_pay * case when coalesce(v_payment.amount, v_payment.amount_gross, 0) = 0 then 0
          else v_alloc.amount / coalesce(v_payment.amount, v_payment.amount_gross, 1) end, 2))
      );
    end loop;
  elsif p_original_refund_id is not null then
    select private.location_business_date(p_location_id, r.refunded_at) into v_original_date
    from public.refund r where r.id = p_original_refund_id;
  else
    raise exception 'original payment or refund is required';
  end if;

  insert into public.day_book_correction (
    company_id, location_id, original_payment_id, original_refund_id,
    original_business_date, correction_date, reason, amount_delta, vat_split,
    payment_method, payment_method_delta, invoice_number, created_by
  ) values (
    v_location.company_id, p_location_id, p_original_payment_id, p_original_refund_id,
    v_original_date, v_today, btrim(p_reason), p_amount_delta, v_vat,
    p_payment_method, p_amount_delta, p_invoice_number, auth.uid()
  ) returning * into v_row;

  return v_row;
end;
$$;

create or replace function public.convert_order_to_invoice(p_order_id uuid, p_invoice_number text)
returns public."order"
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public."order";
  v_payment public.payment;
  v_date date;
begin
  select * into v_order from public."order" where id = p_order_id for update;
  if not found then
    raise exception 'order not found';
  end if;
  if coalesce(auth.role(), '') = 'authenticated'
     and not private.has_permission('pos:manage', v_order.location_id)
     and not private.has_permission('orders:manage', v_order.location_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_invoice_number is null or btrim(p_invoice_number) = '' then
    raise exception 'invoice number is required';
  end if;

  for v_payment in
    select * from public.payment where order_id = p_order_id and paid_at is not null
  loop
    v_date := private.location_business_date(v_order.location_id, v_payment.paid_at);
    if v_payment.locked_at is not null or private.day_book_is_closed(v_order.location_id, v_date) then
      perform public.add_day_book_correction(
        v_order.location_id,
        v_payment.id,
        'Converted to invoice ' || btrim(p_invoice_number),
        -coalesce(v_payment.amount, v_payment.amount_gross, 0),
        v_payment.payment_method,
        btrim(p_invoice_number),
        null
      );
    end if;
  end loop;

  update public."order"
  set convert_to_invoice = true,
      invoice_number = btrim(p_invoice_number)
  where id = p_order_id
  returning * into v_order;
  return v_order;
end;
$$;

-- ---------------------------------------------------------------------------
-- Voucher sale writes an order, line, and payment
-- ---------------------------------------------------------------------------

drop function if exists public.sell_voucher(uuid, text, numeric, text, date, uuid);

create or replace function public.sell_voucher(
  p_company_id uuid,
  p_code text,
  p_amount numeric,
  p_kind text default 'multi_purpose',
  p_expires_at date default null,
  p_order_id uuid default null,
  p_location_id uuid default null,
  p_payment_method text default 'cash'
)
returns public.voucher
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.voucher;
  v_location uuid;
  v_order public."order";
  v_vat numeric;
  v_register uuid;
begin
  if not private.has_permission_for_company('pos:manage', p_company_id)
     and not private.has_permission_for_company('orders:manage', p_company_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'voucher amount must be positive';
  end if;

  v_location := p_location_id;
  if v_location is null then
    select id into v_location from public.location
    where company_id = p_company_id
    order by is_primary desc, created_at
    limit 1;
  end if;

  v_vat := case when coalesce(p_kind, 'multi_purpose') = 'single_purpose' then 21 else 0 end;

  if p_order_id is null then
    insert into public."order" (
      company_id, location_id, total_amount, subtotal, tax_amount, payment_status, date
    ) values (
      p_company_id, v_location, p_amount, p_amount, case when v_vat = 0 then 0 else round(p_amount - (p_amount / (1 + v_vat/100)), 2) end, 'unpaid', now()
    ) returning * into v_order;

    insert into public.order_item (
      order_id, company_id, location_id, quantity, unit_price, total, vat_rate, item_type, item_name
    ) values (
      v_order.id, p_company_id, v_location, 1, p_amount, p_amount, v_vat, 'voucher', 'Cadeaubon ' || btrim(p_code)
    );

    insert into public.payment (
      company_id, location_id, order_id, payment_method, amount, amount_gross, status, payment_status, paid_at
    ) values (
      p_company_id, v_location, v_order.id, coalesce(p_payment_method, 'cash'), p_amount, p_amount, 'succeeded', 'paid', now()
    );
    p_order_id := v_order.id;
  end if;

  insert into public.voucher (
    company_id, code, kind, initial_balance, balance, expires_at, sold_order_id
  ) values (
    p_company_id, btrim(p_code), coalesce(p_kind, 'multi_purpose'),
    p_amount, p_amount, p_expires_at, p_order_id
  ) returning * into v_row;

  update public.payment set voucher_id = v_row.id where order_id = p_order_id and voucher_id is null;

  perform public.finalize_order(p_order_id);
  return v_row;
end;
$$;

-- ---------------------------------------------------------------------------
-- Cash session uses paid_at
-- ---------------------------------------------------------------------------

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
  select coalesce(sum(coalesce(p.amount, p.amount_gross, 0)), 0) into v_cash_sales
  from public.payment p
  where p.location_id = p_location_id
    and p.paid_at >= v_session.opened_at
    and p.payment_method = 'cash'
    and p.status in ('succeeded', 'refunded', 'partially_refunded');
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

-- Allow convert_to_invoice on finalized receipts.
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
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- RLS / grants
-- ---------------------------------------------------------------------------

alter table public.day_book_close enable row level security;
alter table public.day_book_correction enable row level security;

create policy "day_book_close select" on public.day_book_close
  for select to authenticated
  using (location_id in (select private.location_ids_for_user()));

create policy "day_book_correction select" on public.day_book_correction
  for select to authenticated
  using (location_id in (select private.location_ids_for_user()));

create policy "day_book_correction insert" on public.day_book_correction
  for insert to authenticated
  with check (
    private.has_permission('orders:manage', location_id)
    or private.has_permission('pos:manage', location_id)
  );

grant select on public.day_book_close, public.day_book_correction to authenticated;
grant all on public.day_book_close, public.day_book_correction to service_role;

revoke all on function public.lock_payment(uuid) from public;
revoke all on function public.close_day_book(uuid, date) from public;
revoke all on function public.add_day_book_correction(uuid, uuid, text, numeric, text, text, uuid) from public;
revoke all on function public.convert_order_to_invoice(uuid, text) from public;
revoke all on function public.payment_vat_allocation(uuid) from public;
revoke all on function public.sell_voucher(uuid, text, numeric, text, date, uuid, uuid, text) from public;

grant execute on function public.lock_payment(uuid) to authenticated, service_role;
grant execute on function public.close_day_book(uuid, date) to authenticated, service_role;
grant execute on function public.add_day_book_correction(uuid, uuid, text, numeric, text, text, uuid) to authenticated, service_role;
grant execute on function public.convert_order_to_invoice(uuid, text) to authenticated, service_role;
grant execute on function public.payment_vat_allocation(uuid) to authenticated, service_role;
grant execute on function public.sell_voucher(uuid, text, numeric, text, date, uuid, uuid, text) to authenticated, service_role;

-- Drop old 6-arg sell_voucher grant if the signature changed.
do $$
begin
  execute 'revoke all on function public.sell_voucher(uuid, text, numeric, text, date, uuid) from public';
exception when undefined_function then
  null;
end;
$$;
