/**
 * Courier provider abstraction for managed delivery.
 *
 * UI (Live Orders "Deliver Now") talks to this module, never to a courier
 * API directly. Providers:
 *   - "glovo"    Glovo On-Demand (Delivery Hero ODR API, Kenya) via the
 *                `glovo-dispatch` Supabase edge function. Auth is RSA JWT
 *                assertion (see the edge function header); credentials stay
 *                server-side. Flow: quoteRider -> confirmRider (creates the
 *                ODR order, rider dispatched for pickup).
 *   - "whatsapp" Manual fallback: wa.me deep link to a boda rider/partner.
 *
 * Onboarding (per James Githiri, Glovo On-Demand Kenya):
 *   1. Glovo issues ClientID / KeyID / Scope for the ManiPOS platform brand.
 *   2. Supabase secrets: GLOVO_CLIENT_ID, GLOVO_KEY_ID,
 *      GLOVO_PRIVATE_KEY_PEM, GLOVO_SCOPE (default glovo.api.ke.*),
 *      GLOVO_ENVIRONMENT=stage (then production after certification).
 *   3. Register the restaurant outlet (createOutlet) — client_vendor_id is
 *      stored on restaurant_settings.glovo_outlet_id.
 */
import { supabase } from './supabase';

export const DELIVERY_PROVIDERS = {
  glovo: { id: 'glovo', label: 'Glovo On-Demand' },
  whatsapp: { id: 'whatsapp', label: 'WhatsApp dispatch' },
};

/** ODR order status -> ManiPOS courier_status (mirrors the edge function). */
export const GLOVO_STATUS_MAP = {
  NEW: 'requested',
  RECEIVED: 'requested',
  WAITING_FOR_TRANSPORT: 'requested',
  ASSIGNED_TO_TRANSPORT: 'assigned',
  COURIER_ACCEPTED_DELIVERY: 'assigned',
  NEAR_VENDOR: 'assigned',
  PICKED_UP: 'picked_up',
  COURIER_LEFT_VENDOR: 'picked_up',
  NEAR_CUSTOMER: 'out_for_delivery',
  DELIVERED: 'delivered',
  DELAYED: 'delayed',
  CANCELLED: 'cancelled',
  RETURNED_TO_VENDOR: 'returned',
};

async function invokeGlovo(action, params = {}) {
  const { data, error } = await supabase.functions.invoke('glovo-dispatch', {
    body: { action, ...params },
  });
  if (error) throw new Error(error.message || 'Glovo dispatch request failed');
  if (data?.error) throw new Error(data.message || data.detail || data.error);
  return data;
}

/** Is the Glovo ODR integration configured (credentials set server-side)? */
export function glovoConfig() {
  return invokeGlovo('config');
}

/** Price a Glovo rider for a POS order: pickup = tenant outlet/settings, dropoff = order address (geocoded server-side when needed). Quotes expire in 10 minutes. */
export function glovoQuoteRider(orderId) {
  return invokeGlovo('quoteRider', { order_id: orderId });
}

/** Confirm a quote and dispatch the rider. Returns courier status incl. tracking link. */
export function glovoConfirmRider(orderId, quoteId) {
  return invokeGlovo('confirmRider', { order_id: orderId, quote_id: quoteId });
}

/** Direct dispatch without a prior quote. */
export function glovoCreateOrder(orderId) {
  return invokeGlovo('createOrder', { order_id: orderId });
}

/** Refresh courier status from Glovo and sync it onto the order. */
export function glovoRiderStatus(orderId) {
  return invokeGlovo('status', { order_id: orderId });
}

export function glovoCancelRider(orderId, reason) {
  return invokeGlovo('cancelRider', { order_id: orderId, ...(reason ? { reason } : {}) });
}

/** Register/update this restaurant as a Glovo outlet (client_vendor_id). */
export function glovoRegisterOutlet(details = {}) {
  return invokeGlovo('createOutlet', details);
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
