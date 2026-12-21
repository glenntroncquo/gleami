-- Allow database tests and service role to close days the same way finalize_order does.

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

