import { supabase } from './supabase';

// Paystack is flag-gated like Daraja/Bachs: the Edge Functions also refuse
// with `paystack_not_configured` until PAYSTACK_SECRET_KEY exists server-side.
// When the flag is off, every surface keeps its current manual behaviour.
export const PAYSTACK_ENABLED = import.meta.env.VITE_PAYSTACK_ENABLED === 'true';

export const PAYSTACK_SUPPORT_WHATSAPP = '254786530713';

async function invokePaystack(name, body) {
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (error) {
    let detail = null;
    try {
      const ctx = await error.context?.json?.();
      detail = ctx?.error || null;
    } catch { /* ignore */ }
    const wrapped = new Error(detail || error.message || 'Paystack request failed');
    wrapped.code = detail || error.name || 'paystack_error';
    throw wrapped;
  }
  if (data && data.ok === false) {
    const wrapped = new Error(data.error || 'Paystack request failed');
    wrapped.code = data.error || 'paystack_error';
    throw wrapped;
  }
  return data || {};
}

export function originForPaystack() {
  return typeof window !== 'undefined' ? window.location.origin : 'https://manipos.com';
}

// Guest microsite checkout: order must already exist (amount read server-side).
export async function createPaystackOrderCheckout(orderId, { customerEmail, customerName } = {}) {
  return invokePaystack('paystack-checkout', {
    purpose: 'order',
    order_id: orderId,
    customer_email: customerEmail || undefined,
    customer_name: customerName || undefined,
    origin: originForPaystack(),
  });
}

// Signed-in tenant pays a ManiPOS plan or a one-time setup fee.
export async function createPaystackPlanCheckout({ restaurantId, plan, billingCycle = 'monthly', purpose = 'tenant_plan' }) {
  return invokePaystack('paystack-checkout', {
    purpose,
    restaurant_id: restaurantId,
    plan,
    billing_cycle: billingCycle,
    origin: originForPaystack(),
  });
}

// Signed-in Trader Invoices subscriber pays their monthly plan.
export async function createPaystackTraderCheckout(plan) {
  return invokePaystack('paystack-checkout', {
    purpose: 'trader_plan',
    plan,
    origin: originForPaystack(),
  });
}

// Connect management (tenant admin / superadmin only, enforced server-side).
export async function paystackConnect(action, payload = {}) {
  return invokePaystack('paystack-connect', { action, ...payload });
}

export function isPaystackNotConfigured(err) {
  return String(err?.code || err?.message || '').includes('paystack_not_configured');
}
