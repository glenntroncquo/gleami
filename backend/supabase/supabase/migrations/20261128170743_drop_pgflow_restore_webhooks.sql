-- ---------------------------------------------------------------------------
-- Drop pgflow and call the edge functions from row triggers again.
--
-- The enqueue_* statement triggers called pgflow.start_flow. Those runs are
-- abandoned: the schemas, queues, and cron jobs go with them. Appointment
-- mail, stock sync, and payment-state sync go back to
-- supabase_functions.http_request, the same path TimeTree already uses.
--
-- The internal secret is copied from appointment_insert_sync_timetree_create
-- so the live value never has to be written into this file. A fresh database
-- still holds the placeholder, and these triggers keep it.
-- ---------------------------------------------------------------------------

do $$
declare
  job_name text;
begin
  if to_regnamespace('cron') is null then
    return;
  end if;

  foreach job_name in array array[
    'pgflow_ensure_workers',
    'pgflow_cleanup_logs',
    'pgflow_requeue_stalled_tasks',
    'pgflow_telemetry_report',
    'pgflow-prune-weekly'
  ]
  loop
    if exists (select 1 from cron.job where jobname = job_name) then
      perform cron.unschedule(job_name);
    end if;
  end loop;
end
$$;

drop trigger if exists appointment_confirmation_enqueue on public.appointment;
drop trigger if exists appointment_update_enqueue on public.appointment;
drop trigger if exists order_item_created_enqueue on public.order_item;
drop trigger if exists order_item_updated_enqueue on public.order_item;
drop trigger if exists order_item_deleted_enqueue on public.order_item;
drop trigger if exists payment_created_enqueue on public.payment;
drop trigger if exists payment_updated_enqueue on public.payment;
drop trigger if exists payment_deleted_enqueue on public.payment;

drop function if exists public.enqueue_appointment_confirmation();
drop function if exists public.enqueue_appointment_update();
drop function if exists public.enqueue_order_item_created();
drop function if exists public.enqueue_order_item_updated();
drop function if exists public.enqueue_order_item_deleted();
drop function if exists public.enqueue_payment_created();
drop function if exists public.enqueue_payment_updated();
drop function if exists public.enqueue_payment_deleted();

do $$
declare
  secret text;
  headers text;
begin
  if not exists (
    select 1
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'supabase_functions'
      and p.proname = 'http_request'
  ) then
    raise exception 'supabase_functions.http_request() is missing. Database webhooks are not available on this database.';
  end if;

  select substring(pg_get_triggerdef(tr.oid) from '"x-internal-secret":"([^"]+)"')
    into secret
  from pg_trigger tr
  where not tr.tgisinternal
    and tr.tgname = 'appointment_insert_sync_timetree_create';

  if secret is null or secret = '' then
    secret := '__INTERNAL_WEBHOOK_SECRET__';
  end if;

  headers := jsonb_build_object(
    'Content-Type', 'application/json',
    'x-internal-secret', secret
  )::text;

  drop trigger if exists appointment_insert_email on public.appointment;
  execute format(
    'create trigger appointment_insert_email after insert on public.appointment for each row execute function supabase_functions.http_request(%L, %L, %L, %L, %L)',
    'https://kvhinnhnwgvdpzggdnxs.supabase.co/functions/v1/appointment-notify-confirmation-email',
    'POST',
    headers,
    '{}',
    '5000'
  );

  drop trigger if exists appointment_update_email on public.appointment;
  execute format(
    'create trigger appointment_update_email after update on public.appointment for each row execute function supabase_functions.http_request(%L, %L, %L, %L, %L)',
    'https://kvhinnhnwgvdpzggdnxs.supabase.co/functions/v1/appointment-notify-update-email',
    'POST',
    headers,
    '{}',
    '5000'
  );

  drop trigger if exists "order-item-handler" on public.order_item;
  execute format(
    'create trigger "order-item-handler" after insert or delete or update on public.order_item for each row execute function supabase_functions.http_request(%L, %L, %L, %L, %L)',
    'https://kvhinnhnwgvdpzggdnxs.supabase.co/functions/v1/sync-order-items-stock',
    'POST',
    headers,
    '{}',
    '5000'
  );

  drop trigger if exists "payment-handler" on public.payment;
  execute format(
    'create trigger "payment-handler" after insert or delete or update on public.payment for each row execute function supabase_functions.http_request(%L, %L, %L, %L, %L)',
    'https://kvhinnhnwgvdpzggdnxs.supabase.co/functions/v1/sync-order-payment-state',
    'POST',
    headers,
    '{}',
    '5000'
  );
end
$$;

do $$
declare
  q record;
begin
  if to_regnamespace('pgmq') is not null
    and to_regprocedure('pgmq.drop_queue(text)') is not null
  then
    for q in select queue_name from pgmq.list_queues()
    loop
      perform pgmq.drop_queue(q.queue_name);
    end loop;
  end if;
end
$$;

drop schema if exists pgflow cascade;
drop schema if exists pgflow_telemetry cascade;

do $$
begin
  begin
    drop extension if exists pgmq cascade;
  exception
    when others then
      raise notice 'pgmq extension was not dropped: %', sqlerrm;
  end;
end
$$;

do $$
declare
  webhook_triggers int;
  remaining_jobs int;
begin
  if to_regnamespace('pgflow') is not null then
    raise exception 'pgflow schema still exists';
  end if;
  if to_regnamespace('pgflow_telemetry') is not null then
    raise exception 'pgflow_telemetry schema still exists';
  end if;

  select count(*) into webhook_triggers
  from pg_trigger
  where not tgisinternal
    and tgname in (
      'appointment_insert_email',
      'appointment_update_email',
      'order-item-handler',
      'payment-handler'
    );

  if webhook_triggers <> 4 then
    raise exception 'expected 4 webhook triggers, found %', webhook_triggers;
  end if;

  if to_regnamespace('cron') is not null then
    select count(*) into remaining_jobs
    from cron.job
    where jobname in (
      'pgflow_ensure_workers',
      'pgflow_cleanup_logs',
      'pgflow_requeue_stalled_tasks',
      'pgflow_telemetry_report',
      'pgflow-prune-weekly'
    );
    if remaining_jobs <> 0 then
      raise exception 'expected pgflow cron jobs to be removed, found %', remaining_jobs;
    end if;
  end if;
end
$$;
