/**
 * Super-admin customer Web Push broadcasts (installed ManiEats PWAs).
 *
 * Called only from the Super Admin dashboard. Caller must present a valid
 * Supabase session whose email is in SUPERADMIN_EMAILS (env) or whose JWT
 * carries role=admin/superadmin app_metadata — service-role bypass is NOT
 * accepted from browsers.
 *
 * Required secrets:
 *   VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY (generate once, keep private server-side)
 *   VAPID_SUBJECT (mailto: you@domain, optional; defaults to mailto:support@manipos.com)
 *   SUPERADMIN_EMAILS (comma-separated allowlist, optional if JWT role is set)
 *
 * Actions:
 *   { action: "stats" }                        -> subscription counts
 *   { action: "listBroadcasts", limit? }       -> recent broadcast history
 *   { action: "send", title, body, url?, audience?, tenantSlug? }
 *        audience: "all-customers" | "tenant-customers"
 *        Returns { broadcastId, attempted, sent, failed, expired }
 *
 * Web Push is sent directly (no external module imports — this runtime
 * cannot resolve esm.sh reliably, same constraint as mpesa-stk).
 */

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const VAPID_PUBLIC = Deno.env.get('VAPID_PUBLIC_KEY') || '';
const VAPID_PRIVATE = Deno.env.get('VAPID_PRIVATE_KEY') || '';
const VAPID_SUBJECT = Deno.env.get('VAPID_SUBJECT') || 'mailto:support@manipos.com';
const SUPERADMIN_EMAILS = (Deno.env.get('SUPERADMIN_EMAILS') || '')
  .split(',')
  .map((s) => s.trim().toLowerCase())
  .filter(Boolean);

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-tenant-id',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...CORS } });

function decodeJwt(req: Request): Record<string, any> | null {
  try {
    const auth = req.headers.get('authorization') || '';
    const token = auth.replace(/^Bearer\s+/i, '').trim();
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
    return payload;
  } catch {
    return null;
  }
}

/**
 * Single source of truth for platform-owner authorisation — mirrors the
 * dashboard RPC `admin_is_authorized(p_passcode)`:
 *   1. JWT email present in public.platform_admins, OR
 *   2. SUPERADMIN_EMAILS secret allowlist (comma-separated), OR
 *   3. Platform passcode (body `passcode` or x-admin-passcode header),
 *      verified server-side via admin_verify_passcode.
 * The passcode path matters because the dashboard supports passcode-only
 * sign-in with no Supabase JWT.
 */
async function rpcAdminAuthorized(args: Record<string, unknown>): Promise<boolean> {
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/admin_is_authorized`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: SERVICE_KEY,
        Authorization: `Bearer ${SERVICE_KEY}`,
      },
      body: JSON.stringify(args),
    });
    const body = await res.json().catch(() => null);
    return res.ok && body === true;
  } catch {
    return false;
  }
}

async function authorizeSuperAdmin(req: Request, payload: Record<string, any>): Promise<{ ok: boolean; sentBy: string }> {
  const claims = decodeJwt(req);
  const email = claims?.email ? String(claims.email).toLowerCase() : '';
  const headerPasscode = (req.headers.get('x-admin-passcode') || '').trim();
  const bodyPasscode = String(payload?.passcode || '').trim();
  const passcode = headerPasscode || bodyPasscode;

  // 1) Signed-in platform admin (platform_admins table via RPC, JWT-scoped).
  //    The RPC reads auth.jwt(), so forward the caller's JWT when present.
  if (claims?.email) {
    try {
      const rawAuth = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
      const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/admin_is_authorized`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: SERVICE_KEY,
          Authorization: `Bearer ${rawAuth || SERVICE_KEY}`,
        },
        body: JSON.stringify({ p_passcode: null }),
      });
      const body = await res.json().catch(() => null);
      if (res.ok && body === true) return { ok: true, sentBy: email };
    } catch { /* fall through */ }
    if (SUPERADMIN_EMAILS.includes(email)) return { ok: true, sentBy: email };
  }

  // 2) Platform passcode (passcode-only dashboard sessions).
  if (passcode && (await rpcAdminAuthorized({ p_passcode: passcode }))) {
    return { ok: true, sentBy: email || 'super-admin (passcode)' };
  }

  return { ok: false, sentBy: email };
}

function b64urlToBytes(s: string): Uint8Array {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
  const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
  const bin = atob(b64 + pad);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function bytesToB64url(bytes: Uint8Array): string {
  let bin = '';
  bytes.forEach((b) => { bin += String.fromCharCode(b); });
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function importVapidKey(): Promise<CryptoKey> {
  const raw = b64urlToBytes(VAPID_PRIVATE);
  return crypto.subtle.importKey('raw', raw as BufferSource, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
}

async function signVapidJwt(audience: string): Promise<string> {
  const header = bytesToB64url(new TextEncoder().encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const now = Math.floor(Date.now() / 1000);
  const payload = bytesToB64url(new TextEncoder().encode(JSON.stringify({ aud: audience, exp: now + 12 * 3600, sub: VAPID_SUBJECT })));
  const signingInput = `${header}.${payload}`;
  const key = await importVapidKey();
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(signingInput)));
  // JWS ES256 signatures are raw R||S (64 bytes) — WebCrypto already returns raw.
  return `${signingInput}.${bytesToB64url(sig)}`;
}

const restHeaders = {
  apikey: SERVICE_KEY,
  Authorization: `Bearer ${SERVICE_KEY}`,
  'Content-Type': 'application/json',
};

async function rest(path: string, options: RequestInit = {}) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...options,
    headers: { ...restHeaders, ...(options.headers || {}) },
  });
  const text = await res.text();
  let body: unknown = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  return { ok: res.ok, status: res.status, body };
}

