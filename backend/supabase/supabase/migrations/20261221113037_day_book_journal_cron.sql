-- Allow the order-create service role to redeem vouchers.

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
  if coalesce(auth.role(), '') <> 'service_role'
     and not private.has_permission_for_company('pos:manage', p_company_id)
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
