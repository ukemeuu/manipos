/**
 * Admin-create-staff: create a staff login (email + password) for a tenant.
 *
 * Caller must be an authenticated admin/manager of the tenant (or hold the
 * manage_staff permission). Creates/updates the Supabase Auth user with the
 * chosen password and tenant claims, then inserts the linked staff_access row.
 * Passwords never touch the database in plain text — Auth hashes them.
 *
 * Body: { restaurant_id, name, email, password, role?, job_title?, phone?, hire_date? }
 */

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-tenant-id',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS_HEADERS_FALLBACK() },
  });

function CORS_HEADERS_FALLBACK() {
  return corsHeaders;
}

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') || '';

const ALLOWED_ROLES = new Set([
  'admin', 'manager', 'staff', 'employee', 'hr', 'cashier', 'waiter', 'chef',
  'accountant', 'receiver', 'store_clerk', 'stock_controller', 'expense_clerk', 'kds',
]);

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

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function hasManageStaff(staff: any): boolean {
  const role = String(staff?.role || '').toLowerCase();
  if (role === 'admin' || role === 'manager') return true;
  const perms = staff?.permissions;
  if (Array.isArray(perms)) return perms.map(String).includes('manage_staff');
  if (typeof perms === 'string') {
    try {
      const parsed = JSON.parse(perms);
      return Array.isArray(parsed) && parsed.map(String).includes('manage_staff');
    } catch {
      return perms.includes('manage_staff');
    }
  }
  return false;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ ok: false, error: 'Method not allowed' }, 405);

  try {
    // 1) Authenticate caller (must be a signed-in tenant admin/manager).
    const authHeader = req.headers.get('authorization') || '';
    const callerToken = authHeader.replace(/^Bearer\s+/i, '').trim();
    if (!callerToken) return json({ ok: false, error: 'Sign in with an admin account first.' }, 401);
    const userRes = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: { apikey: ANON_KEY || SERVICE_KEY, Authorization: `Bearer ${callerToken}` },
    });
    const caller = await userRes.json().catch(() => null);
    if (!userRes.ok || !caller?.id) return json({ ok: false, error: 'Invalid session. Please sign in again.' }, 401);
    const callerId = String(caller.id);

    const body = await req.json().catch(() => ({}));
    const mode = String(body.mode || 'password').toLowerCase() === 'invite' ? 'invite' : 'password';
    const restaurantId = String(body.restaurant_id || '').trim();
    const name = String(body.name || '').trim();
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const role = String(body.role || 'staff').toLowerCase().trim();
    if (!restaurantId || !name || !email || !email.includes('@')) {
      return json({ ok: false, error: 'Restaurant, staff name and a valid email are required.' }, 400);
    }
    if (mode === 'password' && password.length < 8) return json({ ok: false, error: 'Password must be at least 8 characters.' }, 400);
    if (!ALLOWED_ROLES.has(role)) return json({ ok: false, error: `Invalid role: ${role}` }, 400);

    // 2) Caller must manage staff in this tenant.
    const callerRes = await restGet(
      `/staff_access?auth_uid=eq.${encodeURIComponent(callerId)}&restaurant_id=eq.${encodeURIComponent(restaurantId)}&select=id,role,permissions,active&limit=1`
    );
    const callerStaff = callerRes.ok && Array.isArray(callerRes.body) && callerRes.body[0] ? callerRes.body[0] : null;
    if (!callerStaff || callerStaff.active === false || !hasManageStaff(callerStaff)) {
      // Fallback: admins whose staff row links by email instead of auth_uid.
      const byEmailRes = await restGet(
        `/staff_access?email=ilike.${encodeURIComponent(String(caller.email || ''))}&restaurant_id=eq.${encodeURIComponent(restaurantId)}&select=id,role,permissions,active&limit=1`
      );
      const byEmail = byEmailRes.ok && Array.isArray(byEmailRes.body) && byEmailRes.body[0] ? byEmailRes.body[0] : null;
      if (!byEmail || byEmail.active === false || !hasManageStaff(byEmail)) {
        return json({ ok: false, error: 'Only tenant admins/managers can add staff accounts.' }, 403);
      }
    }

    // 3) Restaurant + existing staff guard.
    const restRes = await restGet(`/restaurants?id=eq.${encodeURIComponent(restaurantId)}&select=id,name,slug&limit=1`);
    const restaurant = restRes.ok && Array.isArray(restRes.body) && restRes.body[0] ? restRes.body[0] : null;
    if (!restaurant) return json({ ok: false, error: 'Restaurant not found.' }, 404);

    const existingStaffRes = await restGet(
      `/staff_access?restaurant_id=eq.${encodeURIComponent(restaurantId)}&email=ilike.${encodeURIComponent(email)}&select=id,name,role&limit=1`
    );
    const existingStaff = existingStaffRes.ok && Array.isArray(existingStaffRes.body) && existingStaffRes.body[0] ? existingStaffRes.body[0] : null;
    if (existingStaff) {
      return json(
        { ok: false, error: `A staff account for ${email} already exists in this restaurant (${existingStaff.name}).`, existingStaffId: existingStaff.id },
        409
      );
    }

    // Invite mode: email a 24-hour self-registration link instead of creating
    // the login now. The auth user + staff_access row are created only when
    // the staff member completes registration.
    if (mode === 'invite') {
      const resendKey = Deno.env.get('RESEND_API_KEY') || '';
      if (!resendKey) return json({ ok: false, error: 'Email service is not configured.' }, 500);
      const rawTokenBytes = new Uint8Array(32);
      crypto.getRandomValues(rawTokenBytes);
      const rawToken = Array.from(rawTokenBytes).map((b) => b.toString(16).padStart(2, '0')).join('');
      const tokenHash = await sha256Hex(rawToken);
      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
      const jobTitle = String(body.job_title || '').trim() || null;
      const phone = String(body.phone || '').trim() || null;
      const inviteRes = await restPost('/staff_invites', [{
        restaurant_id: restaurantId,
        token_hash: tokenHash,
        name,
        email,
        role,
        job_title: jobTitle,
        phone,
        expires_at: expiresAt,
        created_by: callerId,
      }]);
      const inviteRow = Array.isArray(inviteRes.body) ? inviteRes.body[0] : null;
      if (!inviteRes.ok || !inviteRow) {
        return json({ ok: false, error: `Could not create staff invitation: ${JSON.stringify(inviteRes.body).slice(0, 200)}` }, 502);
      }
      const tenantSlug = String(restaurant.slug || '').trim();
      const base = (Deno.env.get('POS_PUBLIC_BASE_URL') || 'https://pos.manipos.com').replace(/\/+$/, '');
      const inviteUrl = `${base}/?tenant=${encodeURIComponent(tenantSlug)}&page=staff-register&invite=${encodeURIComponent(rawToken)}`;
      const fromEmail = Deno.env.get('RESEND_FROM_EMAIL') || 'ManiPOS <support@manipos.com>';
      const safeName = escapeHtml(name);
      const safeRestaurant = escapeHtml(restaurant.name);
      const safeRole = escapeHtml(role);
      const html = `<!doctype html><html><body style="margin:0;padding:0;background:#0b1220;font-family:Arial,Helvetica,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0b1220;padding:28px 12px;"><tr><td align="center">
<table role="presentation" width="580" cellpadding="0" cellspacing="0" style="max-width:580px;width:100%;background:#111827;border:1px solid #1f2937;border-radius:16px;overflow:hidden;">
<tr><td style="height:6px;background:#f59e0b;"></td></tr>
<tr><td style="padding:28px 34px 8px;">
<div style="color:#fbbf24;font-size:12px;font-weight:bold;letter-spacing:2px;text-transform:uppercase;">Staff invitation</div>
<div style="color:#ffffff;font-size:25px;font-weight:bold;margin-top:8px;">You're invited to join ${safeRestaurant}</div>
</td></tr>
<tr><td style="padding:10px 34px 4px;color:#d1d5db;font-size:14px;line-height:1.65;">
<p style="margin:0 0 14px;">Hi ${safeName},</p>
<p style="margin:0 0 14px;"><strong>${safeRestaurant}</strong> has invited you to set up your ManiPOS staff account (role: ${safeRole}).</p>
<p style="margin:0 0 22px;">Click below to create your password and finish registration. This link expires in <strong>24 hours</strong> and can only be used once.</p>
</td></tr>
<tr><td style="padding:0 34px 24px;">
<a href="${inviteUrl}" style="display:inline-block;background:#fbbf24;color:#111827;text-decoration:none;font-weight:bold;font-size:14px;padding:13px 22px;border-radius:10px;">Set up my staff account</a>
</td></tr>
<tr><td style="padding:0 34px 18px;color:#9ca3af;font-size:12px;line-height:1.6;">
If the button doesn't work, paste this link into your browser:<br>
<span style="color:#fbbf24;word-break:break-all;">${inviteUrl}</span>
</td></tr>
<tr><td style="padding:14px 34px;border-top:1px solid #1f2937;color:#6b7280;font-size:11px;text-align:center;">ManiPOS · ${safeRestaurant} staff onboarding</td></tr>
</table></td></tr></table></body></html>`;
      const text = `Hi ${name},\n\n${restaurant.name} has invited you to set up your ManiPOS staff account (role: ${role}).\n\nOpen this link within 24 hours to create your password:\n${inviteUrl}\n\nThis link can only be used once.`;
      const resendRes = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${resendKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: fromEmail,
          to: [email],
          reply_to: String(body.reply_to || 'sales@manipos.com'),
          subject: `You're invited to join ${restaurant.name} on ManiPOS`,
          html,
          text,
        }),
      });
      const resendData = await resendRes.json().catch(() => ({}));
      if (!resendRes.ok) {
        await fetch(`${SUPABASE_URL}/rest/v1/staff_invites?id=eq.${encodeURIComponent(inviteRow.id)}`, {
          method: 'DELETE',
          headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` },
        }).catch(() => {});
        return json({ ok: false, error: resendData?.message || 'Could not send invitation email.' }, 502);
      }
      return json({
        ok: true,
        mode: 'invite',
        message: `Invitation email sent to ${email}. The sign-up link expires in 24 hours.`,
        invite: { email, expires_at: expiresAt },
      });
    }

    const policyRes = await restGet(
      `/hr_policies?restaurant_id=eq.${encodeURIComponent(restaurantId)}&select=annual_leave_days,sick_leave_days&limit=1`
    );
    const policy = policyRes.ok && Array.isArray(policyRes.body) && policyRes.body[0] ? policyRes.body[0] : null;

    // 4) Create (or claim) the Auth user with the chosen password.
    const appMetadata: Record<string, unknown> = {
      provider: 'email',
      providers: ['email'],
      tenant_id: restaurantId,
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
      if (existingTenant && existingTenant !== restaurantId) {
        return json({ ok: false, error: `An account for ${email} already belongs to another restaurant.` }, 409);
      }
      const upd = await authAdmin('PUT', `/admin/users/${existingAuth.id}`, {
        password,
        email_confirm: true,
        ban_duration: 'none',
        user_metadata: { ...(existingAuth.user_metadata || {}), ...userMetadata },
        app_metadata: { ...(existingAuth.app_metadata || {}), ...appMetadata },
      });
      if (!upd.ok) return json({ ok: false, error: `Could not set up login for ${email}: ${JSON.stringify(upd.body).slice(0, 200)}` }, 502);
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

    // 5) Insert the linked staff_access row.
    const todayEat = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Nairobi' });
    const insertRes = await restPost('/staff_access', [
      {
        restaurant_id: restaurantId,
        name,
        email,
        role,
        active: true,
        auth_uid: authUid,
        job_title: String(body.job_title || '').trim() || null,
        phone: String(body.phone || '').trim() || null,
        hire_date: body.hire_date ? String(body.hire_date).slice(0, 10) : todayEat,
        annual_leave_limit: Number(policy?.annual_leave_days ?? 21),
        sick_leave_limit: Number(policy?.sick_leave_days ?? 15),
        compliance_docs: {},
      },
    ]);
    const inserted = Array.isArray(insertRes.body) ? insertRes.body[0] : null;
    if (!insertRes.ok || !inserted) {
      return json(
        { ok: false, error: `Login created, but staff record could not be saved: ${JSON.stringify(insertRes.body).slice(0, 200)}` },
        502
      );
    }

    return json({
      ok: true,
      staff: { id: inserted.id, name: inserted.name, email: inserted.email, role: inserted.role },
    });
  } catch (err) {
    return json({ ok: false, error: err instanceof Error ? err.message : 'Unexpected error' }, 500);
  }
});
