-- Booking helper functions used by request_booking_core and the handoff workflow.
-- Captured from the live database on 2026-12-04 (pg_get_functiondef), unchanged.
--
-- Not yet versioned, and required by these functions at run time:
--   tables:    passenger_cancellation_log, booking_handoffs (incl. booking_reference), trips,
--              route_stops (incl. is_boarding, is_dropoff)
--   functions: trip_bookable_seats(uuid, uuid, uuid)
--   extension: pgcrypto in schema "extensions" (gen_random_bytes)
-- Grants are explicit so that re-running this file always gives the same result.

-- 1. passenger identity key ('u:<user id>' or 'a:<anonymous id>')
CREATE OR REPLACE FUNCTION public.build_passenger_identity(p_user_id uuid, p_anonymous_id text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select case
    when p_user_id is not null then 'u:' || p_user_id::text
    when p_anonymous_id is not null then 'a:' || p_anonymous_id
    else null
  end;
$function$;
revoke all on function public.build_passenger_identity(uuid, text) from public, anon;
grant execute on function public.build_passenger_identity(uuid, text) to authenticated, service_role;

-- 2. cancellation cooldown check
CREATE OR REPLACE FUNCTION public.check_passenger_cooldown(p_passenger_identity text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_last_cancel timestamptz;
  v_recent_count integer;
  v_cooldown_until timestamptz;
begin
  -- Any active cooldown in progress?
  select max(cooldown_until)
    into v_cooldown_until
    from passenger_cancellation_log
    where passenger_identity = p_passenger_identity
      and cooldown_until > now();

  if v_cooldown_until is not null then
    return jsonb_build_object(
      'allowed', false,
      'reason', 'cooldown_active',
      'cooldown_until', v_cooldown_until,
      'seconds_remaining', extract(epoch from (v_cooldown_until - now()))::int
    );
  end if;

  -- Count cancellations in last hour
  select count(*)
    into v_recent_count
    from passenger_cancellation_log
    where passenger_identity = p_passenger_identity
      and cancelled_at > now() - interval '1 hour';

  return jsonb_build_object(
    'allowed', true,
    'recent_cancellations', v_recent_count
  );
end;
$function$;
revoke all on function public.check_passenger_cooldown(text) from public, anon, authenticated;
grant execute on function public.check_passenger_cooldown(text) to service_role;

-- 3. creates a PENDING handoff and holds the seats for 30 minutes
CREATE OR REPLACE FUNCTION public.create_handoff_reservation_workflow(p_trip_id uuid, p_from_stop_id uuid, p_to_stop_id uuid, p_requested_seats integer, p_user_id uuid DEFAULT NULL::uuid, p_anonymous_id text DEFAULT NULL::text, p_passenger_name text DEFAULT NULL::text, p_passenger_phone text DEFAULT NULL::text, p_preferred_seat integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare
  v_trip trips%rowtype;
  v_token text;
  v_handoff_id uuid;
  v_bookable integer;
  v_expires timestamptz := now() + interval '30 minutes';
begin
  if p_requested_seats is null or p_requested_seats <= 0 then
    return jsonb_build_object('success', false, 'error', 'Invalid seat count');
  end if;

  select * into v_trip from trips where id = p_trip_id for update;
  if not found then
    return jsonb_build_object('success', false, 'error', 'Trip not found');
  end if;
  if v_trip.status <> 'IN_PROGRESS' then
    return jsonb_build_object('success', false, 'error', 'Trip is not in progress');
  end if;

  if p_from_stop_id = p_to_stop_id then
    return jsonb_build_object('success', false, 'error', 'From and to stops must differ');
  end if;

  if not exists (select 1 from route_stops where route_id = v_trip.route_id and stop_id = p_from_stop_id) then
    return jsonb_build_object('success', false, 'error', 'Boarding stop not on route');
  end if;
  if not exists (select 1 from route_stops where route_id = v_trip.route_id and stop_id = p_to_stop_id) then
    return jsonb_build_object('success', false, 'error', 'Destination stop not on route');
  end if;

  if not exists (select 1 from route_stops
                  where route_id = v_trip.route_id and stop_id = p_from_stop_id and coalesce(is_boarding, true)) then
    return jsonb_build_object('success', false, 'error', 'Passengers cannot board at this stop. Choose another boarding stop.');
  end if;
  if not exists (select 1 from route_stops
                  where route_id = v_trip.route_id and stop_id = p_to_stop_id and coalesce(is_dropoff, true)) then
    return jsonb_build_object('success', false, 'error', 'Passengers cannot get off at this stop. Choose another destination.');
  end if;

  v_bookable := trip_bookable_seats(p_trip_id, p_from_stop_id, p_to_stop_id);

  if v_bookable < p_requested_seats then
    return jsonb_build_object('success', false, 'error', 'Not enough seats', 'bookable', v_bookable);
  end if;

  v_token := encode(gen_random_bytes(24), 'hex');

  insert into booking_handoffs (
    token, user_id, anonymous_id, trip_id,
    from_stop_id, to_stop_id, vehicle_id, operator_id,
    requested_seats, reserved_seats, preferred_seat,
    status, passenger_name, passenger_phone, expires_at
  ) values (
    v_token, p_user_id, p_anonymous_id, v_trip.id,
    p_from_stop_id, p_to_stop_id, v_trip.vehicle_id, v_trip.operator_id,
    p_requested_seats, p_requested_seats, p_preferred_seat,
    'PENDING', p_passenger_name, p_passenger_phone, v_expires
  ) returning id into v_handoff_id;

  return jsonb_build_object(
    'success', true, 'handoff_id', v_handoff_id, 'token', v_token,
    'expires_at', v_expires, 'seats_available_after', v_bookable - p_requested_seats
  );
end;
$function$;
revoke all on function public.create_handoff_reservation_workflow(uuid, uuid, uuid, integer, uuid, text, text, text, integer) from public, anon, authenticated;
grant execute on function public.create_handoff_reservation_workflow(uuid, uuid, uuid, integer, uuid, text, text, text, integer) to service_role;

-- 4. booking reference generator (BTA-XXXXXX)
CREATE OR REPLACE FUNCTION public.generate_booking_reference()
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  -- Safe alphabet: A-Z minus I, O; 0-9 minus 0, 1
  -- 32 characters total: ABCDEFGHJKLMNPQRSTUVWXYZ23456789
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_alphabet_len constant integer := 32;
  v_ref text;
  v_attempts integer := 0;
  v_max_attempts constant integer := 20;
begin
  loop
    v_attempts := v_attempts + 1;

    -- Generate 6 random characters
    v_ref := 'BTA-';
    for i in 1..6 loop
      v_ref := v_ref || substr(
        v_alphabet,
        (floor(random() * v_alphabet_len) + 1)::int,
        1
      );
    end loop;

    -- Check uniqueness
    if not exists (
      select 1 from booking_handoffs where booking_reference = v_ref
    ) then
      return v_ref;
    end if;

    if v_attempts >= v_max_attempts then
      raise exception 'Failed to generate unique booking reference after % attempts', v_max_attempts;
    end if;
  end loop;
end;
$function$;
revoke all on function public.generate_booking_reference() from public, anon, authenticated;
grant execute on function public.generate_booking_reference() to service_role;