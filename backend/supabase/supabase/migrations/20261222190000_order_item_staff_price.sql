-- Staff can set the price of a line at checkout, because the same treatment can
-- take longer or shorter per client. The catalog price is only the default for a
-- line without a price. Writing order_item needs pos:manage or orders:manage.
create or replace function private.order_item_stamp_catalog_price()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.unit_price is null then
    if new.variant_id is not null then
      select pv.price_gross into new.unit_price
      from public.product_variant pv
      where pv.id = new.variant_id;
    elsif new.product_id is not null then
      select p.price_gross into new.unit_price
      from public.product p
      where p.id = new.product_id;
    elsif new.service_variant_id is not null then
      select sv.price into new.unit_price
      from public.service_variant sv
      where sv.id = new.service_variant_id;
    end if;
  end if;

  new.discount_amount := greatest(0, coalesce(new.discount_amount, 0));
  if new.unit_price is not null and new.quantity is not null then
    -- Return lines have a negative quantity. Their discount stays positive and
    -- the total mirrors the original line.
    new.discount_amount := least(new.discount_amount, abs(new.quantity * new.unit_price));
    new.total := round((sign(new.quantity) * (abs(new.quantity * new.unit_price) - new.discount_amount))::numeric, 2);
  end if;
  return new;
end;
$$;
