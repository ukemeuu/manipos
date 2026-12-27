/**
 * Bachs webhook receiver (public, signature-verified).
 *
 * Source of truth for every Bachs outcome. Verifies X-Bachs-Signature-V2
 * (HMAC-SHA256 over "{timestamp}.{raw_body}", any matching v1 accepted),
 * dedupes on the Bachs event id, and only then acts:
 *  - collection.succeeded / paid checkout.completed → mark the ledger row
 *    paid (amount checked), then fulfil by purpose: stamp the POS order
 *    Paid, activate a tenant plan, activate a Trader plan.
 *  - collection.failed / checkout.expired → ledger only (order stays
 *    Pending so the customer can retry with a fresh checkout).
 *  - transfer.created / payout_destination.approved / account & capability
 *    updates / refunds / disputes → keep our records in sync.
 *
 * Self-contained (REST directly, no esm.sh imports), like mpesa-callback.
 */

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const BACHS_SECRET_KEY = Deno.env.get('BACHS_SECRET_KEY') || '';
const WEBHOOK_SECRET = Deno.env.get('BACHS_WEBHOOK_SECRET') || '';
const BACHS_BASE = (Deno.env.get('BACHS_ENVIRONMENT') || 'sandbox') === 'production'
  ? 'https://api.bachs.io'
  : 'https://sandbox-api.bachs.io';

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

async function bachsGet(path: string, accountId?: string) {
  if (!BACHS_SECRET_KEY) return { ok: false, status: 0, body: null as any };
  const res = await fetch(`${BACHS_BASE}${path}`, {
    headers: {
      Authorization: `Bearer ${BACHS_SECRET_KEY}`,
      ...(accountId ? { 'X-Account-Id': accountId } : {}),
    },
  });
  const text = await res.text();
  let parsed: any = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
  return { ok: res.ok, status: res.status, body: parsed };
}

