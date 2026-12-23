-- Shared catalog categories were seeded with company_id null. The membership
-- policy required a company id, so the product form only ever showed "Geen".
drop policy if exists "product_category select (membership)" on public.product_category;

create policy "product_category select (membership)" on public.product_category
  for select to authenticated
  using (
    company_id is null
    or company_id in (select private.company_ids_for_user())
  );
