/**
 * Public staff self-registration endpoint.
 *
 * Actions:
 *  - { action: "validate", token } -> checks a 24-hour invite token and returns
 *    the pre-filled invite details (no secrets).
 *  - { action: "accept", token, password, name?, phone? } -> verifies the
 *    token (unused, unexpired), creates/links the Supabase Auth user, inserts
 *    the staff_access row and marks the invite used.
 *
 * Raw invite tokens are never stored; only their SHA-256 hash is compared.
 */

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...corsHeaders },
  });
}

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') || '';

const ALLOWED_ROLES = new Set([
  'admin', 'manager', 'staff', 'employee', 'hr', 'cashier', 'waiter', 'chef',
  'accountant', 'receiver', 'store_clerk', 'stock_controller', 'expense_clerk', 'kds',
]);

const esc = (v: unknown) =>
  String(v ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function restGet(path: string) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1${path}`, {
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` },
  });
  const data = await res.json().catch(() => null);
  return { ok: res.ok, status: res.status, body: data };
}

async function restPost(path: string, payload: unknown) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1${path}`, {
    method: 'POST',
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
    },
    body: JSON.stringify(payload),
  });
  const text = await res.text();
  let parsed: any = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = null; }
  return { ok: res.ok, status: res.status, body: parsed };
}

async function restPatch(path: string, payload: unknown) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1${path}`, {
    method: 'PATCH',
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
    },
    body: JSON.stringify(payload),
  });
  const text = await res.text();
  let parsed: any = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = null; }
  return { ok: res.ok, status: res.status, body: parsed };
}

async function authAdmin(method: string, path: string, payload?: unknown) {
  const res = await fetch(`${SUPABASE_URL}/auth/v1${path}`, {
    method,
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      'Content-Type': 'application/json',
    },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  const text = await res.text();
  let parsed: any = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = null; }
  return { ok: res.ok, status: res.status, body: parsed };
}

