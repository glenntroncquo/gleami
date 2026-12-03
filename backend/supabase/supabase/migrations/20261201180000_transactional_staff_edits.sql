-- Staff appointment edits and service phase edits were several separate
-- PostgREST writes from the browser. A failure halfway left an appointment
-- header out of sync with its segments, or a service without phases. Each
-- function below does the whole edit in one transaction and runs as the
-- caller, so the existing RLS policies still apply.

create or replace function public.staff_update_appointment(
  p_appointment_id uuid,
  p_start timestamp without time zone,
  p_segments jsonb,
  p_client_id uuid default null,
  p_client_email text default null,
  p_notes text default null,
  p_staff_notes text default null,
  p_staff_image_path text default null,
  p_location_id uuid default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  v_appt record;
  v_location_id uuid;
  v_company_id uuid;
  v_tz text;
  v_count integer;
  v_item record;
  v_variant_id uuid;
  v_staff_id uuid;
  v_variant record;
  v_existing record;
  v_changed boolean;
  v_plan jsonb := '[]'::jsonb;
  v_step jsonb;
  v_cursor timestamptz;
  v_segment_id uuid;
  v_seg_start timestamptz;
  v_phase record;
  v_phase_end timestamptz;
  v_visible_start timestamptz;
  v_visible_end timestamptz;
  v_total_price numeric := 0;
  v_client_minutes numeric;
  v_busy_minutes numeric;
  v_constraint text;
begin
  if auth.uid() is null then
    return jsonb_build_object('error', 'UNAUTHENTICATED');
  end if;
  if p_appointment_id is null or p_start is null then
    return jsonb_build_object('error', 'MISSING');
  end if;
  if p_segments is null or jsonb_typeof(p_segments) <> 'array' or jsonb_array_length(p_segments) = 0 then
    return jsonb_build_object('error', 'NO_SEGMENTS');
  end if;

  select a.id, a.location_id, a.company_id
  into v_appt
  from public.appointment a
  where a.id = p_appointment_id
  for update;

  if v_appt.id is null then
    return jsonb_build_object('error', 'NOT_FOUND');
  end if;

  v_location_id := coalesce(p_location_id, v_appt.location_id);

  if not exists (
    select 1 from public.my_location_ids() as allowed(id) where allowed.id = v_appt.location_id
  ) or public.has_permission('calendar:manage', v_appt.location_id) is not true then
    return jsonb_build_object('error', 'FORBIDDEN');
  end if;

  if v_location_id <> v_appt.location_id then
    if not exists (
      select 1 from public.location loc
      where loc.id = v_location_id and loc.company_id = v_appt.company_id
    ) then
      return jsonb_build_object('error', 'INVALID_LOCATION');
    end if;
    if not exists (
      select 1 from public.my_location_ids() as allowed(id) where allowed.id = v_location_id
    ) or public.has_permission('calendar:manage', v_location_id) is not true then
      return jsonb_build_object('error', 'FORBIDDEN');
    end if;
  end if;

  select loc.company_id, loc.timezone
  into v_company_id, v_tz
  from public.location loc
  where loc.id = v_location_id;

  v_count := jsonb_array_length(p_segments);

  -- Validate every segment before writing anything. Services and staff that
  -- are unchanged at their position skip the active/qualified checks, so an
  -- old visit with a retired service can still be edited.
  for v_item in
    select value, (ordinality - 1)::integer as seq
    from jsonb_array_elements(p_segments) with ordinality
  loop
    v_variant_id := nullif(v_item.value->>'service_variant_id', '')::uuid;
    v_staff_id := nullif(v_item.value->>'staff_id', '')::uuid;

    if v_variant_id is null or v_staff_id is null then
      return jsonb_build_object('error', 'INVALID_SEGMENT');
    end if;

    select s.service_variant_id, s.staff_id
    into v_existing
    from public.appointment_segment s
    where s.appointment_id = p_appointment_id and s.sequence = v_item.seq;

    v_changed := v_existing.service_variant_id is distinct from v_variant_id
      or v_existing.staff_id is distinct from v_staff_id
      or v_location_id <> v_appt.location_id;

    select sv.id, sv.service_id, sv.price, sv.price_net,
           sv.client_duration_minutes, sv.staff_duration_minutes,
           coalesce(sv.is_deleted, false) = false
             and coalesce(sv.is_active, false) = true
             and coalesce(s.is_deleted, false) = false
             and coalesce(s.is_active, false) = true as bookable
    into v_variant
    from public.service_variant sv
    join public.service s on s.id = sv.service_id
    where sv.id = v_variant_id
      and sv.company_id = v_company_id;

    if v_variant.id is null
       or (not v_variant.bookable and v_existing.service_variant_id is distinct from v_variant_id) then
      return jsonb_build_object('error', 'INVALID_SERVICE_VARIANT');
    end if;

    if not exists (
      select 1 from public.staff st
      where st.id = v_staff_id and st.company_id = v_company_id
    ) then
      return jsonb_build_object('error', 'INVALID_STAFF');
    end if;

    if v_changed then
      if not exists (
        select 1 from public.staff_service ss
        where ss.staff_id = v_staff_id
          and ss.service_id = v_variant.service_id
          and ss.location_id = v_location_id
      ) then
        return jsonb_build_object('error', 'STAFF_NOT_QUALIFIED');
      end if;
      if not exists (
        select 1 from public.location_service ls
        where ls.location_id = v_location_id and ls.service_id = v_variant.service_id
      ) then
        return jsonb_build_object('error', 'SERVICE_NOT_AT_LOCATION');
      end if;
    end if;

    v_plan := v_plan || jsonb_build_array(jsonb_build_object(
      'seq', v_item.seq,
      'variant_id', v_variant_id,
      'service_id', v_variant.service_id,
      'staff_id', v_staff_id,
      'price', v_variant.price,
      'price_net', v_variant.price_net,
      'client_minutes', v_variant.client_duration_minutes,
      'staff_minutes', v_variant.staff_duration_minutes
    ));
  end loop;

  begin
    -- Removed services go first. A segment that an order item points to
    -- cannot be deleted (order_item_appointment_segment_id_fkey).
    delete from public.appointment_segment
    where appointment_id = p_appointment_id and sequence >= v_count;

    delete from public.appointment_segment_phase
    where appointment_segment_id in (
      select s.id from public.appointment_segment s where s.appointment_id = p_appointment_id
    );

    v_cursor := p_start at time zone v_tz;

    for v_step in select value from jsonb_array_elements(v_plan)
    loop
      v_seg_start := v_cursor;

      -- Update in place by position so segment ids, and the order items
      -- linked to them, survive the edit.
      insert into public.appointment_segment as seg (
        company_id, location_id, appointment_id, service_id, service_variant_id, staff_id,
        sequence, starts_at, ends_at, price, price_net, allow_overlap
      ) values (
        v_company_id, v_location_id, p_appointment_id,
        (v_step->>'service_id')::uuid, (v_step->>'variant_id')::uuid, (v_step->>'staff_id')::uuid,
        (v_step->>'seq')::integer, v_seg_start, v_seg_start + interval '1 minute',
        (v_step->>'price')::numeric, (v_step->>'price_net')::numeric, true
      )
      on conflict (appointment_id, sequence) do update set
        location_id = excluded.location_id,
        service_id = excluded.service_id,
        service_variant_id = excluded.service_variant_id,
        staff_id = excluded.staff_id,
        starts_at = excluded.starts_at,
        ends_at = excluded.ends_at,
        price = excluded.price,
        price_net = excluded.price_net,
        allow_overlap = true,
        updated_at = now()
      returning seg.id into v_segment_id;

      for v_phase in
        select p.sequence, p.phase_type, greatest(p.duration_minutes, 1) as minutes
        from public.service_variant_phase p
        where p.service_variant_id = (v_step->>'variant_id')::uuid
        union all
        -- Variants without a phase recipe: busy for the staff time, free for
        -- the rest of the client time.
        select r.sequence, r.phase_type, r.minutes
        from (
          select greatest(coalesce((v_step->>'client_minutes')::numeric, 0), 1) as client_minutes,
                 (v_step->>'staff_minutes')::numeric as staff_minutes
        ) d
        cross join lateral (
          select case when d.staff_minutes > 0 then least(d.staff_minutes, d.client_minutes)
                      else d.client_minutes end as busy
        ) b
        cross join lateral (
          values (0, 'busy', b.busy), (1, 'free', d.client_minutes - b.busy)
        ) as r(sequence, phase_type, minutes)
        where r.minutes > 0
          and not exists (
            select 1 from public.service_variant_phase p
            where p.service_variant_id = (v_step->>'variant_id')::uuid
          )
        order by 1
      loop
        v_phase_end := v_cursor + make_interval(secs => v_phase.minutes * 60);

        insert into public.appointment_segment_phase (
          company_id, location_id, appointment_segment_id, staff_id,
          sequence, phase_type, starts_at, ends_at, allow_overlap
        ) values (
          v_company_id, v_location_id, v_segment_id, (v_step->>'staff_id')::uuid,
          v_phase.sequence, v_phase.phase_type, v_cursor, v_phase_end, true
        );

        if v_phase.phase_type in ('busy', 'free') then
          v_visible_start := coalesce(v_visible_start, v_cursor);
          v_visible_end := v_phase_end;
        end if;

        v_cursor := v_phase_end;
      end loop;

      update public.appointment_segment
      set ends_at = v_cursor
      where id = v_segment_id;

      v_total_price := v_total_price + coalesce((v_step->>'price')::numeric, 0);
    end loop;

    v_visible_start := coalesce(v_visible_start, p_start at time zone v_tz);
    v_visible_end := coalesce(v_visible_end, v_cursor);

    update public.appointment a
    set start = v_visible_start at time zone v_tz,
        "end" = v_visible_end at time zone v_tz,
        location_id = v_location_id,
        staff_id = (v_plan->0->>'staff_id')::uuid,
        client_id = coalesce(p_client_id, a.client_id),
        client_email = case
          when p_client_id is null then a.client_email
          else nullif(btrim(coalesce(p_client_email, '')), '')
        end,
        price = v_total_price,
        notes = p_notes,
        staff_notes = p_staff_notes,
        staff_image_path = p_staff_image_path,
        allow_overlap = true,
        is_canceled = false,
        status = 'scheduled',
        updated_at = now()
    where a.id = p_appointment_id;
  exception
    when foreign_key_violation then
      get stacked diagnostics v_constraint = constraint_name;
      if v_constraint = 'order_item_appointment_segment_id_fkey' then
        return jsonb_build_object('error', 'SEGMENT_CHECKED_OUT');
      end if;
      raise;
    when exclusion_violation then
      return jsonb_build_object('error', 'SLOT_TAKEN');
  end;

  return jsonb_build_object(
    'id', p_appointment_id,
    'client_id', coalesce(p_client_id, (select a.client_id from public.appointment a where a.id = p_appointment_id)),
    'location_id', v_location_id,
    'start', to_char(v_visible_start at time zone v_tz, 'YYYY-MM-DD"T"HH24:MI:SS'),
    'end', to_char(v_visible_end at time zone v_tz, 'YYYY-MM-DD"T"HH24:MI:SS')
  );
end;
$$;

comment on function public.staff_update_appointment(uuid, timestamp without time zone, jsonb, uuid, text, text, text, text, uuid) is
  'Staff edit of one visit in a single transaction. p_start is the location wall clock; p_segments is [{service_variant_id, staff_id}] in visit order. Phases and prices come from the catalog. Returns {error} or {id, client_id, location_id, start, end}.';

revoke all on function public.staff_update_appointment(uuid, timestamp without time zone, jsonb, uuid, text, text, text, text, uuid) from public, anon;
grant execute on function public.staff_update_appointment(uuid, timestamp without time zone, jsonb, uuid, text, text, text, text, uuid) to authenticated;


create or replace function public.set_service_variant_phases(
  p_service_variant_id uuid,
  p_phases jsonb
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  v_company_id uuid;
  v_phases jsonb;
  v_count integer;
begin
  if auth.uid() is null then
    return jsonb_build_object('error', 'UNAUTHENTICATED');
  end if;

  select sv.company_id into v_company_id
  from public.service_variant sv
  where sv.id = p_service_variant_id;

  if v_company_id is null then
    return jsonb_build_object('error', 'NOT_FOUND');
  end if;
  if public.has_permission_for_company('treatments:manage', v_company_id) is not true then
    return jsonb_build_object('error', 'FORBIDDEN');
  end if;
  if p_phases is null or jsonb_typeof(p_phases) <> 'array' then
    return jsonb_build_object('error', 'INVALID_PHASES');
  end if;

  select coalesce(jsonb_agg(e.value order by e.ordinality), '[]'::jsonb)
  into v_phases
  from jsonb_array_elements(p_phases) with ordinality as e(value, ordinality)
  where coalesce((e.value->>'duration_minutes')::numeric, 0) > 0;

  if exists (
    select 1 from jsonb_array_elements(v_phases) e
    where coalesce(e.value->>'phase_type', '') not in ('busy', 'free', 'buffer')
  ) then
    return jsonb_build_object('error', 'INVALID_PHASES');
  end if;
  if not exists (
    select 1 from jsonb_array_elements(v_phases) e where e.value->>'phase_type' = 'busy'
  ) then
    return jsonb_build_object('error', 'NO_BUSY_PHASE');
  end if;

  delete from public.service_variant_phase
  where service_variant_id = p_service_variant_id;

  insert into public.service_variant_phase (
    company_id, service_variant_id, sequence, phase_type, duration_minutes, label
  )
  select v_company_id, p_service_variant_id, (e.ordinality - 1)::integer,
         e.value->>'phase_type', (e.value->>'duration_minutes')::numeric,
         nullif(e.value->>'label', '')
  from jsonb_array_elements(v_phases) with ordinality as e(value, ordinality);

  get diagnostics v_count = row_count;
  return jsonb_build_object('count', v_count);
end;
$$;

comment on function public.set_service_variant_phases(uuid, jsonb) is
  'Replace the phase recipe of one service variant in a single transaction. p_phases is [{phase_type, duration_minutes, label}] in order; zero-length phases are dropped and at least one busy phase is required.';

revoke all on function public.set_service_variant_phases(uuid, jsonb) from public, anon;
grant execute on function public.set_service_variant_phases(uuid, jsonb) to authenticated;
