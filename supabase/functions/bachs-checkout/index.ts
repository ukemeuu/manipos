/**
 * Bachs checkout creation for ManiPOS.
 *
 * Purposes:
 *  - order:        guest pays for a microsite/POS order. Amount is read from
 *                  pos_orders (never the body). Charge-then-transfer model:
 *                  no transfer_data here — the restaurant's net share is
 *                  transferred later via bachs-connect after fulfilment.
 *  - tenant_plan:  restaurant pays its monthly/annual ManiPOS plan (M-Pesa).
 *  - setup_fee:    one-time onboarding/setup fee for a tier.
 *  - trader_plan:  Trader Invoices subscriber pays KES 290/700 per month.
 *
 * The verified bachs-webhook (collection.succeeded) is the source of truth
 * for activation — nothing here marks anything paid.
 *
 * Self-contained on purpose (REST directly, no esm.sh imports), like mpesa-stk.
 */

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') || SERVICE_KEY;
const BACHS_SECRET_KEY = Deno.env.get('BACHS_SECRET_KEY') || '';
const BACHS_BASE = (Deno.env.get('BACHS_ENVIRONMENT') || 'sandbox') === 'production'
  ? 'https://api.bachs.io'
  : 'https://sandbox-api.bachs.io';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-tenant-id',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS },
  });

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
  let parsed: unknown = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
  return { ok: res.ok, status: res.status, body: parsed as any };
}

