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
      `/restaurants?id=eq.${encodeURIComponent(invite.restaurant_id)}&select=id,name,slug,is_active,status&limit=1`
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
