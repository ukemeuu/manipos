/**
 * Glovo On-Demand (Delivery Hero ODR API) dispatch proxy — Kenya.
 *
 * Auth per https://on-demand-rider-docs.deliveryhero.io/ :
 *   RSA keypair -> signed JWT assertion (RS256, kid=GLOVO_KEY_ID,
 *   iss/sub=GLOVO_CLIENT_ID, aud=https://sts.deliveryhero.io)
 *   -> POST /oauth2/token (client_credentials + jwt-bearer assertion)
 *   -> Bearer access token for /api/v1/orders, /quotes, /outlets.
 *
 * Supabase secrets (set once James/Githiri issues credentials):
 *   GLOVO_CLIENT_ID     e.g. glovo:ke:<uuid>
 *   GLOVO_KEY_ID        public-key identifier issued by Glovo
 *   GLOVO_PRIVATE_KEY_PEM  RSA private key matching the public key sent to Glovo
 *   GLOVO_SCOPE         default "glovo.api.ke.*"
 *   GLOVO_ENVIRONMENT   "stage" (default) | "production"
 *   GLOVO_CALLBACK_SECRET (optional) HMAC key for X-Signature-SHA256 callback checks
 *
 * Bases (Kenya): stage https://api-infra-eu-central-1.stg.ondemandrider.net/ke
 *                prod  https://ondemand-api-glovoapp.deliveryhero.io/ke
 * API paths are appended under /api/v1.
 *
 * Actions (POST JSON, authenticated tenant session unless noted):
 *   { action: "config" }
 *   { action: "quoteRider",    order_id }
 *   { action: "confirmRider",  order_id, quote_id }
 *   { action: "createOrder",   order_id }               (direct, no quote)
 *   { action: "status",        order_id }               (syncs pos_orders)
 *   { action: "cancelRider",   order_id, reason? }
 *   { action: "createOutlet",  name?, address?, latitude?, longitude?, city?, phone_number? }
 *   { action: "callback",      ...ODR callback payload } (Glovo -> us, no tenant JWT)
 */

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const CLIENT_ID = Deno.env.get('GLOVO_CLIENT_ID') || '';
const KEY_ID = Deno.env.get('GLOVO_KEY_ID') || '';
const PRIVATE_KEY_PEM = Deno.env.get('GLOVO_PRIVATE_KEY_PEM') || Deno.env.get('GLOVO_PRIVATE_KEY') || '';
const SCOPE = Deno.env.get('GLOVO_SCOPE') || 'glovo.api.ke.*';
const CALLBACK_SECRET = Deno.env.get('GLOVO_CALLBACK_SECRET') || '';

const COUNTRY_BASE = () =>
  (Deno.env.get('GLOVO_ENVIRONMENT') || 'stage') === 'production'
    ? 'https://ondemand-api-glovoapp.deliveryhero.io/ke'
    : 'https://api-infra-eu-central-1.stg.ondemandrider.net/ke';
const apiBase = () => `${COUNTRY_BASE()}/api/v1`;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-tenant-id, x-signature-sha256',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS },
  });

function isConfigured() {
  return Boolean(CLIENT_ID && KEY_ID && PRIVATE_KEY_PEM);
}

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

// --- JWT assertion signing (RS256 via WebCrypto) ---
function b64url(input: Uint8Array | string): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function pemToDer(pem: string): Uint8Array {
  const cleaned = pem.replace(/-----BEGIN [^-]+-----/g, '').replace(/-----END [^-]+-----/g, '').replace(/\s+/g, '');
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function signAssertion(): Promise<string> {
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: KEY_ID }));
  const payload = b64url(
    JSON.stringify({
      iss: CLIENT_ID,
      sub: CLIENT_ID,
      jti: crypto.randomUUID(),
      exp: Math.floor(Date.now() / 1000) + 3600,
      aud: 'https://sts.deliveryhero.io',
    })
  );
  const signingInput = `${header}.${payload}`;
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToDer(PRIVATE_KEY_PEM).buffer,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(signingInput));
  return `${signingInput}.${b64url(new Uint8Array(signature))}`;
}

