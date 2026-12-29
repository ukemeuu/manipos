/**
 * Supabase Edge Function: send-order-push
 *
 * Sends high-priority FCM HTTP v1 push notifications (Android custom alarm
 * channel `incoming_orders` and iOS time-sensitive `order_alarm.caf`) to
 * active `device_push_tokens` for a restaurant.
 *
 * Supported requests:
 *   1) Direct order push:
 *        { "type": "order", "order_id": "<pos_orders.id>" }
 *      or a Supabase Database Webhook body `{ record: { ...pos_order } }`.
 *   2) Guest tableside service call:
 *        { "type": "service_call", "request_id": "<service_requests.id>" }
 *
 * Direct requests fetch the record from the database with the service role
 * and validate status/age, so callers cannot spoof notification contents.
 *
 * Required Supabase Edge Function Secrets:
 *   - SUPABASE_URL (auto-injected)
 *   - SUPABASE_SERVICE_ROLE_KEY (auto-injected)
 *   - FIREBASE_SERVICE_ACCOUNT_JSON (JSON string of your Firebase Service Account key)
 */

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function base64UrlEncode(input: Uint8Array | string): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const cleaned = pem
    .replace(/-----BEGIN PRIVATE KEY-----/g, '')
    .replace(/-----END PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '');
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

async function getFirebaseAccessToken(serviceAccount: {
  client_email: string;
  private_key: string;
}): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claimSet = base64UrlEncode(
    JSON.stringify({
      iss: serviceAccount.client_email,
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600,
    })
  );
  const signingInput = `${header}.${claimSet}`;

  const cryptoKey = await crypto.subtle.importKey(
    'pkcs8',
    pemToArrayBuffer(serviceAccount.private_key),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );

  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    new TextEncoder().encode(signingInput)
  );
  const jwt = `${signingInput}.${base64UrlEncode(new Uint8Array(signature))}`;

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: jwt,
    }),
  });

  const tokenJson = await tokenRes.json();
  if (!tokenRes.ok || !tokenJson?.access_token) {
    throw new Error(`Firebase OAuth failed: ${JSON.stringify(tokenJson)}`);
  }
  return tokenJson.access_token;
}

function isOnlineOrderRecord(record: Record<string, unknown>): boolean {
  const status = String(record.status || '').toLowerCase().trim();
  if (status && !['pending', 'new', 'verifying', 'processing'].includes(status)) {
    return false;
  }
  const channel = [
    record.sales_channel,
    record.order_channel,
    record.channel,
    record.order_source,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  // Ring for microsite / online / delivery orders (or explicit force_ring flag)
  if (record.force_ring === true) return true;
  return (
    channel.includes('microsite') ||
    channel.includes('online') ||
    channel.includes('web menu') ||
    channel.includes('qr') ||
    channel.includes('skg')
  );
}

function parsePermissions(perms: unknown): string[] {
  if (Array.isArray(perms)) return perms.map(String);
  if (typeof perms === 'string') {
    try {
      const parsed = JSON.parse(perms);
      return Array.isArray(parsed) ? parsed.map(String) : [];
    } catch {
      return perms.includes('view_orders') ? ['view_orders'] : [];
    }
  }
  return [];
}

const ORDER_PROCESSOR_ROLES = new Set([
  'admin', 'manager', 'supervisor', 'shift_supervisor', 'lead_cashier',
  'cashier', 'waiter', 'front_desk', 'chef', 'kds',
]);

// Front-of-house roles that receive guest "call service team" table pushes.
// Mirrors canReceiveServiceCalls() in src/lib/posRouting.js.
const SERVICE_CALL_ROLES = new Set([
  'admin', 'manager', 'supervisor', 'shift_supervisor',
  'lead_cashier', 'cashier', 'waiter', 'front_desk',
]);

const SERVICE_CALL_REASONS: Record<string, string> = {
  assistance: 'Guest needs assistance',
  bill: 'Guest requested the bill',
  order_help: 'Guest needs help ordering',
  water: 'Guest requested water',
  other: 'Guest needs attention',
};

type DeviceToken = {
  id: string;
  token: string;
  platform?: string;
  staff_id?: string | null;
};

async function serviceRest(
  supabaseUrl: string,
  serviceKey: string,
  path: string
): Promise<any> {
  const res = await fetch(`${supabaseUrl}/rest/v1/${path}`, {
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
    },
  });
  if (!res.ok) return [];
  return res.json().catch(() => []);
}

