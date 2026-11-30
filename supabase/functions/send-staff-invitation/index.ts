import { createClient } from "npm:@supabase/supabase-js@2";
import nodemailer from "npm:nodemailer@6.9.16";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

function esc(s: string) {
  return s.replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" } as Record<string, string>)[c]);
}

async function sha256Hex(s: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const url = Deno.env.get("SUPABASE_URL")!;
  const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const gmailUser = Deno.env.get("GMAIL_USER");
  const gmailPass = Deno.env.get("GMAIL_APP_PASSWORD");
  const portal = (Deno.env.get("OPERATOR_PORTAL_URL") ?? "https://beta-operator-portal.osego.workers.dev").replace(/\/+$/, "");
  if (!gmailUser || !gmailPass) return json({ error: "Email is not configured" }, 500);

  const authHeader = req.headers.get("Authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) return json({ error: "Sign in required" }, 401);

  const userClient = createClient(url, anon, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false },
  });
  const { data: u, error: uerr } = await userClient.auth.getUser();
  if (uerr || !u?.user) return json({ error: "Sign in required" }, 401);

  let body: { invitation_id?: string; token?: string } = {};
  try { body = await req.json(); } catch { return json({ error: "Invalid request" }, 400); }
  const invitationId = String(body.invitation_id ?? "");
  const token = String(body.token ?? "");
  if (!invitationId || token.length < 16) return json({ error: "Invalid request" }, 400);

  const admin = createClient(url, service, { auth: { persistSession: false } });

  const { data: inv, error: invErr } = await admin
    .from("staff_invitations")
    .select("id, operator_id, email, full_name, role, status, expires_at, token_hash")
    .eq("id", invitationId)
    .maybeSingle();
  if (!inv) {
    console.error("send-staff-invitation: lookup failed", JSON.stringify({ invitationId, invErr }));
    return json({ error: "Invitation not found", detail: invErr?.message ?? null }, 404);
  }
  if (inv.token_hash !== (await sha256Hex(token))) return json({ error: "Invalid link" }, 403);
  if (inv.status !== "PENDING" || new Date(inv.expires_at) < new Date()) {
    return json({ error: "Invitation is no longer pending" }, 409);
  }

  // Authorisation: Control Tower admin, or an admin of the same operator
  let allowed = false;
  const ct = await userClient.rpc("rpc_ct_list_staff_invitations", { p_limit: 1 });
  if (!ct.error) {
    const r = Array.isArray(ct.data) ? (ct.data[0]?.result ?? ct.data[0]) : ct.data;
    allowed = r?.success === true;
  }
  if (!allowed) {
    const { data: prof } = await admin
      .from("profiles")
      .select("operator_id, role, status")
      .eq("id", u.user.id)
      .maybeSingle();
    allowed =
      !!prof &&
      prof.operator_id === inv.operator_id &&
      ["OPERATOR_ADMIN", "PLATFORM_ADMIN"].includes(String(prof.role)) &&
      String(prof.status) === "active";
  }
  if (!allowed) return json({ error: "Not authorized" }, 403);

  const { data: op } = await admin
    .from("operators")
    .select("name, status")
    .eq("id", inv.operator_id)
    .maybeSingle();
  if (!op || String(op.status) !== "active") return json({ error: "Operator is not active" }, 409);

  const link = `${portal}/signup?invite=${encodeURIComponent(token)}`;
  const expires = new Date(inv.expires_at).toUTCString();
  const subject = `You have been invited to join ${op.name} on B-ETA`;
  const text =
    `Hello ${inv.full_name},\n\n` +
    `You have been invited to join ${op.name} on B-ETA.\n\n` +
    `Create your account with this link (sign up with this email address, ${inv.email}):\n${link}\n\n` +
    `The link expires on ${expires}. If you were not expecting this invitation, you can ignore this email.`;
  const html =
    `<p>Hello ${esc(inv.full_name)},</p>` +
    `<p>You have been invited to join <strong>${esc(op.name)}</strong> on B-ETA.</p>` +
    `<p><a href="${esc(link)}">Create your account</a></p>` +
    `<p>Sign up with this email address: ${esc(inv.email)}.</p>` +
    `<p style="color:#666">The link expires on ${esc(expires)}. If you were not expecting this invitation, you can ignore this email.</p>`;

  try {
    const transporter = nodemailer.createTransport({
      host: "smtp.gmail.com",
      port: 465,
      secure: true,
      auth: { user: gmailUser, pass: gmailPass },
    });
    await transporter.sendMail({ from: `"B-ETA" <${gmailUser}>`, to: inv.email, subject, text, html });
  } catch (e) {
    console.error("send-staff-invitation: mail error", (e as Error).message);
    return json({ error: "The email could not be sent. Copy the link and send it yourself." }, 502);
  }

  try {
    await admin.from("invitation_claim_log").insert({
      user_id: u.user.id,
      invitation_id: inv.id,
      operator_id: inv.operator_id,
      token_hash_prefix: String(inv.token_hash).slice(0, 8),
      outcome: "email_sent",
    });
  } catch { /* logging must never block the send */ }

  return json({ success: true });
});