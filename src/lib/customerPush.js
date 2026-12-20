/**
 * Customer Web Push for the installed ManiEats PWA.
 *
 * - VAPID public key comes from VITE_VAPID_PUBLIC_KEY (safe to ship; the
 *   private key lives only in Supabase edge-function secrets).
 * - Subscriptions are stored via the upsert_customer_push_subscription RPC
 *   (anonymous device endpoints, no account needed).
 * - Opt-in is always explicit (button tap) — permission is never requested
 *   on page load, per browser UX policy.
 */
import { supabase } from './supabase';

const VAPID_PUBLIC_KEY = import.meta.env.VITE_VAPID_PUBLIC_KEY || '';

export function isCustomerPushSupported() {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window &&
    Boolean(VAPID_PUBLIC_KEY)
  );
}

export function isStandalonePwa() {
  if (typeof window === 'undefined') return false;
  return Boolean(
    window.matchMedia?.('(display-mode: standalone)')?.matches ||
    window.matchMedia?.('(display-mode: minimal-ui)')?.matches ||
    window.navigator?.standalone === true
  );
}

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) outputArray[i] = rawData.charCodeAt(i);
  return outputArray;
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  bytes.forEach((b) => { binary += String.fromCharCode(b); });
  return window.btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

/** Current subscription state: 'unsupported' | 'denied' | 'subscribed' | 'prompt' */
export async function getCustomerPushState() {
  if (!isCustomerPushSupported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    return sub ? 'subscribed' : 'prompt';
  } catch {
    return 'prompt';
  }
}

/**
 * Request permission and subscribe. Must be called from a user gesture.
 * context: { tenantSlug?, restaurantId?, guestId? }
 */
export async function subscribeCustomerPush(context = {}) {
  if (!isCustomerPushSupported()) throw new Error('Push notifications are not available on this device/browser yet.');
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('Notification permission was not granted.');

  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY),
    });
  }

  const json = sub.toJSON();
  const { error } = await supabase.rpc('upsert_customer_push_subscription', {
    p_endpoint: sub.endpoint,
    p_p256dh: json.keys?.p256dh || arrayBufferToBase64(sub.getKey('p256dh')),
    p_auth: json.keys?.auth || arrayBufferToBase64(sub.getKey('auth')),
    p_user_agent: navigator.userAgent,
    p_tenant_slug: context.tenantSlug || null,
    p_restaurant_id: context.restaurantId || null,
    p_guest_id: context.guestId || null,
  });
  if (error) throw new Error(error.message || 'Could not save subscription.');
  return sub;
}

export async function unsubscribeCustomerPush() {
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (sub) await sub.unsubscribe();
}