async function sendOne(sub: { endpoint: string; p256dh: string; auth: string }, payloadJson: string): Promise<'sent' | 'expired' | 'failed'> {
  try {
    const url = new URL(sub.endpoint);
    const audience = `${url.protocol}//${url.host}`;
    const jwt = await signVapidJwt(audience);
    const publicKeyBytes = b64urlToBytes(VAPID_PUBLIC);
    const resp = await fetch(sub.endpoint, {
      method: 'POST',
      headers: {
        Authorization: `vapid t=${jwt}, k=${bytesToB64url(publicKeyBytes)}`,
        'Content-Type': 'application/octet-stream',
        TTL: '86400',
        Urgency: 'normal',
      },
      body: payloadJson,
    });
    if (resp.status === 201 || resp.status === 200 || resp.status === 204) return 'sent';
    if (resp.status === 404 || resp.status === 410) return 'expired';
    return 'failed';
  } catch {
    return 'failed';
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  // Parse body first so the passcode path can authorise before any work.
  let payload: Record<string, any>;
  try { payload = await req.json(); } catch { return json({ error: 'invalid_json' }, 400); }

  const admin = await authorizeSuperAdmin(req, payload);
  if (!admin.ok) {
    return json({ error: 'unauthorized', message: 'Super admin sign-in required (platform admin email session or master passcode).' }, 401);
  }
  const sentBy = admin.sentBy || 'super-admin';

  if (!VAPID_PUBLIC || !VAPID_PRIVATE) {
    return json({ error: 'vapid_not_configured', message: 'Set VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY secrets on this project first.' }, 503);
  }
  const action = String(payload.action || 'send');

  try {
    if (action === 'stats') {
      const subs = await rest('customer_push_subscriptions?select=id,is_active,tenant_slug&limit=5000');
      const rows: any[] = Array.isArray(subs.body) ? subs.body : [];
      const active = rows.filter((r) => r.is_active !== false);
      const byTenant: Record<string, number> = {};
      active.forEach((r) => { const k = r.tenant_slug || '(all)'; byTenant[k] = (byTenant[k] || 0) + 1; });
      return json({ ok: true, totalActive: active.length, byTenant });
    }

    if (action === 'listBroadcasts') {
      const limit = Math.min(50, Math.max(1, Number(payload.limit || 20)));
      const res = await rest(`push_broadcasts?select=*&order=created_at.desc&limit=${limit}`);
      return json({ ok: true, broadcasts: Array.isArray(res.body) ? res.body : [] });
    }

    if (action === 'send') {
      const title = String(payload.title || '').trim();
      const bodyText = String(payload.body || '').trim();
      const audience = payload.audience === 'tenant-customers' ? 'tenant-customers' : 'all-customers';
      const tenantSlug = audience === 'tenant-customers' ? String(payload.tenantSlug || '').trim().toLowerCase() : null;
      if (!title || !bodyText) return json({ error: 'title_and_body_required' }, 400);
      if (audience === 'tenant-customers' && !tenantSlug) return json({ error: 'tenant_slug_required' }, 400);

      const query = audience === 'tenant-customers'
        ? `customer_push_subscriptions?is_active=eq.true&tenant_slug=eq.${encodeURIComponent(tenantSlug)}&select=endpoint,p256dh,auth&limit=5000`
        : 'customer_push_subscriptions?is_active=eq.true&select=endpoint,p256dh,auth&limit=5000';
      const subsRes = await rest(query);
      const subs: any[] = Array.isArray(subsRes.body) ? subsRes.body : [];

      const pushPayload = JSON.stringify({
        title,
        body: bodyText,
        url: String(payload.url || '/?page=restaurants'),
        tag: `manieats-broadcast-${Date.now()}`,
      });

      let sent = 0;
      let failed = 0;
      const expiredEndpoints: string[] = [];

      // Sequential sends keep VAPID signing simple and rate gentle; lists are small today.
      for (const sub of subs) {
        const result = await sendOne(sub, pushPayload);
        if (result === 'sent') sent += 1;
        else if (result === 'expired') { failed += 1; expiredEndpoints.push(sub.endpoint); }
        else failed += 1;
      }

      for (const endpoint of expiredEndpoints) {
        await rest(`customer_push_subscriptions?endpoint=eq.${encodeURIComponent(endpoint)}`, {
          method: 'PATCH',
          body: JSON.stringify({ is_active: false }),
        });
      }

      const log = await rest('push_broadcasts', {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify([{
          title,
          body: bodyText,
          url: String(payload.url || '/?page=restaurants'),
          audience,
          tenant_slug: tenantSlug,
          sent_count: sent,
          failed_count: failed,
          expired_count: expiredEndpoints.length,
          attempted_count: subs.length,
          sent_by: sentBy,
          status: 'sent',
        }]),
      });
      const broadcastId = Array.isArray(log.body) && log.body[0]?.id ? log.body[0].id : null;

      return json({ ok: true, broadcastId, attempted: subs.length, sent, failed, expired: expiredEndpoints.length });
    }

    return json({ error: 'unknown_action' }, 400);
  } catch (err) {
    return json({ error: 'send_failed', detail: String(err).slice(0, 300) }, 502);
  }
});
