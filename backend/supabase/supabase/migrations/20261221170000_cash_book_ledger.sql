-- Running cash book per location. Opening balance once, then dated lines.
-- Cash POS payments and cash refunds post themselves. No drawer close.

create table public.cash_book (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.company(id) on delete cascade,
  location_id uuid not null references public.location(id) on delete cascade,
  start_date date not null,
  opening_balance numeric not null default 0,
  created_by uuid,
  created_at timestamptz not null default now(),
  constraint cash_book_location_key unique (location_id),
  constraint cash_book_opening_nonneg check (opening_balance >= 0)
);

create table public.cash_book_line (
  id uuid primary key default gen_random_uuid(),
  cash_book_id uuid not null references public.cash_book(id) on delete cascade,
  company_id uuid not null references public.company(id) on delete cascade,
  location_id uuid not null references public.location(id) on delete cascade,
  entry_date date not null,
  entry_type text not null,
  amount_in numeric not null default 0,
  amount_out numeric not null default 0,
  balance_after numeric not null,
  description text,
  payment_id uuid references public.payment(id),
  refund_id uuid references public.refund(id),
  order_id uuid references public."order"(id),
  source text not null default 'manual',
  created_by uuid,
  created_at timestamptz not null default now(),
  constraint cash_book_line_type_check check (entry_type in (
    'opening',
    'customer_cash',
    'supplier_cash',
    'correction',
    'cash_takings',
    'private_withdrawal',
    'bank_to_cash',
    'cash_to_bank',
    'private_deposit'
  )),
  constraint cash_book_line_source_check check (source in ('opening', 'manual', 'payment', 'refund')),
  constraint cash_book_line_amounts_nonneg check (amount_in >= 0 and amount_out >= 0),
  constraint cash_book_line_one_side check (
    (entry_type = 'opening' and amount_in >= 0 and amount_out = 0)
    or (entry_type <> 'opening' and ((amount_in > 0 and amount_out = 0) or (amount_out > 0 and amount_in = 0)))
  )
);

create unique index cash_book_line_payment_key
  on public.cash_book_line (payment_id) where payment_id is not null;
create unique index cash_book_line_refund_key
  on public.cash_book_line (refund_id) where refund_id is not null;
create index cash_book_line_book_date_idx
  on public.cash_book_line (cash_book_id, entry_date, created_at, id);

create or replace function private.cash_book_line_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'cash book lines cannot be changed' using errcode = '42501';
end;
$$;

create trigger cash_book_line_no_update
  before update or delete on public.cash_book_line
  for each row execute function private.cash_book_line_immutable();

create or replace function private.cash_book_current_balance(p_cash_book_id uuid)
returns numeric
language sql
stable
set search_path = ''
as $$
  select coalesce(
    (
      select l.balance_after
      from public.cash_book_line l
      where l.cash_book_id = p_cash_book_id
      order by l.entry_date desc, l.created_at desc, l.id desc
      limit 1
    ),
    0
  );
$$;

create or replace function private.cash_book_last_date(p_cash_book_id uuid)
returns date
language sql
stable
set search_path = ''
as $$
  select max(l.entry_date)
  from public.cash_book_line l
  where l.cash_book_id = p_cash_book_id;
$$;

create or replace function private.insert_cash_book_line(
  p_book public.cash_book,
  p_entry_date date,
  p_entry_type text,
  p_amount_in numeric,
  p_amount_out numeric,
  p_description text,
  p_source text,
  p_payment_id uuid default null,
  p_refund_id uuid default null,
  p_order_id uuid default null,
  p_allow_negative boolean default false
)
returns public.cash_book_line
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_last date;
  v_balance numeric;
  v_next numeric;
  v_line public.cash_book_line;
begin
  if p_payment_id is not null then
    select * into v_line from public.cash_book_line where payment_id = p_payment_id;
    if found then
      return v_line;
    end if;
  end if;
  if p_refund_id is not null then
    select * into v_line from public.cash_book_line where refund_id = p_refund_id;
    if found then
      return v_line;
    end if;
  end if;

  v_last := private.cash_book_last_date(p_book.id);
  if p_entry_date < p_book.start_date then
    raise exception 'cash book date is before the start date';
  end if;
  if v_last is not null and p_entry_date < v_last then
    raise exception 'cash book date cannot be before the last entry date';
  end if;

  v_balance := private.cash_book_current_balance(p_book.id);
  v_next := v_balance + coalesce(p_amount_in, 0) - coalesce(p_amount_out, 0);
  if v_next < 0 and not p_allow_negative then
    raise exception 'cash book balance cannot go below zero';
  end if;

  insert into public.cash_book_line (
    cash_book_id, company_id, location_id, entry_date, entry_type,
    amount_in, amount_out, balance_after, description, payment_id, refund_id,
    order_id, source, created_by
  ) values (
    p_book.id, p_book.company_id, p_book.location_id, p_entry_date, p_entry_type,
    coalesce(p_amount_in, 0), coalesce(p_amount_out, 0), v_next, nullif(btrim(coalesce(p_description, '')), ''),
    p_payment_id, p_refund_id, p_order_id, p_source, auth.uid()
  )
  returning * into v_line;

  return v_line;
