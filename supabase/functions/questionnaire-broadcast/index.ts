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

const esc = (v: unknown) =>
  String(v ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return jsonResponse({ ok: false, error: "Method not allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!supabaseUrl || !serviceKey) return jsonResponse({ ok: false, error: "Server configuration error" }, 500);
  const headers = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` };

  try {
    const body = await req.json().catch(() => ({}));
    const restaurantId = String(body?.restaurant_id || "");
    const formId = String(body?.form_id || "");
    const recipients: Array<{ email: string; name?: string }> = Array.isArray(body?.recipients) ? body.recipients : [];
    const appUrl = String(body?.app_url || "https://manipos.com").replace(/\/+$/, "");
    if (!restaurantId || !formId || !recipients.length) {
      return jsonResponse({ ok: false, error: "restaurant_id, form_id and recipients are required" }, 400);
    }

    const formRes = await fetch(
      `${supabaseUrl}/rest/v1/questionnaire_forms?id=eq.${encodeURIComponent(formId)}&restaurant_id=eq.${encodeURIComponent(restaurantId)}&select=id,title,description,slug,is_active&limit=1`,
      { headers }
    );
    const formRows = await formRes.json().catch(() => []);
    const form = Array.isArray(formRows) && formRows[0] ? formRows[0] : null;
    if (!form || form.is_active === false) return jsonResponse({ ok: false, error: "Questionnaire not found or inactive" }, 404);

    const restRes = await fetch(
      `${supabaseUrl}/rest/v1/restaurants?id=eq.${encodeURIComponent(restaurantId)}&select=name,logo_url&limit=1`,
      { headers }
    );
    const restRows = await restRes.json().catch(() => []);
    const restaurant = Array.isArray(restRows) && restRows[0] ? restRows[0] : { name: "Your restaurant" };
    const tenantName = String(restaurant.name || "Your restaurant");
    const logoRaw = String(restaurant.logo_url || "").trim();
    const logoUrl = logoRaw.startsWith("http") ? logoRaw : logoRaw ? `https://manipos.com/${logoRaw.replace(/^\//, "")}` : null;

    const resendKey = Deno.env.get("RESEND_API_KEY") || "";
    if (!resendKey) return jsonResponse({ ok: false, error: "RESEND_API_KEY not configured" }, 500);
    const fromEmail = Deno.env.get("RESEND_FROM_EMAIL") || "ManiPOS Reports <reports@manipos.com>";

    let sent = 0;
    const failures: string[] = [];

    for (const recipient of recipients) {
      const email = String(recipient?.email || "").trim().toLowerCase();
      if (!email.includes("@")) continue;
      const name = String(recipient?.name || "").trim();
      const params = new URLSearchParams({ page: "form", slug: String(form.slug), src: "email" });
      if (name) params.set("name", name);
      params.set("email", email);
      const link = `${appUrl}/?${params.toString()}`;

      const html = `<!doctype html><html><body style="margin:0;padding:0;background:#0d0d0d;font-family:Arial,Helvetica,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0d0d0d;padding:24px 12px;"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#111111;border:1px solid #262626;border-radius:14px;overflow:hidden;">
<tr><td style="height:6px;background:#F59E0B;"></td></tr>
<tr><td style="padding:28px 32px 6px;text-align:center;">
${logoUrl ? `<img src="${esc(logoUrl)}" alt="${esc(tenantName)}" height="64" style="height:64px;width:auto;display:block;margin:0 auto 10px;" />` : ""}
<div style="color:#f59e0b;font-size:12px;font-weight:bold;letter-spacing:3px;text-transform:uppercase;">Questionnaire</div>
<div style="color:#ffffff;font-size:26px;font-weight:bold;margin-top:8px;">${esc(form.title)}</div>
<div style="color:#a3a3a3;font-size:14px;margin-top:6px;">${esc(tenantName)}</div>
</td></tr>
<tr><td style="padding:14px 32px 4px;color:#d4d4d4;font-size:14px;line-height:1.6;">Hi ${esc(name || "there")}, please take a moment to answer our short questionnaire${form.description ? `: ${esc(form.description)}` : ""}. It takes about a minute.</td></tr>
<tr><td style="padding:20px 32px 28px;text-align:center;"><a href="${esc(link)}" style="display:inline-block;background:#F59E0B;color:#111111;font-weight:bold;text-decoration:none;padding:14px 28px;border-radius:999px;font-size:15px;">Start questionnaire</a>
<div style="color:#737373;font-size:11px;margin-top:14px;">or open: ${esc(link)}</div></td></tr>
<tr><td style="padding:12px 32px;border-top:1px solid #262626;color:#737373;font-size:11px;text-align:center;">${esc(tenantName)} · Questionnaire</td></tr>
</table></td></tr></table></body></html>`;
      const text = `Hi ${name || "there"}, please answer our questionnaire "${form.title}" from ${tenantName}:\n${link}`;

      try {
        const resp = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({ from: fromEmail, to: [email], subject: `${form.title} — ${tenantName}`, html, text }),
        });
        if (resp.ok) sent += 1;
        else failures.push(`${email}: Resend ${resp.status}`);
      } catch (e) {
        failures.push(`${email}: ${e instanceof Error ? e.message : "send failed"}`);
      }
    }

    // Log the broadcast for the responses dashboard.
    await fetch(`${supabaseUrl}/rest/v1/questionnaire_broadcasts`, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify({
        form_id: formId,
        restaurant_id: restaurantId,
        channel: "email",
        recipient_count: sent,
        sent_by: String(body?.sent_by || ""),
      }),
    }).catch(() => null);

    return jsonResponse({ ok: true, sent, failures });
  } catch (err) {
    return jsonResponse({ ok: false, error: err instanceof Error ? err.message : "Unexpected error" }, 500);
  }
});
