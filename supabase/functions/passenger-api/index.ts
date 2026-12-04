// B-ETA Passenger API Edge Function — v2.8.0
// v2.8.0 — Arrival times use the planned stop times of the route (trip_eta_plan): each stop carries its own eta_minutes, and a bus on a planned break reports live.break with the minutes left.
// v2.7.1 — Server errors (HTTP 500), and the quiet failures that hide buses from a search or blank the boardable stops, are reported to Sentry when the secret SENTRY_DSN is set.
// v2.9.0 - Operators whose passenger_visible switch is off are left out of the live bus list.
// Deploy to: hzmpncdygkeqvoszunfm
// Public-facing API for the passenger portal. Returns ONLY public bus data.
//
// v2.7 — Each bus now carries its operator (id, name, has_logo). The logo image
//        itself is served separately by GET /operator-logo/:operatorId so the
//        bus list stays small and the browser can cache the image.
// v2.6 — Stops now include fare_zone and fare_zone_distance_km so the
//        passenger map can group stops into operator-defined fare zones.
// v2.5 — Added vehicle_type and primary_colour to the JSON payload
//        so the passenger portal can display the correct vehicle icons.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import postgres from "https://esm.sh/postgres@3.4.4";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Max-Age": "86400",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};

// ============================================================
// Error reporting to Sentry (no SDK; one small HTTPS call per server error).
// Set the secret SENTRY_DSN to switch it on. Phone numbers and e-mail
// addresses are removed from the text before it leaves the function.
// ============================================================
const SENTRY_DSN = Deno.env.get("SENTRY_DSN") ?? "";
const SENTRY_ENV = Deno.env.get("SENTRY_ENVIRONMENT") ?? "production";
const FN_NAME = "passenger-api";
const FN_VERSION = "2.9.0";
let sentryWindowStart = 0;
let sentrySent = 0;

function scrubForSentry(s: string): string {
  return s
    .replace(/\+\d[\d\s\-()]{7,}\d/g, "[redacted-phone]")
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, "[redacted-email]");
}

function reportToSentry(
  message: string,
  error?: unknown,
  tags: Record<string, string> = {}
): void {
  if (!SENTRY_DSN) return;
  try {
    // at most 20 reports per minute per running copy, so an outage cannot flood Sentry
    const now = Date.now();
    if (now - sentryWindowStart > 60_000) {
      sentryWindowStart = now;
      sentrySent = 0;
    }
    if (sentrySent >= 20) return;
    sentrySent++;

    const dsn = new URL(SENTRY_DSN);
    const project = dsn.pathname.replace(/^\//, "");
    const endpoint =
      `${dsn.protocol}//${dsn.host}/api/${project}/store/?sentry_key=${dsn.username}&sentry_version=7`;
    const e = error as any;
    const event = {
      event_id: crypto.randomUUID().replace(/-/g, ""),
      timestamp: new Date().toISOString(),
      platform: "javascript",
      level: "error",
      logger: FN_NAME,
      server_name: FN_NAME,
      environment: SENTRY_ENV,
      release: `${FN_NAME}@${FN_VERSION}`,
      message: scrubForSentry(String(message ?? "Server error")).slice(0, 1000),
      tags: { function: FN_NAME, ...tags },
      extra: e?.stack ? { stack: scrubForSentry(String(e.stack)).slice(0, 4000) } : undefined,
    };
    const p = fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(event),
    }).catch(() => {});
    (globalThis as any).EdgeRuntime?.waitUntil?.(p);
  } catch {
    // reporting must never break a request
  }
}

const SUPABASE_DB_URL = Deno.env.get("SUPABASE_DB_URL") ?? "";

const sql = postgres(SUPABASE_DB_URL, {
  prepare: false,
  max: 5,
  idle_timeout: 20,
  connect_timeout: 15,
});

const locationSearchCache = new Map<
  string,
  { data: unknown | null; ts: number }
>();

interface StopShape {
  stop_id: string;
  name: string;
  reverse_geocoded_name: string | null;
  city: string | null;
  lat: number | null;
  lng: number | null;
  order: number;
  distance_from_origin_km: number | null;
  fare_zone: number | null;
  fare_zone_distance_km: number | null;
  boardable: boolean;
  dropoff_allowed: boolean;
  km_ahead?: number | null;
  eta_minutes?: number | null;
  unboardable_reason:
    | "bus_passed"
    | "too_close"
    | "destination"
    | "off_route"
    | "no_pickup"
    | null;
}

function attachStopEtas(stops: StopShape[], plan: any | null): StopShape[] {
  if (!plan || !Array.isArray(plan.stops)) return stops;
  const m = new Map<string, number | null>();
  for (const p of plan.stops) m.set(p.stop_id, p.passed ? null : p.eta_minutes ?? null);
  return stops.map((st) => ({ ...st, eta_minutes: m.get(st.stop_id) ?? null }));
}

