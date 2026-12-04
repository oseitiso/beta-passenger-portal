-- Helper functions used by v_operator_journeys and ct_attention_counts().
-- Captured from the live database on 2026-12-03 so they are under version control.
-- ct_is_admin(): true when the signed-in user is an active Control Tower admin with at least the given role
--   (READONLY < DEBUG < ADMIN < SUPER). Not callable by anonymous users.
-- ct_pickup_fare(): fare for a pickup between two stops on a trip's route, after any distance already travelled
--   (p_offset), for p_count passengers. Fixed segment fare when set, otherwise distance x rate per km with a
--   P9 minimum per passenger, rounded to the nearest 5 thebe. Execute permission is the database default.
-- Depends on objects defined elsewhere (not in this repo yet): ct_admins, route_segment_fare(), routes.rate_per_km,
-- operators.rate_per_km, route_stops.

CREATE OR REPLACE FUNCTION public.ct_is_admin(p_min_role text DEFAULT 'READONLY'::text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_role text;
  v_have int;
  v_min  int;
begin
  if auth.uid() is null then
    return false;
  end if;

  select role into v_role
    from public.ct_admins
   where id = auth.uid()
     and status = 'active'
   limit 1;

  if v_role is null then
    return false;
  end if;

  v_have := case v_role
              when 'READONLY' then 1
              when 'DEBUG'    then 2
              when 'ADMIN'    then 3
              when 'SUPER'    then 4
              else 0
            end;

  v_min := case p_min_role
             when 'READONLY' then 1
             when 'DEBUG'    then 2
             when 'ADMIN'    then 3
             when 'SUPER'    then 4
             else 99
           end;

  return v_have >= v_min;
end;
$function$;

revoke all on function public.ct_is_admin(text) from public, anon;
grant execute on function public.ct_is_admin(text) to authenticated, service_role;

CREATE OR REPLACE FUNCTION public.ct_pickup_fare(p_trip uuid, p_from uuid, p_to uuid, p_offset numeric, p_count integer)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_route uuid; v_rate numeric; v_min numeric := 9;
  df numeric; dt numeric; raw numeric; off numeric; km numeric;
  v_pair numeric; cnt integer; v_each numeric;
begin
  select t.route_id, coalesce(r.rate_per_km, o.rate_per_km, 0.38)
    into v_route, v_rate
  from public.trips t
  join public.routes r on r.id = t.route_id
  left join public.operators o on o.id = r.operator_id
  where t.id = p_trip;

  if v_route is null or p_from is null or p_to is null then return null; end if;

  select case when rs.fare_zone is not null and rs.fare_zone_distance_km is not null
              then rs.fare_zone_distance_km else rs.distance_from_origin_km end
    into df from public.route_stops rs where rs.route_id = v_route and rs.stop_id = p_from;
  select case when rs.fare_zone is not null and rs.fare_zone_distance_km is not null
              then rs.fare_zone_distance_km else rs.distance_from_origin_km end
    into dt from public.route_stops rs where rs.route_id = v_route and rs.stop_id = p_to;

  if df is null or dt is null then return null; end if;

  raw := dt - df;
  off := least(greatest(0, coalesce(p_offset, 0)), greatest(0, raw - 0.1));
  km  := raw - off;
  if km <= 0 then return null; end if;

  cnt := greatest(coalesce(p_count, 1), 1);
  if off <= 0 then v_pair := public.route_segment_fare(v_route, p_from, p_to); end if;
  v_each := coalesce(v_pair, greatest(km * v_rate, v_min));
  return round(v_each * cnt * 20) / 20;
end;
$function$;

grant execute on function public.ct_pickup_fare(uuid, uuid, uuid, numeric, integer) to public, authenticated, service_role;