// --- OAuth token (cached in module scope) ---
let cachedToken: { accessToken: string; expiresAt: number } | null = null;

async function getAccessToken(): Promise<string> {
  if (cachedToken && Date.now() < cachedToken.expiresAt - 60_000) return cachedToken.accessToken;
  const assertion = await signAssertion();
  const body = new URLSearchParams({
    grant_type: 'client_credentials',
    client_id: CLIENT_ID,
    client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
    client_assertion: assertion,
    scope: SCOPE,
  });
  const candidates = [`${COUNTRY_BASE()}/api/v1/oauth2/token`, `${COUNTRY_BASE()}/oauth2/token`];
  let lastErr = '';
  for (const url of candidates) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    const text = await res.text();
    let parsed: any = null;
    try { parsed = text ? JSON.parse(text) : null; } catch { parsed = null; }
    if (res.ok && parsed?.access_token) {
      cachedToken = {
        accessToken: parsed.access_token,
        expiresAt: Date.now() + Number(parsed.expires_in || 3600) * 1000,
      };
      return cachedToken.accessToken;
    }
    lastErr = `${res.status} ${text.slice(0, 200)}`;
  }
  throw new Error(`Glovo token request failed: ${lastErr}`);
}

async function odrCall(path: string, options: RequestInit = {}) {
  const token = await getAccessToken();
  const doFetch = (bearer: string) =>
    fetch(`${apiBase()}${path}`, {
      ...options,
      headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json', ...(options.headers || {}) },
    });
  let res = await doFetch(token);
  if (res.status === 401) {
    cachedToken = null;
    res = await doFetch(await getAccessToken());
  }
  const text = await res.text();
  let parsed: any = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
  return { ok: res.ok, status: res.status, body: parsed };
}

// --- Supabase REST helpers (service role) ---
const svcHeaders = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` };
async function restGet(path: string) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1${path}`, { headers: svcHeaders });
  const data = await res.json().catch(() => null);
  return { ok: res.ok, status: res.status, body: data };
}
async function restPatch(path: string, payload: unknown) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1${path}`, {
    method: 'PATCH',
    headers: { ...svcHeaders, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
    body: JSON.stringify(payload),
  });
  return { ok: res.ok, status: res.status };
}

async function geocode(address: string): Promise<{ latitude: number; longitude: number } | null> {
  try {
    const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(address)}`;
    const res = await fetch(url, { headers: { 'User-Agent': 'ManiPOS-Dispatch/1.0 (support@manipos.com)', Accept: 'application/json' } });
    if (!res.ok) return null;
    const rows = await res.json();
    if (Array.isArray(rows) && rows[0]) {
      const latitude = Number(rows[0].lat);
      const longitude = Number(rows[0].lon);
      if (Number.isFinite(latitude) && Number.isFinite(longitude)) return { latitude, longitude };
    }
  } catch { /* fall through */ }
  return null;
}

function extractAddress(order: Record<string, any>): string {
  if (order.delivery_address && String(order.delivery_address).trim()) return String(order.delivery_address).trim();
  const notes = String(order.notes || '');
  const m = notes.match(/Delivery Address:\s*([^\n]+)/i);
  return m ? m[1].trim() : '';
}