interface PublicTrip {
  trip_id: string;
  trip_code: string | null;
  route: {
    route_id: string;
    name: string;
    origin: string | null;
    destination: string | null;
    stops: StopShape[];
  } | null;
  live: {
    latitude: number | null;
    longitude: number | null;
    speed_kph: number | null;
    heading: number | null;
    last_position_at: string | null;
    distance_remaining_km: number | null;
    eta_minutes: number | null;
    break: {
      stop_id: string;
      stop_name: string;
      planned_min: number;
      remaining_min: number;
    } | null;
  };
  vehicle: {
    registration_plate: string;
    capacity: number | null;
    vehicle_type: string | null;
    primary_colour: string | null;
      operator_id: string | null;
      operator_name: string | null;
      operator_has_logo: boolean | null;
    passenger_count: number;
  };
  status: string;
  segment_availability?: {
    seats_available: number;
    from_stop_id: string;
    to_stop_id: string;
  };
}

interface PublicRoute {
  route_id: string;
  name: string;
  origin: string | null;
  destination: string | null;
  polyline: [number, number][] | null;
}

interface PublicStopFull {
  id: string;
  name: string;
  city: string | null;
  lat: number;
  lng: number;
}

function ok(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function err(message: string, status = 400) {
  if (status >= 500) reportToSentry(message);
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

async function loadStopsForRouteWithBoardability(
  routeId: string,
  busLat: number | null,
  busLng: number | null,
  busSpeed: number | null
): Promise<StopShape[]> {
  const rows = await sql<
    {
      stop_id: string;
      name: string;
      reverse_geocoded_name: string | null;
      city: string | null;
      lat: number | null;
      lng: number | null;
      stop_order: number;
      distance_from_origin_km: number | null;
      fare_zone: number | null;
      fare_zone_distance_km: string | number | null;
      stop_frac: number | null;
      is_boarding: boolean;
      is_dropoff: boolean;
    }[]
  >`
    select
      s.id as stop_id,
      s.name,
      s.reverse_geocoded_name,
      s.city,
      s.lat,
      s.lng,
      rs.stop_order,
      rs.distance_from_origin_km,
      rs.fare_zone,
      rs.fare_zone_distance_km,
      coalesce(rs.is_boarding, true) as is_boarding,
      coalesce(rs.is_dropoff, true) as is_dropoff,
      case when rt.polyline_geom is not null and s.lat is not null and s.lng is not null
        then ST_LineLocatePoint(rt.polyline_geom, ST_SetSRID(ST_MakePoint(s.lng::numeric, s.lat::numeric), 4326))
        else null end as stop_frac
    from route_stops rs
    join routes rt on rt.id = rs.route_id
    join stops s on s.id = rs.stop_id
    where rs.route_id = ${routeId}::uuid
    order by rs.stop_order asc
  `;

  const routeInfo = await sql<
    { total_km: number | null }[]
  >`
    select
      case
        when r.polyline_geom is not null then
          ST_Length(r.polyline_geom::geography) / 1000
        else null
      end as total_km
    from routes r
    where r.id = ${routeId}::uuid
  `;
  const totalKm = routeInfo[0]?.total_km ?? null;

  let busDistanceKm: number | null = null;
  if (busLat != null && busLng != null && totalKm != null && totalKm > 0) {
    try {
      const busLocRows = await sql<
        { frac: number }[]
      >`
        select ST_LineLocatePoint(
          r.polyline_geom,
          ST_SetSRID(ST_MakePoint(${busLng}::numeric, ${busLat}::numeric), 4326)
        ) as frac
        from routes r
        where r.id = ${routeId}::uuid
          and r.polyline_geom is not null
      `;
      const frac = busLocRows[0]?.frac;
      if (frac != null) busDistanceKm = frac * totalKm;
    } catch (e: any) {
      reportToSentry(e?.message ?? "bus position on route failed", e, { step: "bus_distance" });
      busDistanceKm = null;
    }
  }

  const effectiveSpeed = busSpeed == null || busSpeed < 5 ? 60 : busSpeed;

  return rows.map((r, idx) => {
    const isLast = idx === rows.length - 1;
    // Stop position on the same polyline scale as the bus; falls back to the stored distance.
    const stopKm: number | null =
      r.stop_frac != null && totalKm != null ? Number(r.stop_frac) * totalKm : r.distance_from_origin_km;
    let boardable = true;
    let unboardable_reason: StopShape["unboardable_reason"] = null;

    if (r.distance_from_origin_km == null) {
      boardable = false;
      unboardable_reason = "off_route";
    } else if (isLast) {
      boardable = false;
      unboardable_reason = "destination";
    } else if (r.is_boarding === false) {
      boardable = false;
      unboardable_reason = "no_pickup";
    } else if (busDistanceKm != null) {
      if (busDistanceKm >= (stopKm as number)) {
        boardable = false;
        unboardable_reason = "bus_passed";
      } else {
        const kmAhead = (stopKm as number) - busDistanceKm;
        const eta = (kmAhead / effectiveSpeed) * 60;
        if (eta < 5) {
          boardable = false;
          unboardable_reason = "too_close";
        }
      }
    }

    return {
      stop_id: r.stop_id,
      name: r.name,
      reverse_geocoded_name: r.reverse_geocoded_name,
      city: r.city,
      lat: r.lat,
      lng: r.lng,
      order: r.stop_order,
      distance_from_origin_km: r.distance_from_origin_km,
      km_ahead:
        busDistanceKm != null && stopKm != null
          ? Math.round((Number(stopKm) - busDistanceKm) * 1000) / 1000
          : null,
      fare_zone: r.fare_zone != null ? Number(r.fare_zone) : null,
      fare_zone_distance_km:
        r.fare_zone_distance_km != null ? Number(r.fare_zone_distance_km) : null,
      boardable,
      dropoff_allowed: r.is_dropoff !== false,
      unboardable_reason,
    };
  });
}

async function resolveLocation(
  input: string
): Promise<{ lat: number; lng: number; display: string; source: string } | null> {
  const norm = input.trim().toLowerCase();
  if (norm.length < 2) return null;

  const stops = await sql<
    { id: string; name: string; lat: number | null; lng: number | null }[]
  >`
    select id, name, lat, lng
    from public.stops
    where lat is not null
      and lng is not null
      and (
        lower(name) = ${norm}
        or lower(reverse_geocoded_name) = ${norm}
        or lower(name) like ${"%" + norm + "%"}
        or lower(reverse_geocoded_name) like ${"%" + norm + "%"}
      )
    order by
      case when lower(name) = ${norm} then 0
           when lower(reverse_geocoded_name) = ${norm} then 1
           else 2 end
    limit 1
  `;

  if (stops.length > 0 && stops[0].lat != null && stops[0].lng != null) {
    return {
      lat: Number(stops[0].lat),
      lng: Number(stops[0].lng),
      display: stops[0].name,
      source: "stop_lookup",
    };
  }

  const apiKey = Deno.env.get("OPENCAGE_API_KEY");
  if (!apiKey) return null;

  try {
    const url = new URL("https://api.opencagedata.com/geocode/v1/json");
    url.searchParams.set("q", `${input}, Botswana`);
    url.searchParams.set("key", apiKey);
    url.searchParams.set("language", "en");
    url.searchParams.set("no_annotations", "1");
    url.searchParams.set("limit", "1");
    url.searchParams.set("countrycode", "bw");

    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), 4000);
    const res = await fetch(url.toString(), {
      signal: controller.signal,
      cache: "no-store",
    });
    clearTimeout(t);

    if (!res.ok) return null;

    const json = (await res.json()) as {
      results?: Array<{
        geometry?: { lat: number; lng: number };
        formatted?: string;
      }>;
    };

    const first = json.results?.[0];
    if (!first?.geometry) return null;

    return {
      lat: first.geometry.lat,
      lng: first.geometry.lng,
      display: first.formatted ?? input,
      source: "forward_geocode",
    };
  } catch {
    return null;
  }
}

