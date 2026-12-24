/**
 * notify-feedback: emails tenant staff (up to 3 addresses configured in
 * restaurant_settings.feedback_notify_emails) when a guest submits feedback.
 *
 * Called fire-and-forget by the public feedback form after insert.
 * Body: { restaurant_id, rating?, comment?, customer_name?, order_method?, tenant_id? }
 * Recipients are read server-side from settings (max 3, validated) — the
 * caller cannot choose who receives mail.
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
  String(v ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return jsonResponse({ ok: false, error: 'Method not allowed' }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  if (!supabaseUrl || !serviceKey) return jsonResponse({ ok: false, error: 'Server configuration error' }, 500);
  const headers = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` };

  try {
    const body = await req.json().catch(() => ({}));
    const restaurantId = String(body?.restaurant_id || '').trim();
    if (!restaurantId) return jsonResponse({ ok: false, error: 'restaurant_id required' }, 400);

    const settingsRes = await fetch(
      `${supabaseUrl}/rest/v1/restaurant_settings?restaurant_id=eq.${encodeURIComponent(restaurantId)}&select=feedback_notify_emails&limit=1`,
      { headers }
    );
    const settingsRows = await settingsRes.json().catch(() => []);
    const rawEmails = settingsRes.ok && Array.isArray(settingsRows) && settingsRows[0]
      ? settingsRows[0].feedback_notify_emails
      : [];
    const emailList: string[] = (Array.isArray(rawEmails) ? rawEmails : [])
      .map((e: unknown) => String(e || '').trim().toLowerCase())
      .filter((e: string) => e.includes('@'))
      .slice(0, 3);
    if (!emailList.length) return jsonResponse({ ok: true, sent: 0, reason: 'no_notify_emails_configured' });

    const restRes = await fetch(
      `${supabaseUrl}/rest/v1/restaurants?id=eq.${encodeURIComponent(restaurantId)}&select=name,logo_url&limit=1`,
      { headers }
    );
    const restRows = await restRes.json().catch(() => []);
    const restaurant = Array.isArray(restRows) && restRows[0] ? restRows[0] : { name: 'Your restaurant' };
    const tenantName = String(restaurant.name || 'Your restaurant');
    const logoRaw = String(restaurant.logo_url || '').trim();
    const logoUrl = logoRaw.startsWith('http') ? logoRaw : logoRaw ? `https://manipos.com/${logoRaw.replace(/^\//, '')}` : null;

    const resendKey = Deno.env.get('RESEND_API_KEY') || '';
    if (!resendKey) return jsonResponse({ ok: false, error: 'RESEND_API_KEY not configured' }, 500);
    const fromEmail = Deno.env.get('RESEND_FROM_EMAIL') || 'ManiPOS Reports <reports@manipos.com>';

    const rating = body?.rating != null ? Number(body.rating) : null;
    const stars = rating != null && Number.isFinite(rating) ? '★'.repeat(Math.max(0, Math.min(5, Math.round(rating)))) : '';
    const customerName = String(body?.customer_name || 'A guest').slice(0, 120);
    const orderMethod = String(body?.order_method || '').slice(0, 80);
    const comment = String(body?.comment || '').slice(0, 2000);

    const html = `<!doctype html><html><body style="margin:0;padding:0;background:#0d0d0d;font-family:Arial,Helvetica,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0d0d0d;padding:24px 12px;"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#111111;border:1px solid #262626;border-radius:14px;overflow:hidden;">
<tr><td style="height:6px;background:#F59E0B;"></td></tr>
<tr><td style="padding:26px 32px 6px;text-align:center;">
${logoUrl ? `<img src="${esc(logoUrl)}" alt="${esc(tenantName)}" height="60" style="height:60px;width:auto;display:block;margin:0 auto 10px;" />` : ''}
<div style="color:#f59e0b;font-size:12px;font-weight:bold;letter-spacing:3px;text-transform:uppercase;">New guest feedback</div>
<div style="color:#ffffff;font-size:26px;font-weight:bold;margin-top:8px;">${esc(tenantName)}</div>
${stars ? `<div style="color:#fbbf24;font-size:22px;margin-top:8px;">${esc(stars)}${rating != null ? ` <span style="color:#a3a3a3;font-size:13px;">(${rating}/5)</span>` : ''}</div>` : ''}
</td></tr>
<tr><td style="padding:14px 32px 4px;color:#d4d4d4;font-size:14px;line-height:1.7;">
<strong style="color:#fff;">${esc(customerName)}</strong>${orderMethod ? ` via ${esc(orderMethod)}` : ''} just left feedback:
</td></tr>
<tr><td style="padding:10px 32px 6px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#1c1c1c;border:1px solid #2a2a2a;border-radius:10px;"><tr><td style="padding:14px 16px;color:#e5e5e5;font-size:14px;line-height:1.6;">${esc(comment || 'No comment provided.')}</td></tr></table></td></tr>
<tr><td style="padding:4px 32px 24px;color:#a3a3a3;font-size:12px;line-height:1.6;">You’re receiving this because your email is listed for instant feedback alerts. Open the ManiPOS Feedback dashboard to review and respond while it’s fresh.</td></tr>
<tr><td style="padding:12px 32px;border-top:1px solid #262626;color:#737373;font-size:11px;text-align:center;">${esc(tenantName)} · Guest feedback alert</td></tr>
</table></td></tr></table></body></html>`;

    const text = [
      `New guest feedback — ${tenantName}`,
      stars ? `Rating: ${rating}/5 ${stars}` : '',
      `From: ${customerName}${orderMethod ? ` (${orderMethod})` : ''}`,
      '',
      comment || 'No comment provided.',
    ].filter(Boolean).join('\n');

    let sent = 0;
    const failures: string[] = [];
    for (const to of emailList) {
      try {
        const resp = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: { Authorization: `Bearer ${resendKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            from: fromEmail,
            to: [to],
            subject: `New guest feedback${rating != null ? ` (${rating}/5)` : ''} — ${tenantName}`,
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

    return jsonResponse({ ok: true, sent, failures });
  } catch (err) {
    return jsonResponse({ ok: false, error: err instanceof Error ? err.message : 'Unexpected error' }, 500);
  }
});