const STATUS_MAP: Record<string, string> = {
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

function normaliseOrder(body: any) {
  const rawStatus = String(body?.status || '').toUpperCase();
  return {
    provider: 'glovo',
    courierOrderId: body?.order_id ?? null,
    clientOrderId: body?.client_order_id ?? null,
    glovoStatus: rawStatus || null,
    courierStatus: STATUS_MAP[rawStatus] ?? (rawStatus ? rawStatus.toLowerCase() : null),
    fee: body?.delivery_fee ?? body?.estimated_delivery_fee ?? null,
    currencyCode: body?.currency_code ?? 'KES',
    eta: body?.timeline?.estimated_delivery_time ?? body?.estimated_delivery_time ?? null,
    riderName: body?.driver?.name || null,
    riderPhone: body?.driver?.phone_number || null,
    trackingUrl: body?.tracking_link || null,
    distance: body?.distance ?? null,
  };
}

async function loadTenantPickup(tenantId: string) {
  const [settingsRes, channelsRes, restRes] = await Promise.all([
    restGet(`/restaurant_settings?restaurant_id=eq.${encodeURIComponent(tenantId)}&select=*&limit=1`),
    restGet(`/pos_channels?restaurant_id=eq.${encodeURIComponent(tenantId)}&select=store_lat,store_lng&limit=5`),
    restGet(`/restaurants?id=eq.${encodeURIComponent(tenantId)}&select=name,phone,address&limit=1`),
  ]);
  const settings = settingsRes.ok && Array.isArray(settingsRes.body) && settingsRes.body[0] ? settingsRes.body[0] : {};
  const channels = channelsRes.ok && Array.isArray(channelsRes.body) ? channelsRes.body : [];
  const channelWithCoords = channels.find((c: any) => c.store_lat != null && c.store_lng != null);
  const restaurant = restRes.ok && Array.isArray(restRes.body) && restRes.body[0] ? restRes.body[0] : {};
  const pickupAddress = String(settings.address || restaurant.address || '').trim();
  let pickupCoords: { latitude: number; longitude: number } | null = channelWithCoords
    ? { latitude: Number(channelWithCoords.store_lat), longitude: Number(channelWithCoords.store_lng) }
    : null;
  if (!pickupCoords && pickupAddress) pickupCoords = await geocode(pickupAddress);
  return {
    settings,
    restaurantName: String(restaurant.name || 'ManiPOS Restaurant'),
    pickup: {
      name: String(restaurant.name || 'ManiPOS Restaurant'),
      phone_number: String(settings.phone || restaurant.phone || '').trim() || '+254700000000',
      address: pickupAddress,
      coords: pickupCoords,
      outletId: String(settings.glovo_outlet_id || '').trim() || null,
    },
  };
}

async function loadOrderContext(orderId: string, tenantId: string) {
  const orderRes = await restGet(
    `/pos_orders?id=eq.${encodeURIComponent(orderId)}&restaurant_id=eq.${encodeURIComponent(tenantId)}&select=*,items:pos_order_items(*)&limit=1`
  );
  const order = orderRes.ok && Array.isArray(orderRes.body) && orderRes.body[0] ? orderRes.body[0] : null;
  if (!order) return null;
  const pickupCtx = await loadTenantPickup(tenantId);
  const settings = pickupCtx.settings;
  const restaurant = { name: pickupCtx.restaurantName };

  const dropoffAddress = extractAddress(order);
  let dropoffCoords: { latitude: number; longitude: number } | null = null;
  const rawLat = (order as any).delivery_latitude ?? (order as any).latitude;
  const rawLng = (order as any).delivery_longitude ?? (order as any).longitude;
  if (rawLat != null && rawLng != null && Number.isFinite(Number(rawLat)) && Number.isFinite(Number(rawLng))) {
    dropoffCoords = { latitude: Number(rawLat), longitude: Number(rawLng) };
  } else if (dropoffAddress) {
    dropoffCoords = await geocode(dropoffAddress);
  }

  const items = Array.isArray(order.items) ? order.items : [];
  return {
    order,
    items,
    restaurantName: pickupCtx.restaurantName,
    settings,
    pickup: pickupCtx.pickup,
    dropoffAddress,
    dropoffCoords,
  };
}

function senderPayload(ctx: NonNullable<Awaited<ReturnType<typeof loadOrderContext>>>) {
  if (ctx.pickup.outletId) return { client_vendor_id: ctx.pickup.outletId };
  return {
    name: ctx.pickup.name,
    phone_number: ctx.pickup.phone_number,
    location: {
      address: ctx.pickup.address,
      latitude: ctx.pickup.coords?.latitude,
      longitude: ctx.pickup.coords?.longitude,
    },
  };
}

function recipientLocation(ctx: NonNullable<Awaited<ReturnType<typeof loadOrderContext>>>) {
  return {
    address: ctx.dropoffAddress,
    latitude: ctx.dropoffCoords?.latitude,
    longitude: ctx.dropoffCoords?.longitude,
  };
}

function orderDescription(ctx: NonNullable<Awaited<ReturnType<typeof loadOrderContext>>>) {
  const text = ctx.items.map((l: any, i: number) => `${i + 1}. ${l.item_name} x${l.quantity || 1}`).join(', ');
  return (text || 'Food order').slice(0, 1000);
}

function paymentFor(order: Record<string, any>) {
  const paid = ['paid', 'settled', 'completed'].includes(String(order.payment_status || '').toLowerCase()) ||
    ['completed', 'settled', 'delivered'].includes(String(order.status || '').toLowerCase());
  return {
    payment_method: paid ? 'PAID' : 'CASH_ON_DELIVERY',
    amount: Number(order.total_amount || 0),
  };
}

async function verifyCallbackSignature(req: Request, rawBody: string): Promise<boolean> {
  if (!CALLBACK_SECRET) return false;
  const sig = (req.headers.get('x-signature-sha256') || '').trim().toLowerCase();
  if (!sig) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(CALLBACK_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(rawBody));
  const hex = Array.from(new Uint8Array(mac)).map((b) => b.toString(16).padStart(2, '0')).join('');
  return hex === sig;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const rawBody = await req.text().catch(() => '');
  let payload: Record<string, any> = {};
  try { payload = rawBody ? JSON.parse(rawBody) : {}; } catch { return json({ error: 'invalid_json' }, 400); }
  const action = String(payload.action || '');

  // Glovo ODR status callback (no tenant JWT; optional HMAC signature).
  if (action === 'callback' || (payload.order_id && payload.status && !action)) {
    if (CALLBACK_SECRET && !(await verifyCallbackSignature(req, rawBody))) {
      return json({ error: 'invalid_signature' }, 401);
    }
    const clientOrderId = String(payload.client_order_id || '');
    const courierOrderId = String(payload.order_id || '');
    const target = clientOrderId && /^[0-9a-f-]{36}$/i.test(clientOrderId)
      ? `id=eq.${encodeURIComponent(clientOrderId)}`
      : courierOrderId
        ? `courier_order_id=eq.${encodeURIComponent(courierOrderId)}`
        : null;
    if (!target) return json({ error: 'missing_order_reference' }, 400);
    const norm = normaliseOrder(payload);
    await restPatch(`/pos_orders?${target}`, {
      courier_status: norm.courierStatus,
      courier_fee: norm.fee,
      rider_name: norm.riderName,
      rider_phone: norm.riderPhone,
      tracking_url: norm.trackingUrl,
    }).catch(() => null);
    return json({ ok: true, courierStatus: norm.courierStatus });
  }

  const tenantId =
    decodeJwtTenantId(req) || req.headers.get('x-tenant-id') || String(payload.restaurant_id || payload.tenant_id || '').trim();
  if (!tenantId) return json({ error: 'unauthorized' }, 401);

  if (action === 'config') {
    return json({ provider: 'glovo', configured: isConfigured(), environment: Deno.env.get('GLOVO_ENVIRONMENT') || 'stage', scope: SCOPE });
  }

  if (!isConfigured()) {
    return json(
      {
        error: 'glovo_not_configured',
        message: 'Glovo On-Demand credentials are not set yet (GLOVO_CLIENT_ID, GLOVO_KEY_ID, GLOVO_PRIVATE_KEY_PEM).',
      },
      503
    );
  }

  try {
    switch (action) {
      case 'quoteAddress': {
        // Pre-order pricing for microsite checkout / POS keying: Glovo fee
        // from ODR /orders/fee, plus VAT% on the fee, plus tenant markup
        // (default KES 50 ManiPOS margin). Caller supplies dropoffAddress
        // and optionally dropoffCoords {latitude, longitude}.
        const pickupCtx = await loadTenantPickup(tenantId);
        const dropoffAddress = String(payload.dropoffAddress || payload.delivery_address || payload.address || '').trim();
        let dropoffCoords: { latitude: number; longitude: number } | null = null;
        const dc = payload.dropoffCoords || payload.coords || null;
        if (dc && Number.isFinite(Number(dc.latitude)) && Number.isFinite(Number(dc.longitude))) {
          dropoffCoords = { latitude: Number(dc.latitude), longitude: Number(dc.longitude) };
        } else if (payload.latitude != null && payload.longitude != null) {
          dropoffCoords = { latitude: Number(payload.latitude), longitude: Number(payload.longitude) };
        } else if (dropoffAddress) {
          dropoffCoords = await geocode(dropoffAddress);
        }
        if (!dropoffCoords) {
          return json(
            { error: 'missing_dropoff_location', message: 'Could not locate that delivery address. Please add a landmark or more detail.' },
            422
          );
        }
        const sender = pickupCtx.pickup.outletId
          ? { client_vendor_id: pickupCtx.pickup.outletId }
          : {
              name: pickupCtx.pickup.name,
              phone_number: pickupCtx.pickup.phone_number,
              location: {
                address: pickupCtx.pickup.address,
                latitude: pickupCtx.pickup.coords?.latitude,
                longitude: pickupCtx.pickup.coords?.longitude,
              },
            };
        const res = await odrCall('/orders/fee', {
          method: 'POST',
          body: JSON.stringify({
            sender,
            recipient: { location: { address: dropoffAddress, latitude: dropoffCoords.latitude, longitude: dropoffCoords.longitude } },
            amount: Number(payload.amount || 0),
            payment_method: 'PAID',
            description: 'Delivery fee quote',
          }),
        });
        if (!res.ok) return json({ error: 'glovo_error', status: res.status, detail: res.body }, res.status >= 400 ? res.status : 502);
        const b: any = res.body;
        const glovoFee = Number(b?.estimated_delivery_fee ?? b?.delivery_fee ?? 0);
        const vatPercent = Number(pickupCtx.settings?.glovo_vat_percent ?? 16);
        const markup = Number(pickupCtx.settings?.glovo_markup_kes ?? 50);
        const vatAmount = Math.round(glovoFee * (vatPercent / 100) * 100) / 100;
        const customerFee = Math.ceil(glovoFee + vatAmount) + markup;
        return json({
          provider: 'glovo',
          glovoFee,
          vatPercent,
          vatAmount,
          markup,
          customerFee,
          customer_fee: customerFee,
          currencyCode: b?.currency_code ?? 'KES',
          currency_code: b?.currency_code ?? 'KES',
          dropoffCoords,
        });
      }

      case 'quoteRider': {
        const ctx = await loadOrderContext(String(payload.order_id || ''), tenantId);
        if (!ctx) return json({ error: 'order_not_found' }, 404);
        if (!ctx.dropoffCoords) return json({ error: 'missing_dropoff_location', message: 'No delivery address/coords on this order — a dropoff address is required to request a rider.' }, 422);
        const res = await odrCall('/quotes', {
          method: 'POST',
          body: JSON.stringify({ sender: senderPayload(ctx), recipient: { location: recipientLocation(ctx) } }),
        });
        if (!res.ok) return json({ error: 'glovo_error', status: res.status, detail: res.body }, res.status >= 400 ? res.status : 502);
        const b: any = res.body;
        return json({
          provider: 'glovo',
          quoteId: b?.quote_id ?? null,
          fee: b?.estimated_delivery_fee ?? null,
          currencyCode: b?.currency_code ?? 'KES',
          eta: b?.estimated_delivery_time ?? null,
          pickupEta: b?.estimated_pickup_time ?? null,
          expiresAt: b?.expired_at ?? null,
        });
      }

      case 'confirmRider': {
        const ctx = await loadOrderContext(String(payload.order_id || ''), tenantId);
        if (!ctx) return json({ error: 'order_not_found' }, 404);
        const quoteId = String(payload.quote_id || '');
        if (!quoteId) return json({ error: 'quote_id_required' }, 400);
        const pay = paymentFor(ctx.order);
        const confirmPayload: Record<string, unknown> = {
          client_order_id: String(ctx.order.id),
          recipient: {
            name: String(ctx.order.customer_name || 'Customer'),
            phone_number: String(ctx.order.customer_phone || '').trim() || '+254700000000',
            location: recipientLocation(ctx),
            notes: extractAddress(ctx.order) ? String(ctx.order.notes || '').slice(0, 500) : undefined,
          },
          payment_method: pay.payment_method,
          amount: pay.amount,
          description: orderDescription(ctx),
          currency_code: 'KES',
          integrator: 'ManiPOS',
          pickup_tasks: { pickup_code: String(ctx.order.ticket_number || ctx.order.id).slice(0, 64) },
          products: ctx.items.map((l: any) => ({
            name: String(l.item_name || 'Item'),
            ...(l.id ? { external_id: String(l.id) } : {}),
            price_amount: Math.round(Number(l.price || 0) * 100),
          })),
        };
        if (!ctx.pickup.outletId) {
          confirmPayload.sender = {
            name: ctx.pickup.name,
            phone_number: ctx.pickup.phone_number,
            location: { address: ctx.pickup.address, latitude: ctx.pickup.coords?.latitude, longitude: ctx.pickup.coords?.longitude },
          };
        }
        const res = await odrCall(`/quotes/${encodeURIComponent(quoteId)}`, {
          method: 'POST',
          body: JSON.stringify(confirmPayload),
        });
        if (!res.ok) return json({ error: 'glovo_error', status: res.status, detail: res.body }, res.status >= 400 ? res.status : 502);
        const norm = normaliseOrder(res.body);
        await restPatch(`/pos_orders?id=eq.${encodeURIComponent(String(ctx.order.id))}`, {
          courier_provider: 'glovo',
          courier_order_id: norm.courierOrderId,
          courier_status: norm.courierStatus,
          courier_fee: norm.fee,
          courier_eta: norm.eta,
          rider_name: norm.riderName,
          rider_phone: norm.riderPhone,
          tracking_url: norm.trackingUrl,
          courier_dispatched_at: new Date().toISOString(),
        }).catch(() => null);
        return json(norm);
      }

      case 'createOrder': {
        const ctx = await loadOrderContext(String(payload.order_id || ''), tenantId);
        if (!ctx) return json({ error: 'order_not_found' }, 404);
        if (!ctx.dropoffCoords) return json({ error: 'missing_dropoff_location' }, 422);
        const pay = paymentFor(ctx.order);
        const res = await odrCall('/orders', {
          method: 'POST',
          body: JSON.stringify({
            client_order_id: String(ctx.order.id),
            sender: senderPayload(ctx),
            recipient: {
              name: String(ctx.order.customer_name || 'Customer'),
              phone_number: String(ctx.order.customer_phone || '').trim() || '+254700000000',
              location: recipientLocation(ctx),
            },
            payment_method: pay.payment_method,
            amount: pay.amount,
            description: orderDescription(ctx),
            currency_code: 'KES',
            integrator: 'ManiPOS',
            pickup_tasks: { pickup_code: String(ctx.order.ticket_number || ctx.order.id).slice(0, 64) },
          }),
        });
        if (!res.ok) return json({ error: 'glovo_error', status: res.status, detail: res.body }, res.status >= 400 ? res.status : 502);
        const norm = normaliseOrder(res.body);
        await restPatch(`/pos_orders?id=eq.${encodeURIComponent(String(ctx.order.id))}`, {
          courier_provider: 'glovo',
          courier_order_id: norm.courierOrderId,
          courier_status: norm.courierStatus,
          courier_fee: norm.fee,
          courier_eta: norm.eta,
          rider_name: norm.riderName,
          rider_phone: norm.riderPhone,
          tracking_url: norm.trackingUrl,
          courier_dispatched_at: new Date().toISOString(),
        }).catch(() => null);
        return json(norm);
      }

      case 'status': {
        const orderRes = await restGet(
          `/pos_orders?id=eq.${encodeURIComponent(String(payload.order_id || ''))}&restaurant_id=eq.${encodeURIComponent(tenantId)}&select=id,courier_order_id&limit=1`
        );
        const row = orderRes.ok && Array.isArray(orderRes.body) && orderRes.body[0] ? orderRes.body[0] : null;
        const courierOrderId = String(payload.courier_order_id || row?.courier_order_id || '');
        if (!courierOrderId) return json({ error: 'no_courier_order' }, 404);
        const res = await odrCall(`/orders/${encodeURIComponent(courierOrderId)}`);
        if (!res.ok) return json({ error: 'glovo_error', status: res.status, detail: res.body }, res.status >= 400 ? res.status : 502);
        const norm = normaliseOrder(res.body);
        if (row?.id) {
          await restPatch(`/pos_orders?id=eq.${encodeURIComponent(String(row.id))}`, {
            courier_status: norm.courierStatus,
            courier_fee: norm.fee,
            courier_eta: norm.eta,
            rider_name: norm.riderName,
            rider_phone: norm.riderPhone,
            tracking_url: norm.trackingUrl,
          }).catch(() => null);
        }
        return json(norm);
      }

      case 'cancelRider': {
        const orderRes = await restGet(
          `/pos_orders?id=eq.${encodeURIComponent(String(payload.order_id || ''))}&restaurant_id=eq.${encodeURIComponent(tenantId)}&select=id,courier_order_id&limit=1`
        );
        const row = orderRes.ok && Array.isArray(orderRes.body) && orderRes.body[0] ? orderRes.body[0] : null;
        const courierOrderId = String(payload.courier_order_id || row?.courier_order_id || '');
        if (!courierOrderId) return json({ error: 'no_courier_order' }, 404);
        const res = await odrCall(`/orders/${encodeURIComponent(courierOrderId)}`, {
          method: 'DELETE',
          body: JSON.stringify({ reason: String(payload.reason || 'MISTAKE_ERROR') }),
        });
        if (!res.ok && res.status !== 204) return json({ error: 'glovo_error', status: res.status, detail: res.body }, res.status >= 400 ? res.status : 502);
        if (row?.id) {
          await restPatch(`/pos_orders?id=eq.${encodeURIComponent(String(row.id))}`, { courier_status: 'cancelled' }).catch(() => null);
        }
        return json({ provider: 'glovo', courierStatus: 'cancelled' });
      }

      case 'createOutlet': {
        const settingsRes = await restGet(`/restaurant_settings?restaurant_id=eq.${encodeURIComponent(tenantId)}&select=address,phone&limit=1`);
        const settings = settingsRes.ok && Array.isArray(settingsRes.body) && settingsRes.body[0] ? settingsRes.body[0] : {};
        const restRes = await restGet(`/restaurants?id=eq.${encodeURIComponent(tenantId)}&select=name,phone&limit=1`);
        const restaurant = restRes.ok && Array.isArray(restRes.body) && restRes.body[0] ? restRes.body[0] : {};
        const outletId = String(payload.client_vendor_id || `manipos-${tenantId}`).slice(0, 300);
        const address = String(payload.address || settings.address || '').trim();
        let coords = payload.latitude != null && payload.longitude != null
          ? { latitude: Number(payload.latitude), longitude: Number(payload.longitude) }
          : address
            ? await geocode(address)
            : null;
        if (!coords) return json({ error: 'missing_outlet_coordinates', message: 'Provide latitude/longitude or a geocodable outlet address.' }, 422);
        const res = await odrCall(`/outlets/${encodeURIComponent(outletId)}`, {
          method: 'PUT',
          body: JSON.stringify({
            name: String(payload.name || restaurant.name || 'ManiPOS Restaurant').slice(0, 300),
            address: address.slice(0, 255),
            latitude: coords.latitude,
            longitude: coords.longitude,
            city: String(payload.city || 'Nairobi').slice(0, 300),
            phone_number: String(payload.phone_number || settings.phone || restaurant.phone || '+254700000000'),
            currency: String(payload.currency || 'KES'),
            locale: String(payload.locale || 'en'),
          }),
        });
        if (!res.ok) return json({ error: 'glovo_error', status: res.status, detail: res.body }, res.status >= 400 ? res.status : 502);
        await restPatch(`/restaurant_settings?restaurant_id=eq.${encodeURIComponent(tenantId)}`, { glovo_outlet_id: outletId }).catch(() => null);
        return json({ provider: 'glovo', outletId, outlet: res.body });
      }

      default:
        return json(
          { error: 'unknown_action', actions: ['config', 'quoteRider', 'confirmRider', 'createOrder', 'status', 'cancelRider', 'createOutlet', 'callback'] },
          400
        );
    }
  } catch (err) {
    return json({ error: 'glovo_request_failed', detail: String(err).slice(0, 300) }, 502);
  }
});
