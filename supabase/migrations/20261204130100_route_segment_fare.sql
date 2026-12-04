-- Fare calculation for a stop pair on a route.
-- Captured from the live database on 2026-12-04 (pg_get_functiondef), unchanged.
--
-- Not yet versioned, and required at run time:
--   tables:    route_fare_overrides
--   functions: route_pair_basis(uuid, uuid, uuid)
-- Execute stays open to anon and authenticated, as it is live: passengers see fares in search.
-- (SECURITY DEFINER; it only returns a number for the stop pair asked for.)

CREATE OR REPLACE FUNCTION public.route_segment_fare(p_route_id uuid, p_from_stop_id uuid, p_to_stop_id uuid)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  o record; b record; v_share numeric; v_fare numeric;
begin
  select fo.fare, fo.km into o from public.route_fare_overrides fo
   where fo.route_id = p_route_id and fo.from_stop_id = p_from_stop_id and fo.to_stop_id = p_to_stop_id;

  select * into b from public.route_pair_basis(p_route_id, p_from_stop_id, p_to_stop_id);

  if found and o.fare is not null then
    if o.km is not null and b.o_rt is not null then
      v_share := case when b.o_span > 0 then least(1, b.o_grav / b.o_span) else 0 end;
      v_fare := ceil(o.km * (b.o_rt * (1 - v_share) + b.o_rg * v_share) - 0.000001);
      return greatest(v_fare, b.o_min);
    end if;
    return o.fare;           -- legacy pin with no distance yet
  end if;
  if o.fare is not null then return o.fare; end if;

  if b.o_span is null then return null; end if;
  v_fare := ceil(greatest(0, b.o_span - b.o_grav) * b.o_rt + b.o_grav * b.o_rg - 0.000001);
  return greatest(v_fare, b.o_min);
end $function$;
revoke all on function public.route_segment_fare(uuid, uuid, uuid) from public;
grant execute on function public.route_segment_fare(uuid, uuid, uuid) to anon, authenticated, service_role;