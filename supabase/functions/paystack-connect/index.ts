/**
 * Paystack Connect management for ManiPOS.
 *
 * Platform model (like bachs-connect): the customer pays the ManiPOS main
 * Paystack account; the restaurant's net share is held in the ledger and
 * transferred out only after the order completes.
 *
 * Actions (all POST, signed-in tenant admin/manager or ManiPOS superadmin):
 *  - resolve_account:  verify a KE bank account / M-Pesa number (Paystack
 *                      /bank/resolve). Pure validation, stores nothing.
 *  - add_recipient:    create a Transfer Recipient for the restaurant
 *                      (mobile_money for M-Pesa, nuban for bank), save code.
 *  - recipient_status: sync + return the saved recipient.
 *  - list_held:        paid microsite orders whose share is still held.
 *  - release_order_share: initiate a Transfer of the held net share.
 *  - refund_order:     refund via Paystack /refund; clawback not applicable
 *                      (funds leave as a transfer the platform initiates, so
 *                      an un-released share simply stays held on refund).
 *
 * Self-contained (REST directly, no esm.sh imports), like admin-create-staff.
 */

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') || SERVICE_KEY;
const PAYSTACK_SECRET_KEY = Deno.env.get('PAYSTACK_SECRET_KEY') || '';
const PAYSTACK_BASE = 'https://api.paystack.co';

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

