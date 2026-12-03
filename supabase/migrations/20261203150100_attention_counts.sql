-- Attention counters for the tab-title and sidebar badges.
-- Captured from the live database on 2026-12-03 so the functions are under version control.
-- op_attention_counts(): Operator Portal, scoped to the signed-in operator (authenticated only).
-- ct_attention_counts(): Control Tower, staff only (checked inside through ct_is_admin()).
-- Depends on objects defined elsewhere (not in this repo yet): ct_is_admin(), ct_attention_acks,
-- data_requests, deleted_records.

CREATE OR REPLACE FUNCTION public.op_attention_counts()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_op    uuid;
  v       jsonb := '{}'::jsonb;
  n       int;
  red     boolean;
  v_today date := (now() at time zone 'Africa/Gaborone')::date;
begin
  select operator_id into v_op
    from public.profiles
   where id = auth.uid()
     and (status is null or lower(status::text) in ('active','pending'));

  if v_op is null then
    return jsonb_build_object('success', true, 'items', '{}'::jsonb);
  end if;

  -- Bookings: seat requests still waiting for the driver. Red after 10 minutes.
  select count(*), coalesce(bool_or(created_at < now() - interval '10 minutes'), false)
    into n, red
    from public.booking_handoffs
   where operator_id = v_op and status::text = 'PENDING'
     and (expires_at is null or expires_at > now());
  if n > 0 then
    v := v || jsonb_build_object('/bookings', jsonb_build_object('n', n, 'level', case when red then 'red' else 'warn' end));
  end if;

  -- Control Board: today's trips not started 10 minutes after their departure time.
  select count(*) into n
    from public.trips t
    left join public.routes   r on r.id = t.route_id
    left join public.vehicles ve on ve.id = t.vehicle_id
    left join public.drivers  d on d.id = t.driver_id
   where coalesce(r.operator_id, ve.operator_id, d.operator_id) = v_op
     and t.status::text not in ('COMPLETED','CANCELLED','MISSED','EXPIRED','IN_PROGRESS')
     and t.started_at is null and t.scheduled_departure is not null
     and t.scheduled_departure < now() - interval '10 minutes'
     and (t.scheduled_departure at time zone 'Africa/Gaborone')::date = v_today;
  if n > 0 then
    v := v || jsonb_build_object('/board', jsonb_build_object('n', n, 'level', 'red'));
  end if;

  -- Dispatch: trips leaving within 2 hours that have no driver. Red if within 30 minutes.
  select count(*), coalesce(bool_or(t.scheduled_departure < now() + interval '30 minutes'), false)
    into n, red
    from public.trips t
    left join public.routes   r on r.id = t.route_id
    left join public.vehicles ve on ve.id = t.vehicle_id
   where coalesce(r.operator_id, ve.operator_id) = v_op
     and t.driver_id is null
     and t.status::text not in ('COMPLETED','CANCELLED','MISSED','EXPIRED','IN_PROGRESS')
     and t.scheduled_departure is not null
     and t.scheduled_departure between now() and now() + interval '2 hours';
  if n > 0 then
    v := v || jsonb_build_object('/dispatch', jsonb_build_object('n', n, 'level', case when red then 'red' else 'warn' end));
  end if;

  -- Fleet: drivers locked after failed sign-ins.
  select count(*) into n from public.drivers
   where operator_id = v_op and deleted_at is null
     and locked_until is not null and locked_until > now();
  if n > 0 then
    v := v || jsonb_build_object('/fleet', jsonb_build_object('n', n, 'level', 'warn'));
  end if;

  return jsonb_build_object('success', true, 'items', v);
end;
$function$;

revoke all on function public.op_attention_counts() from public, anon, service_role;
grant execute on function public.op_attention_counts() to authenticated;

CREATE OR REPLACE FUNCTION public.ct_attention_counts()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v        jsonb := '{}'::jsonb;
  n        int;
  urg      int;
  v_today  date := (now() at time zone 'Africa/Gaborone')::date;