function inviteState(invite: any) {
  const now = Date.now();
  if (!invite) return { valid: false, status: 404, error: 'This invitation link is invalid.' };
  if (invite.used_at) return { valid: false, status: 410, error: 'This invitation link has already been used.' };
  const exp = Date.parse(String(invite.expires_at || ''));
  if (!Number.isFinite(exp) || exp <= now) {
    return { valid: false, status: 410, error: 'This invitation link has expired. Ask your admin to send a new 24-hour link.' };
  }
  return { valid: true };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ ok: false, error: 'Method not allowed' }, 405);

  try {
    const body = await req.json().catch(() => ({}));
    const action = String(body.action || 'accept').toLowerCase() === 'validate' ? 'validate' : 'accept';
    const rawToken = String(body.token || '').trim();
    if (!rawToken || rawToken.length < 32) {
      return json({ ok: false, error: 'This invitation link is invalid.' }, 400);
    }
    const tokenHash = await sha256Hex(rawToken);

    const inviteRes = await restGet(
      `/staff_invites?token_hash=eq.${encodeURIComponent(tokenHash)}&select=*&limit=1`
    );
    const invite = inviteRes.ok && Array.isArray(inviteRes.body) && inviteRes.body[0] ? inviteRes.body[0] : null;
    const state = inviteState(invite);
    if (!state.valid) return json({ ok: false, error: state.error }, state.status);

    if (!ALLOWED_ROLES.has(String(invite.role || 'staff').toLowerCase())) {
      return json({ ok: false, error: 'This invitation has an invalid staff role.' }, 400);
    }

    const restRes = await restGet(
      `/restaurants?id=eq.${encodeURIComponent(invite.restaurant_id)}&select=id,name,slug,is_active,status,report_admin_email,logo_url&limit=1`
    );
    const restaurant = restRes.ok && Array.isArray(restRes.body) && restRes.body[0] ? restRes.body[0] : null;
    if (!restaurant) return json({ ok: false, error: 'The restaurant for this invitation no longer exists.' }, 404);
    if (restaurant.is_active === false || ['suspended', 'pending', 'rejected'].includes(String(restaurant.status || ''))) {
      return json({ ok: false, error: 'This restaurant is not currently accepting staff registrations.' }, 403);
    }

    if (action === 'validate') {
      return json({
        ok: true,
        invite: {
          name: invite.name || '',
          email: invite.email || '',
          role: invite.role || 'staff',
          job_title: invite.job_title || '',
          phone: invite.phone || '',
          restaurant_name: restaurant.name || 'Your restaurant',
          tenant_slug: restaurant.slug || '',
          expires_at: invite.expires_at,
        },
      });
    }

    const password = String(body.password || '');
    if (password.length < 8) {
      return json({ ok: false, error: 'Password must be at least 8 characters.' }, 400);
    }
    const name = String(body.name || invite.name || '').trim();
    if (!name) return json({ ok: false, error: 'Your full name is required.' }, 400);
    const email = String(invite.email || '').trim().toLowerCase();
    const role = String(invite.role || 'staff').toLowerCase().trim();
    const phone = String(body.phone || invite.phone || '').trim() || null;
    const jobTitle = String(invite.job_title || '').trim() || null;

    // Guard against duplicate staff rows (e.g. another invite completed first).
    const existingStaffRes = await restGet(
      `/staff_access?restaurant_id=eq.${encodeURIComponent(invite.restaurant_id)}&email=ilike.${encodeURIComponent(email)}&select=id,name,role&limit=1`
    );
    const existingStaff = existingStaffRes.ok && Array.isArray(existingStaffRes.body) && existingStaffRes.body[0] ? existingStaffRes.body[0] : null;
    if (existingStaff) {
      return json({
        ok: false,
        error: `A staff account for ${email} already exists (${existingStaff.name}). Please sign in instead.`,
      }, 409);
    }

    const policyRes = await restGet(
      `/hr_policies?restaurant_id=eq.${encodeURIComponent(invite.restaurant_id)}&select=annual_leave_days,sick_leave_days&limit=1`
    );
    const policy = policyRes.ok && Array.isArray(policyRes.body) && policyRes.body[0] ? policyRes.body[0] : null;

    const appMetadata: Record<string, unknown> = {
      provider: 'email',
      providers: ['email'],
      tenant_id: invite.restaurant_id,
      tenant_name: restaurant.name,
      tenant_slug: restaurant.slug,
      role,
    };
    const userMetadata = { full_name: name, name };

    let authUid: string | null = null;
    const listRes = await authAdmin('GET', `/admin/users?page=1&per_page=1000&filter=${encodeURIComponent(email)}`);
    const existingUsers: any[] = Array.isArray(listRes.body?.users) ? listRes.body.users : [];
    const existingAuth = existingUsers.find((u) => String(u.email || '').toLowerCase() === email) || null;

    if (existingAuth) {
      const existingTenant = String(existingAuth.app_metadata?.tenant_id || '');
      if (existingTenant && existingTenant !== invite.restaurant_id) {
        return json({ ok: false, error: `An account for ${email} already belongs to another restaurant.` }, 409);
      }
      const upd = await authAdmin('PUT', `/admin/users/${existingAuth.id}`, {
        password,
        email_confirm: true,
        ban_duration: 'none',
        user_metadata: { ...(existingAuth.user_metadata || {}), ...userMetadata },
        app_metadata: { ...(existingAuth.app_metadata || {}), ...appMetadata },
      });
      if (!upd.ok) {
        return json({ ok: false, error: `Could not set up login for ${email}: ${JSON.stringify(upd.body).slice(0, 200)}` }, 502);
      }
      authUid = existingAuth.id;
    } else {
      const created = await authAdmin('POST', '/admin/users', {
        email,
        password,
        email_confirm: true,
        user_metadata: userMetadata,
        app_metadata: appMetadata,
      });
      if (!created.ok) {
        return json({ ok: false, error: `Could not create login for ${email}: ${JSON.stringify(created.body).slice(0, 200)}` }, 502);
      }
      authUid = created.body?.id || null;
    }
    if (!authUid) return json({ ok: false, error: 'Auth user creation did not return an id.' }, 502);

    const todayEat = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Nairobi' });
    const insertRes = await restPost('/staff_access', [{
      restaurant_id: invite.restaurant_id,
      name,
      email,
      role,
      active: true,
      auth_uid: authUid,
      job_title: jobTitle,
      phone,
      hire_date: todayEat,
      annual_leave_limit: Number(policy?.annual_leave_days ?? 21),
      sick_leave_limit: Number(policy?.sick_leave_days ?? 15),
      compliance_docs: {},
    }]);
    const inserted = Array.isArray(insertRes.body) ? insertRes.body[0] : null;
    if (!insertRes.ok || !inserted) {
      return json(
        { ok: false, error: `Login created, but staff record could not be saved: ${JSON.stringify(insertRes.body).slice(0, 200)}` },
        502
      );
    }

    // Single-use: only mark used when still unused.
    const usedAt = new Date().toISOString();
    const markRes = await restPatch(
      `/staff_invites?id=eq.${encodeURIComponent(invite.id)}&used_at=is.null`,
      { used_at: usedAt }
    );
    if (!markRes.ok) {
      // Staff row exists; invitation cleanup failure shouldn't block sign-in.
      console.warn('Invite mark-used warning:', JSON.stringify(markRes.body).slice(0, 200));
    }

    // Notify the tenant admin email that a new staff member registered via link.
    try {
      const resendKey = Deno.env.get('RESEND_API_KEY') || '';
      let adminEmail = String((restaurant as any).report_admin_email || '').trim().toLowerCase();
      if (!adminEmail) {
        const adminsRes = await restGet(
          `/staff_access?restaurant_id=eq.${encodeURIComponent(invite.restaurant_id)}&role=eq.admin&active=eq.true&select=email&limit=5`
        );
        const rows = adminsRes.ok && Array.isArray(adminsRes.body) ? adminsRes.body : [];
        const first = rows.map((r: any) => String(r?.email || '').trim().toLowerCase()).find((e: string) => e.includes('@'));
        if (first) adminEmail = first;
      }
      if (resendKey && adminEmail) {
        const tenantName = String(restaurant.name || 'Your restaurant');
        const logoRaw = String((restaurant as any).logo_url || '').trim();
        const logoUrl = logoRaw.startsWith('http') ? logoRaw : logoRaw ? `https://manipos.com/${logoRaw.replace(/^\//, '')}` : null;
        const fromEmail = Deno.env.get('RESEND_FROM_EMAIL') || 'ManiPOS <support@manipos.com>';
        const nowEat = new Date().toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' });
        const details = [
          { label: 'Name', value: name },
          { label: 'Email', value: email },
          { label: 'Role', value: role },
          ...(jobTitle ? [{ label: 'Job title', value: jobTitle }] : []),
          ...(phone ? [{ label: 'Phone', value: phone }] : []),
          { label: 'Registration method', value: '24-hour invite link' },
          { label: 'Registered at', value: `${nowEat} (EAT)` },
        ];
        const rowsHtml = details
          .map((d) => `<tr><td style="padding:8px 12px;border-bottom:1px solid #1f2937;color:#9ca3af;font-size:12px;width:38%;">${esc(d.label)}</td><td style="padding:8px 12px;border-bottom:1px solid #1f2937;color:#f8fafc;font-size:13px;font-weight:bold;">${esc(d.value)}</td></tr>`)
          .join('');
        const html = `<!doctype html><html><body style="margin:0;padding:0;background:#0b1220;font-family:Arial,Helvetica,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0b1220;padding:24px 12px;"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#111827;border:1px solid #1f2937;border-radius:14px;overflow:hidden;">
<tr><td style="height:6px;background:#F59E0B;"></td></tr>
<tr><td style="padding:24px 32px 6px;text-align:center;">
${logoUrl ? `<img src="${esc(logoUrl)}" alt="${esc(tenantName)}" height="56" style="height:56px;width:auto;display:block;margin:0 auto 10px;" />` : ''}
<div style="color:#f59e0b;font-size:11px;font-weight:bold;letter-spacing:2.5px;text-transform:uppercase;">ManiPOS admin notification</div>
<div style="color:#ffffff;font-size:23px;font-weight:bold;margin-top:8px;">New staff registered</div>
<div style="color:#9ca3af;font-size:13px;margin-top:6px;">${esc(tenantName)}</div>
</td></tr>
<tr><td style="padding:16px 32px 8px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0f172a;border:1px solid #1f2937;border-radius:10px;overflow:hidden;">${rowsHtml}</table>
</td></tr>
<tr><td style="padding:10px 32px 22px;color:#94a3b8;font-size:12px;line-height:1.6;">This staff member completed self-registration from your 24-hour invite link and can now sign in to the Staff Portal.</td></tr>
<tr><td style="padding:12px 32px;border-top:1px solid #1f2937;color:#6b7280;font-size:11px;text-align:center;">${esc(tenantName)} · Admin activity notification</td></tr>
</table></td></tr></table></body></html>`;
        const text = [
          `New staff registered — ${tenantName}`,
          ...details.map((d) => `${d.label}: ${d.value}`),
          '',
          'This staff member completed self-registration from your 24-hour invite link.',
        ].join('\n');
        await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: { Authorization: `Bearer ${resendKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            from: fromEmail,
            to: [adminEmail],
            reply_to: 'sales@manipos.com',
            subject: `New staff registered — ${name} · ${tenantName}`,
            html,
            text,
          }),
        });
      }
    } catch (notifyErr) {
      console.warn('Staff registration admin notification failed:', notifyErr instanceof Error ? notifyErr.message : String(notifyErr));
    }

    return json({
      ok: true,
      email,
      name,
      role,
      tenant_slug: restaurant.slug || '',
      restaurant_name: restaurant.name || '',
    });
  } catch (err) {
    return json({ ok: false, error: err instanceof Error ? err.message : 'Unexpected error' }, 500);
  }
});
