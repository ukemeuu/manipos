const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-tenant-id",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

const money = (v: unknown) => `KES ${Math.round(Number(v) || 0).toLocaleString("en-KE")}`;
const esc = (v: unknown) =>
  String(v ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

const KIND_TABLE: Record<string, string> = {
  leave: "leave_requests",
  advance: "salary_advances",
  loan: "loan_requests",
  overtime: "overtime_records",
};

function kindLabel(kind: string, row: Record<string, any>): string {
  const k = String(kind || "").toLowerCase();
  if (k.includes("leave") || k.includes("sick") || k.includes("annual")) return String(row.leave_type || "Leave");
  if (k.includes("advance")) return "Salary Advance";
  if (k.includes("loan")) return "Staff Loan";
  if (k.includes("overtime")) return "Overtime";
  return String(kind || "HR Request");
}

function detailLines(kind: string, row: Record<string, any>): string[] {
  const k = String(kind || "").toLowerCase();
  const lines: string[] = [];
  if (k.includes("leave") || k.includes("sick") || k.includes("annual")) {
    lines.push(`Dates: ${row.start_date || "?"} to ${row.end_date || "?"} (${row.days_count ?? "?"} day(s))`);
  } else if (k.includes("advance")) {
    lines.push(`Amount: ${money(row.amount)}`, `Repayment: ${row.repayment_month || "Next Payroll"}`);
  } else if (k.includes("loan")) {
    lines.push(`Amount: ${money(row.amount)}`, `Installments: ${row.installments_months || 3} month(s)`);
  } else if (k.includes("overtime")) {
    lines.push(`Date: ${row.work_date || "?"}`, `Hours: ${row.hours ?? "?"} hour(s)`);
  }
  if (row.reason) lines.push(`Reason: ${row.reason}`);
  if (row.reviewed_by) lines.push(`Reviewed by: ${row.reviewed_by}`);
  return lines;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return jsonResponse({ ok: false, error: "Method not allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!supabaseUrl || !serviceKey) return jsonResponse({ ok: false, error: "Server configuration error" }, 500);
  const headers = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` };
  const restGet = (path: string) =>
    fetch(`${supabaseUrl}/rest/v1${path}`, { headers }).then(async (r) => ({
      ok: r.ok,
      status: r.status,
      body: await r.json().catch(() => null),
    }));

  try {
    const body = await req.json().catch(() => ({}));
    const restaurantId = String(body?.restaurant_id || "");
    const kind = String(body?.kind || "");
    const requestId = String(body?.request_id || "");
    const status = String(body?.status || "").trim();
    if (!restaurantId || !requestId || !status) {
      return jsonResponse({ ok: false, error: "restaurant_id, request_id and status are required" }, 400);
    }
    const table = KIND_TABLE[String(kind).toLowerCase().includes("advance") ? "advance" : kind] ||
      KIND_TABLE[String(kind).toLowerCase()] ||
      (String(kind).toLowerCase().includes("loan") ? "loan_requests" : String(kind).toLowerCase().includes("overtime") ? "overtime_records" : "leave_requests");

    const restRes = await restGet(`/restaurants?id=eq.${encodeURIComponent(restaurantId)}&select=id,name,logo_url,report_admin_email&limit=1`);
    const restaurant = restRes.ok && Array.isArray(restRes.body) && restRes.body[0] ? restRes.body[0] : { name: "Your restaurant" };
    const tenantName = String(restaurant.name || "Your restaurant");

    const rowRes = await restGet(`/${table}?id=eq.${encodeURIComponent(requestId)}&restaurant_id=eq.${encodeURIComponent(restaurantId)}&select=*&limit=1`);
    const row = rowRes.ok && Array.isArray(rowRes.body) && rowRes.body[0] ? rowRes.body[0] : null;
    if (!row) return jsonResponse({ ok: false, error: "Request not found" }, 404);

    const label = kindLabel(kind || table, row);
    const staffName = String(row.staff_name || "Staff member");
    const staffEmail = String(row.staff_email || "").trim().toLowerCase();
    const lines = detailLines(kind || table, row);
    const approved = String(status).toLowerCase() === "approved";

    const resendKey = Deno.env.get("RESEND_API_KEY") || "";
    if (!resendKey) return jsonResponse({ ok: false, error: "RESEND_API_KEY not configured" }, 500);
    const fromEmail = Deno.env.get("RESEND_FROM_EMAIL") || "ManiPOS Reports <reports@manipos.com>";

    const logoRaw = String(restaurant.logo_url || "").trim();
    const logoUrl = logoRaw.startsWith("http") ? logoRaw : logoRaw ? `https://manipos.com/${logoRaw.replace(/^\//, "")}` : null;

    const buildEmail = (audience: "staff" | "admin") => {
      const heading = approved ? `${label} Approved` : `${label} ${status}`;
      const intro =
        audience === "staff"
          ? approved
            ? `Hi ${staffName}, good news — your ${label.toLowerCase()} request has been <strong>approved</strong>.`
            : `Hi ${staffName}, your ${label.toLowerCase()} request was <strong>${esc(status.toLowerCase())}</strong>. Please contact HR if you have any questions.`
          : `Record copy: ${esc(staffName)}’s ${label.toLowerCase()} request was <strong>${esc(status)}</strong>${row.reviewed_by ? ` by ${esc(row.reviewed_by)}` : ""}.`;
      const rowsHtml = lines.map((l) => `<tr><td style="padding:7px 10px;border-bottom:1px solid #e5e7eb;color:#374151;font-size:13px;">${esc(l)}</td></tr>`).join("");
      const html = `<!doctype html><html><body style="margin:0;padding:0;background:#0d0d0d;font-family:Arial,Helvetica,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0d0d0d;padding:24px 12px;"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#111111;border:1px solid #262626;border-radius:14px;overflow:hidden;">
<tr><td style="height:6px;background:#F59E0B;"></td></tr>
<tr><td style="padding:26px 32px 6px;text-align:center;">
${logoUrl ? `<img src="${esc(logoUrl)}" alt="${esc(tenantName)}" height="64" style="height:64px;width:auto;display:block;margin:0 auto 10px;" />` : ""}
<div style="color:#f59e0b;font-size:12px;font-weight:bold;letter-spacing:3px;text-transform:uppercase;">HR ${esc(status)}</div>
<div style="color:#ffffff;font-size:26px;font-weight:bold;margin-top:8px;">${esc(heading)}</div>
<div style="color:#a3a3a3;font-size:14px;margin-top:6px;">${esc(tenantName)}</div>
</td></tr>
<tr><td style="padding:14px 32px 4px;color:#d4d4d4;font-size:14px;line-height:1.6;">${intro}</td></tr>
<tr><td style="padding:10px 32px 6px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#1c1c1c;border:1px solid #2a2a2a;border-radius:10px;">${rowsHtml}</table></td></tr>
<tr><td style="padding:6px 32px 24px;color:#a3a3a3;font-size:12px;line-height:1.6;">${body?.pdf_base64 ? "The official decision letter is attached as a PDF for your records." : ""} Reference: ${esc(requestId)}</td></tr>
<tr><td style="padding:12px 32px;border-top:1px solid #262626;color:#737373;font-size:11px;text-align:center;">${esc(tenantName)} · HR notification</td></tr>
</table></td></tr></table></body></html>`;
      const text = [
        `${heading} — ${tenantName}`,
        "",
        audience === "staff" ? `Hi ${staffName}, your ${label} request was ${status}.` : `Record copy: ${staffName}'s ${label} request was ${status}.`,
        ...lines,
        body?.pdf_base64 ? "Decision letter attached as PDF." : "",
        `Reference: ${requestId}`,
      ].join("\n");
      return { html, text };
    };

    const attachments = body?.pdf_base64
      ? [{ filename: String(body.pdf_filename || `hr-request-${status}.pdf`), content: String(body.pdf_base64) }]
      : undefined;

    const sendTo = async (to: string, audience: "staff" | "admin") => {
      const { html, text } = buildEmail(audience);
      const resp = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: fromEmail,
          to: [to],
          subject: `${approved ? "Approved" : status} — ${label} · ${tenantName}`,
          html,
          text,
          ...(attachments ? { attachments } : {}),
        }),
      });
      return resp.ok;
    };

    const recipients: string[] = [];
    const failures: string[] = [];
    let sent = 0;

    if (staffEmail) {
      recipients.push(staffEmail);
      try {
        if (await sendTo(staffEmail, "staff")) sent += 1;
        else failures.push(`${staffEmail}: send failed`);
      } catch (e) {
        failures.push(`${staffEmail}: ${e instanceof Error ? e.message : "send failed"}`);
      }
    }

    const adminSet = new Set<string>();
    const adminEmail = String(restaurant.report_admin_email || "").trim().toLowerCase();
    if (adminEmail) adminSet.add(adminEmail);
    const actorEmail = String(body?.admin_email || "").trim().toLowerCase();
    if (actorEmail) adminSet.add(actorEmail);
    for (const admin of adminSet) {
      if (admin === staffEmail && audienceIsStaffOnly(admin, staffEmail)) continue;
      recipients.push(admin);
      try {
        if (await sendTo(admin, "admin")) sent += 1;
        else failures.push(`${admin}: send failed`);
      } catch (e) {
        failures.push(`${admin}: ${e instanceof Error ? e.message : "send failed"}`);
      }
    }

    return jsonResponse({ ok: true, sent, recipients, failures });
  } catch (err) {
    return jsonResponse({ ok: false, error: err instanceof Error ? err.message : "Unexpected error" }, 500);
  }
});

function audienceIsStaffOnly(admin: string, staffEmail: string) {
  // Admin record copy is still useful even if approver == requester in tiny
  // teams; keep sending to a distinct admin address only.
  return admin === staffEmail;
}
