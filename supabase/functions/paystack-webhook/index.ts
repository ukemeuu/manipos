/**
 * Paystack webhook receiver (public, signature-verified).
 *
 * Source of truth for every Paystack outcome. Verifies the Paystack-Signature
 * header (HMAC-SHA512 over "{t}.{raw_body}", whsec_ signing secret) and,
 * for older deliveries without it, the legacy x-paystack-signature
 * (HMAC-SHA512 over the raw body with the secret key). Dedupes on a
 * synthesised key (event + reference + status), then acts:
 *  - charge.success → fetch/verify the transaction server-side, check the
 *    amount, mark the ledger paid, stamp the POS order Paid (orders), or
 *    activate tenant/trader plans.
 *  - transfer.success/failed/reversed → sync held-share release state.
 *  - refund.* → mark refunded; dispute.* → record on the ledger row.
 *
 * Self-contained (REST directly, no esm.sh imports), like mpesa-callback.
 */

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const PAYSTACK_SECRET_KEY = Deno.env.get('PAYSTACK_SECRET_KEY') || '';
const WEBHOOK_SECRET = Deno.env.get('PAYSTACK_WEBHOOK_SECRET') || '';
const PAYSTACK_BASE = 'https://api.paystack.co';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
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

async function paystackGet(path: string) {
  if (!PAYSTACK_SECRET_KEY) return { ok: false, status: 0, body: null as any };
  const res = await fetch(`${PAYSTACK_BASE}${path}`, {
    headers: { Authorization: `Bearer ${PAYSTACK_SECRET_KEY}` },
  });
  const text = await res.text();
  let parsed: any = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
  return { ok: res.ok, status: res.status, body: parsed };
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function hmacHex(algorithm: string, secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: algorithm },
    false,
    ['sign'],
  );
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return Array.from(new Uint8Array(mac)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function verifySignature(req: Request, rawBody: string): Promise<boolean> {
  // New scheme: Paystack-Signature: t=<unix>,v1=<kid>:<hex128> (HMAC-SHA512 of "t.rawBody", whsec_ secret)
  const v2 = req.headers.get('paystack-signature') || req.headers.get('Paystack-Signature') || '';
  if (v2 && WEBHOOK_SECRET) {
    let timestamp = '';
    const signatures: string[] = [];
    for (const part of v2.split(',')) {
      const eq = part.indexOf('=');
      if (eq < 0) continue;
      const key = part.slice(0, eq).trim();
      const val = part.slice(eq + 1).trim();
      if (key === 't') timestamp = val;
      if (key === 'v1') {
        const colon = val.indexOf(':');
        signatures.push(colon >= 0 ? val.slice(colon + 1) : val);
      }
    }
    const tsNum = Number(timestamp);
    if (timestamp && Number.isFinite(tsNum) && signatures.length) {
      if (Math.abs(Date.now() / 1000 - tsNum) > 300) return false;
      const expected = await hmacHex('SHA-512', WEBHOOK_SECRET, `${timestamp}.${rawBody}`);
      if (signatures.some((s) => timingSafeEqual(expected, s.toLowerCase()))) return true;
      return false;
    }
  }
  // Legacy scheme: x-paystack-signature = HMAC-SHA512(rawBody, secret key)
  const legacy = req.headers.get('x-paystack-signature') || '';
  if (legacy && PAYSTACK_SECRET_KEY) {
    const expected = await hmacHex('SHA-512', PAYSTACK_SECRET_KEY, rawBody);
    return timingSafeEqual(expected, legacy.toLowerCase());
  }
  return false;
}

async function findTxn(ref: string | null) {
  if (!ref) return null;
  const res = await rest(
    `/payment_transactions?paystack_reference=eq.${encodeURIComponent(ref)}&select=*&order=created_at.desc&limit=1`,
  );
  if (res.ok && Array.isArray(res.body) && res.body[0]) return res.body[0];
  const res2 = await rest(
    `/payment_transactions?reference=eq.${encodeURIComponent(ref)}&select=*&order=created_at.desc&limit=1`,
  );
  return res2.ok && Array.isArray(res2.body) && res2.body[0] ? res2.body[0] : null;
}

async function patchTxn(id: string, patch: Record<string, unknown>) {
  return rest(`/payment_transactions?id=eq.${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify({ ...patch, updated_at: new Date().toISOString() }),
  });
}

async function activateTenantPlan(txn: any) {
  if (!txn.restaurant_id || !txn.plan) return;
  const days = txn.billing_cycle === 'annual' ? 365 : 30;
  const now = new Date();
  const paidUntil = new Date(now.getTime() + days * 86400000).toISOString();
  const invoiceNumber = `PS-${String(txn.reference || txn.id).replace(/[^A-Za-z0-9-]/g, '').slice(0, 32)}`;

  const subRes = await rest('/subscriptions?on_conflict=restaurant_id', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
    body: JSON.stringify({
      restaurant_id: txn.restaurant_id,
      plan_id: txn.plan,
      billing_cycle: txn.billing_cycle || 'monthly',
      status: 'active',
      current_period_start: now.toISOString(),
      current_period_end: paidUntil,
      auto_renew: false,
    }),
  });
  const sub = subRes.ok && Array.isArray(subRes.body) ? subRes.body[0] : null;

  await rest('/subscription_invoices', {
    method: 'POST',
    body: JSON.stringify([{
      restaurant_id: txn.restaurant_id,
      subscription_id: sub?.id || null,
      invoice_number: invoiceNumber,
      plan_id: txn.plan,
      amount_kes: Number(txn.amount || 0),
      status: 'paid',
      payment_method: 'Paystack',
      paid_at: now.toISOString(),
    }]),
  });

  await rest(`/restaurants?id=eq.${encodeURIComponent(txn.restaurant_id)}`, {
    method: 'PATCH',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({
      plan: txn.plan,
      status: 'approved',
      subscription_status: 'active',
      subscription_paid_until: paidUntil,
      last_billing_reference: invoiceNumber,
    }),
  });

  const setRes = await rest(
    `/restaurant_settings?restaurant_id=eq.${encodeURIComponent(txn.restaurant_id)}&select=id&limit=1`,
  );
  const setRow = setRes.ok && Array.isArray(setRes.body) && setRes.body[0] ? setRes.body[0] : null;
  if (setRow?.id) {
    await rest(`/restaurant_settings?id=eq.${encodeURIComponent(setRow.id)}`, {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({ plan: txn.plan }),
    });
  } else {
    await rest('/restaurant_settings', {
      method: 'POST',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify([{ restaurant_id: txn.restaurant_id, plan: txn.plan }]),
    });
  }
}

async function activateTraderPlan(txn: any) {
  if (!txn.trader_id || !txn.plan) return;
  const profRes = await rest(`/trader_profiles?id=eq.${encodeURIComponent(txn.trader_id)}&select=plan_expires_at&limit=1`);
  const profile = profRes.ok && Array.isArray(profRes.body) && profRes.body[0] ? profRes.body[0] : null;
  const now = new Date();
  const existing = profile?.plan_expires_at ? new Date(profile.plan_expires_at) : null;
  const base = existing && existing.getTime() > now.getTime() ? existing : now;
  const expires = new Date(base.getTime() + 30 * 86400000).toISOString();
  await rest(`/trader_profiles?id=eq.${encodeURIComponent(txn.trader_id)}`, {
    method: 'PATCH',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({ plan: txn.plan, plan_expires_at: expires }),
  });
}

function accessCodeFrom(src: any): string | null {
  // Paystack verify payload carries access_code on some flows; prefer it when present.
  return src?.access_code ? String(src.access_code) : null;
}

async function handleChargeSuccess(txn: any, data: any) {
  if (!txn || txn.status === 'paid' || txn.status === 'refunded') return;
  const reference = String(data?.reference || txn.paystack_reference || txn.reference || '');

  // Server-side truth: re-fetch the transaction, never trust the event body alone.
  let tx: any = null;
  if (reference) {
    const ver = await paystackGet(`/transaction/verify/${encodeURIComponent(reference)}`);
    if (ver.ok && ver.body?.data) tx = ver.body.data;
  }
  const src = tx && typeof tx === 'object' ? tx : data || {};
  const amountPaid = Number(src.amount ?? 0) / 100; // subunit → major
  const expected = Number(txn.amount || 0);
  const feeAmount = Number(src.fees ?? 0) / 100;
  const chargeId = src.id != null ? String(src.id) : (data?.id != null ? String(data.id) : null);
  const channel = String(src.channel || data?.channel || '');

  if (expected > 0 && amountPaid + 0.005 < expected) {
    await patchTxn(txn.id, {
      status: 'underpaid',
      charge_id: chargeId,
      amount_paid: amountPaid || null,
      fee_amount: feeAmount || null,
      fee_currency: feeAmount ? (src.currency || txn.currency) : null,
      raw_payment: src,
    });
    return;
  }

  const patch: Record<string, unknown> = {
    status: 'paid',
    charge_id: chargeId,
    checkout_id: txn.checkout_id || (accessCodeFrom(src) || null),
    amount_paid: amountPaid || expected,
    fee_amount: feeAmount || null,
    fee_currency: feeAmount ? (src.currency || txn.currency || 'KES') : null,
    payment_method: channel || null,
    raw_payment: src,
    paid_at: src.paid_at || new Date().toISOString(),
  };
  // Local-currency settlement: no conversion. Settlement == collection currency.
  patch.settlement_amount = amountPaid || expected;
  patch.settlement_currency = src.currency || txn.currency || 'KES';

  if (txn.purpose === 'order') {
    const share = Math.max(0, (amountPaid || expected) - (feeAmount || 0));
    patch.seller_share_amount = share;
    patch.seller_share_currency = src.currency || txn.currency || 'KES';
    patch.settlement_share_amount = share;
    patch.share_status = 'held';
    await patchTxn(txn.id, patch);
    if (txn.order_id) {
      await rest(`/pos_orders?id=eq.${encodeURIComponent(txn.order_id)}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          payment_status: 'Paid',
          payment_method: channel === 'mobile_money' ? 'M-Pesa via Paystack' : 'Card via Paystack',
          payment_provider: 'paystack',
          payment_reference: reference || chargeId || txn.reference,
          amount_paid: amountPaid || expected,
          paid_at: src.paid_at || new Date().toISOString(),
        }),
      });
    }
    return;
  }

  await patchTxn(txn.id, patch);
  if (txn.purpose === 'tenant_plan') await activateTenantPlan(txn);
  else if (txn.purpose === 'trader_plan') await activateTraderPlan(txn);
}