end;
$$;

create or replace function private.post_cash_payment_to_book(p_payment_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payment public.payment;
  v_book public.cash_book;
  v_date date;
  v_last date;
  v_amount numeric;
  v_receipt text;
begin
  select * into v_payment from public.payment where id = p_payment_id;
  if not found then
    return;
  end if;
  if lower(coalesce(v_payment.payment_method, '')) <> 'cash' then
    return;
  end if;
  if lower(coalesce(v_payment.status, '')) not in ('succeeded', 'refunded', 'partially_refunded') then
    return;
  end if;
  if v_payment.paid_at is null or v_payment.location_id is null then
    return;
  end if;

  select * into v_book from public.cash_book where location_id = v_payment.location_id;
  if not found then
    return;
  end if;

  v_date := private.location_business_date(v_payment.location_id, v_payment.paid_at);
  if v_date < v_book.start_date then
    return;
  end if;
  v_last := private.cash_book_last_date(v_book.id);
  if v_last is not null and v_date < v_last then
    v_date := v_last;
  end if;

  v_amount := coalesce(v_payment.amount, v_payment.amount_gross, 0);
  if v_amount <= 0 then
    return;
  end if;

  if v_payment.order_id is not null then
    select receipt_number into v_receipt from public."order" where id = v_payment.order_id;
  end if;

  perform private.insert_cash_book_line(
    v_book,
    v_date,
    'customer_cash',
    v_amount,
    0,
    coalesce('Ticket ' || v_receipt, 'Contante betaling'),
    'payment',
    v_payment.id,
    null,
    v_payment.order_id,
    true
  );
end;
$$;

create or replace function private.post_cash_refund_to_book(p_refund_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_refund public.refund;
  v_payment public.payment;
  v_book public.cash_book;
  v_date date;
  v_last date;
begin
  select * into v_refund from public.refund where id = p_refund_id;
  if not found or v_refund.status <> 'succeeded' or v_refund.refunded_at is null then
    return;
  end if;

  select * into v_payment from public.payment where id = v_refund.payment_id;
  if not found or lower(coalesce(v_payment.payment_method, '')) <> 'cash' then
    return;
  end if;

  select * into v_book
  from public.cash_book
  where location_id = coalesce(v_refund.location_id, v_payment.location_id);
  if not found then
    return;
  end if;

  v_date := private.location_business_date(v_book.location_id, v_refund.refunded_at);
  if v_date < v_book.start_date then
    return;
  end if;
  v_last := private.cash_book_last_date(v_book.id);
  if v_last is not null and v_date < v_last then
    v_date := v_last;
  end if;

  perform private.insert_cash_book_line(
    v_book,
    v_date,
    'customer_cash',
    0,
    v_refund.amount,
    coalesce(v_refund.reason, 'Contante terugbetaling'),
    'refund',
    null,
    v_refund.id,
    v_refund.order_id,
    true
  );
end;
$$;

create or replace function private.payment_post_cash_book()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.post_cash_payment_to_book(new.id);
  return new;
end;
$$;

create trigger payment_post_cash_book
  after insert or update of status, payment_method, paid_at, amount, amount_gross, location_id
  on public.payment
  for each row execute function private.payment_post_cash_book();

create or replace function private.refund_post_cash_book()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.post_cash_refund_to_book(new.id);
  return new;
end;
$$;

create trigger refund_post_cash_book
  after insert or update of status, refunded_at, amount, location_id
  on public.refund
  for each row execute function private.refund_post_cash_book();

create or replace function public.start_cash_book(
  p_location_id uuid,
  p_start_date date,
  p_opening_balance numeric default 0
)
returns public.cash_book
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_location public.location;
  v_book public.cash_book;
  v_today date;
  v_payment record;
  v_refund record;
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
  if p_opening_balance is null or p_opening_balance < 0 then
    raise exception 'opening balance cannot be negative';
  end if;
  if p_start_date is null then
    raise exception 'start date is required';
  end if;

  v_today := private.location_business_date(p_location_id, now());
  if p_start_date > v_today then
    raise exception 'start date cannot be in the future';
  end if;

  select * into v_book from public.cash_book where location_id = p_location_id;
  if found then
    return v_book;
  end if;

  insert into public.cash_book (
    company_id, location_id, start_date, opening_balance, created_by
  ) values (
    v_location.company_id, p_location_id, p_start_date, p_opening_balance, auth.uid()
  )
  returning * into v_book;

  perform private.insert_cash_book_line(
    v_book, p_start_date, 'opening', p_opening_balance, 0, 'Beginsaldo', 'opening',
    null, null, null, false
  );

  for v_payment in
    select p.id
    from public.payment p
    where p.location_id = p_location_id
      and lower(coalesce(p.payment_method, '')) = 'cash'
      and lower(coalesce(p.status, '')) in ('succeeded', 'refunded', 'partially_refunded')
      and p.paid_at is not null
      and private.location_business_date(p_location_id, p.paid_at) >= p_start_date
    order by private.location_business_date(p_location_id, p.paid_at), p.paid_at, p.id
  loop
    perform private.post_cash_payment_to_book(v_payment.id);
  end loop;

  for v_refund in
    select r.id
    from public.refund r
    join public.payment p on p.id = r.payment_id
    where coalesce(r.location_id, p.location_id) = p_location_id
      and r.status = 'succeeded'
      and r.refunded_at is not null
      and lower(coalesce(p.payment_method, '')) = 'cash'
      and private.location_business_date(p_location_id, r.refunded_at) >= p_start_date
    order by private.location_business_date(p_location_id, r.refunded_at), r.refunded_at, r.id
  loop
    perform private.post_cash_refund_to_book(v_refund.id);
  end loop;

  return v_book;
end;
$$;

create or replace function public.add_cash_book_line(
  p_location_id uuid,
  p_entry_date date,
  p_entry_type text,
  p_amount_in numeric default 0,
  p_amount_out numeric default 0,
  p_description text default null
)
returns public.cash_book_line
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_book public.cash_book;
  v_today date;
  v_in numeric := coalesce(p_amount_in, 0);
  v_out numeric := coalesce(p_amount_out, 0);
begin
  if coalesce(auth.role(), '') = 'authenticated'
     and not private.has_permission('pos:manage', p_location_id)
     and not private.has_permission('orders:manage', p_location_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  select * into v_book from public.cash_book where location_id = p_location_id;
  if not found then
    raise exception 'cash book is not started';
  end if;

  if p_entry_type not in (
    'customer_cash', 'supplier_cash', 'correction', 'cash_takings',
    'private_withdrawal', 'bank_to_cash', 'cash_to_bank', 'private_deposit'
  ) then
    raise exception 'unknown cash book type';
  end if;

  if p_entry_type in ('private_withdrawal', 'cash_to_bank') then
    if v_out <= 0 or v_in <> 0 then
      raise exception 'this cash book type is an expense';
    end if;
  elsif p_entry_type in ('bank_to_cash', 'private_deposit', 'cash_takings') then
    if v_in <= 0 or v_out <> 0 then
      raise exception 'this cash book type is an income';
    end if;
  elsif (v_in > 0 and v_out = 0) or (v_out > 0 and v_in = 0) then
    null;
  else
    raise exception 'enter either an income or an expense';
  end if;

  v_today := private.location_business_date(p_location_id, now());
  if p_entry_date > v_today then
    raise exception 'cash book date cannot be in the future';
  end if;

  return private.insert_cash_book_line(
    v_book, p_entry_date, p_entry_type, v_in, v_out, p_description, 'manual',
    null, null, null, false
  );
end;
$$;

alter table public.cash_book enable row level security;
alter table public.cash_book_line enable row level security;

create policy "cash_book select" on public.cash_book
  for select to authenticated
  using (company_id in (select private.company_ids_for_user()));

create policy "cash_book_line select" on public.cash_book_line
  for select to authenticated
  using (company_id in (select private.company_ids_for_user()));

grant select on public.cash_book, public.cash_book_line to authenticated;
grant all on public.cash_book, public.cash_book_line to service_role;

revoke all on function public.start_cash_book(uuid, date, numeric) from public;
revoke all on function public.add_cash_book_line(uuid, date, text, numeric, numeric, text) from public;
grant execute on function public.start_cash_book(uuid, date, numeric) to authenticated, service_role;
grant execute on function public.add_cash_book_line(uuid, date, text, numeric, numeric, text) to authenticated, service_role;
