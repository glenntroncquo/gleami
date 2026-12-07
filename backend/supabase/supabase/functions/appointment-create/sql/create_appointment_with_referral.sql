-- Reference copy only; do not apply this file.
-- Canonical source: supabase/migrations/20261204100000_client_per_salon.sql
-- (clients belong to one salon: client.company_id).

CREATE OR REPLACE FUNCTION public.create_appointment_with_referral(p_company_id uuid, p_staff_id uuid, p_email text, p_first_name text, p_last_name text, p_phone text, p_price numeric, p_notes text, p_duration_in_minutes integer, p_start timestamp with time zone, p_end timestamp with time zone, p_actual_start timestamp with time zone, p_actual_end timestamp with time zone, p_image_path text, p_segments jsonb, p_referral_code text DEFAULT NULL::text, p_location_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare
  v_client_id uuid;
  v_client_was_created boolean := false;
  v_booking jsonb;
  v_appointment_id uuid;
  v_referral_code_id uuid;
  v_referrer_client_id uuid;
  v_existing_link boolean;
  v_link_location_id uuid;
begin
  -- p_price is ignored downstream: create_appointment reprices server-side.
  if p_referral_code is not null and btrim(p_referral_code) = '' then
    p_referral_code := null;
  end if;

  if nullif(btrim(p_email), '') is null then
    return jsonb_build_object('error', 'EMAIL_REQUIRED');
  end if;

  select f.client_id, f.created
    into v_client_id, v_client_was_created
  from private.find_or_create_client(p_company_id, p_email, p_first_name, p_last_name, p_phone) f;

  select exists (
    select 1
    from public.client_location cl
    join public.location loc on loc.id = cl.location_id
    where cl.client_id = v_client_id
      and loc.company_id = p_company_id
  ) into v_existing_link;

  if p_referral_code is not null then
    select rc.id, rc.referrer_client_id
      into v_referral_code_id, v_referrer_client_id
    from public.referral_code rc
    where rc.company_id = p_company_id and rc.code = p_referral_code;

    if v_referral_code_id is null then
      if v_client_was_created then delete from public.client where id = v_client_id; end if;
      return jsonb_build_object('error', 'REFERRAL_INVALID');
    end if;

    if exists (select 1 from public.referral_code rc where rc.id = v_referral_code_id and rc.is_active = false) then
      if v_client_was_created then delete from public.client where id = v_client_id; end if;
      return jsonb_build_object('error', 'REFERRAL_INACTIVE');
    end if;

    if exists (select 1 from public.referral_code rc where rc.id = v_referral_code_id and rc.expires_at is not null and rc.expires_at <= now()) then
      if v_client_was_created then delete from public.client where id = v_client_id; end if;
      return jsonb_build_object('error', 'REFERRAL_EXPIRED');
    end if;

    if v_existing_link then
      if v_client_was_created then delete from public.client where id = v_client_id; end if;
      return jsonb_build_object('error', 'REFERRAL_NOT_NEW_CLIENT');
    end if;
  end if;

  v_booking := public.create_appointment(
    p_company_id := p_company_id,
    p_staff_id := p_staff_id,
    p_client_id := v_client_id,
    p_price := p_price,
    p_notes := p_notes,
    p_duration_in_minutes := p_duration_in_minutes,
    p_start := p_start,
    p_end := p_end,
    p_actual_start := p_actual_start,
    p_actual_end := p_actual_end,
    p_image_path := p_image_path,
    p_segments := p_segments,
    p_location_id := p_location_id,
    p_booked_contact := private.booked_contact(p_first_name, p_last_name, p_email, p_phone)
  );

  if (v_booking ? 'error') then
    if v_client_was_created then delete from public.client where id = v_client_id; end if;
    return v_booking;
  end if;

  v_appointment_id := (v_booking->>'id')::uuid;

  if v_appointment_id is null then
    if v_client_was_created then delete from public.client where id = v_client_id; end if;
    return jsonb_build_object('error', 'BOOKING_FAILED');
  end if;

  if p_referral_code is not null then
    begin
      insert into public.referral_redemption (
        company_id, referral_code_id, referrer_client_id, referred_client_id, appointment_id
      ) values (
        p_company_id, v_referral_code_id, v_referrer_client_id, v_client_id, v_appointment_id
      );
    exception
      when unique_violation then
        if v_client_was_created then delete from public.client where id = v_client_id; end if;
        return jsonb_build_object('error', 'REFERRAL_REDEMPTION_CONFLICT');
    end;
  end if;

  if not v_existing_link then
    v_link_location_id := coalesce(
      p_location_id,
      (
        select loc.id
        from public.location loc
        where loc.company_id = p_company_id
          and loc.is_primary
      )
    );

    if v_link_location_id is not null then
      insert into public.client_location (client_id, location_id)
      values (v_client_id, v_link_location_id)
      on conflict (client_id, location_id) do nothing;
    end if;
  end if;

  return jsonb_build_object('success', true, 'id', v_appointment_id, 'client_id', v_client_id);

exception
  when serialization_failure then
    return jsonb_build_object('error', 'CONCURRENCY_RETRY');
  when others then
    return jsonb_build_object('error', 'INTERNAL');
end;
$function$;