async function paystack(method: string, path: string, body?: Record<string, unknown>) {
  const res = await fetch(`${PAYSTACK_BASE}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${PAYSTACK_SECRET_KEY}`,
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let parsed: any = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
  return { ok: res.ok, status: res.status, body: parsed };
}

const paystackError = (r: { body: any }) =>
  String(r.body?.message || r.body?.error?.message || r.body?.error || 'Paystack request failed');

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

async function getRecipientRow(restaurantId: string) {
  const res = await rest(
    `/tenant_paystack_accounts?restaurant_id=eq.${encodeURIComponent(restaurantId)}&select=*&limit=1`,
  );
  return res.ok && Array.isArray(res.body) && res.body[0] ? res.body[0] : null;
}

async function getOrderTxn(orderId: string) {
  const res = await rest(
    `/payment_transactions?order_id=eq.${encodeURIComponent(orderId)}&purpose=eq.order&provider=eq.paystack&select=*&order=created_at.desc&limit=1`,
  );
  return res.ok && Array.isArray(res.body) && res.body[0] ? res.body[0] : null;
}

const toSubunit = (major: number) => Math.round(Number(major || 0) * 100);
const digitsOnly = (v: unknown) => String(v || '').replace(/[^0-9]/g, '');

// Normalise a KE phone to international digits Paystack accepts for mobile_money:
// 0712..., +254712..., 254712... all → 254712...
function normaliseKePhone(raw: unknown): string | null {
  let d = digitsOnly(raw);
  if (d.startsWith('0')) d = `254${d.slice(1)}`;
  if (d.startsWith('254') && d.length === 12) return d;
  if (d.length >= 9 && d.length <= 12) return d.startsWith('254') ? d : `254${d}`;
  return null;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ ok: false, error: 'Method not allowed' }, 405);
  if (!PAYSTACK_SECRET_KEY) return json({ ok: false, error: 'paystack_not_configured' }, 503);

  try {
    const body = await req.json().catch(() => ({}));
    const action = String(body.action || '');
    const caller = await getCaller(req);
    if (!caller) return json({ ok: false, error: 'Sign in first.' }, 401);

    // ---- resolve_account (validation only) ----
    if (action === 'resolve_account') {
      const restaurantId = String(body.restaurant_id || '').trim();
      const staff = await assertTenantAdmin(caller, restaurantId);
      if (!staff) return json({ ok: false, error: 'Not authorised for this restaurant.' }, 403);
      const type = String(body.type || 'mobile_money').toLowerCase();
      if (type === 'mobile_money') {
        const phone = normaliseKePhone(body.account_number);
        if (!phone) return json({ ok: false, error: 'Enter a valid Kenyan phone number (e.g. 0712 345 678).' }, 400);
        // Paystack's /bank/resolve needs a bank_code; for M-Pesa the widely
        // used code path is recipient creation itself. Resolve via bank
        // endpoint when a bank_code is supplied, else echo the normalised number.
        const bankCode = String(body.bank_code || '').trim();
        if (bankCode) {
          const res = await paystack('GET', `/bank/resolve?account_number=${encodeURIComponent(phone)}&bank_code=${encodeURIComponent(bankCode)}`);
          if (!res.ok) return json({ ok: false, error: paystackError(res) }, 502);
          return json({ ok: true, account_name: res.body?.data?.account_name || null, account_number: res.body?.data?.account_number || phone });
        }
        return json({ ok: true, account_name: String(body.account_name || '').trim() || null, account_number: phone });
      }
      // bank account
      const accountNumber = digitsOnly(body.account_number);
      const bankCode = String(body.bank_code || '').trim();
      if (!accountNumber || !bankCode) return json({ ok: false, error: 'Bank account number and bank are required.' }, 400);
      const res = await paystack('GET', `/bank/resolve?account_number=${encodeURIComponent(accountNumber)}&bank_code=${encodeURIComponent(bankCode)}`);
      if (!res.ok) return json({ ok: false, error: paystackError(res) }, 502);
      return json({ ok: true, account_name: res.body?.data?.account_name || null, account_number: res.body?.data?.account_number || accountNumber });
    }

    // ---- add_recipient ----
    if (action === 'add_recipient') {
      const restaurantId = String(body.restaurant_id || '').trim();
      if (!restaurantId) return json({ ok: false, error: 'restaurant_id is required.' }, 400);
      const staff = await assertTenantAdmin(caller, restaurantId);
      if (!staff) return json({ ok: false, error: 'Only a tenant admin/manager can add a payout destination.' }, 403);

      const existing = await getRecipientRow(restaurantId);
      if (existing?.recipient_code) {
        return json({ ok: true, recipient_code: existing.recipient_code, status: existing.status, already: true });
      }

      const type = String(body.type || 'mobile_money').toLowerCase();
      const accountName = String(body.account_name || staff.name || caller.email || '').trim();
      const restRes = await rest(`/restaurants?id=eq.${encodeURIComponent(restaurantId)}&select=id,name,slug&limit=1`);
      const restaurant = restRes.ok && Array.isArray(restRes.body) && restRes.body[0] ? restRes.body[0] : null;
      if (!restaurant) return json({ ok: false, error: 'Restaurant not found.' }, 404);

      let recipientBody: Record<string, unknown>;
      let accountNumberOut = '';
      let bankCodeOut = '';
      if (type === 'mobile_money') {
        const phone = normaliseKePhone(body.account_number);
        if (!phone) return json({ ok: false, error: 'Enter a valid Kenyan phone number (e.g. 0712 345 678).' }, 400);
        accountNumberOut = phone;
        recipientBody = {
          type: 'mobile_money',
          name: accountName || restaurant.name,
          account_number: phone,
          bank_code: 'MPESA',
          currency: 'KES',
          description: `ManiPOS payout — ${restaurant.name}`,
        };
      } else {
        const accountNumber = digitsOnly(body.account_number);
        const bankCode = String(body.bank_code || '').trim();
        if (!accountNumber || !bankCode) return json({ ok: false, error: 'Bank account number and bank are required.' }, 400);
        accountNumberOut = accountNumber;
        bankCodeOut = bankCode;
        recipientBody = {
          type: 'nuban',
          name: accountName || restaurant.name,
          account_number: accountNumber,
          bank_code: bankCode,
          currency: 'KES',
          description: `ManiPOS payout — ${restaurant.name}`,
        };
      }

      const created = await paystack('POST', '/transferrecipient', recipientBody);
      const recipientCode = created.body?.data?.recipient_code || null;
      if (!created.ok || !recipientCode) {
        return json({ ok: false, error: paystackError(created), paystack_status: created.status }, 502);
      }
      const details = created.body?.data?.details || {};

      await rest('/tenant_paystack_accounts?on_conflict=restaurant_id', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify([{
          restaurant_id: restaurantId,
          recipient_code: recipientCode,
          recipient_type: type === 'mobile_money' ? 'mobile_money' : 'nuban',
          account_name: details.account_name || accountName || restaurant.name,
          account_number: details.account_number || accountNumberOut,
          bank_code: details.bank_code || bankCodeOut || (type === 'mobile_money' ? 'MPESA' : ''),
          bank_name: details.bank_name || null,
          currency: 'KES',
          country: 'KE',
          status: 'created',
          updated_at: new Date().toISOString(),
        }]),
      });
      return json({ ok: true, recipient_code: recipientCode, status: 'created' });
    }

    // ---- recipient_status ----
    if (action === 'recipient_status') {
      const restaurantId = String(body.restaurant_id || '').trim();
      const staff = await assertTenantAdmin(caller, restaurantId);
      if (!staff) return json({ ok: false, error: 'Not authorised for this restaurant.' }, 403);
      const row = await getRecipientRow(restaurantId);
      if (!row?.recipient_code) return json({ ok: true, connected: false });
      const res = await paystack('GET', `/transferrecipient/${encodeURIComponent(row.recipient_code)}`);
      let status = row.status || 'created';
      if (res.ok && res.body?.data?.active === true) {
        status = 'active';
        await rest(`/tenant_paystack_accounts?restaurant_id=eq.${encodeURIComponent(restaurantId)}`, {
          method: 'PATCH',
          headers: { Prefer: 'return=minimal' },
          body: JSON.stringify({ status, updated_at: new Date().toISOString() }),
        });
      }
      return json({
        ok: true,
        connected: true,
        recipient_code: row.recipient_code,
        status,
        recipient_type: row.recipient_type,
        account_name: row.account_name,
        account_number: row.account_number,
        bank_name: row.bank_name,
      });
    }

    // ---- list_held ----
    if (action === 'list_held') {
      const restaurantId = String(body.restaurant_id || '').trim();
      const staff = await assertTenantAdmin(caller, restaurantId);
      if (!staff) return json({ ok: false, error: 'Not authorised for this restaurant.' }, 403);
      const res = await rest(
        `/payment_transactions?restaurant_id=eq.${encodeURIComponent(restaurantId)}&purpose=eq.order&provider=eq.paystack&status=eq.paid&share_status=eq.held&select=id,order_id,amount,currency,fee_amount,seller_share_amount,seller_share_currency,paystack_reference,paid_at,created_at&order=created_at.desc&limit=50`,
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
          paystack_reference: r.paystack_reference,
          paid_at: r.paid_at,
        })),
      });
    }

    // ---- release_order_share ----
    if (action === 'release_order_share') {
      const orderId = String(body.order_id || '').trim();
      if (!orderId) return json({ ok: false, error: 'order_id is required.' }, 400);
      const txn = await getOrderTxn(orderId);
      if (!txn) return json({ ok: false, error: 'No Paystack payment found for this order.' }, 404);
      const staff = await assertTenantAdmin(caller, String(txn.restaurant_id || ''));
      if (!staff) return json({ ok: false, error: 'Not authorised to release this payout.' }, 403);
      if (txn.status !== 'paid') return json({ ok: false, error: 'This order payment is not marked paid.' }, 409);
      if (txn.share_status === 'released') return json({ ok: true, already: true, transfer_code: txn.paystack_transfer_code });

      const row = await getRecipientRow(String(txn.restaurant_id));
      if (!row?.recipient_code) return json({ ok: false, error: 'Restaurant has no payout destination yet. Add a bank/M-Pesa recipient first.' }, 409);

      const share = Number(txn.seller_share_amount || 0);
      if (!(share > 0)) return json({ ok: false, error: 'No releasable share recorded for this order.' }, 409);
      const currency = String(txn.seller_share_currency || txn.currency || 'KES');
      const transferRef = `TRF-${String(orderId).replace(/-/g, '').slice(0, 16).toUpperCase()}-${Date.now().toString(36).toUpperCase()}`;

      const transfer = await paystack('POST', '/transfer', {
        source: 'balance',
        amount: toSubunit(share),
        recipient: row.recipient_code,
        reference: transferRef,
        currency,
        reason: `ManiPOS microsite order share ${orderId}`,
      });
      const transferCode = transfer.body?.data?.transfer_code || null;
      if (!transfer.ok || !transfer.body?.status) {
        // Paystack may queue with status pending/otp — only treat hard errors as failures.
        if (!transferCode) return json({ ok: false, error: paystackError(transfer), paystack_status: transfer.status }, 502);
      }
      const transferStatus = String(transfer.body?.data?.status || 'pending');

      await rest(`/payment_transactions?id=eq.${encodeURIComponent(txn.id)}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          share_status: transferStatus === 'success' ? 'released' : 'held',
          share_transfer_id: transferCode,
          share_released_at: transferStatus === 'success' ? new Date().toISOString() : null,
          paystack_transfer_code: transferCode,
          paystack_transfer_reference: transferRef,
          dispute_status: transferStatus !== 'success' ? `transfer:${transferStatus}` : txn.dispute_status || null,
          updated_at: new Date().toISOString(),
        }),
      });
      return json({ ok: true, transfer_code: transferCode, transfer_reference: transferRef, transfer_status: transferStatus });
    }

    // ---- refund_order ----
    if (action === 'refund_order') {
      const orderId = String(body.order_id || '').trim();
      if (!orderId) return json({ ok: false, error: 'order_id is required.' }, 400);
      const txn = await getOrderTxn(orderId);
      if (!txn) return json({ ok: false, error: 'No Paystack payment found for this order.' }, 404);
      const staff = await assertTenantAdmin(caller, String(txn.restaurant_id || ''));
      if (!staff) return json({ ok: false, error: 'Not authorised to refund this order.' }, 403);
      if (txn.status !== 'paid') return json({ ok: false, error: 'This payment cannot be refunded now.' }, 409);
      if (!txn.charge_id) return json({ ok: false, error: 'Missing Paystack charge id for this payment.' }, 409);
      if (txn.share_status === 'released') {
        return json({ ok: false, error: 'This order share has already been paid out to the restaurant. Refund manually via the restaurant instead.' }, 409);
      }

      const refund = await paystack('POST', '/refund', {
        transaction: txn.charge_id,
        reason: String(body.reason || 'Order refunded via ManiPOS'),
      });
      if (!refund.ok || !refund.body?.status) {
        return json({ ok: false, error: paystackError(refund), paystack_status: refund.status }, 502);
      }
      await rest(`/payment_transactions?id=eq.${encodeURIComponent(txn.id)}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ status: 'refunding', updated_at: new Date().toISOString() }),
      });
      return json({ ok: true, refund_id: refund.body?.data?.id || null });
    }

    return json({ ok: false, error: `Unknown action: ${action}` }, 400);
  } catch (err) {
    return json({ ok: false, error: err instanceof Error ? err.message : 'Unexpected error.' }, 500);
  }
});
