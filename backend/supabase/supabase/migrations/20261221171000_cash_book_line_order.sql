-- Same-transaction cash book lines share created_at. line_no keeps ledger order.

alter table public.cash_book_line
  add column if not exists line_no integer;

alter table public.cash_book_line disable trigger cash_book_line_no_update;

with numbered as (
  select
    id,
    row_number() over (
      partition by cash_book_id
      order by entry_date, created_at, case when entry_type = 'opening' then 0 else 1 end, id
    ) as line_no
  from public.cash_book_line
)
update public.cash_book_line l
set line_no = numbered.line_no
from numbered
where l.id = numbered.id
  and l.line_no is null;

alter table public.cash_book_line enable trigger cash_book_line_no_update;

alter table public.cash_book_line
  alter column line_no set not null;

create unique index if not exists cash_book_line_book_no_key
  on public.cash_book_line (cash_book_id, line_no);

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
      order by l.line_no desc
      limit 1
    ),
    0
  );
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
  v_line_no integer;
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

  select coalesce(max(line_no), 0) + 1
    into v_line_no
  from public.cash_book_line
  where cash_book_id = p_book.id;

  insert into public.cash_book_line (
    cash_book_id, company_id, location_id, entry_date, entry_type,
    amount_in, amount_out, balance_after, description, payment_id, refund_id,
    order_id, source, created_by, line_no
  ) values (
    p_book.id, p_book.company_id, p_book.location_id, p_entry_date, p_entry_type,
    coalesce(p_amount_in, 0), coalesce(p_amount_out, 0), v_next, nullif(btrim(coalesce(p_description, '')), ''),
    p_payment_id, p_refund_id, p_order_id, p_source, auth.uid(), v_line_no
  )
  returning * into v_line;

  return v_line;
end;
$$;
