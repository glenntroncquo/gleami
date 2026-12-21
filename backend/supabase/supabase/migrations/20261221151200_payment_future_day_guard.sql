-- Manual payments may be booked on an open past day. Future days stay blocked.

create or replace function private.payment_guard_day_book()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_date date;
  v_location uuid;
  v_today date;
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
  if v_location is null and coalesce(new.order_id, old.order_id) is not null then
    select location_id into v_location
    from public."order"
    where id = coalesce(new.order_id, old.order_id);
  end if;
  if new.paid_at is not null then
    v_date := private.location_business_date(v_location, new.paid_at);
    v_today := private.location_business_date(v_location, now());
    if v_date > v_today
       and (tg_op = 'INSERT' or old.paid_at is distinct from new.paid_at) then
      raise exception 'future day payments cannot be booked' using errcode = '42501';
    end if;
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
