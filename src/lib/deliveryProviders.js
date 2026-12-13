/**
 * Courier provider abstraction for managed delivery.
 *
 * UI (Live Orders "Request rider") talks to this module, never to a courier
 * API directly. Providers:
 *   - "glovo"    Glovo On-Demand via the `glovo-dispatch` Supabase edge
 *                function (API key/secret stay server-side).
 *   - "internal" ManiPOS-managed rider pool (Phase 1–3 of the pilot plan):
 *                assignment is a DB write, no external API.
 *   - "whatsapp" Manual fallback: wa.me deep link to a boda rider/partner.
 *
 * Glovo contract/onboarding (user action, outside the codebase):
 *   1. Sign a Glovo On-Demand / LaaS contract for Kenya (Glovo commercial POC).
 *   2. In the Glovo Web App: Settings > API Credentials -> API key + secret.
 *   3. Set Supabase secrets: GLOVO_API_KEY, GLOVO_API_SECRET,
 *      GLOVO_ENVIRONMENT=stage (then production after stage certification).
 *   4. Register each restaurant as an Address Book pickup address
 *      (createAddress action) and store its UUID on the tenant settings.
 */
import { supabase } from './supabase';

export const DELIVERY_PROVIDERS = {
  glovo: { id: 'glovo', label: 'Glovo On-Demand' },
  internal: { id: 'internal', label: 'Our riders' },
  whatsapp: { id: 'whatsapp', label: 'WhatsApp dispatch' },
};

/** Glovo ParcelState -> ManiPOS delivery_status (mirrors the edge function). */
export const GLOVO_STATUS_MAP = {
  CREATED: 'assigned',
  SCHEDULED: 'assigned',
  ACTIVATED: 'assigned',
  ACCEPTED: 'assigned',
  WAITING_FOR_PICKUP: 'assigned',
  PICKED: 'picked_up',
  WAITING_FOR_DELIVERY: 'picked_up',
  DELIVERED: 'delivered',
  CANCELLED: 'failed',
  REJECTED: 'failed',
  RETURNED: 'failed',
};

async function invokeGlovo(action, params = {}) {
  const { data, error } = await supabase.functions.invoke('glovo-dispatch', {
    body: { action, ...params },
  });
  if (error) throw new Error(error.message || 'Glovo dispatch request failed');
  if (data?.error) throw new Error(data.message || data.error);
  return data;
}

/**
 * Price a Glovo delivery before committing. Quotes expire in 10 minutes.
 * pickupAddressBookId: Glovo Address Book UUID for the restaurant outlet.
 * deliveryAddress: { rawAddress, latitude?, longitude?, details? }
 */
export function glovoQuote({ pickupAddressBookId, deliveryAddress, pickupTime }) {
  return invokeGlovo('quote', { pickupAddressBookId, deliveryAddress, pickupTime });
}

/**
 * Confirm a quote (or create directly) and dispatch a Glovo courier.
 * contact: { name, phone, email? } — the end customer.
 * pickupOrderCode: short code the rider quotes at pickup (use order ticket no).
 */
export function glovoCreateDelivery({ quoteId, contact, pickupOrderCode, packageDetails }) {
  return invokeGlovo('confirmQuote', { quoteId, contact, pickupOrderCode, packageDetails });
}

/** Poll after dispatch: normalised { deliveryStatus, glovoStatus, fee, courier... } */
export function glovoStatus(trackingNumber) {
  return invokeGlovo('status', { trackingNumber });
}

export function glovoCourier(trackingNumber) {
  return invokeGlovo('courier', { trackingNumber });
}

export function glovoCancel(trackingNumber) {
  return invokeGlovo('cancel', { trackingNumber });
}

export function glovoRegisterPickupAddress(address) {
  return invokeGlovo('createAddress', { address });
}

/** Manual fallback: WhatsApp deep link dispatch message to a rider/partner. */
export function whatsappDispatchLink({ phone, orderLabel, pickupAddress, dropoffAddress, pickupCode }) {
  const text = [
    `New delivery request (${orderLabel})`,
    `Pickup: ${pickupAddress}`,
    `Dropoff: ${dropoffAddress}`,
    pickupCode ? `Pickup code: ${pickupCode}` : null,
  ].filter(Boolean).join('\n');
  const intl = String(phone || '').replace(/\D/g, '');
  return `https://wa.me/${intl}?text=${encodeURIComponent(text)}`;
}