async function bachs(path: string, body: Record<string, unknown>, idempotencyKey: string) {
  const res = await fetch(`${BACHS_BASE}${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${BACHS_SECRET_KEY}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': idempotencyKey,
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let parsed: any = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
  return { ok: res.ok, status: res.status, body: parsed };
}

async function getCaller(req: Request) {
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
  if (!token) return null;
  const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: ANON_KEY, Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return null;
  const user = await res.json().catch(() => null);
  return user?.id ? user : null;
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

async function findStaff(user: any, restaurantId: string) {
  const byUid = await rest(
    `/staff_access?auth_uid=eq.${encodeURIComponent(String(user.id))}&restaurant_id=eq.${encodeURIComponent(restaurantId)}&select=id,name,role,permissions,active,email&limit=1`,
  );
  const row = byUid.ok && Array.isArray(byUid.body) && byUid.body[0] ? byUid.body[0] : null;
  if (row) return row;
  if (user.email) {
    const byEmail = await rest(
      `/staff_access?email=ilike.${encodeURIComponent(String(user.email))}&restaurant_id=eq.${encodeURIComponent(restaurantId)}&select=id,name,role,permissions,active,email&limit=1`,
    );
    return byEmail.ok && Array.isArray(byEmail.body) && byEmail.body[0] ? byEmail.body[0] : null;
  }
  return null;
}

async function isSuperadmin(user: any) {
  const envList = (Deno.env.get('SUPERADMIN_EMAILS') || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (user?.email && envList.includes(String(user.email).toLowerCase())) return true;
  if (!user?.email) return false;
  const res = await rest(`/platform_admins?email=eq.${encodeURIComponent(String(user.email))}&select=email&limit=1`);
  return res.ok && Array.isArray(res.body) && res.body.length > 0;
}

async function assertTenantAdmin(user: any, restaurantId: string) {
  if (!user) return null;
  if (await isSuperadmin(user)) return { role: 'admin', name: user.email || 'Superadmin' };
  const staff = await findStaff(user, restaurantId);
  if (!staff || staff.active === false || !hasManageStaff(staff)) return null;
  return staff;
}

function safeOrigin(raw: unknown): string {
  const fallback = 'https://manipos.com';
  try {
    const url = new URL(String(raw || fallback));
    const host = url.hostname.toLowerCase();
    if (host === 'manipos.com' || host.endsWith('.manipos.com') || host === 'localhost' || host === '127.0.0.1') {
      return url.origin;
    }
  } catch { /* fall through */ }
  return fallback;
}

const money = (n: number) => Number(n || 0).toFixed(2);
const TENANT_MONTHLY: Record<string, number> = {
  starter: 7500,
  growth: 12500,
  enterprise: 25000,
  delivery_only: 2500,
};
const SETUP_FEES: Record<string, number> = {
  starter: 20000,
  growth: 45000,
  enterprise: 95000,
  delivery_only: 15000,
  feedback_only: 15000,
};
const TRADER_PRICES: Record<string, number> = { starter: 290, unlimited: 700 };

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ ok: false, error: 'Method not allowed' }, 405);
  if (!BACHS_SECRET_KEY) return json({ ok: false, error: 'bachs_not_configured' }, 503);

  try {
    const body = await req.json().catch(() => ({}));
    const purpose = String(body.purpose || 'order');
    const origin = safeOrigin(body.origin || body.return_origin);

    // ---- Resolve amount + ownership per purpose (amounts never from body) ----
    let amount = 0;
    let restaurantId: string | null = null;
    let traderId: string | null = null;
    let orderId: string | null = null;
    let plan: string | null = null;
    let billingCycle: string | null = null;
    let customerEmail: string | null = null;
    let successUrl = '';
    let cancelUrl = '';
    const metadata: Record<string, string> = { purpose };

    if (purpose === 'order') {
      orderId = String(body.order_id || '').trim();
      if (!orderId) return json({ ok: false, error: 'order_id is required.' }, 400);
      const ordRes = await rest(
        `/pos_orders?id=eq.${encodeURIComponent(orderId)}&select=id,total_amount,restaurant_id,ticket_number,payment_status&limit=1`,
      );
      const order = ordRes.ok && Array.isArray(ordRes.body) && ordRes.body[0] ? ordRes.body[0] : null;
      if (!order) return json({ ok: false, error: 'Order not found.' }, 404);
      if (String(order.payment_status || '').toLowerCase() === 'paid') {
        return json({ ok: false, error: 'This order is already paid.' }, 409);
      }
      restaurantId = order.restaurant_id || null;
      if (!restaurantId) return json({ ok: false, error: 'Order has no restaurant.' }, 400);
      const [acctRes, setRes] = await Promise.all([
        rest(`/tenant_bachs_accounts?restaurant_id=eq.${encodeURIComponent(restaurantId)}&select=bachs_account_id&limit=1`),
        rest(`/restaurant_settings?restaurant_id=eq.${encodeURIComponent(restaurantId)}&select=bachs_payments_enabled&limit=1`),
      ]);
      const acct = acctRes.ok && Array.isArray(acctRes.body) && acctRes.body[0] ? acctRes.body[0] : null;
      const setRow = setRes.ok && Array.isArray(setRes.body) && setRes.body[0] ? setRes.body[0] : null;
      if (!acct?.bachs_account_id || !setRow?.bachs_payments_enabled) {
        return json({ ok: false, error: 'Bachs payments are not enabled for this store.' }, 409);
      }
      amount = Number(order.total_amount || 0);
      metadata.order_id = order.id;
      metadata.restaurant_id = restaurantId;
      if (order.ticket_number != null) metadata.ticket_number = String(order.ticket_number);
      successUrl = `${origin}/?bachs_return=success&order_id=${order.id}`;
      cancelUrl = `${origin}/?bachs_return=cancel&order_id=${order.id}`;
    } else if (purpose === 'tenant_plan' || purpose === 'setup_fee') {
      restaurantId = String(body.restaurant_id || '').trim() || null;
      plan = String(body.plan || '').trim().toLowerCase();
      billingCycle = purpose === 'tenant_plan'
        ? (String(body.billing_cycle || 'monthly').toLowerCase() === 'annual' ? 'annual' : 'monthly')
        : null;
      if (!restaurantId || !plan) return json({ ok: false, error: 'restaurant_id and plan are required.' }, 400);
      const caller = await getCaller(req);
      const staff = await assertTenantAdmin(caller, restaurantId);
      if (!staff) return json({ ok: false, error: 'Only a tenant admin/manager can pay for this plan.' }, 403);
      customerEmail = caller?.email || null;

      if (purpose === 'setup_fee') {
        amount = SETUP_FEES[plan] || 0;
      } else if (plan === 'feedback_only') {
        const setRes = await rest(
          `/restaurant_settings?restaurant_id=eq.${encodeURIComponent(restaurantId)}&select=feedback_plan&limit=1`,
        );
        const setRow = setRes.ok && Array.isArray(setRes.body) && setRes.body[0] ? setRes.body[0] : null;
        const monthly = String(setRow?.feedback_plan || 'basic_60') === 'unlimited' ? 2500 : 1500;
        amount = billingCycle === 'annual' ? monthly * 10 : monthly;
      } else {
        const monthly = TENANT_MONTHLY[plan] || 0;
        amount = monthly ? (billingCycle === 'annual' ? monthly * 10 : monthly) : 0;
      }
      if (!amount) return json({ ok: false, error: `Unknown plan: ${plan}` }, 400);
      metadata.restaurant_id = restaurantId;
      metadata.plan = plan;
      if (billingCycle) metadata.billing_cycle = billingCycle;
      successUrl = `${origin}/#/billing?bachs_return=success`;
      cancelUrl = `${origin}/#/billing?bachs_return=cancel`;
    } else if (purpose === 'trader_plan') {
      plan = String(body.plan || '').trim().toLowerCase();
      amount = TRADER_PRICES[plan] || 0;
      if (!amount) return json({ ok: false, error: `Unknown trader plan: ${plan}` }, 400);
      const caller = await getCaller(req);
      if (!caller?.id) return json({ ok: false, error: 'Sign in to Trader Invoices first.' }, 401);
      const profRes = await rest(`/trader_profiles?id=eq.${encodeURIComponent(String(caller.id))}&select=id,email&limit=1`);
      const profile = profRes.ok && Array.isArray(profRes.body) && profRes.body[0] ? profRes.body[0] : null;
      if (!profile) return json({ ok: false, error: 'Trader profile not found.' }, 404);
      traderId = profile.id;
      customerEmail = caller.email || profile.email || null;
      metadata.trader_id = traderId;
      metadata.plan = plan;
      successUrl = `${origin}/#/invoices?bachs_return=success`;
      cancelUrl = `${origin}/#/invoices?bachs_return=cancel`;
    } else {
      return json({ ok: false, error: `Unknown purpose: ${purpose}` }, 400);
    }

    if (!(amount > 0)) return json({ ok: false, error: 'Amount must be greater than zero.' }, 400);

    // ---- Ledger row first (reference unique forever per Bachs org) ----
    const reference = `MP-${Date.now().toString(36).toUpperCase()}-${crypto.randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase()}`;
    const txnRes = await rest('/payment_transactions', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        provider: 'bachs',
        purpose,
        restaurant_id: restaurantId,
        trader_id: traderId,
        order_id: orderId,
        plan,
        billing_cycle: billingCycle,
        reference,
        amount: money(amount),
        currency: 'KES',
        status: 'created',
        metadata,
      }),
    });
    if (!txnRes.ok) {
      return json({ ok: false, error: 'Could not record the payment attempt.', detail: txnRes.body }, 500);
    }

    // ---- Create hosted checkout (raw amount, M-Pesa corridor for KES) ----
    const checkoutBody: Record<string, unknown> = {
      pricing: { currency: 'KES', amount: money(amount) },
      payment_method_types: ['MOMO_KES'],
      reference,
      success_url: successUrl,
      cancel_url: cancelUrl,
      metadata,
    };
    if (customerEmail) checkoutBody.customer = { email: customerEmail };
    if (purpose === 'order' && body.customer_email) {
      checkoutBody.customer = { email: String(body.customer_email) };
    }

    const created = await bachs('/v1/checkout-sessions', checkoutBody, reference);
    const checkoutUrl = created.body?.checkout_url || created.body?.url || null;
    const checkoutId = created.body?.checkout_id || created.body?.id || null;
    if (!created.ok || !checkoutUrl) {
      await rest(`/payment_transactions?reference=eq.${encodeURIComponent(reference)}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'failed', raw_payment: created.body, updated_at: new Date().toISOString() }),
      });
      const msg = created.body?.message || created.body?.error?.message || created.body?.error || 'Bachs could not create the checkout.';
      return json({ ok: false, error: String(msg), bachs_status: created.status }, 502);
    }

    const syncRes = await rest(`/payment_transactions?reference=eq.${encodeURIComponent(reference)}`, {
      method: 'PATCH',
      body: JSON.stringify({
        status: 'pending',
        checkout_id: checkoutId,
        raw_checkout: created.body,
        updated_at: new Date().toISOString(),
      }),
    });
    if (!syncRes.ok) {
      // Column may lag a code deploy (see 20261227 migration); retry without it
      // so checkout_id/status still land for webhook matching.
      await rest(`/payment_transactions?reference=eq.${encodeURIComponent(reference)}`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: 'pending',
          checkout_id: checkoutId,
          updated_at: new Date().toISOString(),
        }),
      });
    }

    return json({ ok: true, checkout_url: checkoutUrl, checkout_id: checkoutId, reference });
  } catch (err) {
    return json({ ok: false, error: err instanceof Error ? err.message : 'Unexpected error.' }, 500);
  }
});
