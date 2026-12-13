/**
 * Glovo On-Demand (LaaS Partners API v2) dispatch proxy.
 *
 * Called by the POS / Live Orders dispatch board when staff request a rider.
 * API credentials stay server-side in Supabase secrets:
 *   GLOVO_API_KEY, GLOVO_API_SECRET, GLOVO_ENVIRONMENT ("stage" | "production")
 *
 * Actions (POST JSON body):
 *   { action: "quote",        pickupAddressBookId, deliveryAddress: { rawAddress, latitude?, longitude?, details? }, pickupTime? }
 *   { action: "confirmQuote", quoteId, contact: { name, phone, email? }, pickupOrderCode?, packageDetails? }
 *   { action: "create",       address?, contact, pickupDetails?, packageDetails? }   (direct, no quote)
 *   { action: "status",       trackingNumber }
 *   { action: "courier",      trackingNumber }
 *   { action: "courierPosition", trackingNumber }
 *   { action: "trackingUrl",  trackingNumber }
 *   { action: "cancel",       trackingNumber }
 *   { action: "createAddress", address: { ... } } / { action: "listAddresses" }
 *
 * Responses are normalised: { provider, deliveryStatus, trackingNumber, fee?, eta?, courier?, ... }
 * deliveryStatus mapping (Glovo ParcelState -> ManiPOS delivery_status):
 *   CREATED/ACTIVATED/ACCEPTED/WAITING_FOR_PICKUP -> assigned
 *   PICKED/WAITING_FOR_DELIVERY                   -> picked_up
 *   DELIVERED                                     -> delivered
 *   CANCELLED/REJECTED/RETURNED                   -> failed
 *   SCHEDULED                                     -> assigned
 *
 * No external module imports (same constraint as mpesa-stk in this runtime).
 */

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const GLOVO_KEY = Deno.env.get('GLOVO_API_KEY') || '';
const GLOVO_SECRET = Deno.env.get('GLOVO_API_SECRET') || '';

const BASE_STAGE = 'https://ondemand-stageapi.glovoapp.com';
const BASE_PROD = 'https://ondemand-api.glovoapp.com';
const baseUrl = () =>
  (Deno.env.get('GLOVO_ENVIRONMENT') || 'stage') === 'production' ? BASE_PROD : BASE_STAGE;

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

function decodeJwtTenantId(req: Request): string | null {
  try {
    const auth = req.headers.get('authorization') || '';
    const token = auth.replace(/^Bearer\s+/i, '').trim();
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const payloadJson = atob(parts[1].replace(/-/g, '+').replace(/_/g, '/'));
    const claims = JSON.parse(payloadJson);
    return claims?.app_metadata?.tenant_id || claims?.user_metadata?.tenant_id || null;
  } catch {
    return null;
  }
}

