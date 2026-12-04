// B-ETA Passenger Booking API v1.5.0
// v1.5.0 (also): server errors (HTTP 500) are reported to Sentry when the secret SENTRY_DSN is set.
// v1.5.0: POST /booking/find looks a booking up from a new device. It needs the booking reference AND the full phone number used to book; a wrong pair looks exactly like an unknown reference and counts toward the rate limit.
// v1.4.0: SECURITY. Ticket lookup hides driver id and masks the phone; /booking/recover needs the device anonymous_id and returns only live bookings; wrong-reference guessing is rate limited (20 misses per 10 minutes per visitor, then 15 minutes blocked).
// v1.3.1: GET /booking/status also returns operator_name, vehicle_registration, vehicle_description.
// Public-facing passenger booking endpoints. No auth required.
//
// Endpoints:
//   POST /booking/request  - request a seat (supports seat_ids)
//   POST /booking/cancel   - cancel a booking
//   GET  /booking/status   - get booking details by reference
//   POST /booking/recover  - find bookings by phone (same device only)
//   POST /booking/find     - find a booking by reference + phone (any device)
//   GET  /health           - health check

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import postgres from "https://esm.sh/postgres@3.4.4";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, {
  prepare: false,
});

const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
);

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Max-Age": "86400",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};


// ============================================================
// Error reporting to Sentry (no SDK; one small HTTPS call per server error).
// Set the secret SENTRY_DSN to switch it on. Phone numbers and e-mail
// addresses are removed from the text before it leaves the function.
// ============================================================
const SENTRY_DSN = Deno.env.get("SENTRY_DSN") ?? "";
const SENTRY_ENV = Deno.env.get("SENTRY_ENVIRONMENT") ?? "production";
const FN_NAME = "passenger-booking-api";
const FN_VERSION = "1.5.0";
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

