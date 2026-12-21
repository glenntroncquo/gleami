begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(14);

insert into public.company (id, name) values ('41000000-0000-4000-b000-000000000001', 'Day Book Salon');
insert into public.location (id, company_id, name, is_primary, timezone)
values ('41000000-0000-4000-c000-000000000001', '41000000-0000-4000-b000-000000000001', 'Day Location', true, 'Europe/Brussels');

insert into public."order" (id, company_id, location_id, total_amount, payment_status)
values ('41000000-0000-4000-a100-000000000001', '41000000-0000-4000-b000-000000000001', '41000000-0000-4000-c000-000000000001', 50, 'unpaid');
insert into public.order_item (id, order_id, company_id, location_id, quantity, unit_price, total, vat_rate, item_name)
values
  ('41000000-0000-4000-a200-000000000001', '41000000-0000-4000-a100-000000000001', '41000000-0000-4000-b000-000000000001', '41000000-0000-4000-c000-000000000001', 1, 30, 30, 21, 'Cut'),
  ('41000000-0000-4000-a200-000000000002', '41000000-0000-4000-a100-000000000001', '41000000-0000-4000-b000-000000000001', '41000000-0000-4000-c000-000000000001', 1, 20, 20, 6, 'Shampoo');

insert into public.payment (id, company_id, location_id, order_id, payment_method, amount_gross, status, payment_status)
values ('41000000-0000-4000-a300-000000000001', '41000000-0000-4000-b000-000000000001', '41000000-0000-4000-c000-000000000001', '41000000-0000-4000-a100-000000000001', 'cash', 20, 'completed', 'completed');

select is(
  (select amount from public.payment where id = '41000000-0000-4000-a300-000000000001'),
  20::numeric,
  'succeeded payments stamp amount from amount_gross'
);
select ok(
  (select paid_at is not null from public.payment where id = '41000000-0000-4000-a300-000000000001'),
  'succeeded payments stamp paid_at'
);
select is(
  (select locked_at from public.payment where id = '41000000-0000-4000-a300-000000000001'),
  null,
  'payments stay unlocked while auto-lock is off'
);
select is(
  (select count(*)::int from public.payment_vat_allocation('41000000-0000-4000-a300-000000000001')),
  2,
  'a mixed ticket allocates the payment across both VAT rates'
);

update public.payment
set locked_at = now()
where id = '41000000-0000-4000-a300-000000000001';

select throws_ok(
  $$update public.payment set amount = 19 where id = '41000000-0000-4000-a300-000000000001'$$,
  '42501',
  'locked payments cannot be changed'
);

insert into public."order" (id, company_id, location_id, total_amount, payment_status)
values ('41000000-0000-4000-a100-000000000002', '41000000-0000-4000-b000-000000000001', '41000000-0000-4000-c000-000000000001', 15, 'unpaid');
insert into public.order_item (id, order_id, company_id, location_id, quantity, unit_price, total, vat_rate, item_name)
values ('41000000-0000-4000-a200-000000000003', '41000000-0000-4000-a100-000000000002', '41000000-0000-4000-b000-000000000001', '41000000-0000-4000-c000-000000000001', 1, 15, 15, 21, 'Yesterday cut');
insert into public.payment (id, company_id, location_id, order_id, payment_method, amount_gross, status, payment_status)
values ('41000000-0000-4000-a300-000000000002', '41000000-0000-4000-b000-000000000001', '41000000-0000-4000-c000-000000000001', '41000000-0000-4000-a100-000000000002', 'cash', 15, 'completed', 'completed');
update public.payment
set paid_at = ((timezone('Europe/Brussels', now()))::date - 1)::timestamp at time zone 'Europe/Brussels'
where id = '41000000-0000-4000-a300-000000000002';

select lives_ok(
  $$insert into public.payment (id, company_id, location_id, order_id, payment_method, amount_gross, status, payment_status, paid_at)
    values (
      '41000000-0000-4000-a300-000000000003',
      '41000000-0000-4000-b000-000000000001',
      '41000000-0000-4000-c000-000000000001',
      '41000000-0000-4000-a100-000000000002',
      'cash',
      5,
      'succeeded',
      'paid',
      ((timezone('Europe/Brussels', now()))::date - 1)::timestamp at time zone 'Europe/Brussels'
    )$$,
  'an open past day accepts a dated payment'
);

select throws_ok(
  $$insert into public.payment (company_id, location_id, order_id, payment_method, amount_gross, status, payment_status, paid_at)
    values (
      '41000000-0000-4000-b000-000000000001',
      '41000000-0000-4000-c000-000000000001',
      '41000000-0000-4000-a100-000000000002',
      'cash',
      5,
      'succeeded',
      'paid',
      ((timezone('Europe/Brussels', now()))::date + 1)::timestamp at time zone 'Europe/Brussels'
    )$$,
  '42501',
  'future day payments cannot be booked'
);

select ok(
  (select count(*)::int from public.day_book_close_preview(
    '41000000-0000-4000-c000-000000000001',
    (timezone('Europe/Brussels', now()))::date
  )) > 1,
  'close preview lists every open day through the chosen date'
);

select lives_ok(
  $$select public.close_day_book('41000000-0000-4000-c000-000000000001', (timezone('Europe/Brussels', now()))::date)$$,
  'closing today also closes earlier open days with payments'
);

select ok(
  (select private.day_book_is_closed(
    '41000000-0000-4000-c000-000000000001',
    (timezone('Europe/Brussels', now()))::date - 1
  )),
  'yesterday is closed by the later close'
);

select ok(
  (select private.day_book_is_closed(
    '41000000-0000-4000-c000-000000000001',
    date_trunc('year', timezone('Europe/Brussels', now()))::date
  )),
  'closing a day also closes empty earlier days of that year'
);

select ok(
  (select locked_at is not null from public.payment where id = '41000000-0000-4000-a300-000000000001'),
  'closing the day locks remaining payments'
);

select throws_ok(
  $$delete from public.payment where id = '41000000-0000-4000-a300-000000000001'$$,
  '42501',
  'locked payments cannot be deleted'
);

select throws_ok(
  $$insert into public.payment (company_id, location_id, order_id, payment_method, amount_gross, status, payment_status, paid_at)
    values (
      '41000000-0000-4000-b000-000000000001',
      '41000000-0000-4000-c000-000000000001',
      '41000000-0000-4000-a100-000000000002',
      'cash',
      5,
      'succeeded',
      'paid',
      ((timezone('Europe/Brussels', now()))::date - 1)::timestamp at time zone 'Europe/Brussels'
    )$$,
  '42501',
  'closed day payments cannot be changed'
);

select * from finish();
rollback;
