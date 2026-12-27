/**
 * Bachs Connect management for ManiPOS (Setup 1 — Marketplace, charge-then-transfer).
 *
 * Actions (all POST, signed-in tenant admin/manager or ManiPOS superadmin):
 *  - create_account:      open a payouts-only connected account for a restaurant
 *                         (no ID/selfie KYC — the restaurant only adds a payout
 *                         destination), save its id, best-effort enable KES balance.
 *  - payout_link:         mint a one-time payout_destination link (bank/M-Pesa).
 *  - account_status:      sync + return the connected account state.
 *  - list_held:           paid microsite orders whose restaurant share is held.
 *  - release_order_share: transfer the held net share to the restaurant account.
 *  - refund_order:        claw back a released share (if still in balance), then
 *                         refund the customer's payment as the platform.
 *
 * Self-contained (REST directly, no esm.sh imports), like admin-create-staff.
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

async function bachs(path: string, opts: { method?: string; body?: Record<string, unknown>; accountId?: string; idempotencyKey?: string } = {}) {
  const res = await fetch(`${BACHS_BASE}${path}`, {
    method: opts.method || 'POST',
    headers: {
      Authorization: `Bearer ${BACHS_SECRET_KEY}`,
      'Content-Type': 'application/json',
      ...(opts.accountId ? { 'X-Account-Id': opts.accountId } : {}),
      ...(opts.idempotencyKey ? { 'Idempotency-Key': opts.idempotencyKey } : {}),
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let parsed: any = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
  return { ok: res.ok, status: res.status, body: parsed };
}

const bachsError = (r: { body: any }) =>
  String(r.body?.message || r.body?.error?.message || r.body?.error || 'Bachs request failed');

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
  if (await isSuperadmin(user)) return { role: 'admin', name: user.email || 'Superadmin', email: user.email };
  const staff = await findStaff(user, restaurantId);
  if (!staff || staff.active === false || !hasManageStaff(staff)) return null;
  return staff;
}

function safeOrigin(raw: unknown): string {
  const fallback = 'https://pos.manipos.com';
  try {
    const url = new URL(String(raw || fallback));
    const host = url.hostname.toLowerCase();
    if (host === 'manipos.com' || host.endsWith('.manipos.com') || host === 'localhost' || host === '127.0.0.1') {
      return url.origin;
    }
  } catch { /* fall through */ }
  return fallback;
}

async function getBachsAccountRow(restaurantId: string) {
  const res = await rest(
    `/tenant_bachs_accounts?restaurant_id=eq.${encodeURIComponent(restaurantId)}&select=*&limit=1`,
  );
  return res.ok && Array.isArray(res.body) && res.body[0] ? res.body[0] : null;
}

