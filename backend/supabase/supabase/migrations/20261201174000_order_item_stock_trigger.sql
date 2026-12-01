-- ---------------------------------------------------------------------------
-- Product stock follows order items in the same transaction as the change.
--
-- Stock used to be adjusted by the sync-order-items-stock webhook, which read
-- stock_qty, computed the new value and wrote it back. Concurrent order
-- changes could overwrite each other, and a failed webhook call lost the
-- change. A single relative UPDATE per product cannot lose a concurrent write.
--
-- Stock never goes below 0 (product_stock_qty_check), so a sale larger than
-- the stock clamps to 0 and removing that sale later adds the full quantity
-- back. This matches the previous behaviour.
--
-- security definer: staff who can edit order items do not necessarily have
-- write access to product under RLS.
-- ---------------------------------------------------------------------------

create or replace function private.order_item_adjust_product_stock()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  old_qty numeric := 0;
  new_qty numeric := 0;
begin
  if tg_op in ('UPDATE', 'DELETE') and old.product_id is not null then
    old_qty := coalesce(old.quantity, 0);
  end if;
  if tg_op in ('INSERT', 'UPDATE') and new.product_id is not null then
    new_qty := coalesce(new.quantity, 0);
  end if;

  if tg_op = 'UPDATE' and old.product_id is not distinct from new.product_id then
    if old_qty <> new_qty then
      update public.product
      set stock_qty = greatest(0, coalesce(stock_qty, 0) + old_qty - new_qty),
          updated_at = now()
      where id = new.product_id;
    end if;
    return null;
  end if;

  if old_qty > 0 then
    update public.product
    set stock_qty = coalesce(stock_qty, 0) + old_qty,
        updated_at = now()
    where id = old.product_id;
  end if;

  if new_qty > 0 then
    update public.product
    set stock_qty = greatest(0, coalesce(stock_qty, 0) - new_qty),
        updated_at = now()
    where id = new.product_id;
  end if;

  return null;
end;
$$;

alter function private.order_item_adjust_product_stock() owner to postgres;
revoke all on function private.order_item_adjust_product_stock() from public, anon, authenticated, service_role;

drop trigger if exists order_item_adjust_product_stock on public.order_item;
create trigger order_item_adjust_product_stock
  after insert or delete or update of product_id, quantity on public.order_item
  for each row execute function private.order_item_adjust_product_stock();

do $$
begin
  if not exists (
    select 1
    from pg_trigger t
    where t.tgrelid = 'public.order_item'::regclass
      and t.tgname = 'order_item_adjust_product_stock'
      and t.tgenabled = 'O'
  ) then
    raise exception 'order_item_adjust_product_stock trigger is missing or disabled';
  end if;

  if not (
    select p.prosecdef
    from pg_proc p
    where p.oid = 'private.order_item_adjust_product_stock()'::regprocedure
  ) then
    raise exception 'order_item_adjust_product_stock must be security definer';
  end if;

  if has_function_privilege('authenticated', 'private.order_item_adjust_product_stock()', 'execute')
    or has_function_privilege('anon', 'private.order_item_adjust_product_stock()', 'execute') then
    raise exception 'order_item_adjust_product_stock must not be executable by API roles';
  end if;
end;
$$;
