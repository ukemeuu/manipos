/**
 * Managed-delivery client: staff assignment, rider PWA calls, public tracking.
 * Backed by the RPCs in supabase/migrations/20261213_managed_delivery_pilot.sql.
 * Rider sessions are phone+PIN with an opaque token kept in localStorage.
 */
import { supabase } from './supabase';

const RIDER_TOKEN_KEY = 'manipos_rider_token';
const RIDER_PROFILE_KEY = 'manipos_rider_profile';

export function getRiderToken() {
  try { return localStorage.getItem(RIDER_TOKEN_KEY); } catch { return null; }
}

export function getRiderProfile() {
  try { return JSON.parse(localStorage.getItem(RIDER_PROFILE_KEY) || 'null'); } catch { return null; }
}

export function clearRiderSession() {
  try {
    localStorage.removeItem(RIDER_TOKEN_KEY);
    localStorage.removeItem(RIDER_PROFILE_KEY);
  } catch { /* ignore */ }
}

async function rpc(name, args) {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message || `${name} failed`);
  return data;
}

/** Staff: active riders available to assign (tenant context required). */
export async function listAssignableRiders() {
  const { data, error } = await supabase.rpc('list_assignable_riders');
  if (error) throw new Error(error.message);
  return data || [];
}

/** Staff: assign a rider to a Ready delivery order. Returns { pickup_code, rider_name }. */
export async function assignRiderToOrder(orderId, riderId) {
  const data = await rpc('assign_rider_to_order', { p_order_id: orderId, p_rider_id: riderId });
  if (!data?.ok) throw new Error(data?.error || 'assign failed');
  return data;
}

/** Rider PWA: phone + PIN login, persists session token. */
export async function riderLogin(phone, pin) {
  const data = await rpc('rider_login', { p_phone: phone, p_pin: pin });
  if (!data?.ok) throw new Error(data?.error || 'login failed');
  try {
    localStorage.setItem(RIDER_TOKEN_KEY, data.token);
    localStorage.setItem(RIDER_PROFILE_KEY, JSON.stringify(data.rider));
  } catch { /* ignore */ }
  return data;
}

export async function riderAvailableJobs() {
  const token = getRiderToken();
  if (!token) throw new Error('not_signed_in');
  const { data, error } = await supabase.rpc('rider_available_jobs', { p_token: token });
  if (error) throw new Error(error.message);
  return data || [];
}

export async function riderAcceptJob(orderId) {
  const data = await rpc('rider_accept_job', { p_token: getRiderToken(), p_order_id: orderId });
  if (!data?.ok) throw new Error(data?.error || 'accept failed');
  return data;
}

export async function riderPickup(orderId, code) {
  const data = await rpc('rider_pickup', { p_token: getRiderToken(), p_order_id: orderId, p_code: code });
  if (!data?.ok) throw new Error(data?.error || 'pickup failed');
  return data;
}

export async function riderDeliver(orderId) {
  const data = await rpc('rider_deliver', { p_token: getRiderToken(), p_order_id: orderId });
  if (!data?.ok) throw new Error(data?.error || 'deliver failed');
  return data;
}

export async function riderMyDeliveries() {
  const data = await rpc('rider_my_deliveries', { p_token: getRiderToken() });
  if (!data?.ok) throw new Error(data?.error || 'fetch failed');
  return data;
}

export async function riderUpdateLocation(lat, lng) {
  return rpc('rider_update_location', { p_token: getRiderToken(), p_lat: lat, p_lng: lng });
}

/** Public tracking (anon): token is the plain secret, only its hash is stored. */
export async function getPublicOrderTracking(orderId, token) {
  const data = await rpc('get_public_order_tracking', { p_order_id: orderId, p_token: token });
  if (!data?.ok) throw new Error(data?.error || 'tracking failed');
  return data;
}

/** Generate a tracking token + its SHA-256 hash (WebCrypto) for storage on the order. */
export async function createTrackingToken() {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  const token = Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  const hash = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
  return { token, hash };
}
