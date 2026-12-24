import { supabase } from './supabase';

// Bachs is flag-gated like Daraja STK: the Edge Functions also refuse with
// `bachs_not_configured` until BACHS_SECRET_KEY exists server-side. When the
// flag is off, every surface keeps its current manual behaviour.
export const BACHS_ENABLED = import.meta.env.VITE_BACHS_ENABLED === 'true';

export const BACHS_SUPPORT_WHATSAPP = '254786530713';

async function invokeBachs(name, body) {
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (error) {
    let detail = null;
    try {
      const ctx = await error.context?.json?.();
      detail = ctx?.error || null;
    } catch { /* ignore */ }
    const wrapped = new Error(detail || error.message || 'Bachs request failed');
    wrapped.code = detail || error.name || 'bachs_error';
    throw wrapped;
  }
  if (data && data.ok === false) {
    const wrapped = new Error(data.error || 'Bachs request failed');
    wrapped.code = data.error || 'bachs_error';
    throw wrapped;
  }
  return data || {};
}

export function originForBachs() {
  return typeof window !== 'undefined' ? window.location.origin : 'https://manipos.com';
}

// Guest microsite checkout: order must already exist (amount read server-side).
export async function createBachsOrderCheckout(orderId) {
  return invokeBachs('bachs-checkout', {
    purpose: 'order',
    order_id: orderId,
    origin: originForBachs(),
  });
}

// Signed-in tenant pays a ManiPOS plan or a one-time setup fee via M-Pesa.
export async function createBachsPlanCheckout({ restaurantId, plan, billingCycle = 'monthly', purpose = 'tenant_plan' }) {
  return invokeBachs('bachs-checkout', {
    purpose,
    restaurant_id: restaurantId,
    plan,
    billing_cycle: billingCycle,
    origin: originForBachs(),
  });
}

// Signed-in Trader Invoices subscriber pays their monthly plan via M-Pesa.
export async function createBachsTraderCheckout(plan) {
  return invokeBachs('bachs-checkout', {
    purpose: 'trader_plan',
    plan,
    origin: originForBachs(),
  });
}

// Connect management (tenant admin / superadmin only, enforced server-side).
export async function bachsConnect(action, payload = {}) {
  return invokeBachs('bachs-connect', { action, ...payload });
}

export function isBachsNotConfigured(err) {
  return String(err?.code || err?.message || '').includes('bachs_not_configured');
}