const STATUS_MAP: Record<string, string> = {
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

// --- Glovo OAuth (client_credentials), cached in module scope ---
let cachedToken: { accessToken: string; expiresAt: number } | null = null;

async function glovoFetch(path: string, options: RequestInit = {}) {
  const res = await fetch(`${baseUrl()}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      'glovo-app-type': 'b2b',
      ...(options.headers || {}),
    },
  });
  const text = await res.text();
  let body: unknown = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  return { ok: res.ok, status: res.status, body };
}

async function getAccessToken(): Promise<string> {
  if (cachedToken && Date.now() < cachedToken.expiresAt - 30_000) return cachedToken.accessToken;
  const res = await glovoFetch('/oauth/token', {
    method: 'POST',
    body: JSON.stringify({
      grantType: 'client_credentials',
      clientId: GLOVO_KEY,
      clientSecret: GLOVO_SECRET,
    }),
  });
  const token = (res.body as Record<string, unknown> | null)?.accessToken;
  const expiresIn = Number((res.body as Record<string, unknown> | null)?.expiresIn || 3600);
  if (!res.ok || typeof token !== 'string') {
    throw new Error(`Glovo token request failed (${res.status}): ${JSON.stringify(res.body).slice(0, 200)}`);
  }
  cachedToken = { accessToken: token, expiresAt: Date.now() + expiresIn * 1000 };
  return token;
}

async function glovoCall(path: string, options: RequestInit = {}) {
  const token = await getAccessToken();
  const res = await glovoFetch(path, {
    ...options,
    headers: { Authorization: `Bearer ${token}`, ...(options.headers || {}) },
  });
  if (res.status === 401) {
    cachedToken = null;
    const fresh = await getAccessToken();
    return glovoFetch(path, {
      ...options,
      headers: { Authorization: `Bearer ${fresh}`, ...(options.headers || {}) },
    });
  }
  return res;
}

function normaliseParcel(body: any) {
  const state: string | undefined = body?.status?.state || body?.state || body?.status;
  return {
    provider: 'glovo',
    trackingNumber: body?.trackingNumber ?? null,
    orderCode: body?.orderCode ?? null,
    glovoStatus: state ?? null,
    deliveryStatus: state ? (STATUS_MAP[state] ?? 'assigned') : null,
    fee: body?.fee?.amount ?? body?.quote?.quotePrice ?? null,
    currencyCode: body?.fee?.currencyCode ?? body?.quote?.currencyCode ?? 'KES',
    eta: body?.estimatedTimeOfArrival ?? null,
    cancellable: body?.cancellable ?? null,
  };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  // Caller must be an authenticated tenant user (staff POS session).
  const tenantId = decodeJwtTenantId(req) || req.headers.get('x-tenant-id');
  if (!tenantId) return json({ error: 'unauthorized' }, 401);

  if (!GLOVO_KEY || !GLOVO_SECRET) {
    return json({ error: 'glovo_not_configured', message: 'GLOVO_API_KEY/GLOVO_API_SECRET secrets are not set on this project.' }, 503);
  }

  let payload: Record<string, any>;
  try {
    payload = await req.json();
  } catch {
    return json({ error: 'invalid_json' }, 400);
  }
  const action = String(payload.action || '');

  try {
    switch (action) {
      case 'quote': {
        const res = await glovoCall('/v2/laas/quotes', {
          method: 'POST',
          body: JSON.stringify({
            pickupDetails: payload.pickupAddressBookId
              ? { addressBook: { id: payload.pickupAddressBookId }, ...(payload.pickupTime ? { pickupTime: payload.pickupTime } : {}) }
              : payload.pickupDetails,
            deliveryAddress: payload.deliveryAddress,
          }),
        });
        if (!res.ok) return json({ error: 'glovo_error', status: res.status, detail: res.body }, res.status);
        const b: any = res.body;
        return json({
          provider: 'glovo',
          quoteId: b?.quoteId ?? null,
          quotePrice: b?.quotePrice ?? null,
          currencyCode: b?.currencyCode ?? 'KES',
          distanceInMeters: b?.distanceInMeters ?? null,
          expiresAt: b?.expiresAt ?? null,
          eta: b?.estimatedTimeOfDelivery ?? null,
        });
      }
      case 'confirmQuote': {
        const res = await glovoCall(`/v2/laas/quotes/${encodeURIComponent(String(payload.quoteId))}/parcels`, {
          method: 'POST',
          body: JSON.stringify({
            contact: payload.contact,
            ...(payload.packageDetails ? { packageDetails: payload.packageDetails } : {}),
            ...(payload.pickupOrderCode ? { pickupOrderCode: payload.pickupOrderCode } : {}),
            ...(payload.price ? { price: payload.price } : {}),
          }),
        });
        if (!res.ok) return json({ error: 'glovo_error', status: res.status, detail: res.body }, res.status);
        return json(normaliseParcel(res.body));
      }
      case 'create': {
        const res = await glovoCall('/v2/laas/parcels', {
          method: 'POST',
          body: JSON.stringify(payload.parcel || {}),
        });
        if (!res.ok) return json({ error: 'glovo_error', status: res.status, detail: res.body }, res.status);
        return json(normaliseParcel(res.body));
      }
      case 'status': {
        const res = await glovoCall(`/v2/laas/parcels/${encodeURIComponent(String(payload.trackingNumber))}/status`);
        if (!res.ok) return json({ error: 'glovo_error', status: res.status, detail: res.body }, res.status);
        const b: any = res.body;
        const state: string | undefined = b?.state;
        return json({
          provider: 'glovo',
          trackingNumber: payload.trackingNumber,
          glovoStatus: state ?? null,
          deliveryStatus: state ? (STATUS_MAP[state] ?? 'assigned') : null,
          lastUpdateAt: b?.lastUpdateAt ?? null,
        });
      }
      case 'parcel': {
        const res = await glovoCall(`/v2/laas/parcels/${encodeURIComponent(String(payload.trackingNumber))}`);
        if (!res.ok) return json({ error: 'glovo_error', status: res.status, detail: res.body }, res.status);
        return json(normaliseParcel(res.body));
      }
      case 'courier': {
        const res = await glovoCall(`/v2/laas/parcels/${encodeURIComponent(String(payload.trackingNumber))}/courier-contact`);
        if (!res.ok) return json({ error: 'glovo_error', status: res.status, detail: res.body }, res.status);
        const b: any = res.body;
        return json({
          provider: 'glovo',
          courier: b?.courierName || b?.assignedCourier
            ? { name: b.courierName || b.assignedCourier?.courierName || null, phone: b.courierPhone || b.assignedCourier?.phone || null }
            : null,
        });
      }
      case 'courierPosition': {
        const res = await glovoCall(`/v2/laas/parcels/${encodeURIComponent(String(payload.trackingNumber))}/courier-position`);
        if (!res.ok) return json({ error: 'glovo_error', status: res.status, detail: res.body }, res.status);
        return json({ provider: 'glovo', position: res.body });
      }
      case 'trackingUrl': {
        const res = await glovoCall(`/v2/laas/parcels/${encodeURIComponent(String(payload.trackingNumber))}/tracking`);
        if (!res.ok) return json({ error: 'glovo_error', status: res.status, detail: res.body }, res.status);
        return json({ provider: 'glovo', tracking: res.body });
      }
      case 'cancel': {
        const res = await glovoCall(`/v2/laas/parcels/${encodeURIComponent(String(payload.trackingNumber))}/cancel`, { method: 'POST', body: JSON.stringify({}) });
        if (!res.ok) return json({ error: 'glovo_error', status: res.status, detail: res.body }, res.status);
        return json({ provider: 'glovo', deliveryStatus: 'failed', glovoStatus: 'CANCELLED' });
      }
      case 'createAddress': {
        const res = await glovoCall('/v2/laas/addresses', { method: 'POST', body: JSON.stringify(payload.address || {}) });
        if (!res.ok) return json({ error: 'glovo_error', status: res.status, detail: res.body }, res.status);
        return json({ provider: 'glovo', address: res.body });
      }
      case 'listAddresses': {
        const res = await glovoCall('/v2/laas/addresses');
        if (!res.ok) return json({ error: 'glovo_error', status: res.status, detail: res.body }, res.status);
        return json({ provider: 'glovo', addresses: res.body });
      }
      default:
        return json({ error: 'unknown_action', actions: ['quote', 'confirmQuote', 'create', 'status', 'parcel', 'courier', 'courierPosition', 'trackingUrl', 'cancel', 'createAddress', 'listAddresses'] }, 400);
    }
  } catch (err) {
    return json({ error: 'glovo_request_failed', detail: String(err).slice(0, 300) }, 502);
  }
});
