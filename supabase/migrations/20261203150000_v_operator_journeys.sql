-- v_operator_journeys: one row per passenger journey (a group booking is expanded to one row per person).
-- Captured from the live database on 2026-12-03 so the view is under version control.
-- Sources: booked journeys (booking_handoffs), walk-ups (pickup_notifications), and
-- passengers on trips that ended early (counted as journeys to the stop reached).
-- security_invoker = true so the caller's row-level security applies.
-- Depends on objects defined elsewhere (not in this repo yet): ct_pickup_fare(), trips.completion_reason,
-- pickup_notifications.disruption_flag, route_stops.fare_zone, route_stops.fare_zone_distance_km.

create or replace view public.v_operator_journeys
with (security_invoker = true) as
WITH booked AS (
         SELECT bh.id AS journey_id,
            bh.operator_id,
            bh.trip_id,
            bh.vehicle_id,
            bh.driver_id,
            bh.from_stop_id,
            bh.to_stop_id,
            bh.booking_reference,
            bh.passenger_name,
            bh.passenger_phone,
            bh.accepted_at,
            bh.picked_up_at AS boarded_at,
            bh.completed_at AS alighted_at,
            bh.status::text AS handoff_status,
            'booked'::text AS source,
            bh.fare_bwp AS recorded_fare_bwp,
            false AS ended_early,
            GREATEST(COALESCE(( SELECT max(pp.passenger_count) AS max
                   FROM pickup_notifications pp
                  WHERE pp.handoff_id = bh.id), bh.reserved_seats, bh.requested_seats, 1), 1) AS party_size,
            0::numeric AS board_offset_km
           FROM booking_handoffs bh
          WHERE bh.status = ANY (ARRAY['PICKED_UP'::handoff_status, 'COMPLETED'::handoff_status])
        UNION ALL
         SELECT pn.id AS journey_id,
            pn.operator_id,
            pn.trip_id,
            pn.vehicle_id,
            pn.driver_id,
            pn.from_stop_id,
            pn.to_stop_id,
            pn.booking_reference,
            pn.passenger_name,
            pn.passenger_phone,
            NULL::timestamp with time zone AS accepted_at,
            pn.picked_up_at AS boarded_at,
            pn.alighted_at,
            pn.status::text AS handoff_status,
            'walkup'::text AS source,
            NULL::numeric AS recorded_fare_bwp,
            false AS ended_early,
            GREATEST(COALESCE(pn.passenger_count, 1), 1) AS party_size,
            COALESCE(pn.boarded_km_past, 0::numeric) AS board_offset_km
           FROM pickup_notifications pn
          WHERE pn.is_walkup = true AND (pn.status = ANY (ARRAY['PICKED_UP'::pickup_status, 'DROPPED_OFF'::pickup_status]))
        UNION ALL
         SELECT pn.id AS journey_id,
            pn.operator_id,
            pn.trip_id,
            pn.vehicle_id,
            pn.driver_id,
            pn.from_stop_id,
            COALESCE(pn.alighted_stop_id, pn.to_stop_id) AS to_stop_id,
            pn.booking_reference,
            pn.passenger_name,
            pn.passenger_phone,
            NULL::timestamp with time zone AS accepted_at,
            pn.picked_up_at AS boarded_at,
            COALESCE(tt.ended_at, pn.updated_at) AS alighted_at,
            'DROPPED_OFF'::text AS handoff_status,
                CASE
                    WHEN pn.is_walkup THEN 'walkup'::text
                    ELSE 'booked'::text
                END AS source,
            NULL::numeric AS recorded_fare_bwp,
            true AS ended_early,
            GREATEST(COALESCE(pn.passenger_count, 1), 1) AS party_size,
                CASE
                    WHEN pn.is_walkup THEN COALESCE(pn.boarded_km_past, 0::numeric)
                    ELSE 0::numeric
                END AS board_offset_km
           FROM pickup_notifications pn
             JOIN trips tt ON tt.id = pn.trip_id
          WHERE pn.status::text = 'CANCELLED'::text AND COALESCE(pn.disruption_flag, false) AND pn.picked_up_at IS NOT NULL AND pn.alighted_at IS NULL AND tt.completion_reason = 'ENDED_EARLY'::text AND NOT (EXISTS ( SELECT 1
                   FROM booking_handoffs bh2
                  WHERE pn.booking_reference IS NOT NULL AND bh2.trip_id = pn.trip_id AND bh2.booking_reference = pn.booking_reference AND (bh2.status = ANY (ARRAY['PICKED_UP'::handoff_status, 'COMPLETED'::handoff_status]))))
        ), priced AS (
         SELECT b.journey_id,
            b.operator_id,
            b.trip_id,
            b.vehicle_id,
            b.driver_id,
            b.from_stop_id,
            b.to_stop_id,
            b.booking_reference,
            b.passenger_name,
            b.passenger_phone,
            b.accepted_at,
            b.boarded_at,
            b.alighted_at,
            b.handoff_status,
            b.source,
            b.recorded_fare_bwp,
            b.ended_early,
            b.party_size,
            b.board_offset_km,
                CASE
                    WHEN b.ended_early THEN ct_pickup_fare(b.trip_id, b.from_stop_id, b.to_stop_id, b.board_offset_km, b.party_size)
                    ELSE COALESCE(b.recorded_fare_bwp, ct_pickup_fare(b.trip_id, b.from_stop_id, b.to_stop_id, b.board_offset_km, b.party_size))
                END AS group_fare
           FROM booked b
        )
 SELECT
        CASE
            WHEN g.n = 1 THEN j.journey_id
            ELSE md5((j.journey_id::text || ':'::text) || g.n::text)::uuid
        END AS journey_id,
    j.operator_id,
    j.trip_id,
    t.trip_code,
    t.route_id,
    r.code AS route_code,
    r.name AS route_name,
    r.origin AS route_origin,
    r.destination AS route_destination,
    r.distance_km AS route_distance_km,
    j.vehicle_id,
    v.registration_plate AS vehicle_registration,
    j.driver_id,
    d.full_name AS driver_name,
    j.source,
    j.booking_reference,
    j.passenger_name,
    j.passenger_phone,
    j.from_stop_id,
    fs.name AS from_stop_name,
    rs_from.fare_zone AS from_fare_zone,
    COALESCE(rs_from.fare_zone_distance_km, rs_from.distance_from_origin_km) AS from_fare_distance_km,
    j.to_stop_id,
    ts.name AS to_stop_name,
    rs_to.fare_zone AS to_fare_zone,
    COALESCE(rs_to.fare_zone_distance_km, rs_to.distance_from_origin_km) AS to_fare_distance_km,
        CASE
            WHEN COALESCE(rs_from.fare_zone_distance_km, rs_from.distance_from_origin_km) IS NOT NULL AND COALESCE(rs_to.fare_zone_distance_km, rs_to.distance_from_origin_km) IS NOT NULL AND COALESCE(rs_to.fare_zone_distance_km, rs_to.distance_from_origin_km) >= COALESCE(rs_from.fare_zone_distance_km, rs_from.distance_from_origin_km) THEN GREATEST(0::numeric, COALESCE(rs_to.fare_zone_distance_km, rs_to.distance_from_origin_km) - COALESCE(rs_from.fare_zone_distance_km, rs_from.distance_from_origin_km) - j.board_offset_km)
            ELSE NULL::numeric
        END AS segment_km,
    j.boarded_at,
    j.alighted_at,
    j.handoff_status,
    round(j.recorded_fare_bwp / j.party_size::numeric, 2) AS recorded_fare_bwp,
    j.ended_early,
    j.party_size,
        CASE
            WHEN j.group_fare IS NULL THEN NULL::numeric
            WHEN g.n < j.party_size THEN round(j.group_fare / j.party_size::numeric, 2)
            ELSE round(j.group_fare - round(j.group_fare / j.party_size::numeric, 2) * (j.party_size - 1)::numeric, 2)
        END AS fare_bwp
   FROM priced j
     CROSS JOIN LATERAL generate_series(1, j.party_size) g(n)
     JOIN trips t ON t.id = j.trip_id
     LEFT JOIN routes r ON r.id = t.route_id AND r.deleted_at IS NULL
     LEFT JOIN vehicles v ON v.id = j.vehicle_id
     LEFT JOIN drivers d ON d.id = j.driver_id
     LEFT JOIN stops fs ON fs.id = j.from_stop_id
     LEFT JOIN stops ts ON ts.id = j.to_stop_id
     LEFT JOIN route_stops rs_from ON rs_from.route_id = t.route_id AND rs_from.stop_id = j.from_stop_id
     LEFT JOIN route_stops rs_to ON rs_to.route_id = t.route_id AND rs_to.stop_id = j.to_stop_id;

revoke all on public.v_operator_journeys from anon;
grant select on public.v_operator_journeys to authenticated;