async function getOrderTxn(orderId: string) {
  const res = await rest(
    `/payment_transactions?order_id=eq.${encodeURIComponent(orderId)}&purpose=eq.order&select=*&order=created_at.desc&limit=1`,
  );
  return res.ok && Array.isArray(res.body) && res.body[0] ? res.body[0] : null;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ ok: false, error: 'Method not allowed' }, 405);
  if (!BACHS_SECRET_KEY) return json({ ok: false, error: 'bachs_not_configured' }, 503);

  try {
    const body = await req.json().catch(() => ({}));
    const action = String(body.action || '');
    const caller = await getCaller(req);
    if (!caller) return json({ ok: false, error: 'Sign in first.' }, 401);

    // ---- create_account ----
    if (action === 'create_account') {
      const restaurantId = String(body.restaurant_id || '').trim();
      if (!restaurantId) return json({ ok: false, error: 'restaurant_id is required.' }, 400);
      const staff = await assertTenantAdmin(caller, restaurantId);
      if (!staff) return json({ ok: false, error: 'Only a tenant admin/manager can connect Bachs payments.' }, 403);

      const existing = await getBachsAccountRow(restaurantId);
      if (existing?.bachs_account_id) {
        return json({ ok: true, account_id: existing.bachs_account_id, status: existing.status, already: true });
      }

      const contactEmail = String(caller.email || '').trim().toLowerCase();
      if (!contactEmail || contactEmail.endsWith('@manipos.com')) {
        return json({ ok: false, error: 'Connect Bachs with the restaurant owner’s own email (not a ManiPOS address).' }, 400);
      }
      const restRes = await rest(`/restaurants?id=eq.${encodeURIComponent(restaurantId)}&select=id,name,slug&limit=1`);
      const restaurant = restRes.ok && Array.isArray(restRes.body) && restRes.body[0] ? restRes.body[0] : null;
      if (!restaurant) return json({ ok: false, error: 'Restaurant not found.' }, 404);

      const fullName = String(staff.name || caller.email || '').trim();
      const [firstName, ...restName] = fullName.split(/\s+/).filter(Boolean);
      const created = await bachs('/v1/accounts', {
        method: 'POST',
        idempotencyKey: `manipos-tenant-${restaurantId}`,
        body: {
          contact_email: contactEmail,
          display_name: restaurant.name,
          first_name: firstName || 'Owner',
          last_name: restName.join(' ') || restaurant.name,
          country: 'KE',
          entity_type: 'company',
          capabilities: { payouts: { requested: true, international: true } },
          responsibilities: { losses: { collector: 'platform' } },
          dashboard: 'none',
        },
      });
      const accountId = created.body?.id || created.body?.account_id || null;
      if (!created.ok || !accountId) {
        return json({ ok: false, error: bachsError(created), bachs_status: created.status }, 502);
      }

      // Best effort: let the account hold KES balances for local payouts.
      await bachs(`/v1/accounts/${encodeURIComponent(String(accountId))}`, {
        method: 'POST',
        body: { balance_currencies: { KES: true } },
      });

      await rest('/tenant_bachs_accounts?on_conflict=restaurant_id', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify([{
          restaurant_id: restaurantId,
          bachs_account_id: String(accountId),
          contact_email: contactEmail,
          display_name: restaurant.name,
          country: 'KE',
          entity_type: 'company',
          setup_type: 'marketplace',
          status: 'created',
          capabilities: created.body?.capabilities || null,
          last_synced_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }]),
      });
      return json({ ok: true, account_id: String(accountId), status: 'created' });
    }

    // ---- payout_link ----
    if (action === 'payout_link') {
      const restaurantId = String(body.restaurant_id || '').trim();
      const staff = await assertTenantAdmin(caller, restaurantId);
      if (!staff) return json({ ok: false, error: 'Only a tenant admin/manager can add a payout destination.' }, 403);
      const row = await getBachsAccountRow(restaurantId);
      if (!row?.bachs_account_id) return json({ ok: false, error: 'Connect Bachs first.' }, 409);
      const origin = safeOrigin(body.origin);
      const link = await bachs(`/v1/accounts/${encodeURIComponent(row.bachs_account_id)}/account-links`, {
        method: 'POST',
        body: {
          type: 'payout_destination',
          refresh_url: `${origin}/?bachs_payout=refresh`,
          return_url: `${origin}/?bachs_payout=done`,
        },
      });
      if (!link.ok || !link.body?.url) return json({ ok: false, error: bachsError(link), bachs_status: link.status }, 502);
      return json({ ok: true, url: link.body.url, expires_at: link.body.expires_at || null });
    }

    // ---- account_status ----
    if (action === 'account_status') {
      const restaurantId = String(body.restaurant_id || '').trim();
      const staff = await assertTenantAdmin(caller, restaurantId);
      if (!staff) return json({ ok: false, error: 'Not authorised for this restaurant.' }, 403);
      const row = await getBachsAccountRow(restaurantId);
      if (!row?.bachs_account_id) return json({ ok: true, connected: false });
      const res = await bachs(`/v1/accounts/${encodeURIComponent(row.bachs_account_id)}`, { method: 'GET' });
      let status = row.status || 'created';
      let capabilities = row.capabilities || null;
      if (res.ok) {
        capabilities = res.body?.capabilities || capabilities;
        const enabled = res.body?.enabled_capabilities || [];
        if (Array.isArray(enabled) && enabled.includes('payouts')) status = 'active';
        await rest(`/tenant_bachs_accounts?restaurant_id=eq.${encodeURIComponent(restaurantId)}`, {
          method: 'PATCH',
          headers: { Prefer: 'return=minimal' },
          body: JSON.stringify({
            status,
            capabilities,
            last_synced_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          }),
        });
      }
      return json({
        ok: true,
        connected: true,
        account_id: row.bachs_account_id,
        status,
        payout_destination_status: row.payout_destination_status || null,
        payout_schedule_status: row.payout_schedule_status || null,
        capabilities,
      });
    }

    // ---- list_held ----
    if (action === 'list_held') {
      const restaurantId = String(body.restaurant_id || '').trim();
      const staff = await assertTenantAdmin(caller, restaurantId);
      if (!staff) return json({ ok: false, error: 'Not authorised for this restaurant.' }, 403);
      const res = await rest(
        `/payment_transactions?restaurant_id=eq.${encodeURIComponent(restaurantId)}&purpose=eq.order&status=eq.paid&share_status=eq.held&select=id,order_id,amount,currency,fee_amount,seller_share_amount,seller_share_currency,settlement_amount,settlement_currency,settlement_share_amount,paid_at,created_at&order=created_at.desc&limit=50`,
      );
      const rows = res.ok && Array.isArray(res.body) ? res.body : [];
      const orderIds = rows.map((r: any) => r.order_id).filter(Boolean);
      let ticketMap: Record<string, any> = {};
      if (orderIds.length) {
        const ordRes = await rest(
          `/pos_orders?id=in.(${orderIds.map((id: string) => encodeURIComponent(id)).join(',')})&select=id,ticket_number,status`,
        );
        if (ordRes.ok && Array.isArray(ordRes.body)) {
          for (const o of ordRes.body) ticketMap[o.id] = o;
        }
      }
      return json({
        ok: true,
        held: rows.map((r: any) => ({
          id: r.id,
          order_id: r.order_id,
          ticket_number: ticketMap[r.order_id]?.ticket_number ?? null,
          order_status: ticketMap[r.order_id]?.status ?? null,
          amount: r.amount,
          currency: r.currency,
          fee_amount: r.fee_amount,
          seller_share_amount: r.seller_share_amount,
          seller_share_currency: r.seller_share_currency,
          settlement_amount: r.settlement_amount,
          settlement_currency: r.settlement_currency,
          settlement_share_amount: r.settlement_share_amount,
          paid_at: r.paid_at,
        })),
      });
    }

    // ---- release_order_share ----
    if (action === 'release_order_share') {
      const orderId = String(body.order_id || '').trim();
      if (!orderId) return json({ ok: false, error: 'order_id is required.' }, 400);
      const txn = await getOrderTxn(orderId);
      if (!txn) return json({ ok: false, error: 'No Bachs payment found for this order.' }, 404);
      const staff = await assertTenantAdmin(caller, String(txn.restaurant_id || ''));
      if (!staff) return json({ ok: false, error: 'Not authorised to release this payout.' }, 403);
      if (txn.status !== 'paid') return json({ ok: false, error: 'This order payment is not marked paid.' }, 409);
      if (txn.share_status === 'released') return json({ ok: true, already: true, transfer_id: txn.share_transfer_id });
      const row = await getBachsAccountRow(String(txn.restaurant_id));
      if (!row?.bachs_account_id) return json({ ok: false, error: 'Restaurant has no Bachs account yet.' }, 409);
      // KES (and other MoMo currencies) settle converted to USD — balances
      // only hold USD/NGN, so a KES transfer would fail. When settlement
      // data exists, release the net settled share in that currency.
      const settledShare = Number(txn.settlement_share_amount || 0);
      const settledCurrency = String(txn.settlement_currency || '');
      const useSettlement = settledShare > 0 && settledCurrency && settledCurrency !== String(txn.currency || '');
      const share = useSettlement ? settledShare : Number(txn.seller_share_amount || 0);
      if (!(share > 0)) return json({ ok: false, error: 'No releasable share recorded for this order.' }, 409);
      const currency = useSettlement ? settledCurrency : String(txn.seller_share_currency || txn.currency || 'KES');
      const transfer = await bachs('/v1/transfers', {
        method: 'POST',
        idempotencyKey: `release-${orderId}`,
        body: {
          destination: row.bachs_account_id,
          amount: share.toFixed(2),
          currency,
          description: `ManiPOS microsite order share ${orderId}`,
          metadata: { order_id: orderId, payment_transaction_id: txn.id, kes_share: txn.seller_share_amount ?? null, kes_currency: txn.currency ?? null },
        },
      });
      if (!transfer.ok) return json({ ok: false, error: bachsError(transfer), bachs_status: transfer.status }, 502);
      await rest(`/payment_transactions?id=eq.${encodeURIComponent(txn.id)}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          share_status: 'released',
          share_transfer_id: transfer.body?.id || null,
          share_released_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }),
      });
      return json({ ok: true, transfer_id: transfer.body?.id || null });
    }

    // ---- refund_order ----
    if (action === 'refund_order') {
      const orderId = String(body.order_id || '').trim();
      if (!orderId) return json({ ok: false, error: 'order_id is required.' }, 400);
      const txn = await getOrderTxn(orderId);
      if (!txn) return json({ ok: false, error: 'No Bachs payment found for this order.' }, 404);
      const staff = await assertTenantAdmin(caller, String(txn.restaurant_id || ''));
      if (!staff) return json({ ok: false, error: 'Not authorised to refund this order.' }, 403);
      if (txn.status !== 'paid') return json({ ok: false, error: 'This payment cannot be refunded now.' }, 409);
      if (!txn.charge_id) return json({ ok: false, error: 'Missing Bachs charge id for this payment.' }, 409);

      let clawback: string = 'not_needed';
      const row = await getBachsAccountRow(String(txn.restaurant_id));
      // Claw back in the currency the share was actually released in.
      const settledShare = Number(txn.settlement_share_amount || 0);
      const settledCurrency = String(txn.settlement_currency || '');
      const useSettlementClawback = settledShare > 0 && settledCurrency && settledCurrency !== String(txn.currency || '');
      const clawAmount = useSettlementClawback ? settledShare : Number(txn.seller_share_amount || 0);
      const clawCurrency = useSettlementClawback ? settledCurrency : String(txn.seller_share_currency || txn.currency || 'KES');
      if (txn.share_status === 'released' && row?.bachs_account_id && clawAmount > 0) {
        const back = await bachs('/v1/transfers', {
          method: 'POST',
          accountId: row.bachs_account_id,
          idempotencyKey: `clawback-${orderId}`,
          body: {
            destination: 'self',
            amount: clawAmount.toFixed(2),
            currency: clawCurrency,
            description: `Refund clawback for order ${orderId}`,
            metadata: { order_id: orderId },
          },
        });
        clawback = back.ok ? 'done' : `failed: ${bachsError(back)}`;
      }

      const refund = await bachs('/v1/refunds', {
        method: 'POST',
        idempotencyKey: `refund-${orderId}`,
        body: {
          charge_id: txn.charge_id,
          reference: `REF-${orderId.slice(0, 8).toUpperCase()}`,
          reason: String(body.reason || 'Order refunded via ManiPOS'),
        },
      });
      if (!refund.ok) {
        return json({ ok: false, error: bachsError(refund), clawback, bachs_status: refund.status }, 502);
      }
      await rest(`/payment_transactions?id=eq.${encodeURIComponent(txn.id)}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ status: 'refunding', updated_at: new Date().toISOString() }),
      });
      return json({ ok: true, refund_id: refund.body?.refund_id || refund.body?.id || null, clawback });
    }

    return json({ ok: false, error: `Unknown action: ${action}` }, 400);
  } catch (err) {
    return json({ ok: false, error: err instanceof Error ? err.message : 'Unexpected error.' }, 500);
  }
});
