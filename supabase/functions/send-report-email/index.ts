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

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const url = Deno.env.get("SUPABASE_URL")!;
  const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
  const gmailUser = Deno.env.get("GMAIL_USER");
  const gmailPass = Deno.env.get("GMAIL_APP_PASSWORD");
  if (!gmailUser || !gmailPass) return json({ error: "Email is not configured" }, 500);

  const authHeader = req.headers.get("Authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) return json({ error: "Sign in required" }, 401);

  const userClient = createClient(url, anon, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false },
  });
  const { data: u, error: uerr } = await userClient.auth.getUser();
  if (uerr || !u?.user) return json({ error: "Sign in required" }, 401);

  // Only Control Tower admins may send reports
  const ct = await userClient.rpc("rpc_ct_list_staff_invitations", { p_limit: 1 });
  let allowed = false;
  if (!ct.error) {
    const r = Array.isArray(ct.data) ? (ct.data[0]?.result ?? ct.data[0]) : ct.data;
    allowed = r?.success === true;
  }
  if (!allowed) return json({ error: "Not authorized" }, 403);

  let body: { subject?: string; html?: string; pdfBase64?: string | null; filename?: string } = {};
  try { body = await req.json(); } catch { return json({ error: "Invalid request" }, 400); }
  const subject = String(body.subject ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, 200);
  const html = String(body.html ?? "");
  if (!subject || !html) return json({ error: "Subject and html are required" }, 400);
  if (html.length > 400_000) return json({ error: "Report is too large to email" }, 413);

  // Optional PDF attachment (built in the browser)
  let pdf: string | null = null;
  if (body.pdfBase64) {
    const p = String(body.pdfBase64);
    if (p.length > 12_000_000) return json({ error: "The PDF is too large to email" }, 413);
    if (!/^[A-Za-z0-9+/]+=*$/.test(p) || !p.startsWith("JVBER")) return json({ error: "Invalid PDF" }, 400);
    pdf = p;
  }
  const rawName = String(body.filename ?? "b-eta-report.pdf").replace(/[^A-Za-z0-9._-]+/g, "-").slice(0, 100) || "b-eta-report.pdf";
  const pdfName = rawName.endsWith(".pdf") ? rawName : rawName + ".pdf";
  const attachments = pdf
    ? [{ filename: pdfName, content: pdf, encoding: "base64", contentType: "application/pdf" }]
    : [];

  // Recipients come from Settings, never from the request
  const sr = await userClient.rpc("rpc_ct_get_settings");
  const row = Array.isArray(sr.data) ? (sr.data[0]?.result ?? sr.data[0]) : sr.data;
  if (sr.error || !row || row.success === false) {
    return json({ error: "Could not read settings" }, 403);
  }
  const settings = (row.settings ?? {}) as Record<string, string>;
  const recipients = String(settings.report_recipients ?? "")
    .split(",").map((s) => s.trim()).filter((s) => s.length > 3 && s.includes("@")).slice(0, 10);
  if (recipients.length === 0) return json({ error: "No recipients configured in Settings" }, 400);

  const fromName = String(settings.mail_from_name ?? "B-ETA Control Tower").replace(/["\r\n<>]/g, "").slice(0, 60) || "B-ETA Control Tower";

  try {
    const transporter = nodemailer.createTransport({
      host: "smtp.gmail.com",
      port: 465,
      secure: true,
      auth: { user: gmailUser, pass: gmailPass },
    });
    await transporter.sendMail({
      from: `"${fromName}" <${gmailUser}>`,
      to: recipients.join(", "),
      subject,
      html,
      attachments,
    });
  } catch (e) {
    console.error("send-report-email: mail error", (e as Error).message);
    return json({ error: "The email could not be sent" }, 502);
  }

  return json({ success: true, recipients: recipients.length, attached: attachments.length > 0 });
});