async function bachsPost(path: string, body: Record<string, unknown>, opts: { accountId?: string; idempotencyKey?: string } = {}) {
  if (!BACHS_SECRET_KEY) return { ok: false, status: 0, body: null as any };
  const res = await fetch(`${BACHS_BASE}${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${BACHS_SECRET_KEY}`,
      'Content-Type': 'application/json',
      ...(opts.accountId ? { 'X-Account-Id': opts.accountId } : {}),
      ...(opts.idempotencyKey ? { 'Idempotency-Key': opts.idempotencyKey } : {}),
    },
    body: JSON.stringify(body),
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

async function verifySignature(req: Request, rawBody: string): Promise<boolean> {
  if (!WEBHOOK_SECRET) return false;
  const v2 = req.headers.get('x-bachs-signature-v2') || '';
  let timestamp = '';
  let signatures: string[] = [];
  if (v2) {
    for (const part of v2.split(',')) {
      const eq = part.indexOf('=');
      if (eq < 0) continue;
      const key = part.slice(0, eq).trim();
      const val = part.slice(eq + 1).trim();
      if (key === 't') timestamp = val;
      if (key === 'v1') signatures.push(val);
    }
  }
  if (!timestamp) timestamp = req.headers.get('x-bachs-timestamp') || '';
  if (!signatures.length) {
    const single = req.headers.get('x-bachs-signature') || '';
    if (single) signatures = [single];
  }
  const tsNum = Number(timestamp);
  if (!timestamp || !Number.isFinite(tsNum) || !signatures.length) return false;
  if (Math.abs(Date.now() / 1000 - tsNum) > 300) return false;

  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(WEBHOOK_SECRET),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${timestamp}.${rawBody}`));
  const expected = Array.from(new Uint8Array(mac)).map((b) => b.toString(16).padStart(2, '0')).join('');
  return signatures.some((s) => timingSafeEqual(expected, s.toLowerCase()));
}

async function findTxn(data: any) {
  const checkoutId = data?.checkout_id || data?.checkout?.id || null;
  const chargeId = data?.charge_id || data?.payment_id || data?.charge?.id || data?.payment?.id || null;
  const reference = data?.reference || data?.metadata?.reference || null;
  const tries: Array<[string, string]> = [];
  if (checkoutId) tries.push(['checkout_id', checkoutId]);
  if (chargeId) tries.push(['charge_id', chargeId]);
  if (reference) tries.push(['reference', reference]);
  for (const [col, val] of tries) {
    const res = await rest(
      `/payment_transactions?${col}=eq.${encodeURIComponent(String(val))}&select=*&order=created_at.desc&limit=1`,
    );
    if (res.ok && Array.isArray(res.body) && res.body[0]) return res.body[0];
  }
  const orderId = data?.metadata?.order_id || null;
  if (orderId) {
    const res = await rest(
      `/payment_transactions?order_id=eq.${encodeURIComponent(String(orderId))}&purpose=eq.order&select=*&order=created_at.desc&limit=1`,
    );
    if (res.ok && Array.isArray(res.body) && res.body[0]) return res.body[0];
  }
  return null;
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
  const invoiceNumber = `BCH-${String(txn.reference || txn.id).replace(/[^A-Za-z0-9-]/g, '').slice(0, 32)}`;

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
      payment_method: 'Bachs M-Pesa',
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

async function handlePaid(txn: any, data: any) {
  if (!txn || txn.status === 'paid' || txn.status === 'refunded') return;
  const chargeId = data?.charge_id || data?.payment_id || data?.charge?.id || data?.payment?.id || txn.charge_id || null;

  // Fees/settlement truth comes from the payment object when reachable.
  let payment: any = null;
  if (chargeId) {
    const payRes = await bachsGet(`/v1/payments/${encodeURIComponent(String(chargeId))}`);
    if (payRes.ok) payment = payRes.body?.payment || payRes.body?.data || payRes.body;
  }
  const src = payment && typeof payment === 'object' ? payment : data || {};
  const feeObj = src.fees && typeof src.fees === 'object' ? src.fees : null;
  const feeAmount = Number(feeObj?.amount ?? src.fee_amount ?? src.fees_amount ?? data?.fee_amount ?? 0) || 0;
  const feeCurrency = String(feeObj?.currency || src.fee_currency || data?.fee_currency || txn.currency || 'KES');
  const amountPaid = Number(src.amount_paid ?? src.amount ?? data?.amount ?? txn.amount) || 0;
  const expected = Number(txn.amount || 0);
  // KES collections settle converted (USD): payment carries
  // settlement_amount/settlement_currency (+ fee_usd). Record them so the
  // restaurant share release transfers in the settlement currency.
  const settlementAmount = Number(src.settlement_amount ?? data?.settlement_amount ?? 0) || null;
  const settlementCurrency = String(src.settlement_currency || data?.settlement_currency || '');
  const feeUsd = Number(src.fee_usd ?? 0) || 0;

  if (expected > 0 && amountPaid + 0.01 < expected) {
    await patchTxn(txn.id, {
      status: 'underpaid',
      charge_id: chargeId,
      amount_paid: amountPaid,
      fee_amount: feeAmount || null,
      fee_currency: feeAmount ? feeCurrency : null,
      raw_payment: src,
    });
    return;
  }

  const patch: Record<string, unknown> = {
    status: 'paid',
    charge_id: chargeId,
    checkout_id: txn.checkout_id || data?.checkout_id || null,
    amount_paid: amountPaid || expected,
    fee_amount: feeAmount || null,
    fee_currency: feeAmount ? feeCurrency : null,
    payment_method: src.payment_method || data?.payment_method || null,
    raw_payment: src,
    paid_at: new Date().toISOString(),
  };
  if (settlementAmount) patch.settlement_amount = settlementAmount;
  if (settlementCurrency) patch.settlement_currency = settlementCurrency;

  if (txn.purpose === 'order') {
    const share = feeCurrency === txn.currency ? Math.max(0, amountPaid - feeAmount) : amountPaid;
    patch.seller_share_amount = share;
    patch.seller_share_currency = txn.currency;
    patch.share_status = 'held';
    if (settlementCurrency && settlementAmount) {
      // Net settled share (what actually landed in the platform balance).
      const feeInSettlement = settlementCurrency === 'USD' && feeUsd > 0 ? feeUsd : 0;
      patch.settlement_share_amount = Math.max(0, settlementAmount - feeInSettlement);
    }
    await patchTxn(txn.id, patch);
    if (txn.order_id) {
      await rest(`/pos_orders?id=eq.${encodeURIComponent(txn.order_id)}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          payment_status: 'Paid',
          payment_method: 'M-Pesa via Bachs',
          payment_provider: 'bachs',
          payment_reference: chargeId || txn.checkout_id || txn.reference,
          amount_paid: amountPaid || expected,
          paid_at: new Date().toISOString(),
        }),
      });
    }
    return;
  }

  await patchTxn(txn.id, patch);
  if (txn.purpose === 'tenant_plan') await activateTenantPlan(txn);
  else if (txn.purpose === 'trader_plan') await activateTraderPlan(txn);
  // setup_fee: ledger row is the record; no entitlement change.
}