function ok(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function err(message: string, status = 400, extra?: unknown, report = true) {
  if (status >= 500 && report) reportToSentry(message);
  // Server errors can carry raw database or runtime text. It is logged above, never sent to the client.
  const clientMessage = status >= 500 ? "Something went wrong. Please try again." : message;
  return new Response(
    JSON.stringify({ success: false, error: clientMessage, ...(extra as object) }),
    {
      status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    }
  );
}

async function parseJsonBody(req: Request): Promise<any | null> {
  try {
    return await req.json();
  } catch {
    return null;
  }
}

// ---------------------------- Route handlers ----------------------------

async function handleHealth(): Promise<Response> {
  return ok({
    status: "B-ETA Passenger Booking API active",
    version: "1.5.0",
    timestamp: new Date().toISOString(),
  });
}

async function handleRequest(body: any): Promise<Response> {
  const seats = Number(body.requested_seats ?? 1);
  const seatIds = Array.isArray(body.seat_ids) ? body.seat_ids : null;

  if (
    !body.trip_id ||
    !body.from_stop_id ||
    !body.to_stop_id ||
    !body.anonymous_id
  ) {
    return err(
      "Missing required fields: trip_id, from_stop_id, to_stop_id, anonymous_id"
    );
  }

  try {
    const { data, error } = await supabase.rpc("request_booking", {
      p_trip_id: body.trip_id,
      p_from_stop_id: body.from_stop_id,
      p_to_stop_id: body.to_stop_id,
      p_requested_seats: seats,
      p_user_id: body.user_id ?? null,
      p_anonymous_id: body.anonymous_id,
      p_passenger_name: body.passenger_name ?? null,
      p_passenger_phone: body.passenger_phone ?? null,
      p_preferred_seat: body.preferred_seat ?? null,
      p_seat_ids: seatIds,
    });

    if (error) {
      if (error.code === "P0001") {
        return err("One or more selected seats are already taken.", 409);
      }
      if (error.code === "P0002") return err("Trip not found.", 404);
      if (error.code === "P0003") return err("Invalid seat selection.", 400);
      return err(error.message, 500);
    }

    if (!data?.success) {
      return err(data?.error ?? "Booking request failed", 400, data ?? {});
    }

    return ok(data, 201);
  } catch (e: any) {
    return err(e?.message ?? "Internal error", 500);
  }
}

async function handleCancel(body: any): Promise<Response> {
  if (!body.handoff_id) {
    return err("Missing required field: handoff_id");
  }

  try {
    const rows = await sql`
      select public.cancel_booking(
        ${body.handoff_id}::uuid,
        ${body.user_id ?? null}::uuid,
        ${body.anonymous_id ?? null}::text
      ) as result
    `;

    const result = rows[0]?.result;
    if (!result) return err("No result from cancel_booking", 500);

    if (!result.success) {
      return err(result.error ?? "Cancel failed", 400, result);
    }

    return ok(result);
  } catch (e: any) {
    return err(e?.message ?? "Internal error", 500);
  }
}

const MISS_LIMIT = 20;
const MISS_WINDOW_MIN = 10;

function clientKey(req: Request): string {
  const h = req.headers;
  const ip =
    h.get("cf-connecting-ip") ||
    (h.get("x-forwarded-for") || "").split(",")[0].trim() ||
    h.get("x-real-ip") ||
    "unknown";
  return ip.slice(0, 64);
}

async function tooManyMisses(key: string): Promise<boolean> {
  try {
    const r = await sql`
      select count(*)::int as n from public.lookup_misses
      where client_key = ${key} and at > now() - (${MISS_WINDOW_MIN} || ' minutes')::interval`;
    return (r[0]?.n ?? 0) >= MISS_LIMIT;
  } catch (e) {
    console.error("[rate-limit] check failed (allowing):", e);
    return false; // never block honest passengers because the limiter itself failed
  }
}

async function recordMiss(key: string): Promise<void> {
  try {
    await sql`insert into public.lookup_misses (client_key) values (${key})`;
    if (Math.random() < 0.02) {
      await sql`delete from public.lookup_misses where at < now() - interval '1 hour'`;
    }
  } catch (e) {
    console.error("[rate-limit] record failed:", e);
  }
}

function lastEightDigits(v: unknown): string {
  return String(v ?? "").replace(/\D/g, "").slice(-8);
}

async function handleStatus(url: URL, req: Request): Promise<Response> {
  const reference = url.searchParams.get("reference");
  if (!reference) return err("Missing query parameter: reference");
  return await lookupBooking(reference, req, null);
}

async function handleFind(body: any, req: Request): Promise<Response> {
  const reference = String(body?.reference ?? "").trim();
  const phone = lastEightDigits(body?.passenger_phone);
  if (!reference || phone.length !== 8) {
    return err("Enter the booking reference and the 8-digit phone number used to book.");
  }
  return await lookupBooking(reference, req, phone);
}

async function lookupBooking(
  reference: string,
  req: Request,
  phone: string | null
): Promise<Response> {
  const key = clientKey(req);
  if (await tooManyMisses(key)) {
    return err("Too many unknown booking references. Please wait a few minutes and try again.", 429);
  }

  try {
    const rows = await sql`
      select
        h.id as handoff_id,
        h.trip_id,
        h.booking_reference,
        h.status as handoff_status,
        h.booking_pin,
        h.passenger_name,
        h.passenger_phone,
        h.requested_seats,
        h.from_stop_id,
        h.to_stop_id,
        fs.name as from_stop_name,
        ts.name as to_stop_name,
        h.created_at,
        h.expires_at,
        h.accepted_at,
        h.picked_up_at,
        (select array_agg(vs.seat_number order by vs.row_number, vs.column_number)
           from booking_seats bs
           join vehicle_seats vs on vs.id = bs.seat_id
          where bs.booking_id = h.id) as seat_numbers,
        p.id as pickup_id,
        p.status as pickup_status,
        p.missed_reason as pickup_missed_reason,
        p.disruption_flag as pickup_disruption_flag,
        t.trip_code,
        t.status as trip_status,
        t.operator_id,
        t.vehicle_id,
        r.name as route_name,
        r.origin as route_origin,
        r.destination as route_destination,
        public.route_segment_fare(t.route_id, h.from_stop_id, h.to_stop_id) as fare_per_seat
      from booking_handoffs h
      left join stops fs on fs.id = h.from_stop_id
      left join stops ts on ts.id = h.to_stop_id
      left join pickup_notifications p on p.handoff_id = h.id
      left join trips t on t.id = h.trip_id
      left join routes r on r.id = t.route_id
      where h.booking_reference = ${reference}
      limit 1
    `;

    if (rows.length === 0) {
      await recordMiss(key);
      return err("Booking not found", 404);
    }

    const booking: any = rows[0];
    // Pre-trip seats are kept on the pre-trip record once the passenger has boarded.
    if (!booking.seat_numbers || booking.seat_numbers.length === 0) {
      try {
        const pb = await sql`
          select seat_numbers from pretrip_bookings
          where handoff_id = ${booking.handoff_id}::uuid limit 1
        `;
        if (pb[0]?.seat_numbers) booking.seat_numbers = pb[0].seat_numbers;
      } catch (e) {
        console.error("[booking/status] pre-trip seat lookup failed:", e);
      }
    }

    // A lookup from a new device must also prove the phone number. A wrong
    // number is answered exactly like an unknown reference.
    if (phone !== null && lastEightDigits(booking.passenger_phone) !== phone) {
      await recordMiss(key);
      return err("Booking not found", 404);
    }

    // Bus and operator shown on the ticket. Looked up separately, so the
    // ticket still loads if either lookup fails.
    try {
      if (booking.vehicle_id) {
        const v = await sql`
          select registration_plate, make, model
          from vehicles where id = ${booking.vehicle_id}::uuid limit 1
        `;
        booking.vehicle_registration = v[0]?.registration_plate ?? null;
        booking.vehicle_description =
          [v[0]?.make, v[0]?.model].filter(Boolean).join(" ") || null;
      }
    } catch (e) {
      console.error("[booking/status] vehicle lookup failed:", e);
    }
    try {
      if (booking.operator_id) {
        const o = await sql`
          select coalesce(
            to_jsonb(o)->>'name',
            to_jsonb(o)->>'company_name',
            to_jsonb(o)->>'display_name',
            to_jsonb(o)->>'trading_name'
          ) as name
          from operators o where o.id = ${booking.operator_id}::uuid limit 1
        `;
        booking.operator_name = o[0]?.name ?? null;
      }
    } catch (e) {
      console.error("[booking/status] operator lookup failed:", e);
    }
    // internal ids are not needed by the passenger app
    delete booking.operator_id;
    delete booking.vehicle_id;
    // the ticket page only needs a masked phone (last 3 digits)
    if (booking.passenger_phone) {
      const ph = String(booking.passenger_phone);
      booking.passenger_phone = ph.length > 3 ? "*".repeat(ph.length - 3) + ph.slice(-3) : "***";
    }

    return ok({ success: true, booking });
  } catch (e: any) {
    return err(e?.message ?? "Internal error", 500);
  }
}

async function handleRecover(body: any): Promise<Response> {
  // The caller must prove it is the device that made the booking: the random
  // anonymous_id held only by that browser. A phone number alone is not enough.
  if (!body.passenger_phone || !body.anonymous_id) {
    return err("Missing required fields: passenger_phone, anonymous_id");
  }

  try {
    const rows = await sql`
      select
        h.id as handoff_id,
        h.booking_reference,
        h.status as handoff_status,
        h.booking_pin,
        h.passenger_name,
        h.requested_seats,
        h.from_stop_id,
        h.to_stop_id,
        fs.name as from_stop_name,
        ts.name as to_stop_name,
        h.created_at,
        h.expires_at,
        p.id as pickup_id,
        p.status as pickup_status,
        p.missed_reason as pickup_missed_reason,
        p.disruption_flag as pickup_disruption_flag,
        t.trip_code,
        r.origin as route_origin,
        r.destination as route_destination,
        public.route_segment_fare(t.route_id, h.from_stop_id, h.to_stop_id) as fare_per_seat
      from booking_handoffs h
      left join stops fs on fs.id = h.from_stop_id
      left join stops ts on ts.id = h.to_stop_id
      left join pickup_notifications p on p.handoff_id = h.id
      left join trips t on t.id = h.trip_id
      left join routes r on r.id = t.route_id
      where h.passenger_phone = ${body.passenger_phone}
        and to_jsonb(h)->>'anonymous_id' = ${String(body.anonymous_id)}
        and (h.status = 'ACCEPTED' or (h.status = 'PENDING' and h.expires_at > now()))
      order by h.created_at desc
      limit 3
    `;

    return ok({ success: true, bookings: rows, count: rows.length });
  } catch (e: any) {
    return err(e?.message ?? "Internal error", 500);
  }
}

// "Did you board the bus?" question opened when a passenger who checked in was left at a stop.
async function handleReleaseCase(body: any): Promise<Response> {
  const reference = String(body?.reference ?? "").trim();
  const anonId = String(body?.anonymous_id ?? "");
  if (!reference || reference.length > 40 || !anonId || anonId.length > 100) return err("Missing booking details.");
  try {
    const rows = await sql`select public.get_release_case(${reference}::text, ${anonId}::text) as result`;
    return ok(rows[0]?.result ?? { open: false });
  } catch (e: any) {
    return err(e?.message ?? "Internal error", 500);
  }
}

async function handleReleaseAnswer(body: any): Promise<Response> {
  const reference = String(body?.reference ?? "").trim();
  const anonId = String(body?.anonymous_id ?? "");
  if (!reference || reference.length > 40 || !anonId || anonId.length > 100 || typeof body?.boarded !== "boolean") {
    return err("Missing booking details.");
  }
  const boarded = body.boarded === true;
  try {
    const rows = await sql`select public.answer_release_case(${reference}::text, ${anonId}::text, ${boarded}::boolean) as result`;
    const result = rows[0]?.result;
    if (!result) return err("No result", 500);
    if (!result.success) return err(result.error ?? "Could not record the answer", 400, result);
    return ok(result);
  } catch (e: any) {
    return err(e?.message ?? "Internal error", 500);
  }
}
// Passenger "I'm here" check-in: one time-stamped location reading, stored as evidence for disputes.
async function handleCheckin(body: any): Promise<Response> {
  const reference = String(body?.reference ?? "").trim();
  const anonId = String(body?.anonymous_id ?? "");
  const lat = Number(body?.lat);
  const lng = Number(body?.lng);
  const acc =
    body?.accuracy_m === null || body?.accuracy_m === undefined || !Number.isFinite(Number(body.accuracy_m))
      ? null
      : Number(body.accuracy_m);
  if (
    !reference || reference.length > 40 || !anonId || anonId.length > 100 ||
    !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180
  ) {
    return err("Missing or invalid check-in details.");
  }
  const deviceTime = typeof body?.device_time === "string" ? body.device_time : null;
  try {
    const rows = await sql`
      select public.record_passenger_checkin(
        ${reference}::text, ${anonId}::text, ${lat}::double precision, ${lng}::double precision,
        ${acc}::double precision, ${deviceTime}::timestamptz
      ) as result
    `;
    const result = rows[0]?.result;
    if (!result) return err("No result from check-in", 500);
    if (!result.success) return err(result.error ?? "Check-in failed", 400, result);
    return ok(result);
  } catch (e: any) {
    return err(e?.message ?? "Internal error", 500);
  }
}

// ------------------------------- Server ---------------------------------

serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const url = new URL(req.url);
  let pathname = url.pathname
    .replace(/^\/functions\/v1\/passenger-booking-api/, "")
    .replace(/^\/passenger-booking-api/, "");
  if (!pathname.startsWith("/")) pathname = "/" + pathname;

  try {
    if (pathname === "/health" || pathname === "/") {
      return await handleHealth();
    }

    if (pathname === "/booking/request" && req.method === "POST") {
      const body = await parseJsonBody(req);
      if (!body) return err("Invalid JSON body");
      return await handleRequest(body);
    }

    if (pathname === "/booking/cancel" && req.method === "POST") {
      const body = await parseJsonBody(req);
      if (!body) return err("Invalid JSON body");
      return await handleCancel(body);
    }

    if (pathname === "/booking/status" && req.method === "GET") {
      return await handleStatus(url, req);
    }

    if (pathname === "/booking/find" && req.method === "POST") {
      const body = await parseJsonBody(req);
      if (!body) return err("Invalid JSON body");
      return await handleFind(body, req);
    }

    if (pathname === "/booking/recover" && req.method === "POST") {
      const body = await parseJsonBody(req);
      if (!body) return err("Invalid JSON body");
      return await handleRecover(body);
    }

    if (pathname === "/booking/release-case" && req.method === "POST") {
      const body = await parseJsonBody(req);
      if (!body) return err("Invalid JSON body");
      return await handleReleaseCase(body);
    }

    if (pathname === "/booking/release-answer" && req.method === "POST") {
      const body = await parseJsonBody(req);
      if (!body) return err("Invalid JSON body");
      return await handleReleaseAnswer(body);
    }
    if (pathname === "/booking/checkin" && req.method === "POST") {
      const body = await parseJsonBody(req);
      if (!body) return err("Invalid JSON body");
      return await handleCheckin(body);
    }

    return err("Not found", 404);
  } catch (e: any) {
    reportToSentry(e?.message ?? "Internal error", e, { path: pathname });
    return err(e?.message ?? "Internal error", 500, undefined, false);
  }
});