async function eligibleTokens({
  supabaseUrl,
  serviceKey,
  restaurantId,
  roles,
  allowViewOrdersPermission,
}: {
  supabaseUrl: string;
  serviceKey: string;
  restaurantId: string;
  roles: Set<string>;
  allowViewOrdersPermission: boolean;
}): Promise<DeviceToken[]> {
  const staffRows = await serviceRest(
    supabaseUrl,
    serviceKey,
    `staff_access?restaurant_id=eq.${encodeURIComponent(restaurantId)}&active=eq.true&select=id,role,permissions`
  );

  const eligibleStaffIds = new Set(
    (Array.isArray(staffRows) ? staffRows : [])
      .filter((s: Record<string, unknown>) => {
        const role = String(s.role || '').toLowerCase().trim();
        if (roles.has(role)) return true;
        if (allowViewOrdersPermission && parsePermissions(s.permissions).includes('view_orders')) return true;
        return false;
      })
      .map((s: Record<string, unknown>) => String(s.id))
  );

  if (eligibleStaffIds.size === 0) return [];

  const allTokens = await serviceRest(
    supabaseUrl,
    serviceKey,
    `device_push_tokens?restaurant_id=eq.${encodeURIComponent(restaurantId)}&is_active=eq.true&select=id,token,platform,staff_id`
  );

  return (Array.isArray(allTokens) ? allTokens : []).filter(
    (t: DeviceToken) => t.staff_id && eligibleStaffIds.has(String(t.staff_id))
  );
}

