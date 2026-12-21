-- Closing a day also closes every earlier open day, including days with
-- payments. Future days stay blocked.

create or replace function public.day_book_close_preview(
  p_location_id uuid,
  p_business_date date
)
returns table (business_date date)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_start date;
  v_day date;
begin
  if not exists (select 1 from public.location where id = p_location_id) then
    raise exception 'location not found';
  end if;
  if coalesce(auth.role(), '') = 'authenticated'
     and not private.has_permission('pos:manage', p_location_id)
     and not private.has_permission('orders:manage', p_location_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_business_date > private.location_business_date(p_location_id, now()) then
    raise exception 'cannot close a future day';
  end if;

  v_start := private.day_book_start(p_location_id, p_business_date);
  v_day := v_start;
  while v_day <= p_business_date loop
    if not private.day_book_is_closed(p_location_id, v_day) then
      business_date := v_day;
      return next;
    end if;
    v_day := v_day + 1;
  end loop;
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
  v_start date;
  v_day date;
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

  if p_business_date > private.location_business_date(p_location_id, now()) then
    raise exception 'cannot close a future day';
  end if;
  if private.day_book_is_closed(p_location_id, p_business_date) then
    select * into v_close from public.day_book_close
    where location_id = p_location_id and business_date = p_business_date;
    return v_close;
  end if;

  v_start := private.day_book_start(p_location_id, p_business_date);
  v_day := v_start;
  while v_day < p_business_date loop
    if not private.day_book_is_closed(p_location_id, v_day) then
      perform public.close_day_book(p_location_id, v_day);
    end if;
    v_day := v_day + 1;
  end loop;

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

  for v_row in
    select c.amount_delta, c.payment_method, c.vat_split
    from public.day_book_correction c
    where c.location_id = p_location_id
      and c.correction_date = p_business_date
  loop
    v_total := v_total + coalesce(v_row.amount_delta, 0);
    if v_row.payment_method is not null then
      v_methods := jsonb_set(
        v_methods,
        array[v_row.payment_method],
        to_jsonb(coalesce((v_methods ->> v_row.payment_method)::numeric, 0) + coalesce(v_row.amount_delta, 0))
      );
    end if;
  end loop;

  insert into public.day_book_close (
    company_id, location_id, business_date, closed_by, total_gross, method_totals, vat_totals
  ) values (
    v_location.company_id, p_location_id, p_business_date, auth.uid(), v_total, v_methods, v_vat
  ) returning * into v_close;


  return v_close;
end;
$$;

revoke all on function public.day_book_close_preview(uuid, date) from public;
grant execute on function public.day_book_close_preview(uuid, date) to authenticated, service_role;