begin
  if not public.ct_is_admin('READONLY') then
    return jsonb_build_object('success', false, 'error', 'Not authorized');
  end if;

  select count(*), count(*) filter (where c.created_at < now() - interval '48 hours'
                                      or lower(coalesce(c.severity,'')) in ('high','critical'))
    into n, urg
    from public.passenger_complaints c
   where c.status = 'new'
     and not exists (select 1 from public.ct_attention_acks a where a.kind = 'complaint' and a.ref_id = c.id);
  if n > 0 then
    v := v || jsonb_build_object('/complaints', jsonb_build_object(
      'n', n, 'level', case when urg > 0 then 'red' else 'warn' end,
      'short', 'new' || case when urg > 0 then ' · ' || urg || ' urgent' else '' end,
      'label', n || case when n = 1 then ' new complaint has' else ' new complaints have' end || ' not been reviewed'
               || case when urg > 0 then '. ' || urg || ' urgent (waiting over 48 hours, or high/critical severity).' else '.' end));
  end if;

  select count(*) into n from public.booking_handoffs h
   where h.status::text = 'DISRUPTED' and coalesce(h.updated_at, h.created_at) > now() - interval '24 hours'
     and not exists (select 1 from public.ct_attention_acks a where a.kind = 'booking' and a.ref_id = h.id);
  if n > 0 then
    v := v || jsonb_build_object('/bookings', jsonb_build_object(
      'n', n, 'level', 'warn', 'short', 'disrupted',
      'label', n || case when n = 1 then ' booking was' else ' bookings were' end
               || ' disrupted in the last 24 hours and has not been reviewed.'));
  end if;

  select count(*) into n from public.trips
   where status::text not in ('COMPLETED','CANCELLED','MISSED','EXPIRED','IN_PROGRESS')
     and started_at is null and scheduled_departure is not null
     and scheduled_departure < now() - interval '10 minutes'
     and (scheduled_departure at time zone 'Africa/Gaborone')::date = v_today;
  if n > 0 then
    v := v || jsonb_build_object('/trips', jsonb_build_object(
           'n', n, 'level', 'red', 'short', 'not started',
           'label', n || case when n = 1 then ' trip has' else ' trips have' end || ' not started 10+ minutes after the departure time today.'))
           || jsonb_build_object('/master-board', jsonb_build_object(
           'n', n, 'level', 'red', 'short', 'not started',
           'label', n || case when n = 1 then ' trip has' else ' trips have' end || ' not started 10+ minutes after the departure time today.'));
  end if;

  select count(*) into n from public.drivers
   where deleted_at is null and locked_until is not null and locked_until > now();
  if n > 0 then
    v := v || jsonb_build_object('/drivers', jsonb_build_object(
      'n', n, 'level', 'warn', 'short', 'locked out',
      'label', n || case when n = 1 then ' driver is' else ' drivers are' end || ' locked out after failed sign-ins.'));
  end if;

  select count(*) into n from public.operators where status::text <> 'active';
  if n > 0 then
    v := v || jsonb_build_object('/operators', jsonb_build_object(
      'n', n, 'level', 'warn', 'short', 'not active',
      'label', n || case when n = 1 then ' operator is' else ' operators are' end || ' not active (waiting for onboarding, or suspended).'));
  end if;

  if public.ct_is_admin('ADMIN') then
    select count(*), count(*) filter (where due_at < now()) into n, urg
      from public.data_requests where status::text in ('pending','processing');
    if n > 0 then
      v := v || jsonb_build_object('/data-requests', jsonb_build_object(
        'n', n, 'level', case when urg > 0 then 'red' else 'warn' end,
        'short', 'open' || case when urg > 0 then ' · ' || urg || ' overdue' else '' end,
        'label', n || case when n = 1 then ' data request is' else ' data requests are' end || ' open'
                 || case when urg > 0 then ', ' || urg || ' past the due date.' else '.' end));
    end if;

    select count(distinct tx_id) into n from public.deleted_records
     where restored_at is null and deleted_at > now() - interval '24 hours';
    if n > 0 then
      v := v || jsonb_build_object('/recycle-bin', jsonb_build_object(
        'n', n, 'level', 'warn', 'short', 'deleted today',
        'label', n || case when n = 1 then ' deletion' else ' deletions' end || ' in the last 24 hours have not been restored.'));
    end if;
  end if;

  return jsonb_build_object('success', true, 'items', v);
end;
$function$;

revoke all on function public.ct_attention_counts() from public, anon, authenticated, service_role;
