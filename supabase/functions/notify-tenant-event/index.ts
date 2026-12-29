/**
 * notify-tenant-event: emails a tenant's admin address when operational logs
 * or HR applications are submitted (usage/oil log, refills, temperature, waste,
 * expenses, stock requisitions, leave/advance/loan/overtime requests, etc.).
 *
 * Recipients are resolved server-side from the tenant record
 * (restaurants.report_admin_email) with a fallback to active admin staff emails.
 * The caller cannot choose who receives the email.
 */

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-tenant-id',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

const esc = (v: unknown) =>
  String(v ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

function normalizeDetails(input: unknown): string[] {
  const out: string[] = [];
  const push = (val: unknown) => {
    const s = String(val ?? '').trim();
    if (s) out.push(s.slice(0, 500));
  };
  if (Array.isArray(input)) {
    for (const item of input.slice(0, 25)) {
      if (item && typeof item === 'object') {
        const obj = item as Record<string, unknown>;
        const label = String(obj.label ?? obj.name ?? '').trim();
        const value = String(obj.value ?? obj.detail ?? '').trim();
        if (label && value) push(`${label}: ${value}`);
        else if (label || value) push(label || value);
      } else {
        push(item);
      }
    }
  } else if (input && typeof input === 'object') {
    for (const [key, value] of Object.entries(input as Record<string, unknown>).slice(0, 25)) {
      const label = key.replace(/_/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase());
      push(`${label}: ${Array.isArray(value) ? value.join(', ') : value}`);
    }
  } else {
    push(input);
  }
  return out;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return jsonResponse({ ok: false, error: 'Method not allowed' }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  if (!supabaseUrl || !serviceKey) return jsonResponse({ ok: false, error: 'Server configuration error' }, 500);
  const headers = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` };
  const restGet = (path: string) =>
    fetch(`${supabaseUrl}/rest/v1${path}`, { headers }).then(async (r) => ({
      ok: r.ok,
      status: r.status,
      body: await r.json().catch(() => null),
    }));

  try {
    const body = await req.json().catch(() => ({}));
    const restaurantId = String(body?.restaurant_id || '').trim();
    if (!restaurantId) return jsonResponse({ ok: false, error: 'restaurant_id is required' }, 400);

    const eventType = String(body?.event_type || 'activity').trim().toLowerCase().slice(0, 60);
    const title = String(body?.title || 'New activity logged').trim().slice(0, 160);
    const actorName = String(body?.actor_name || '').trim().slice(0, 120);
    const actorEmail = String(body?.actor_email || '').trim().slice(0, 160);
    const details = normalizeDetails(body?.details);

    const restRes = await restGet(
      `/restaurants?id=eq.${encodeURIComponent(restaurantId)}&select=id,name,slug,logo_url,report_admin_email&limit=1`
    );
    const restaurant = restRes.ok && Array.isArray(restRes.body) && restRes.body[0] ? restRes.body[0] : null;
    if (!restaurant) return jsonResponse({ ok: false, error: 'Restaurant not found' }, 404);
    const tenantName = String(restaurant.name || 'Your restaurant');

    const recipientSet = new Set<string>();
    const primary = String(restaurant.report_admin_email || '').trim().toLowerCase();
    if (primary.includes('@')) recipientSet.add(primary);
    if (!recipientSet.size) {
      const adminsRes = await restGet(
        `/staff_access?restaurant_id=eq.${encodeURIComponent(restaurantId)}&role=eq.admin&active=eq.true&select=email&limit=10`
      );
      const rows = adminsRes.ok && Array.isArray(adminsRes.body) ? adminsRes.body : [];
      for (const row of rows) {
        const em = String(row?.email || '').trim().toLowerCase();
        if (em.includes('@')) recipientSet.add(em);
      }
    }
    const recipients = Array.from(recipientSet).slice(0, 5);
    if (!recipients.length) {
      return jsonResponse({ ok: true, sent: 0, reason: 'no_admin_email_configured' });
    }

    const resendKey = Deno.env.get('RESEND_API_KEY') || '';
    if (!resendKey) return jsonResponse({ ok: false, error: 'RESEND_API_KEY not configured' }, 500);
    const fromEmail = Deno.env.get('RESEND_FROM_EMAIL') || 'ManiPOS <support@manipos.com>';

    const logoRaw = String(restaurant.logo_url || '').trim();
    const logoUrl = logoRaw.startsWith('http') ? logoRaw : logoRaw ? `https://manipos.com/${logoRaw.replace(/^\//, '')}` : null;
    const nowEat = new Date().toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' });
    const rowsHtml = details.length
      ? details
          .map(
            (line) =>
              `<tr><td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;color:#d4d4d4;font-size:13px;line-height:1.5;">${esc(line)}</td></tr>`
          )
          .join('')
      : `<tr><td style="padding:10px 12px;color:#a3a3a3;font-size:13px;">No extra details provided.</td></tr>`;

    const actorLine = actorName
      ? `<div style="color:#a3a3a3;font-size:13px;margin-top:8px;">Logged by <strong style="color:#f8fafc;">${esc(actorName)}</strong>${actorEmail ? ` (${esc(actorEmail)})` : ''}</div>`
      : '';

    const html = `<!doctype html><html><body style="margin:0;padding:0;background:#0b1220;font-family:Arial,Helvetica,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0b1220;padding:24px 12px;"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#111827;border:1px solid #1f2937;border-radius:14px;overflow:hidden;">
<tr><td style="height:6px;background:#F59E0B;"></td></tr>
<tr><td style="padding:24px 32px 6px;text-align:center;">
${logoUrl ? `<img src="${esc(logoUrl)}" alt="${esc(tenantName)}" height="56" style="height:56px;width:auto;display:block;margin:0 auto 10px;" />` : ''}
<div style="color:#f59e0b;font-size:11px;font-weight:bold;letter-spacing:2.5px;text-transform:uppercase;">ManiPOS admin notification</div>
<div style="color:#ffffff;font-size:23px;font-weight:bold;margin-top:8px;">${esc(title)}</div>
<div style="color:#9ca3af;font-size:13px;margin-top:6px;">${esc(tenantName)}</div>
${actorLine}
</td></tr>
<tr><td style="padding:16px 32px 8px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0f172a;border:1px solid #1f2937;border-radius:10px;overflow:hidden;">${rowsHtml}</table>
</td></tr>
<tr><td style="padding:10px 32px 22px;color:#94a3b8;font-size:12px;line-height:1.6;">
Time: ${esc(nowEat)} (EAT)<br>
Event: ${esc(eventType)}
</td></tr>
<tr><td style="padding:12px 32px;border-top:1px solid #1f2937;color:#6b7280;font-size:11px;text-align:center;">${esc(tenantName)} · Admin activity notification</td></tr>
</table></td></tr></table></body></html>`;

    const text = [
      `${title} — ${tenantName}`,
      actorName ? `Logged by: ${actorName}${actorEmail ? ` (${actorEmail})` : ''}` : '',
      ...details,
      `Time: ${nowEat} (EAT)`,
      `Event: ${eventType}`,
    ].filter(Boolean).join('\n');

    let sent = 0;
    const failures: string[] = [];
    for (const to of recipients) {
      try {
        const resp = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: { Authorization: `Bearer ${resendKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            from: fromEmail,
            to: [to],
            reply_to: 'sales@manipos.com',
            subject: `${title} — ${tenantName}`,
            html,
            text,
          }),
        });
        if (resp.ok) sent += 1;
        else failures.push(`${to}: Resend ${resp.status}`);
      } catch (e) {
        failures.push(`${to}: ${e instanceof Error ? e.message : 'send failed'}`);
      }
    }

    return jsonResponse({ ok: true, sent, recipients, failures });
  } catch (err) {
    return jsonResponse({ ok: false, error: err instanceof Error ? err.message : 'Unexpected error' }, 500);
  }
});