async function sendFcmPush({
  serviceAccount,
  tokens,
  title,
  body,
  data,
  supabaseUrl,
  serviceKey,
}: {
  serviceAccount: { project_id: string; client_email: string; private_key: string };
  tokens: DeviceToken[];
  title: string;
  body: string;
  data: Record<string, string>;
  supabaseUrl: string;
  serviceKey: string;
}): Promise<{ sent: number; staleTokenIds: string[] }> {
  if (tokens.length === 0) return { sent: 0, staleTokenIds: [] };

  const accessToken = await getFirebaseAccessToken(serviceAccount);
  let sent = 0;
  const staleTokenIds: string[] = [];

  for (const dev of tokens) {
    const fcmRes = await fetch(
      `https://fcm.googleapis.com/v1/projects/${serviceAccount.project_id}/messages:send`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          message: {
            token: dev.token,
            notification: { title, body },
            data,
            android: {
              priority: 'HIGH',
              notification: {
                channel_id: 'incoming_orders',
                sound: 'order_alarm',
                default_vibrate_timings: false,
                vibrate_timings: ['0s', '0.5s', '0.2s', '0.5s', '0.2s', '0.5s'],
                notification_priority: 'PRIORITY_MAX',
                visibility: 'PUBLIC',
              },
            },
            apns: {
              headers: {
                'apns-priority': '10',
                'apns-push-type': 'alert',
              },
              payload: {
                aps: {
                  alert: { title, body },
                  sound: 'order_alarm.caf',
                  badge: 1,
                  'interruption-level': 'time-sensitive',
                },
              },
            },
          },
        }),
      }
    );

    if (fcmRes.ok) {
      sent += 1;
    } else {
      const errText = await fcmRes.text();
      if (
        errText.includes('UNREGISTERED') ||
        errText.includes('INVALID_ARGUMENT') ||
        errText.includes('NOT_FOUND')
      ) {
        staleTokenIds.push(dev.id);
      }
    }
  }

  if (staleTokenIds.length > 0) {
    await fetch(
      `${supabaseUrl}/rest/v1/device_push_tokens?id=in.(${staleTokenIds.join(',')})`,
      {
        method: 'PATCH',
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ is_active: false }),
      }
    );
  }

  return { sent, staleTokenIds };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
    const firebaseSaRaw = Deno.env.get('FIREBASE_SERVICE_ACCOUNT_JSON') ?? '';

    if (!supabaseUrl || !serviceKey) {
      return jsonResponse({ error: 'Missing Supabase server credentials' }, 500);
    }

    const body = await req.json();
    const directType = String(body?.type || '').trim().toLowerCase();

    if (!firebaseSaRaw) {
      return jsonResponse({
        skipped: true,
        reason: 'FIREBASE_SERVICE_ACCOUNT_JSON secret not configured yet',
      });
    }

    const serviceAccount = JSON.parse(firebaseSaRaw);
    if (!serviceAccount.project_id || !serviceAccount.client_email || !serviceAccount.private_key) {
      return jsonResponse({ error: 'Invalid FIREBASE_SERVICE_ACCOUNT_JSON secret' }, 500);
    }

    // ------------------------------------------------------------------
    // 1) Tableside guest service call -> front-of-house staff devices
    // ------------------------------------------------------------------
    if (
      directType === 'service_call' ||
      (body?.record?.table_number !== undefined && body?.record?.reason !== undefined)
    ) {
      const requestId = String(body?.request_id || body?.record?.id || '').trim();
      if (!requestId) {
        return jsonResponse({ error: 'Missing request_id' }, 400);
      }

      const rows = await serviceRest(
        supabaseUrl,
        serviceKey,
        `service_requests?id=eq.${encodeURIComponent(requestId)}&select=*&limit=1`
      );
      const requestRow = Array.isArray(rows) ? rows[0] : null;
      if (!requestRow) {
        return jsonResponse({ error: 'Service request not found' }, 404);
      }

      const status = String(requestRow.status || '').toLowerCase();
      if (!['pending', 'acknowledged'].includes(status)) {
        return jsonResponse({ skipped: true, reason: 'Service request is already closed' });
      }

      const ageMs = Date.now() - new Date(requestRow.created_at || 0).getTime();
      if (!Number.isFinite(ageMs) || ageMs > 5 * 60 * 1000) {
        return jsonResponse({ skipped: true, reason: 'Service request is older than 5 minutes' });
      }

      const restaurantId = String(requestRow.restaurant_id || '').trim();
      const tokens = await eligibleTokens({
        supabaseUrl,
        serviceKey,
        restaurantId,
        roles: SERVICE_CALL_ROLES,
        allowViewOrdersPermission: false,
      });

      if (tokens.length === 0) {
        return jsonResponse({ success: true, sent: 0, reason: 'No service-team devices registered' });
      }

      const tableLabel = requestRow.table_number
        ? `Table ${requestRow.table_number}`
        : `Order #${requestRow.ticket_number || String(requestRow.order_id || '').slice(0, 6)}`;
      const reason = SERVICE_CALL_REASONS[String(requestRow.reason || '').toLowerCase()] || SERVICE_CALL_REASONS.assistance;
      const title = `SERVICE CALL — ${tableLabel}`;
      const bodyText = `${reason}${requestRow.customer_name ? ` · ${requestRow.customer_name}` : ''}${requestRow.assigned_staff_name ? ` · For ${requestRow.assigned_staff_name}` : ''} — Tap to respond`;

      const result = await sendFcmPush({
        serviceAccount,
        tokens,
        title,
        body: bodyText,
        data: {
          type: 'service_call',
          service_request_id: String(requestRow.id),
          order_id: String(requestRow.order_id || ''),
          restaurant_id: restaurantId,
          table_number: String(requestRow.table_number || ''),
          ticket_number: String(requestRow.ticket_number || ''),
        },
        supabaseUrl,
        serviceKey,
      });

      return jsonResponse({
        success: true,
        type: 'service_call',
        sent: result.sent,
        deactivated: result.staleTokenIds.length,
      });
    }

    // ------------------------------------------------------------------
    // 2) Incoming online / microsite order -> order-processing devices
    // ------------------------------------------------------------------
    let record = (body?.record || body || {}) as Record<string, unknown>;

    if (directType === 'order' && body?.order_id) {
      const orderId = String(body.order_id).trim();
      const rows = await serviceRest(
        supabaseUrl,
        serviceKey,
        `pos_orders?id=eq.${encodeURIComponent(orderId)}&select=*&limit=1`
      );
      const orderRow = Array.isArray(rows) ? rows[0] : null;
      if (!orderRow) {
        return jsonResponse({ error: 'Order not found' }, 404);
      }
      const ageMs = Date.now() - new Date(orderRow.created_at || 0).getTime();
      if (!Number.isFinite(ageMs) || ageMs > 15 * 60 * 1000) {
        return jsonResponse({ skipped: true, reason: 'Order is older than 15 minutes' });
      }
      record = orderRow;
    }

    const restaurantId = String(record.restaurant_id || '').trim();
    const orderId = String(record.id || record.order_id || '').trim();

    if (!restaurantId) {
      return jsonResponse({ error: 'Missing restaurant_id' }, 400);
    }

    if (!isOnlineOrderRecord(record)) {
      return jsonResponse({ skipped: true, reason: 'Not an incoming online/microsite order' });
    }

    const tokens = await eligibleTokens({
      supabaseUrl,
      serviceKey,
      restaurantId,
      roles: ORDER_PROCESSOR_ROLES,
      allowViewOrdersPermission: true,
    });

    if (tokens.length === 0) {
      return jsonResponse({ success: true, sent: 0, reason: 'No order-processing devices registered' });
    }

    const ticket = String(record.ticket_number || orderId.slice(0, 6) || 'NEW');
    const customer = String(record.customer_name || 'Guest Customer');
    const total = Number(record.total_amount || 0).toLocaleString();
    const title = `New Online Order #${ticket}`;
    const bodyText = `${customer} · KES ${total} — Tap to Accept`;

    const result = await sendFcmPush({
      serviceAccount,
      tokens,
      title,
      body: bodyText,
      data: {
        type: 'incoming_order',
        order_id: orderId,
        restaurant_id: restaurantId,
        ticket_number: ticket,
      },
      supabaseUrl,
      serviceKey,
    });

    return jsonResponse({ success: true, sent: result.sent, deactivated: result.staleTokenIds.length });
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Unexpected push error' },
      500
    );
  }
});