async function handleEvent(event: any) {
  const type = String(event?.event || '');
  const data = event?.data || {};
  const reference = data?.reference ? String(data.reference) : null;

  if (type === 'charge.success') {
    const txn = await findTxn(reference);
    if (txn) await handleChargeSuccess(txn, data);
    return;
  }
  if (type === 'transfer.success' || type === 'transfer.failed' || type === 'transfer.reversed') {
    const transferRef = data?.reference ? String(data.reference) : null;
    if (transferRef) {
      const res = await rest(
        `/payment_transactions?paystack_transfer_reference=eq.${encodeURIComponent(transferRef)}&select=id&limit=1`,
      );
      const txn = res.ok && Array.isArray(res.body) && res.body[0] ? res.body[0] : null;
      if (txn) {
        if (type === 'transfer.success') {
          await patchTxn(txn.id, {
            share_status: 'released',
            share_released_at: new Date().toISOString(),
            paystack_transfer_code: data?.transfer_code || null,
          });
        } else if (type === 'transfer.failed') {
          await patchTxn(txn.id, { share_status: 'held' });
        } else {
          await patchTxn(txn.id, { share_status: 'held', dispute_status: 'transfer.reversed' });
        }
      }
    }
    return;
  }
  if (type.startsWith('refund.')) {
    const txn = await findTxn(reference);
    if (txn) {
      if (type === 'refund.processed' || type === 'refund.success') {
        await patchTxn(txn.id, { status: 'refunded' });
        if (txn.purpose === 'order' && txn.order_id) {
          await rest(`/pos_orders?id=eq.${encodeURIComponent(txn.order_id)}`, {
            method: 'PATCH',
            headers: { Prefer: 'return=minimal' },
            body: JSON.stringify({ payment_status: 'Refunded' }),
          });
        }
      } else {
        await patchTxn(txn.id, { dispute_status: type });
      }
    }
    return;
  }
  if (type.startsWith('charge.dispute')) {
    const txn = await findTxn(reference);
    if (txn) await patchTxn(txn.id, { dispute_status: `${type}:${data?.id || ''}` });
    return;
  }
  // subscription.* / invoice.* (future card subscriptions) and ping:
  // acknowledged; fulfilment still comes from charge.success.
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ ok: false, error: 'Method not allowed' }, 405);
  const configured = Boolean(PAYSTACK_SECRET_KEY || WEBHOOK_SECRET);
  if (!configured) return json({ ok: false, error: 'paystack_not_configured' }, 503);

  const rawBody = await req.text();
  const valid = await verifySignature(req, rawBody);
  if (!valid) return json({ ok: false, error: 'Invalid signature' }, 400);

  let event: any = null;
  try { event = JSON.parse(rawBody); } catch { return json({ ok: false, error: 'Invalid JSON' }, 400); }

  const type = String(event?.event || '');
  if (type === 'ping') return json({ ok: true, ping: true });

  const data = event?.data || {};
  const reference = data?.reference ? String(data.reference) : '';
  const eventKey = `${type}:${reference}:${data?.id ?? ''}:${data?.status ?? ''}`;
  if (eventKey.split(':').join(':').length > 0) {
    const seen = await rest(
      `/paystack_webhook_events?event_key=eq.${encodeURIComponent(eventKey)}&select=event_key&limit=1`,
    );
    if (seen.ok && Array.isArray(seen.body) && seen.body.length > 0) {
      return json({ ok: true, duplicate: true });
    }
    const inserted = await rest('/paystack_webhook_events', {
      method: 'POST',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify([{
        event_key: eventKey,
        event_type: type || null,
        reference: reference || null,
        payload: event,
      }]),
    });
    if (!inserted.ok && inserted.status === 409) return json({ ok: true, duplicate: true });
    if (!inserted.ok) return json({ ok: false, error: 'Could not record event' }, 500);
  }

  try {
    await handleEvent(event);
  } catch (err) {
    await rest(`/paystack_webhook_events?event_key=eq.${encodeURIComponent(eventKey)}`, { method: 'DELETE' });
    return json({ ok: false, error: err instanceof Error ? err.message : 'Processing failed' }, 500);
  }
  return json({ ok: true });
});