async function fetchActiveTrips(opts: {
  from?: string;
  to?: string;
  fromLat?: number;
  fromLng?: number;
  toLat?: number;
  toLng?: number;
}): Promise<PublicTrip[]> {
  let fromCoord: { lat: number; lng: number; display: string } | null = null;
  let toCoord: { lat: number; lng: number; display: string } | null = null;

  if (opts.fromLat != null && opts.fromLng != null) {
    fromCoord = { lat: opts.fromLat, lng: opts.fromLng, display: "provided" };
  } else if (opts.from) {
    fromCoord = await resolveLocation(opts.from);
  }

  if (opts.toLat != null && opts.toLng != null) {
    toCoord = { lat: opts.toLat, lng: opts.toLng, display: "provided" };
  } else if (opts.to) {
    toCoord = await resolveLocation(opts.to);
  }

  const hasFromFilter = fromCoord != null;
  const hasSegmentFilter = fromCoord != null && toCoord != null;

  const trips = await sql<
    {
      trip_id: string;
      trip_code: string | null;
      status: string;
      route_id: string | null;
      vehicle_id: string | null;
      route_name: string | null;
      route_origin: string | null;
      route_destination: string | null;
      vehicle_plate: string | null;
      vehicle_capacity: number | null;
      vehicle_type: string | null;
      primary_colour: string | null;
      operator_id: string | null;
      operator_name: string | null;
      operator_has_logo: boolean | null;
      passenger_count: number | null;
      current_passenger_count: number | null;
      lat: number | null;
      lng: number | null;
      speed_kph: number | null;
      heading: number | null;
      last_position_at: string | null;
      distance_remaining_km: number | null;
      eta_minutes: number | null;
      eta_plan: any | null;
    }[]
  >`
    select
      t.id as trip_id,
      t.trip_code,
      t.status,
      t.route_id,
      t.vehicle_id,
      r.name as route_name,
      r.origin as route_origin,
      r.destination as route_destination,
      v.registration_plate as vehicle_plate,
      v.capacity as vehicle_capacity,
      v.vehicle_type as vehicle_type,
      v.primary_colour as primary_colour,
      v.operator_id as operator_id,
      o.name as operator_name,
      (o.settings is not null and coalesce(o.settings->>'logo', '') <> '') as operator_has_logo,
      t.passenger_count,
      t.current_passenger_count,
      vcs.latitude as lat,
      vcs.longitude as lng,
      vcs.speed_kph,
      vcs.heading,
      vcs.last_position_at,
      case
        when t.route_id is not null
             and vcs.latitude is not null
             and vcs.longitude is not null then
          public.remaining_distance_km(t.route_id, vcs.latitude, vcs.longitude)
        else null
      end as distance_remaining_km,
      (ep.plan->>'eta_minutes')::numeric as eta_minutes,
      ep.plan as eta_plan
    from trips t
    left join routes r on r.id = t.route_id
    left join vehicles v on v.id = t.vehicle_id
    left join operators o on o.id = v.operator_id
    left join vehicle_current_state vcs on vcs.vehicle_id = t.vehicle_id
    left join lateral (select case when t.route_id is not null and vcs.latitude is not null and vcs.longitude is not null then public.trip_eta_plan(t.id, t.route_id, vcs.latitude, vcs.longitude, vcs.speed_kph) else null end as plan) ep on true
    where t.status = 'IN_PROGRESS'
      AND coalesce(o.passenger_visible, true) = true
      AND vcs.latitude is not null
      AND vcs.longitude is not null
      AND vcs.last_position_at is not null
      AND vcs.last_position_at > now() - interval '5 minutes'
    order by t.scheduled_departure desc
  `;

  const out: PublicTrip[] = [];
  const stopsCache = new Map<string, StopShape[]>();

  for (const t of trips) {
    // ── SEARCH filter (lenient) ──
    if (hasSegmentFilter && t.route_id) {
      try {
        const check = await sql<
          { result: unknown }[]
        >`select public.is_segment_searchable(
          ${t.trip_id}::uuid,
          ${fromCoord!.lat}::numeric,
          ${fromCoord!.lng}::numeric,
          ${toCoord!.lat}::numeric,
          ${toCoord!.lng}::numeric
        ) as result`;

        const raw = check[0]?.result;
        const parsed =
          typeof raw === "string"
            ? JSON.parse(raw)
            : (raw as { searchable?: boolean; reason?: string } | null);

        if (!parsed || parsed.searchable !== true) continue;
      } catch (e) {
        console.error("[fetchActiveTrips] segment search error:", e);
        reportToSentry(e?.message ?? "segment search failed", e, { step: "is_segment_searchable" });
        continue;
      }
    } else if (hasFromFilter && t.route_id) {
      try {
        const check = await sql<
          { result: unknown }[]
        >`select public.is_stop_on_route_searchable(
          ${t.trip_id}::uuid,
          ${fromCoord!.lat}::numeric,
          ${fromCoord!.lng}::numeric
        ) as result`;

        const raw = check[0]?.result;
        const parsed =
          typeof raw === "string"
            ? JSON.parse(raw)
            : (raw as { searchable?: boolean; reason?: string } | null);

        if (!parsed || parsed.searchable !== true) continue;
      } catch (e) {
        console.error("[fetchActiveTrips] from-only search error:", e);
        reportToSentry(e?.message ?? "from-only search failed", e, { step: "is_stop_on_route_searchable" });
        continue;
      }
    }

    let stops: StopShape[] = [];
    if (t.route_id) {
      if (stopsCache.has(t.route_id)) {
        stops = stopsCache.get(t.route_id)!;
      } else {
        stops = await loadStopsForRouteWithBoardability(
          t.route_id,
          t.lat,
          t.lng,
          t.speed_kph
        );
        stopsCache.set(t.route_id, stops);
      }
    }

    const trip: PublicTrip = {
      trip_id: t.trip_id,
      trip_code: t.trip_code,
      route: t.route_id
        ? {
            route_id: t.route_id,
            name: t.route_name ?? "Unnamed route",
            origin: t.route_origin,
            destination: t.route_destination,
            stops: attachStopEtas(stops, t.eta_plan),
          }
        : null,
      live: {
        latitude: t.lat,
        longitude: t.lng,
        speed_kph: t.speed_kph,
        heading: t.heading,
        last_position_at: t.last_position_at,
        distance_remaining_km:
          t.distance_remaining_km != null
            ? Number(t.distance_remaining_km)
            : null,
        eta_minutes: t.eta_minutes != null ? Number(t.eta_minutes) : null,
        break: t.eta_plan?.break ?? null,
      },
      vehicle: {
        registration_plate: t.vehicle_plate ?? "—",
        capacity: t.vehicle_capacity,
        vehicle_type: t.vehicle_type ?? null,
        primary_colour: t.primary_colour ?? null,
        operator_id: t.operator_id ?? null,
        operator_name: t.operator_name ?? null,
        operator_has_logo: t.operator_has_logo === true,
        passenger_count: t.current_passenger_count ?? t.passenger_count ?? 0,
      },
      status: t.status,
    };

    if (hasSegmentFilter && t.route_id && stops.length > 0) {
      try {
        const fromStop = stops.filter((s) => s.unboardable_reason !== "no_pickup").reduce<StopShape | null>((best, s) => {
          if (s.lat == null || s.lng == null) return best;
          const d =
            Math.pow(s.lat - fromCoord!.lat, 2) +
            Math.pow(s.lng - fromCoord!.lng, 2);
          if (!best || best.lat == null) return s;
          const bd =
            Math.pow(best.lat - fromCoord!.lat, 2) +
            Math.pow((best.lng ?? 0) - fromCoord!.lng, 2);
          return d < bd ? s : best;
        }, null);

        const toStop = stops.filter((s) => s.dropoff_allowed !== false).reduce<StopShape | null>((best, s) => {
          if (s.lat == null || s.lng == null) return best;
          const d =
            Math.pow(s.lat - toCoord!.lat, 2) +
            Math.pow(s.lng - toCoord!.lng, 2);
          if (!best || best.lat == null) return s;
          const bd =
            Math.pow(best.lat - toCoord!.lat, 2) +
            Math.pow((best.lng ?? 0) - toCoord!.lng, 2);
          return d < bd ? s : best;
        }, null);

        if (fromStop && toStop && fromStop.stop_id !== toStop.stop_id) {
          const rows = await sql<
            { seats: number }[]
          >`select public.trip_pair_availability(${t.trip_id}::uuid, ${fromStop.stop_id}::uuid, ${toStop.stop_id}::uuid) as seats`;
          const seats = rows[0]?.seats ?? 0;
          trip.segment_availability = {
            seats_available: seats,
            from_stop_id: fromStop.stop_id,
            to_stop_id: toStop.stop_id,
          };
        }
      } catch (e) {
        console.error("[fetchActiveTrips] segment seats error:", e);
        reportToSentry(e?.message ?? "segment seats failed", e, { step: "segment_available_seats" });
      }
    }

    const cap = t.vehicle_capacity;
    const onboard = t.current_passenger_count ?? t.passenger_count ?? 0;
    if (cap != null && onboard >= cap && t.route_id) {
      try {
        const freeRows = await sql<{ ids: string[] | null }[]>`select public.trip_free_boarding_stops(${t.trip_id}::uuid)::text[] as ids`;
        (trip as any).free_boarding_stop_ids = freeRows[0]?.ids ?? [];
      } catch (e) {
        console.error("[fetchActiveTrips] free stops error:", e);
        reportToSentry(e?.message ?? "free stops failed", e, { step: "trip_free_boarding_stops" });
      }
    }

    out.push(trip);
  }

  return out;
}

serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "GET") {
    return err("Method not allowed", 405);
  }

  const url = new URL(req.url);
  let pathname = url.pathname
    .replace(/^\/functions\/v1\/passenger-api/, "")
    .replace(/^\/passenger-api/, "");
  if (!pathname.startsWith("/")) pathname = "/" + pathname;

  try {
    if (pathname === "/health" || pathname === "/") {
      return ok({
        status: "B-ETA Passenger API active",
        version: "2.7.1",
      });
    }

    if (pathname === "/active-buses") {
      const fromStr = url.searchParams.get("from") ?? undefined;
      const toStr = url.searchParams.get("to") ?? undefined;
      const fromLat = url.searchParams.get("fromLat");
      const fromLng = url.searchParams.get("fromLng");
      const toLat = url.searchParams.get("toLat");
      const toLng = url.searchParams.get("toLng");

      const buses = await fetchActiveTrips({
        from: fromStr,
        to: toStr,
        fromLat: fromLat != null ? Number(fromLat) : undefined,
        fromLng: fromLng != null ? Number(fromLng) : undefined,
        toLat: toLat != null ? Number(toLat) : undefined,
        toLng: toLng != null ? Number(toLng) : undefined,
      });
      return ok({ buses, count: buses.length });
    }

    const logoMatch = pathname.match(/^\/operator-logo\/([0-9a-fA-F-]{36})$/);
    if (logoMatch) {
      const rows = await sql<{ logo: string | null }[]>`
        select settings->>'logo' as logo
        from operators
        where id = ${logoMatch[1]}::uuid
        limit 1
      `;
      const dataUrl = rows[0]?.logo ?? "";
      const m = dataUrl.match(/^data:(image\/(?:png|jpeg));base64,(.+)$/);
      if (!m) return err("Logo not found", 404);
      // The logo lives at a fixed address, so make the browser re-check it on
      // every view (no-cache) and download it again only when its ETag changed.
      const digest = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(dataUrl));
      const hex = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
      const etag = `"${hex}"`;
      const logoHeaders = { ...corsHeaders, "Cache-Control": "public, no-cache", ETag: etag };
      const ifNoneMatch = req.headers.get("if-none-match") ?? "";
      if (ifNoneMatch.split(",").some((t) => t.trim().replace(/^W\//, "") === etag)) {
        return new Response(null, { status: 304, headers: logoHeaders });
      }
      const bin = atob(m[2]);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new Response(bytes, {
        status: 200,
        headers: { ...logoHeaders, "Content-Type": m[1] },
      });
    }

    const busMatch = pathname.match(/^\/buses\/([^/]+)$/);
    if (busMatch) {
      const tripId = busMatch[1];

      const rows = await sql<
        {
          trip_id: string;
          trip_code: string | null;
          status: string;
          route_id: string | null;
          vehicle_id: string | null;
          route_name: string | null;
          route_origin: string | null;
          route_destination: string | null;
          vehicle_plate: string | null;
          vehicle_capacity: number | null;
          vehicle_type: string | null;
          primary_colour: string | null;
      operator_id: string | null;
      operator_name: string | null;
      operator_has_logo: boolean | null;
          passenger_count: number | null;
          current_passenger_count: number | null;
          lat: number | null;
          lng: number | null;
          speed_kph: number | null;
          heading: number | null;
          last_position_at: string | null;
          distance_remaining_km: number | null;
          eta_minutes: number | null;
          eta_plan: any | null;
        }[]
      >`
        select
          t.id as trip_id,
          t.trip_code,
          t.status,
          t.route_id,
          t.vehicle_id,
          r.name as route_name,
          r.origin as route_origin,
          r.destination as route_destination,
          v.registration_plate as vehicle_plate,
          v.capacity as vehicle_capacity,
          v.vehicle_type as vehicle_type,
          v.primary_colour as primary_colour,
      v.operator_id as operator_id,
      o.name as operator_name,
      (o.settings is not null and coalesce(o.settings->>'logo', '') <> '') as operator_has_logo,
          t.passenger_count,
          t.current_passenger_count,
          vcs.latitude as lat,
          vcs.longitude as lng,
          vcs.speed_kph,
          vcs.heading,
          vcs.last_position_at,
          case
            when t.route_id is not null
                 and vcs.latitude is not null
                 and vcs.longitude is not null then
              public.remaining_distance_km(t.route_id, vcs.latitude, vcs.longitude)
            else null
          end as distance_remaining_km,
          (ep.plan->>'eta_minutes')::numeric as eta_minutes,
      ep.plan as eta_plan
        from trips t
        left join routes r on r.id = t.route_id
        left join vehicles v on v.id = t.vehicle_id
    left join operators o on o.id = v.operator_id
        left join vehicle_current_state vcs on vcs.vehicle_id = t.vehicle_id
    left join lateral (select case when t.route_id is not null and vcs.latitude is not null and vcs.longitude is not null then public.trip_eta_plan(t.id, t.route_id, vcs.latitude, vcs.longitude, vcs.speed_kph) else null end as plan) ep on true
        where t.id = ${tripId}::uuid
          and t.status = 'IN_PROGRESS'
        limit 1
      `;

      if (rows.length === 0) {
        return err("Bus not found or not active", 404);
      }

      const t = rows[0];
      const stops = t.route_id
        ? await loadStopsForRouteWithBoardability(
            t.route_id,
            t.lat,
            t.lng,
            t.speed_kph
          )
        : [];

      const trip: PublicTrip = {
        trip_id: t.trip_id,
        trip_code: t.trip_code,
        route: t.route_id
          ? {
              route_id: t.route_id,
              name: t.route_name ?? "Unnamed route",
              origin: t.route_origin,
              destination: t.route_destination,
              stops: attachStopEtas(stops, t.eta_plan),
            }
          : null,
        live: {
          latitude: t.lat,
          longitude: t.lng,
          speed_kph: t.speed_kph,
          heading: t.heading,
          last_position_at: t.last_position_at,
          distance_remaining_km:
            t.distance_remaining_km != null
              ? Number(t.distance_remaining_km)
              : null,
          eta_minutes: t.eta_minutes != null ? Number(t.eta_minutes) : null,
          break: t.eta_plan?.break ?? null,
        },
        vehicle: {
          registration_plate: t.vehicle_plate ?? "—",
          capacity: t.vehicle_capacity,
          vehicle_type: t.vehicle_type ?? null,
          primary_colour: t.primary_colour ?? null,
        operator_id: t.operator_id ?? null,
        operator_name: t.operator_name ?? null,
        operator_has_logo: t.operator_has_logo === true,
          passenger_count: t.current_passenger_count ?? t.passenger_count ?? 0,
        },
        status: t.status,
      };

      return ok(trip);
    }

    if (pathname === "/routes-with-polylines") {
      const rows = await sql<
        {
          route_id: string;
          name: string;
          origin: string | null;
          destination: string | null;
          polyline: string | null;
        }[]
      >`
        select
          id as route_id,
          name,
          origin,
          destination,
          polyline
        from routes
        where is_active = true
          and polyline is not null
        order by name asc
      `;

      const result: PublicRoute[] = rows.map((r) => {
        let parsed: [number, number][] | null = null;
        try {
          if (r.polyline) {
            parsed = JSON.parse(r.polyline) as [number, number][];
          }
        } catch {
          parsed = null;
        }
        return {
          route_id: r.route_id,
          name: r.name,
          origin: r.origin,
          destination: r.destination,
          polyline: parsed,
        };
      });

      return ok({ routes: result, count: result.length });
    }

    if (pathname === "/routes") {
      const rows = await sql<
        {
          id: string;
          name: string;
          origin: string | null;
          destination: string | null;
          distance_km: number | null;
          estimated_duration_min: number | null;
        }[]
      >`
        select id, name, origin, destination, distance_km, estimated_duration_min
        from routes
        where is_active = true
        order by name asc
      `;
      return ok(rows);
    }

    if (pathname === "/geocode") {
      const q = url.searchParams.get("q");
      if (!q || q.trim().length < 2) {
        return err("Missing or too-short query parameter: q");
      }

      const apiKey = Deno.env.get("OPENCAGE_API_KEY");
      if (!apiKey) {
        return err("Geocoding not configured", 500);
      }

      try {
        const geocodeUrl = new URL(
          "https://api.opencagedata.com/geocode/v1/json"
        );
        geocodeUrl.searchParams.set("q", q.trim());
        geocodeUrl.searchParams.set("key", apiKey);
        geocodeUrl.searchParams.set("language", "en");
        geocodeUrl.searchParams.set("no_annotations", "1");
        geocodeUrl.searchParams.set("limit", "1");
        geocodeUrl.searchParams.set("countrycode", "bw");

        const controller = new AbortController();
        const t = setTimeout(() => controller.abort(), 4000);

        const res = await fetch(geocodeUrl.toString(), {
          signal: controller.signal,
          cache: "no-store",
        });
        clearTimeout(t);

        if (!res.ok) {
          return err(`OpenCage ${res.status}`, 502);
        }

        const json = (await res.json()) as {
          results?: Array<{
            geometry?: { lat: number; lng: number };
            formatted?: string;
            components?: Record<string, string>;
          }>;
        };

        const first = json.results?.[0];
        if (!first?.geometry) {
          return ok({ found: false, query: q });
        }

        const c = first.components ?? {};
        const displayName =
          [c.city ?? c.town ?? c.village ?? c.county ?? c.state, c.country]
            .filter(Boolean)
            .join(", ") ||
          first.formatted ||
          q;

        return ok({
          found: true,
          query: q,
          lat: first.geometry.lat,
          lng: first.geometry.lng,
          display_name: displayName,
          components: c,
        });
      } catch (e: any) {
        return err(e?.message ?? "Geocode failed", 500);
      }
    }

    if (pathname === "/locations/search") {
      const q = url.searchParams.get("q");
      if (!q || q.trim().length < 2) {
        return err("Missing or too-short query parameter: q");
      }

      const norm = q.trim().toLowerCase();

      const cached = locationSearchCache.get(norm);
      const now = Date.now();
      if (cached && cached.data && now - cached.ts < 24 * 60 * 60 * 1000) {
        return ok(cached.data);
      }

      try {
        const stopRows = await sql<
          {
            id: string;
            name: string;
            reverse_geocoded_name: string | null;
            city: string | null;
            lat: number | null;
            lng: number | null;
          }[]
        >`
          select id, name, reverse_geocoded_name, city, lat, lng
          from public.stops
          where lat is not null
            and lng is not null
            and (
              lower(name) like ${"%" + norm + "%"}
              or lower(reverse_geocoded_name) like ${"%" + norm + "%"}
              or lower(city) like ${"%" + norm + "%"}
            )
          order by
            case when lower(name) = ${norm} then 0
                 when lower(name) like ${norm + "%"} then 1
                 else 2 end,
            name asc
          limit 8
        `;

        const stopResults = stopRows.map((r) => ({
          name: r.name,
          region: r.city ?? null,
          lat: r.lat,
          lng: r.lng,
          source: "stop_lookup" as const,
        }));

        let geocodeResults: Array<{
          name: string;
          region: string | null;
          lat: number;
          lng: number;
          source: "forward_geocode";
        }> = [];

        if (stopResults.length < 3) {
          const apiKey = Deno.env.get("OPENCAGE_API_KEY");
          if (apiKey) {
            try {
              const gurl = new URL(
                "https://api.opencagedata.com/geocode/v1/json"
              );
              gurl.searchParams.set("q", `${q}, Botswana`);
              gurl.searchParams.set("key", apiKey);
              gurl.searchParams.set("language", "en");
              gurl.searchParams.set("no_annotations", "1");
              gurl.searchParams.set("limit", "5");
              gurl.searchParams.set("countrycode", "bw");

              const controller = new AbortController();
              const t = setTimeout(() => controller.abort(), 4000);

              const res = await fetch(gurl.toString(), {
                signal: controller.signal,
                cache: "no-store",
              });
              clearTimeout(t);

              if (res.ok) {
                const json = (await res.json()) as {
                  results?: Array<{
                    geometry?: { lat: number; lng: number };
                    formatted?: string;
                    components?: Record<string, string>;
                  }>;
                };

                geocodeResults = (json.results ?? [])
                  .filter((r) => r.geometry)
                                    .map((r) => {
                    const c = r.components ?? {};
                    const primary =
                      c.village ??
                      c.town ??
                      c.city ??
                      c.suburb ??
                      c.county ??
                      r.formatted?.split(",")[0]?.trim() ??
                      q;
                    const region = c.county ?? c.state ?? null;
                    const type = (c._type ?? "").toLowerCase();
                    const isCountry =
                      type === "country" ||
                      primary.trim().toLowerCase() === "botswana";
                    return {
                      name: primary,
                      region,
                      lat: r.geometry!.lat,
                      lng: r.geometry!.lng,
                      source: "forward_geocode" as const,
                      __isCountry: isCountry,
                    };
                  })
                  .filter((r) => !r.__isCountry)
                  .map(({ __isCountry, ...rest }) => rest)
                  .filter(
                    (r, i, arr) =>
                      arr.findIndex(
                        (x) => x.name.toLowerCase() === r.name.toLowerCase()
                      ) === i
                  );
              }
            } catch {
              // non-fatal
            }
          }
        }

        const seen = new Set<string>();
        const merged = [...stopResults, ...geocodeResults].filter((loc) => {
          const key = loc.name.toLowerCase();
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });

        const payload = { locations: merged, count: merged.length };
        locationSearchCache.set(norm, { data: payload, ts: now });

        return ok(payload);
      } catch (e: any) {
        return err(e?.message ?? "Search failed", 500);
      }
    }

    if (pathname === "/stops") {
      const rows = await sql<
        {
          id: string;
          name: string;
          city: string | null;
          lat: number | null;
          lng: number | null;
        }[]
      >`
        select id, name, city, lat, lng
        from stops
        where is_public = true
          and lat is not null
          and lng is not null
        order by name asc
      `;
      const result: PublicStopFull[] = rows.map((r) => ({
        id: r.id,
        name: r.name,
        city: r.city,
        lat: r.lat as number,
        lng: r.lng as number,
      }));
      return ok({ stops: result, count: result.length });
    }

    return err("Not found", 404);
  } catch (e: any) {
    reportToSentry(e?.message ?? "Internal Server Error", e, { path: pathname });
    return new Response(
      JSON.stringify({
        error: e?.message ?? "Internal Server Error",
      }),
      {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  }
});