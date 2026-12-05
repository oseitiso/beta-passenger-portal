-- Partial boarding: let the driver choose WHICH booked seats stayed empty.
--
-- Background: driver_verify_pin() already supports partial boarding (p_boarded_count,
-- p_absent_seat_ids) and runs together with the PIN check and the geofence in one
-- transaction. This migration:
--   1. Adds driver_get_pickup_seats(): the seats attached to a pickup's booking, for the
--      driver's seat picker.
--   2. Replaces driver_verify_pin() (same signature) so that a partial boarding
--        - refuses a list of absent seats that does not match the booking exactly,
--          instead of silently releasing the newest seats,
--        - keeps booking_handoffs.requested_seats / reserved_seats in step with the seats
--          that actually boarded (reserved_seats must be lowered too, because of the
--          CHECK reserved_seats <= requested_seats),
--        - records the released seat numbers in the booking_events audit row,
--        - never returns a raw database error to the driver.
--
-- Unversioned dependencies (exist live, not in this repo): pickup_notifications,
-- booking_handoffs, booking_seats, vehicle_seats, booking_events, driver_verify_pin_core.

create or replace function public.driver_get_pickup_seats(
  p_pickup_id uuid,
  p_driver_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare
  v_p     pickup_notifications%rowtype;
  v_seats jsonb;
begin
  select * into v_p from pickup_notifications where id = p_pickup_id;
  if not found then
    return jsonb_build_object('success', false, 'error', 'Pickup not found');
  end if;
  if v_p.driver_id <> p_driver_id then
    return jsonb_build_object('success', false, 'error', 'Not your pickup');
  end if;

  select coalesce(
           jsonb_agg(
             jsonb_build_object(
               'seat_id',     vs.id,
               'seat_number', vs.seat_number,
               'row',         vs.row_number,
               'column',      vs.column_number
             )
             order by vs.seat_number
           ),
           '[]'::jsonb)
    into v_seats
    from booking_seats bs
    join vehicle_seats vs on vs.id = bs.seat_id
   where bs.booking_id = v_p.handoff_id;

  return jsonb_build_object(
    'success', true,
    'status',  v_p.status::text,
    'booked',  v_p.passenger_count,
    'seats',   v_seats
  );
end;
$function$;

revoke all on function public.driver_get_pickup_seats(uuid, uuid) from public;
grant execute on function public.driver_get_pickup_seats(uuid, uuid) to service_role;


create or replace function public.driver_verify_pin(
  p_pickup_id       uuid,
  p_driver_id       uuid,
  p_pin             text,
  p_seat_number     integer default null,
  p_boarded_count   integer default null,
  p_absent_seat_ids uuid[]  default null
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_p        pickup_notifications%rowtype;
  v_core     jsonb;
  v_booked   integer;
  v_absent   integer;
  v_released integer := 0;
  v_numbers  integer[];
  v_found    integer;
  v_use_ids  boolean;
begin
  -- Nothing to reduce: behave exactly as before.
  if p_boarded_count is null then
    return public.driver_verify_pin_core(p_pickup_id, p_driver_id, p_pin, p_seat_number);
  end if;

  select * into v_p from pickup_notifications where id = p_pickup_id for update;
  if not found or v_p.driver_id <> p_driver_id then
    return public.driver_verify_pin_core(p_pickup_id, p_driver_id, p_pin, p_seat_number);
  end if;

  v_booked := coalesce(v_p.passenger_count, 1);

  if p_boarded_count < 1 or p_boarded_count > v_booked then
    return jsonb_build_object('success', false,
      'error', format('Boarded count must be between 1 and %s. If nobody boarded, mark the booking as missed.', v_booked));
  end if;

  -- Everyone boarded, or the PIN/status is not valid: let the existing function decide.
  if p_boarded_count = v_booked
     or v_p.status::text not in ('ACKNOWLEDGED', 'PENDING')
     or v_p.booking_pin is null
     or v_p.booking_pin <> trim(coalesce(p_pin, '')) then
    return public.driver_verify_pin_core(p_pickup_id, p_driver_id, p_pin, p_seat_number);
  end if;

  v_absent  := v_booked - p_boarded_count;
  v_use_ids := p_absent_seat_ids is not null and cardinality(p_absent_seat_ids) > 0;

  -- A chosen list of empty seats must match this booking exactly.
  if v_use_ids then
    if cardinality(p_absent_seat_ids) <> v_absent
       or (select count(distinct x) from unnest(p_absent_seat_ids) as x) <> v_absent then
      return jsonb_build_object('success', false,
        'error', format('Select exactly %s empty seat(s).', v_absent));
    end if;

    select count(*) into v_found
      from booking_seats
     where booking_id = v_p.handoff_id
       and seat_id = any (p_absent_seat_ids);

    if v_p.handoff_id is null or v_found <> v_absent then
      return jsonb_build_object('success', false,
        'error', 'One or more selected seats do not belong to this booking. Close this screen and open the booking again.');
    end if;
  end if;

  begin
    update pickup_notifications
       set passenger_count = p_boarded_count, updated_at = now()
     where id = p_pickup_id;

    if v_p.handoff_id is not null then
      with victims as (
        select bs.id
          from booking_seats bs
         where bs.booking_id = v_p.handoff_id
           and (not v_use_ids or bs.seat_id = any (p_absent_seat_ids))
         order by bs.created_at desc nulls last, bs.id desc
         limit v_absent
      ), gone as (
        delete from booking_seats
         where id in (select id from victims)
        returning seat_id
      )
      select count(*), array_agg(vs.seat_number order by vs.seat_number)
        into v_released, v_numbers
        from gone
        join vehicle_seats vs on vs.id = gone.seat_id;

      -- Keep the booking itself in step with who actually boarded.
      update booking_handoffs
         set requested_seats = p_boarded_count,
             reserved_seats  = least(reserved_seats, p_boarded_count),
             updated_at      = now()
       where id = v_p.handoff_id
         and status in ('ACCEPTED', 'EXPIRED');
    end if;

    insert into booking_events (booking_id, trip_id, event_type, actor_type, actor_id, metadata)
    values (v_p.handoff_id, v_p.trip_id, 'partial_no_show', 'driver', p_driver_id::text,
            jsonb_build_object('pickup_id', p_pickup_id, 'booked', v_booked,
                               'boarded', p_boarded_count, 'no_show', v_absent,
                               'seats_released', v_released,
                               'released_seat_numbers', to_jsonb(coalesce(v_numbers, '{}'::integer[])),
                               'seats_chosen_by_driver', v_use_ids));

    v_core := public.driver_verify_pin_core(p_pickup_id, p_driver_id, p_pin, p_seat_number);

    if coalesce((v_core->>'success')::boolean, false) is not true then
      raise exception 'boarding_failed';   -- undo the changes above
    end if;

    return v_core || jsonb_build_object('no_show_count', v_absent,
                                        'seats_released', v_released,
                                        'passenger_count', p_boarded_count);
  exception
    when raise_exception then
      return coalesce(v_core, jsonb_build_object('success', false,
        'error', 'Could not record the partial boarding. Nothing was changed.'));
  end;
end;
$function$;