async function setPayoutSchedule(accountId: string) {
  for (const currency of ['KES', 'USD']) {
    const res = await bachsPost('/v1/balance_settings', {
      schedule_by_currency: { [currency]: { interval: 'daily', anchor_hour_utc: 13 } },
    }, { accountId });
    if (res.ok) return currency;
  }
  return null;
}

async function handleEvent(event: any) {
  const type = String(event?.type || '');
  const data = event?.data || {};
  const accountId = event?.account || event?.organization_id || null;

  if (type === 'collection.succeeded') {
    const txn = await findTxn(data);
    if (txn) await handlePaid(txn, data);
    return;
  }
  if (type === 'checkout.completed') {
    // Real Bachs payload: no payment_status field — status:"completed" with
    // nested charge.status:"succeeded". Accept any of these paid signals.
    const chargeStatus = String(data?.charge?.status || '').toLowerCase();
    const paidSignal =
      String(data?.payment_status || '').toLowerCase() === 'paid' ||
      chargeStatus === 'succeeded' ||
      chargeStatus === 'paid' ||
      String(data?.status || '').toLowerCase() === 'completed';
    if (paidSignal) {
      const txn = await findTxn(data);
      if (txn) {
        // Re-read: collection.succeeded may have raced us and left status stale.
        const freshRes = await rest(
          `/payment_transactions?id=eq.${encodeURIComponent(txn.id)}&select=*&limit=1`,
        );
        const fresh = freshRes.ok && Array.isArray(freshRes.body) && freshRes.body[0]
          ? freshRes.body[0]
          : txn;
        if (fresh.status !== 'paid' && fresh.paid_at) {
          await patchTxn(fresh.id, { status: 'paid' });
        } else if (fresh.status !== 'paid') {
          await handlePaid(fresh, {
            ...data,
            charge_id: data.charge?.id || data.payment?.id || fresh.charge_id,
            amount: data.charge?.amount || data.amount || fresh.amount,
            payment_method: data.charge?.payment_method || data.payment_method,
            fees: data.charge?.fees || data.fees,
          });
        }
      }
    }
    return;
  }
  if (type === 'collection.failed') {
    const txn = await findTxn(data);
    if (txn && txn.status !== 'paid') await patchTxn(txn.id, { status: 'failed', raw_payment: data });
    return;
  }
  if (type === 'checkout.expired') {
    const txn = await findTxn(data);
    if (txn && txn.status !== 'paid') await patchTxn(txn.id, { status: 'expired' });
    return;
  }
  if (type === 'transfer.created') {
    const chargeId = data?.source_charge_id || null;
    if (chargeId) {
      const res = await rest(`/payment_transactions?charge_id=eq.${encodeURIComponent(String(chargeId))}&select=id&limit=1`);
      const txn = res.ok && Array.isArray(res.body) && res.body[0] ? res.body[0] : null;
      if (txn) {
        await patchTxn(txn.id, {
          share_transfer_id: data?.id || null,
          share_status: 'released',
          share_released_at: new Date().toISOString(),
        });
      }
    }
    return;
  }
  if (type === 'payout_destination.approved') {
    if (accountId) {
      await rest(`/tenant_bachs_accounts?bachs_account_id=eq.${encodeURIComponent(String(accountId))}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ payout_destination_status: 'approved', updated_at: new Date().toISOString() }),
      });
      const acctRes = await rest(
        `/tenant_bachs_accounts?bachs_account_id=eq.${encodeURIComponent(String(accountId))}&select=payout_schedule_status&limit=1`,
      );
      const row = acctRes.ok && Array.isArray(acctRes.body) && acctRes.body[0] ? acctRes.body[0] : null;
      if (row && !row.payout_schedule_status) {
        const currency = await setPayoutSchedule(String(accountId));
        if (currency) {
          await rest(`/tenant_bachs_accounts?bachs_account_id=eq.${encodeURIComponent(String(accountId))}`, {
            method: 'PATCH',
            headers: { Prefer: 'return=minimal' },
            body: JSON.stringify({ payout_schedule_status: `daily_${currency}`, updated_at: new Date().toISOString() }),
          });
        }
      }
    }
    return;
  }
  if (type === 'account.updated' || type === 'capability.updated') {
    if (accountId) {
      await rest(`/tenant_bachs_accounts?bachs_account_id=eq.${encodeURIComponent(String(accountId))}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          status: 'synced',
          capabilities: data?.capabilities || data?.capability || null,
          last_synced_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }),
      });
    }
    return;
  }
  if (type === 'refund.created' || type === 'refund.paid') {
    const txn = await findTxn({ charge_id: data?.charge_id || data?.charge?.id || data?.payment_id });
    if (txn) {
      await patchTxn(txn.id, { status: 'refunded' });
      if (txn.purpose === 'order' && txn.order_id) {
        await rest(`/pos_orders?id=eq.${encodeURIComponent(txn.order_id)}`, {
          method: 'PATCH',
          headers: { Prefer: 'return=minimal' },
          body: JSON.stringify({ payment_status: 'Refunded' }),
        });
      }
    }
    return;
  }
  if (type === 'dispute.created' || type === 'dispute.updated') {
    const txn = await findTxn(data);
    if (txn) await patchTxn(txn.id, { dispute_status: `${type}:${data?.dispute?.id || data?.id || ''}` });
    return;
  }
  // invoice.paid / customer.subscription.* (future card subscriptions) and
  // everything else: acknowledged; enrolment still comes from collections.
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ ok: false, error: 'Method not allowed' }, 405);
  if (!WEBHOOK_SECRET) return json({ ok: false, error: 'bachs_not_configured' }, 503);

  const rawBody = await req.text();
  const valid = await verifySignature(req, rawBody);
  if (!valid) return json({ ok: false, error: 'Invalid signature' }, 400);

  let event: any = null;
  try { event = JSON.parse(rawBody); } catch { return json({ ok: false, error: 'Invalid JSON' }, 400); }

  const eventId = String(event?.id || '');
  if (eventId) {
    const seen = await rest(`/bachs_webhook_events?event_id=eq.${encodeURIComponent(eventId)}&select=event_id&limit=1`);
    if (seen.ok && Array.isArray(seen.body) && seen.body.length > 0) {
      return json({ ok: true, duplicate: true });
    }
    const inserted = await rest('/bachs_webhook_events', {
      method: 'POST',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify([{
        event_id: eventId,
        event_type: event?.type || null,
        account_id: event?.account || event?.organization_id || null,
        payload: event,
      }]),
    });
    if (!inserted.ok && inserted.status === 409) return json({ ok: true, duplicate: true });
    if (!inserted.ok) return json({ ok: false, error: 'Could not record event' }, 500);
  }

  try {
    await handleEvent(event);
  } catch (err) {
    // 5xx so Bachs retries; the dedupe row above makes the retry safe only
    // after we remove it — delete so redelivery reprocesses fully.
    if (eventId) {
      await rest(`/bachs_webhook_events?event_id=eq.${encodeURIComponent(eventId)}`, { method: 'DELETE' });
    }
    return json({ ok: false, error: err instanceof Error ? err.message : 'Processing failed' }, 500);
  }
  return json({ ok: true });
});
